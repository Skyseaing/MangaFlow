"""翻译引擎设置：在线 API 与本地离线模型统一配置。

存储：data/settings.json（只存本机）。
兼容旧行为：未配置 key 时回退 .env 里的 DEEPSEEK_API_KEY / GEMINI_API_KEY。
"""
from __future__ import annotations

import json
import os
import urllib.request
from pathlib import Path

from .paths import app_root

ROOT = app_root()
SETTINGS_FILE = ROOT / "data" / "settings.json"

# 在线 API 预设（base_url 是到版本段的完整前缀，调用时统一拼 /chat/completions）
ONLINE_PRESETS = [
    {"id": "deepseek", "label": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "model": "deepseek-chat", "key_hint": "sk-..."},
    {"id": "gemini", "label": "Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "model": "gemini-2.0-flash", "key_hint": "AIza..."},
    {"id": "openai", "label": "OpenAI", "base_url": "https://api.openai.com/v1", "model": "gpt-4o-mini", "key_hint": "sk-..."},
    {"id": "custom", "label": "自定义（OpenAI 兼容）", "base_url": "", "model": "", "key_hint": "sk-..."},
]

# 本机常见离线推理服务
LOCAL_PRESETS = [
    {"id": "ollama", "label": "Ollama", "framework": "ollama", "base_url": "http://127.0.0.1:11434"},
    {"id": "lmstudio", "label": "LM Studio", "framework": "openai", "base_url": "http://127.0.0.1:1234/v1"},
    {"id": "llamacpp", "label": "llama.cpp / LocalAI", "framework": "openai", "base_url": "http://127.0.0.1:8080/v1"},
    {"id": "vllm", "label": "vLLM（8000 端口）", "framework": "openai", "base_url": "http://127.0.0.1:8000/v1"},
]

DEFAULTS = {
    "engine": "online",  # online | local
    "online": {
        "provider": "deepseek",
        "api_key": "",
        "base_url": "https://api.deepseek.com/v1",
        "model": "deepseek-chat",
    },
    "local": {
        "framework": "ollama",
        "base_url": "http://127.0.0.1:11434",
        "model": "",
        "concurrent": 1,
        "performance": "balanced",  # eco | balanced | turbo
        "gpu": True,                # ONNX 显卡加速（关闭强制 CPU）
    },
    "translate": {
        "target_lang": "zh-CN",
        "style": "fansub",          # fansub | casual | custom
        "style_custom": "",         # 自定义风格要求（style=custom 时生效）
        "character_notes": "",      # 角色与语气备注
        "few_shot": "",             # 自定义范例；空=用后端内置默认范例
        "enable_polish": False,     # 精翻润色（两轮）
    },
}


def load_dotenv() -> None:
    """从项目根 .env 读取密钥；已存在的环境变量优先。"""
    f = ROOT / ".env"
    if not f.exists():
        return
    for line in f.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v


def _merged(raw: dict) -> dict:
    out = json.loads(json.dumps(DEFAULTS, ensure_ascii=False))
    for k, v in (raw or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k].update(v)
        else:
            out[k] = v
    return out


def load_settings() -> dict:
    data = {}
    if SETTINGS_FILE.exists():
        try:
            data = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        except Exception:
            data = {}
    s = _merged(data)
    # 兼容旧 .env：没在设置里填 key 时用环境变量
    if not s["online"].get("api_key"):
        env_key = ""
        provider = s["online"].get("provider") or "deepseek"
        if provider == "gemini":
            env_key = os.environ.get("GEMINI_API_KEY", "")
        elif provider == "deepseek":
            env_key = os.environ.get("DEEPSEEK_API_KEY", "")
        if env_key:
            s["online"]["api_key"] = env_key
    return s


def save_settings(payload: dict) -> dict:
    raw: dict = {}
    if SETTINGS_FILE.exists():
        try:
            raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        except Exception:
            raw = {}
    s = _merged(raw)
    engine = str(payload.get("engine") or "").strip()
    if engine in ("online", "local"):
        s["engine"] = engine
    elif not s.get("engine"):
        s["engine"] = "online"
    for section in ("online", "local"):
        incoming = payload.get(section) or {}
        for k in ("provider", "api_key", "base_url", "model", "framework"):
            if k not in incoming or incoming[k] is None:
                continue
            val = str(incoming[k]).strip()
            if not val:
                continue  # 空值不覆盖已有配置（密钥留空表示保留）
            s[section][k] = val
    tr_in = payload.get("translate") or {}
    target = str(tr_in.get("target_lang") or "").strip()
    s.setdefault("translate", {})
    if target in ("zh-CN", "zh-TW"):
        s["translate"]["target_lang"] = target
    style = str(tr_in.get("style") or "").strip()
    if style in ("fansub", "casual", "custom", "literal"):
        s["translate"]["style"] = style
    if "style_custom" in tr_in and tr_in.get("style_custom") is not None:
        s["translate"]["style_custom"] = str(tr_in["style_custom"])[:2000]
    if "character_notes" in tr_in and tr_in.get("character_notes") is not None:
        s["translate"]["character_notes"] = str(tr_in["character_notes"])[:2000]
    if "few_shot" in tr_in and tr_in.get("few_shot") is not None:
        s["translate"]["few_shot"] = str(tr_in["few_shot"])[:6000]
    if isinstance(tr_in.get("enable_polish"), bool):
        s["translate"]["enable_polish"] = tr_in["enable_polish"]
    concurrent = (payload.get("local") or {}).get("concurrent")
    if concurrent is not None:
        try:
            n = int(concurrent)
            s["local"]["concurrent"] = 2 if n >= 2 else 1
        except (TypeError, ValueError):
            pass
    local_in = payload.get("local") or {}
    perf = str(local_in.get("performance") or "").strip()
    if perf in ("eco", "balanced", "turbo"):
        s["local"]["performance"] = perf
    gpu = local_in.get("gpu")
    if isinstance(gpu, bool):
        s["local"]["gpu"] = gpu
    # 翻译并发由性能模式统一决定：turbo 2 路，其余 1 路
    s["local"]["concurrent"] = 2 if s["local"].get("performance") == "turbo" else 1
    SETTINGS_FILE.parent.mkdir(parents=True, exist_ok=True)
    SETTINGS_FILE.write_text(
        json.dumps(s, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    return s


def public_settings() -> dict:
    s = load_settings()
    key = s["online"].get("api_key") or ""
    masked = (key[:6] + "…" + key[-4:]) if len(key) > 12 else ("已保存" if key else "")
    out = json.loads(json.dumps(s, ensure_ascii=False))
    out["online"]["api_key"] = ""
    out["online"]["has_key"] = bool(key)
    out["online"]["key_masked"] = masked
    out["online"]["presets"] = ONLINE_PRESETS
    out["local"]["presets"] = LOCAL_PRESETS
    return out


def _get_json(url: str, timeout: float = 1.8):
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def scan_local() -> list[dict]:
    """探测本机常见推理服务，返回可用的服务与模型列表。"""
    found: list[dict] = []
    for cand in LOCAL_PRESETS:
        base = cand["base_url"].rstrip("/")
        try:
            if cand["framework"] == "ollama":
                data = _get_json(base + "/api/tags")
                models = [
                    m.get("name")
                    for m in (data.get("models") or [])
                    if isinstance(m, dict) and m.get("name")
                ]
            else:
                data = _get_json(base + "/models")
                models = [
                    m.get("id")
                    for m in (data.get("data") or [])
                    if isinstance(m, dict) and m.get("id")
                ]
            if models:
                found.append({**cand, "models": sorted(models)})
        except Exception:
            continue
    return found
