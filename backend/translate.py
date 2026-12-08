"""翻译层：按「翻译设置」调用在线 API 或本地离线模型。

在线：OpenAI 兼容接口（DeepSeek / Gemini 的 OpenAI 兼容层 / OpenAI / 自定义）。
本地：Ollama（/api/chat）或 OpenAI 兼容服务（LM Studio / llama.cpp / vLLM）。

漫画翻译约定：
- 口语化、短句，保留语气（喊叫、嘀咕、吐槽）。
- 拟声词按中文常见译法（BOOM! -> 轰！等）。

本地离线性能要点（v2）：
- 翻译前过滤纯标点/纯数字/空白文本，直接保留原文；
- 按原文去重，只翻唯一句，译完按索引回填；
- 20 句/批、`编号|译文` 极简行格式，减少 system prompt 与生成 token；
- Ollama 显式 keep_alive=15m、num_ctx=4096、temperature=0.3，避免模型卸载与显存溢出；
- ThreadPoolExecutor 可控并发（设置里 local.concurrent，默认 1 路）；
- 每批完成回调进度，并报告去重省下的句数。

翻译失败时回退占位文本，并把原因写进 LAST_ERROR（接口层可读取提示用户）。
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import os
import re
import threading
import time
import urllib.request

from . import settings as st

st.load_dotenv()

_BASE_PROMPT = (
    "你是中文母语的资深漫画汉化译者，翻译风格像老练的汉化组：口语化、有人味、说人话。\n"
    "{target}：\n"
    "1) 用中文口语短句，不要书面语和翻译腔；按中文说话习惯重排语序，别逐字直译。\n"
    "2) 保留角色语气和性格：喊叫、吐槽、冷笑、撒娇、不耐烦都要译出来。\n"
    "3) 语气词用中文习惯的（啊、吧、呢、嘛、嘿、喂、哎、哈），该加就加。\n"
    "4) 拟声词用中文常见拟声词（BOOM!→轰！、WHOOSH→嗖、THUD→咚）。\n"
    "5) 专有名词保留原文或音译；不添加原文没有的信息，不漏句。\n"
    "参考语感：HELLO, KID! WHERE ARE YOU GOING? → 嘿，小子！这是要上哪儿去啊？\n"
    "参考语感：I'M LATE FOR SCHOOL, SIR! → 糟了先生，我上学要迟到了！\n"
    "参考语感：THAT WAS CLOSE. WE SHOULD RUN! → 好险！快跑！"
)

_TRADITIONAL_HINT = (
    "\n6) 全部用繁体字与台湾惯用语（軟體、影片、網路、影印、品質），"
    "不得出现任何简体字；选项译名也要用繁体。"
)

# 行格式提示词：比 JSON 少一半以上生成 token，小模型也更稳。
_LINE_PROMPT = (
    "请把下面的漫画台词逐条译成中文，保持顺序与编号。\n"
    "输出格式：每行只写 `编号|译文`，例如：\n"
    "1|嘿，小子！这是要上哪儿去啊？\n"
    "2|好险！快跑！\n"
    "要求：不要输出 JSON、不要解释、不要空行、不要遗漏任何编号。\n\n"
)

BATCH_SIZE = 20
POLISH_BATCH = 28  # 单独润色批次（25~30 句/批，减少本地模型往返次数）
POLISH_MIN_HANZI = 5  # 有效汉字少于 5 的短叹词/拟声词不送润色
_MAX_WORKERS = 4

# ---------- 翻译风格预设（settings.translate.style） ----------
STYLE_PRESETS = {
    "fansub": {
        "label": "专业汉化组",
        "rules": (
            "【风格：专业汉化组】\n"
            "你是资深漫画汉化组主翻。台词必须是极度自然、真实人类会说的话，读起来像真人脱口而出。\n"
            "- 严禁翻译腔：不要出现「哦天哪」「你这个家伙」「我不敢相信」「请不要这样」这类生硬直译。\n"
            "- 用短句，贴合情绪与潜台词；吐槽、挑衅、撒娇、不耐烦、宠溺都要译出来。\n"
            "- 拟声词与喘息按中文漫画习惯写：Huff→呼……、Ngh→唔……、Gasp→哈啊……，短促有节奏。\n"
            "- 结合整页上下文判断语气起伏，保持简短，方便排进气泡。"
        ),
    },
    "casual": {
        "label": "轻松日常口语",
        "rules": (
            "【风格：轻松日常口语】\n"
            "翻译成轻松、日常、带点轻喜剧感的口语，像朋友聊天。\n"
            "- 多用短句和口语连接词（诶、啦、嘛、就、然后），语气轻快。\n"
            "- 避免书面语与正式腔；保留角色之间的玩笑与吐槽感。\n"
            "- 拟声词用中文常见写法，不要保留英文原词。"
        ),
    },
    "custom": {
        "label": "自定义",
        "rules": "",  # 由 settings.translate.style_custom 覆盖
    },
    "literal": {
        "label": "准确直译（仅兼容旧配置，界面不再提供）",
        "rules": (
            "【风格：准确直译】\n"
            "尽量忠实原文的含义与信息，逐句对应翻译，不添加、不省略、不改写语气。\n"
            "- 允许略偏书面，但必须通顺可读，不出现语病。\n"
            "- 拟声词可保留中文常见写法。"
        ),
    },
}

DEFAULT_FEW_SHOT = (
    "EN: Hey, wait up! You're not going in there alone, are you?\n"
    "CN: 喂，等等！你真要一个人进去？\n\n"
    "EN: Huff... Ngh... Sorry... I can't hold on any longer...\n"
    "CN: 呼……唔……抱歉……我扛不住了……\n\n"
    "EN: Don't get the wrong idea. I'm only doing this for the money.\n"
    "CN: 别误会，我可不是为了你，纯粹为了钱。"
)


DEFAULT_JA_FEW_SHOT = (
    "JA: おい新入り\n"
    "CN: 喂 新来的\n\n"
    "JA: 荷積みはもう終ったんだろうな…\n"
    "CN: 货物都装完了么…\n\n"
    "JA: 敬語を使え 敬語を…\n"
    "CN: 给我用敬语 用敬语…\n\n"
    "JA: 確かに気も利くし仕事も出来る\n"
    "CN: 他确实很会做人 工作能力也很强\n\n"
    "JA: 顔もムカつくくらい整ってやがる……\n"
    "CN: 长相也端正得令人火大……\n\n"
    "JA: 百江には本当に世話になったな。会えなくなるのは寂しいが…\n"
    "CN: 受到了百江的很多照顾呢 虽然不能再见面会有些寂寞…\n\n"
    "JA: —んだよ そのツラ\n"
    "CN: ——你那是什么表情"
)

_NEGATIVE_HINTS = (
    "【硬性要求】\n"
    "- 禁止逐字直译与翻译腔；禁止书面语、新闻腔、教科书腔。\n"
    "- 不要输出解释、注释、括号说明或原文；只输出译文。\n"
    "- 输出必须与输入编号一一对应，不得漏句、串行或合并。"
)


def _style_rules(style: str | None) -> str:
    return STYLE_PRESETS.get(style or "fansub", STYLE_PRESETS["fansub"])["rules"]


def _source_lang_rules(source_lang: str | None) -> str:
    if (source_lang or "en") == "ja":
        return (
            "【源语言：日语漫画（日漫汉化组语感）】\n"
            "- 气泡内短句尽量不打句号，短句间可用空格自然停顿，读起来干脆利落。\n"
            "- 日语惯用语与口癖地道意译（如 気が利く→很会做人、〜やがる→令人火大/真让人不爽），不要逐字直译。\n"
            "- 命令形/前辈斥责语气译出压迫感（如 敬語を使え→给我用敬语）；疑问与感叹自然用 么、呢、啊。\n"
            "- 日语口语常省略主语或前半句（如 —んだよ そのツラ→——你那是什么表情），按上下文自然补全，保留 …… 与 —— 的停顿/被打断感。\n"
            "- 日语拟声词与喘息（はぁっ / うぅ / ドキッ 等）转成中文漫画常用拟声词，短促有节奏。\n"
            "- 结合日语漫画「从右到左、从上到下」的阅读顺序判断说话人与情绪。"
        )
    return (
        "【源语言：英语漫画】\n"
        "- 原文是英语台词：翻成自然中文口语，注意英文缩略语、俚语与粗口的语气强弱。"
    )


def _build_system_prompt(
    target_lang: str = "zh-CN",
    style: str | None = None,
    character_notes: str = "",
    few_shot: str = "",
    source_lang: str = "en",
    polish: bool = False,
    style_custom: str = "",
) -> str:
    """基础身份 + 源语言规则 + 风格规则 + 角色备注 + Few-shot + 润色/黑名单。"""
    rules = _style_rules(style)
    if (style or "") == "custom":
        custom = (style_custom or "").strip()[:1500]
        head = (
            f"【风格：用户自定义（必须严格遵守）】\n{custom}\n"
            if custom
            else STYLE_PRESETS["fansub"]["rules"] + "\n"
        )
        rules = head + (
            "【漫画语境硬性要求】\n"
            "- 台词必须像真人开口说话：短句、口语化、有情绪，严禁翻译腔、书面语和机翻味；\n"
            "- 结合画面与上下文意译，不要逐字对应；拟声词与喘息按中文漫画习惯写。"
        )
    parts = [_system_prompt(target_lang), _source_lang_rules(source_lang), rules]
    notes = (character_notes or "").strip()
    if notes:
        parts.append("【角色与语气备注】\n" + notes[:2000])
    custom_examples = (few_shot or "").strip()
    if (source_lang or "en") == "ja":
        examples = (DEFAULT_JA_FEW_SHOT + ("\n\n" + custom_examples if custom_examples else ""))
    else:
        examples = custom_examples or DEFAULT_FEW_SHOT
    parts.append("【参考范例】请模仿下面译文的语感与用词习惯，不要照抄内容：\n" + examples[:6000])
    if polish:
        parts.append(_POLISH_RULES)
    parts.append(_NEGATIVE_HINTS)
    return "\n\n".join(parts)


_POLISH_SYSTEM = (
    "你是资深漫画汉化组的校对润色。输入是初译台词，你的任务是在不改变原意、不改变编号与顺序的前提下逐句打磨：\n"
    "- 消除任何残留的翻译腔与书面语，让台词像真人脱口而出，有情绪张力；\n"
    "- 保留角色的性格与潜台词，句子要短，方便排进气泡；\n"
    "- 拟声词、喘息按中文漫画习惯（呼……、唔……、哈啊……）。\n"
    "- 不改动专有名词与已有译名。\n"
    "严格输出格式：每行只写 `编号|润色后的译文`，不要原文对照、不要 JSON、不要任何解释，不得漏行或多行。"
)

# One-Pass 用：翻译时直接输出最终润色稿，省掉第二轮润色推理
_POLISH_RULES = (
    "【润色要求（本任务同时是最终润色，直接输出终稿）】\n"
    "- 不要再保留翻译腔、书面语或机翻痕迹，台词要像真人脱口而出，有情绪张力；\n"
    "- 保留角色性格与潜台词，句子短、方便排进气泡；\n"
    "- 拟声词、喘息按中文漫画习惯（呼……、唔……、哈啊……）；\n"
    "- 不改动专有名词与已有译名。"
)


def _system_prompt(target_lang: str = "zh-CN") -> str:
    """按目标语言生成系统提示：繁体时追加台湾用字约束。"""
    traditional = str(target_lang or "").lower() in ("zh-tw", "zh-hant", "zh_tw", "tw")
    target = (
        "把英文漫画台词译成繁体中文（台湾用语）"
        if traditional
        else "把英文漫画台词译成简体中文"
    )
    text = _BASE_PROMPT.format(target=target)
    if traditional:
        text += _TRADITIONAL_HINT
    return text


SYSTEM_PROMPT = _system_prompt("zh-CN")

_JSON_HINT = (
    '只输出 JSON，不要输出其它任何文字。格式：'
    '[{"id": 0, "zh": "中文译文"}, ...]，id 必须与输入的 id 一致。'
)


def _build_prompt(lines: list[str], glossary: dict[str, str] | None = None) -> str:
    payload = [{"id": i, "en": t} for i, t in enumerate(lines)]
    parts = [
        "请把下面漫画台词逐条译成中文：\n",
        json.dumps(payload, ensure_ascii=False),
        "\n",
    ]
    if glossary:
        parts.append("术语表（必须严格使用这些译名）：\n")
        for k, v in glossary.items():
            parts.append(f"{k} = {v}\n")
    parts.append(_JSON_HINT)
    return "".join(parts)


def _parse_pairs(content: str, n: int) -> list[str] | None:
    content = (content or "").strip()
    if not content:
        return None
    obj = None
    try:
        obj = json.loads(content)
    except json.JSONDecodeError:
        m = re.search(r"[\{\[].*[\}\]]", content, re.S)
        if not m:
            return None
        try:
            obj = json.loads(m.group(0))
        except json.JSONDecodeError:
            return None
    # 本地小模型可能只输出单个 {"id":0,"zh":"..."}，兼容为一项
    if isinstance(obj, dict) and "id" in obj and ("zh" in obj or "translation" in obj):
        obj = [obj]
    arr = obj if isinstance(obj, list) else None
    if isinstance(obj, dict):
        for v in obj.values():
            if isinstance(v, list):
                arr = v
                break
    if not isinstance(arr, list):
        return None
    out = [""] * n
    for item in arr:
        if not isinstance(item, dict):
            continue
        i = item.get("id")
        zh = item.get("zh") or item.get("translation") or ""
        if isinstance(i, int) and 0 <= i < n and zh:
            out[i] = str(zh).strip()
    return out if any(out) else None


def _parse_line_pairs(content: str, n: int) -> list[str] | None:
    """解析 `编号|译文` 行格式；缺行/乱序返回 None 触发拆分重试。"""
    out = [""] * n
    seen = 0
    for raw in (content or "").splitlines():
        line = raw.strip().strip("`").strip()
        if not line:
            continue
        m = re.match(r"^(\d{1,3})\s*[|｜.、:：]\s*(.*)$", line)
        if not m:
            continue
        idx = int(m.group(1)) - 1
        text = m.group(2).strip()
        if 0 <= idx < n and text:
            if not out[idx]:
                seen += 1
            out[idx] = text
    if seen == 0:
        return None
    if any(not t for t in out):
        return None
    return out


def _post_json(url: str, payload: dict, headers: dict, timeout: int = 90):
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _chat_url(base_url: str) -> str:
    b = (base_url or "").strip().rstrip("/")
    if not b:
        raise RuntimeError("未填写接口地址")
    if b.endswith("/chat/completions"):
        return b
    return b + "/chat/completions"


def _online_key(cfg: dict) -> str:
    key = (cfg.get("api_key") or "").strip()
    if key:
        return key
    provider = (cfg.get("provider") or "").lower()
    if provider == "gemini":
        return os.environ.get("GEMINI_API_KEY", "")
    if provider == "deepseek":
        return os.environ.get("DEEPSEEK_API_KEY", "")
    return ""


def _call_online(
    lines: list[str],
    glossary: dict[str, str] | None,
    cfg: dict,
    target_lang: str = "zh-CN",
    system: str | None = None,
) -> list[str]:
    key = _online_key(cfg)
    if not key:
        raise RuntimeError("未配置 API Key，请到「翻译设置」里填写")
    url = _chat_url(cfg.get("base_url"))
    payload = {
        "model": cfg.get("model") or "deepseek-chat",
        "messages": [
            {"role": "system", "content": system or _system_prompt(target_lang)},
            {"role": "user", "content": _build_prompt(lines, glossary)},
        ],
        "temperature": 0.6,
        "max_tokens": 2000,
        "stream": False,
    }
    data = _post_json(
        url,
        payload,
        {"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        raise RuntimeError("接口返回格式异常")
    out = _parse_pairs(content, len(lines))
    if out is None:
        raise RuntimeError("模型返回内容无法解析为 JSON")
    return out


def _call_local(
    lines: list[str],
    glossary: dict[str, str] | None,
    cfg: dict,
    target_lang: str = "zh-CN",
    system: str | None = None,
) -> list[str]:
    framework = (cfg.get("framework") or "ollama").lower()
    base = (cfg.get("base_url") or "").strip().rstrip("/")
    model = (cfg.get("model") or "").strip()
    if not base:
        raise RuntimeError("未填写本地服务地址")
    if not model:
        raise RuntimeError("未选择本地模型")
    prompt = _build_prompt(lines, glossary)
    system_text = system or _system_prompt(target_lang)
    if framework == "ollama":
        url = base + "/api/chat"
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_text},
                {"role": "user", "content": prompt},
            ],
            "stream": False,
            "format": "json",
            "keep_alive": "15m",
            "options": {"temperature": 0.3, "num_ctx": 8192},
        }
        data = _post_json(url, payload, {"Content-Type": "application/json"}, timeout=180)
        content = (data.get("message") or {}).get("content") or ""
    else:
        url = _chat_url(base)
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_text},
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.3,
            "max_tokens": 2000,
            "stream": False,
        }
        data = _post_json(
            url,
            payload,
            {"Content-Type": "application/json", "Authorization": "Bearer local"},
            timeout=180,
        )
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            raise RuntimeError("接口返回格式异常")
    out = _parse_pairs(content, len(lines))
    if out is None:
        raise RuntimeError("本地模型返回内容无法解析为 JSON")
    return out


LAST_ERROR: str | None = None
LOCK = threading.Lock()


# ---------- 本地批量管线（v2） ----------


def _translatable(text: str) -> bool:
    """含字母或汉字才值得送模型；纯标点/纯数字/空白直接保留原文。"""
    t = (text or "").strip()
    return bool(re.search(r"[A-Za-z\u4e00-\u9fff]", t))


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip()).lower()


def _dedup(texts: list[str]) -> tuple[list[str], list[int]]:
    """按规范化文本去重，返回 (唯一句列表, 原索引 → 唯一句索引)。"""
    seen: dict[str, int] = {}
    unique: list[str] = []
    index_map: list[int] = []
    for t in texts:
        key = _normalize(t)
        if key not in seen:
            seen[key] = len(unique)
            unique.append(t.strip())
        index_map.append(seen[key])
    return unique, index_map


def _chunks(seq: list[str], size: int) -> list[list[str]]:
    return [seq[i : i + size] for i in range(0, len(seq), size)]


def _local_batch_call(
    unique: list[str],
    glossary: dict[str, str] | None,
    cfg: dict,
    target_lang: str,
    system: str | None = None,
    user: str | None = None,
    temperature: float = 0.3,
) -> list[str]:
    """单批翻译；行数对不上时二分拆分重试，保证不漏句。"""
    if not unique:
        return []
    custom_user = user is not None
    numbered = [f"{i + 1}|{t}" for i, t in enumerate(unique)]
    if user is None:
        user = _LINE_PROMPT + "\n".join(numbered)
        if glossary:
            user += "\n\n术语表（必须严格使用这些译名）：\n" + "\n".join(
                f"{k} = {v}" for k, v in glossary.items()
            )
    system_text = system or _system_prompt(target_lang)
    framework = (cfg.get("framework") or "ollama").lower()
    base = (cfg.get("base_url") or "").strip().rstrip("/")
    model = (cfg.get("model") or "").strip()
    if not base:
        raise RuntimeError("未填写本地服务地址")
    if not model:
        raise RuntimeError("未选择本地模型")

    if framework == "ollama":
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_text},
                {"role": "user", "content": user},
            ],
            "stream": False,
            "keep_alive": "15m",
            "options": {"temperature": temperature, "num_ctx": 8192, "num_predict": 2000},
        }
        data = _post_json(base + "/api/chat", payload, {"Content-Type": "application/json"}, timeout=120)
        content = (data.get("message") or {}).get("content") or ""
    else:
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_text},
                {"role": "user", "content": user},
            ],
            "temperature": temperature,
            "max_tokens": 2000,
            "stream": False,
        }
        data = _post_json(
            _chat_url(base),
            payload,
            {"Content-Type": "application/json", "Authorization": "Bearer local"},
            timeout=120,
        )
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            raise RuntimeError("接口返回格式异常")

    out = _parse_line_pairs(content, len(unique))
    if out is None:
        if custom_user:
            raise RuntimeError("模型输出行数与请求不一致")
        if len(unique) > 4:
            mid = len(unique) // 2
            left = _local_batch_call(unique[:mid], glossary, cfg, target_lang, system=system)
            right = _local_batch_call(unique[mid:], glossary, cfg, target_lang, system=system)
            return left + right
        raise RuntimeError("本地模型输出行数与请求不一致，且无法继续拆分")
    return out


def _local_workers(cfg: dict) -> int:
    try:
        n = int(cfg.get("concurrent") or 1)
    except (TypeError, ValueError):
        n = 1
    return max(1, min(_MAX_WORKERS, n))


def _translate_local_pipeline(
    lines: list[str],
    cfg: dict,
    glossary: dict[str, str] | None,
    target_lang: str,
    on_progress=None,
    system: str | None = None,
) -> list[str]:
    """本地批量翻译：过滤无效项 → 去重 → 分批并发 → 回填。"""
    global LAST_ERROR
    n = len(lines)
    if n == 0:
        return []
    t_all = time.perf_counter()

    # 1) 无效项直接保留原文
    result = list(lines)
    candidates = [i for i, t in enumerate(lines) if _translatable(t)]
    if not candidates:
        return result

    # 2) 有效项去重
    unique, index_map = _dedup([lines[i] for i in candidates])
    skipped = len(candidates) - len(unique)
    total_unique = len(unique)

    # 3) 分批 + 可控并发
    batches = _chunks(unique, BATCH_SIZE)
    workers = min(_local_workers(cfg), max(1, len(batches)))
    done_unique = 0
    done_lock = threading.Lock()
    results: list[list[str]] = [[] for _ in batches]
    errors: list[str] = []
    consecutive_fail = 0
    max_consecutive = 2

    def run_batch(idx: int, batch: list[str]):
        nonlocal done_unique, consecutive_fail
        t_batch = time.perf_counter()
        if consecutive_fail >= max_consecutive:
            # 本地模型疑似卡死：剩余批次直接占位，不再逐批等超时
            results[idx] = [f"【译】{t}" for t in batch]
            with done_lock:
                done_unique += len(batch)
                if on_progress:
                    on_progress(min(done_unique, total_unique), total_unique, "", skipped)
            print(
                f"[perf-translate] batch={idx + 1}/{len(batches)} lines={len(batch)} "
                f"elapsed={time.perf_counter() - t_batch:.1f}s skipped=consecutive",
                flush=True,
            )
            return
        try:
            translated = _local_batch_call(batch, glossary, cfg, target_lang, system=system)
            with done_lock:
                consecutive_fail = 0
        except Exception as e:  # noqa: BLE001
            with done_lock:
                errors.append(str(e))
                consecutive_fail += 1
            translated = [f"【译】{t}" for t in batch]
        results[idx] = translated
        with done_lock:
            done_unique += len(batch)
            if on_progress:
                latest = next((t for t in reversed(translated) if t), "")
                on_progress(min(done_unique, total_unique), total_unique, latest, skipped)
        print(
            f"[perf-translate] batch={idx + 1}/{len(batches)} lines={len(batch)} "
            f"elapsed={time.perf_counter() - t_batch:.1f}s failed={len(errors)}",
            flush=True,
        )

    if workers <= 1:
        for i, batch in enumerate(batches):
            run_batch(i, batch)
    else:
        with cf.ThreadPoolExecutor(max_workers=workers) as pool:
            list(pool.map(lambda p: run_batch(*p), enumerate(batches)))

    # 4) 回填：唯一句索引 → 原索引
    flat: list[str] = []
    for chunk in results:
        flat.extend(chunk)
    translated_by_unique = {idx: flat[k] for k, idx in enumerate(range(len(flat)))}
    for pos, orig_idx in enumerate(candidates):
        zh = translated_by_unique.get(index_map[pos], "")
        result[orig_idx] = zh or lines[orig_idx]

    if errors:
        LAST_ERROR = errors[0]
    print(
        f"[perf-translate] done lines={n} unique={total_unique} batches={len(batches)} "
        f"workers={workers} elapsed={time.perf_counter() - t_all:.1f}s errors={len(errors)}",
        flush=True,
    )
    return result


def _translate_prefs(s: dict) -> dict:
    tr = s.get("translate") or {}
    style = str(tr.get("style") or "fansub").strip()
    if style not in STYLE_PRESETS:
        style = "fansub"
    return {
        "style": style,
        "style_custom": str(tr.get("style_custom") or ""),
        "character_notes": str(tr.get("character_notes") or ""),
        "few_shot": str(tr.get("few_shot") or ""),
        "enable_polish": bool(tr.get("enable_polish")),
    }


def _effective_hanzi_len(text: str) -> int:
    """有效汉字数：只统计汉字，忽略标点、空白、数字与拉丁字母。"""
    return len(re.findall(r"[\u4e00-\u9fff]", text or ""))


def _polish_skip(text: str) -> bool:
    """短叹词/拟声词（≤4 个有效汉字）、占位译文、不可译项一律跳过润色。"""
    t = (text or "").strip()
    if not t or not _translatable(t):
        return True
    if t.startswith("【译】"):
        return True
    return _effective_hanzi_len(t) < POLISH_MIN_HANZI


def _polish_lines(
    lines: list[str],
    cfg: dict,
    prefs: dict,
    engine: str,
    target_lang: str,
    glossary: dict[str, str] | None = None,
    on_progress=None,
    locked: set[int] | None = None,
) -> list[str]:
    """单独润色：跳过短句/锁定 → 去重 → 28 句一批极简行格式；失败保留初译。"""
    out = list(lines)
    locked = locked or set()
    indexes = [
        i for i, t in enumerate(lines) if i not in locked and not _polish_skip(t)
    ]
    if not indexes:
        return out
    uniq, uniq_index = _dedup([lines[i] for i in indexes])
    # 唯一句索引 → 需要回填的原行索引列表
    rev: dict[int, list[int]] = {}
    for pos, line_idx in enumerate(indexes):
        rev.setdefault(uniq_index[pos], []).append(line_idx)

    total = len(uniq)
    done = 0
    system = _POLISH_SYSTEM + "\n\n" + _style_rules(prefs.get("style"))
    notes = (prefs.get("character_notes") or "").strip()
    if notes:
        system += "\n\n本作角色与语气备注（润色时严格遵守）：\n" + notes
    for start in range(0, total, POLISH_BATCH):
        chunk = uniq[start : start + POLISH_BATCH]
        numbered = [f"{j + 1}|{t}" for j, t in enumerate(chunk)]
        user = "请逐句润色下面这些台词，只输出润色后的结果：\n" + "\n".join(numbered)
        if glossary:
            user += "\n\n术语表（原样保留这些译名）：\n" + "\n".join(
                f"{k} = {v}" for k, v in glossary.items()
            )
        try:
            if engine == "local":
                res = _local_batch_call(
                    chunk, None, cfg, target_lang, system=system, user=user, temperature=0.4
                )
            else:
                res = _call_raw(engine, system, user, len(chunk), cfg, target_lang)
        except Exception:  # noqa: BLE001
            done += len(chunk)
            if on_progress:
                on_progress(min(done, total), total, "", 0, "polish")
            continue
        for j, zh in enumerate(res):
            if zh:
                for line_idx in rev.get(start + j, []):
                    out[line_idx] = zh
        done += len(chunk)
        if on_progress:
            last = out[rev.get(start + len(chunk) - 1, [0])[-1]] or ""
            on_progress(min(done, total), total, last, 0, "polish")
    return out


def polish_texts(
    texts: list[str],
    glossary: dict[str, str] | None = None,
    locked: set[int] | None = None,
) -> list[str]:
    """单独触发「汉化组口吻润色」：跳过短句/非译文/锁定，去重后分批润色。"""
    global LAST_ERROR
    LAST_ERROR = None
    lines = [t.strip() for t in texts]
    if not lines:
        return []
    s = st.load_settings()
    target = _target_from_settings(s)
    prefs = _translate_prefs(s)
    engine = "local" if s.get("engine") == "local" else "online"
    cfg = (s.get("local") if engine == "local" else s.get("online")) or {}
    try:
        return _polish_lines(lines, cfg, prefs, engine, target, glossary, locked=locked)
    except Exception as e:  # noqa: BLE001
        LAST_ERROR = str(e)
        return lines


def _call_raw(engine: str, system: str, user: str, n: int, cfg: dict, target_lang: str) -> list[str]:
    """润色调用：只用长度 n 占位，user 由调用方给定。"""
    if engine == "local":
        return _local_batch_call(["x"] * n, None, cfg, target_lang, system=system, user=user)
    key = _online_key(cfg)
    if not key:
        raise RuntimeError("未配置 API Key，请到「翻译设置」里填写")
    payload = {
        "model": cfg.get("model") or "deepseek-chat",
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.4,
        "max_tokens": 2000,
        "stream": False,
    }
    data = _post_json(
        _chat_url(cfg.get("base_url")),
        payload,
        {"Content-Type": "application/json", "Authorization": f"Bearer {key}"},
    )
    try:
        content = data["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        raise RuntimeError("接口返回格式异常")
    out = _parse_line_pairs(content, n)
    if out is None:
        raise RuntimeError("润色输出行数与请求不一致")
    return out


def _target_from_settings(s: dict) -> str:
    tr = s.get("translate") or {}
    v = str(tr.get("target_lang") or "zh-CN").strip().lower()
    return "zh-TW" if v in ("zh-tw", "zh-hant", "zh_tw", "tw") else "zh-CN"


def translate_texts(
    texts: list[str],
    glossary: dict[str, str] | None = None,
    target_lang: str | None = None,
    source_lang: str = "en",
) -> list[str]:
    """批量翻译；按当前设置选择在线 API 或本地模型，失败回退占位文本。"""
    global LAST_ERROR
    LAST_ERROR = None
    lines = [t.strip() for t in texts]
    if not lines:
        return []
    s = st.load_settings()
    target = target_lang or _target_from_settings(s)
    prefs = _translate_prefs(s)
    polish_on = prefs["enable_polish"] and prefs["style"] != "literal"
    system = _build_system_prompt(
        target,
        prefs["style"],
        prefs["character_notes"],
        prefs["few_shot"],
        source_lang,
        polish=polish_on,
        style_custom=prefs["style_custom"],
    )
    engine = "local" if s.get("engine") == "local" else "online"
    try:
        if engine == "local":
            out = _translate_local_pipeline(lines, s.get("local") or {}, glossary, target, system=system)
        else:
            out = _call_online(lines, glossary, s.get("online") or {}, target, system=system)
        return out
    except Exception as e:  # noqa: BLE001
        LAST_ERROR = str(e)
        return [f"【译】{t}" for t in lines]


def translate_texts_stream(
    texts: list[str],
    glossary: dict[str, str] | None = None,
    on_progress=None,
    source_lang: str = "en",
) -> list[str]:
    """逐批翻译并回调进度，供 SSE 实时推送。

    本地引擎走批量管线：每批完成回调 on_progress(done, total, latest, skipped)，
    skipped 是因去重跳过（未送模型）的句数；在线引擎保持整批一次调用。
    on_progress 在工作线程中同步执行，调用方需自行保证线程安全。
    """
    global LAST_ERROR
    LAST_ERROR = None
    lines = [t.strip() for t in texts]
    if not lines:
        return []
    s = st.load_settings()
    target = _target_from_settings(s)

    prefs = _translate_prefs(s)
    polish_on = prefs["enable_polish"] and prefs["style"] != "literal"
    system = _build_system_prompt(
        target,
        prefs["style"],
        prefs["character_notes"],
        prefs["few_shot"],
        source_lang,
        polish=polish_on,
        style_custom=prefs["style_custom"],
    )
    engine = "local" if s.get("engine") == "local" else "online"

    if engine == "local":
        out = _translate_local_pipeline(
            lines,
            s.get("local") or {},
            glossary,
            target,
            on_progress=on_progress,
            system=system,
        )
    else:
        if on_progress:
            on_progress(0, len(lines), "", 0)
        try:
            out = _call_online(lines, glossary, s.get("online") or {}, target, system=system)
        except Exception as e:  # noqa: BLE001
            LAST_ERROR = str(e)
            out = [f"【译】{t}" for t in lines]
        if on_progress:
            on_progress(len(lines), len(lines), "", 0)
    return out


def test_engine(payload: dict) -> dict:
    """用设置草稿真实翻译一句，返回是否连通与耗时；缺省字段回退已保存设置。"""
    from . import settings as st

    stt = st.load_settings()
    engine = payload.get("engine") or stt.get("engine") or "online"
    if engine not in ("online", "local"):
        engine = "online"
    section = "online" if engine == "online" else "local"
    cfg = dict(stt[section])
    incoming = payload.get(section) or {}
    for k in ("provider", "base_url", "model", "api_key", "framework"):
        if incoming.get(k):
            cfg[k] = str(incoming[k]).strip()
    t0 = time.time()
    lines = ["HELLO, KID! WHERE ARE YOU GOING?"]
    try:
        if engine == "local":
            out = _call_local(lines, None, cfg)
        else:
            out = _call_online(lines, None, cfg)
        return {
            "ok": True,
            "latency_ms": int((time.time() - t0) * 1000),
            "sample": out[0],
        }
    except Exception as e:  # noqa: BLE001
        return {
            "ok": False,
            "latency_ms": int((time.time() - t0) * 1000),
            "message": f"{type(e).__name__}: {e}",
        }
