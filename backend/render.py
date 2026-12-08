"""M4 嵌字：把中文译文排版进原文字框；拟声词保留原图，只加小号旁注。

支持「译文字体样式」：字体文件、自动适配+缩放倍率、固定字号、常规/加粗。
所有参数缺省时保持原有行为（微软雅黑、自动字号、常规）。
"""
from __future__ import annotations

import functools
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageStat

FONT_CN = r"C:\Windows\Fonts\msyh.ttc"
FONT_CN_ALT = r"C:\Windows\Fonts\simhei.ttf"

# 后端兜底字体链：按顺序取第一个存在的
FONT_CANDIDATES = [
    FONT_CN,
    FONT_CN_ALT,
    r"C:\Windows\Fonts\simsun.ttc",
    r"C:\Windows\Fonts\simkai.ttf",
]

# 同一字体的粗体文件（Windows 常见中文字体）；没有独立粗体的走描边。
# 注意：simsunb.ttf 是「宋体-扩展B」，只有生僻字，不能当常规粗宋体用，
# 所以宋体/楷体/黑体加粗统一走同色描边加粗。
BOLD_MAP = {
    "msyh.ttc": "msyhbd.ttc",
}

MIN_FONT = 8
MAX_FONT = 48
LINE_RATIO = 1.28
# 避头标点：换行时不能出现在行首，只能跟上一行
_CJK_PUNCT = "，。！？；：、）】》」』…—～!?,.;:)]}"


@functools.lru_cache(maxsize=64)
def _load_font(path: str, size: int):
    """字体对象缓存：同字体同字号只从磁盘加载一次（改样式重排时省掉重复 I/O）。"""
    return ImageFont.truetype(path, size)


def default_font_path() -> str:
    for p in FONT_CANDIDATES:
        if Path(p).is_file():
            return p
    return FONT_CANDIDATES[0]


def bold_font_path(path: str) -> str | None:
    """同系列粗体文件；没有独立粗体时返回 None（改用描边加粗）。"""
    name = Path(path).name.lower()
    target = BOLD_MAP.get(name)
    if not target or target == name:
        return None
    p = Path(path).with_name(target)
    return str(p) if p.is_file() else None


def available_fonts(project_fonts: Path | None = None) -> list[dict]:
    """项目 fonts/ 目录 + Windows 常见中文字体，返回 [{id, name, path, source}]。"""
    out: list[dict] = []
    if project_fonts and project_fonts.is_dir():
        for p in sorted(project_fonts.iterdir()):
            if p.suffix.lower() in {".ttf", ".ttc", ".otf"}:
                out.append(
                    {
                        "id": f"project:{p.name}",
                        "name": p.stem,
                        "path": str(p),
                        "source": "project",
                    }
                )
    system = [
        ("msyh", "微软雅黑", r"C:\Windows\Fonts\msyh.ttc"),
        ("msyhbd", "微软雅黑 粗体", r"C:\Windows\Fonts\msyhbd.ttc"),
        ("simhei", "黑体", r"C:\Windows\Fonts\simhei.ttf"),
        ("simsun", "宋体", r"C:\Windows\Fonts\simsun.ttc"),
        ("simkai", "楷体", r"C:\Windows\Fonts\simkai.ttf"),
        ("simfang", "仿宋", r"C:\Windows\Fonts\simfang.ttf"),
    ]
    for fid, name, path in system:
        if Path(path).is_file():
            out.append({"id": fid, "name": name, "path": path, "source": "system"})
    return out


_DIALOGUE_WORDS = {
    "I", "YOU", "WE", "HE", "SHE", "IT", "ME", "MY", "YOUR", "HIS", "HER",
    "ARE", "IS", "AM", "WAS", "WERE", "DO", "DON'T", "DONT", "DID", "CAN",
    "GO", "STOP", "WAIT", "NO", "YES", "YEAH", "WHAT", "WHY", "HOW", "WHO",
    "FUCK", "SHIT", "DAMN", "COME", "CUM", "SURE", "PLEASE", "HELP", "MORE",
    "HARDER", "FASTER", "DEEPER", "OK", "OKAY", "HEY", "HOLD", "LET", "JUST",
}


def classify_item(item: dict) -> str:
    """粗分类：仅单个拟声词或重复拟声词（如 AHH / TAP TAP）→ sfx，其余全大写短句按对白处理。"""
    t = (item.get("text") or "").strip()
    if not t or "?" in t or "？" in t:
        return "dialogue"
    letters = [c for c in t if c.isalpha()]
    if not letters or not all(c.isupper() for c in letters):
        return "dialogue"
    words = [w.strip("!'\".,…-~♥()[]") for w in t.split() if w.strip("!'\".,…-~♥()[]")]
    if not words:
        return "dialogue"
    # 含常见英文对白词的一律当对白（如 WE GO! / FUCK JUST DO IT!! / NO!）
    if any(w in _DIALOGUE_WORDS for w in words):
        return "dialogue"
    # 超过 1 个词且不是相同拟声词重复（如 HA HA / TAP TAP），视为正常对白
    if len(words) >= 2 and len(set(words)) > 1:
        return "dialogue"
    if len(t) <= 12:
        return "sfx"
    return "dialogue"


def normalize_style(style: dict | None) -> dict:
    """把前端传来的样式参数收敛到安全值，缺省即默认样式。"""
    s = style or {}
    mode = str(s.get("font_size_mode") or "auto").lower()
    if mode not in ("auto", "fixed"):
        mode = "auto"
    try:
        scale = float(s.get("font_scale") or 1.0)
    except (TypeError, ValueError):
        scale = 1.0
    scale = max(0.5, min(2.0, scale))
    try:
        size = int(s.get("font_size") or 0)
    except (TypeError, ValueError):
        size = 0
    size = max(0, min(96, size))
    weight = "bold" if str(s.get("font_weight") or "normal").lower() == "bold" else "normal"
    path = str(s.get("font_path") or "").strip()
    if not path or not Path(path).is_file():
        path = ""
    return {"mode": mode, "scale": scale, "size": size, "weight": weight, "path": path}


def _split_lines(txt: str) -> list[str]:
    """把中文/英文混排文本粗切成"视觉行"。"""
    parts = txt.replace("\r", "").split("\n")
    return [p.strip() for p in parts if p.strip()]


def _wrap(draw: ImageDraw.ImageDraw, txt: str, font: ImageFont.FreeTypeFont, max_w: float) -> list[str]:
    """按宽度换行：英文按词、中文按字。"""
    lines: list[str] = []
    for seg in _split_lines(txt):
        cur = ""
        # 英文按词切，中文按字切
        tokens: list[str] = []
        word = ""
        for ch in seg:
            if ch.isascii() and (ch.isalnum() or ch in "'-"):
                word += ch
            else:
                if word:
                    tokens.append(word)
                    word = ""
                tokens.append(ch)
        if word:
            tokens.append(word)
        for tok in tokens:
            cand = cur + tok
            if cur and draw.textlength(cand, font=font) > max_w:
                if len(tok) == 1 and tok in _CJK_PUNCT:
                    cur = cand  # 标点避头：贴着上一行，不单独成行
                else:
                    lines.append(cur.rstrip())
                    cur = tok
            else:
                cur = cand
        if cur.strip():
            lines.append(cur.rstrip())
    return lines or [txt]


def _wrap_ok(draw, font, lines: list[str], max_w: float, max_h: float, size: int) -> bool:
    line_h = int(size * LINE_RATIO)
    total_h = line_h * len(lines)
    widest = max((draw.textlength(l, font=font) for l in lines), default=0)
    return total_h <= max_h and widest <= max_w


def _fit_text(draw, txt: str, max_w: float, max_h: float, style: dict):
    """按样式找字号并换行。

    返回 (font, lines, line_h, stroke_width)：
    - auto 模式：先找能容纳的最大字号，再乘缩放倍率；放大超框时回退到能放下的字号。
    - fixed 模式：以固定字号为目标，超框时逐级缩小。
    加粗时若有同系列粗体文件则直接换字体文件，否则返回描边宽度（同色描边）。
    """
    base = style["path"] or default_font_path()
    bold_path = bold_font_path(base) if style["weight"] == "bold" else None
    font_path = bold_path or base
    need_stroke = style["weight"] == "bold" and bold_path is None

    def make(size: int):
        font = _load_font(font_path, size)
        lines = _wrap(draw, txt, font, max_w)
        return font, lines, int(size * LINE_RATIO)

    if style["mode"] == "fixed" and style["size"]:
        start = max(MIN_FONT, min(MAX_FONT, style["size"]))
        for size in range(start, MIN_FONT - 1, -1):
            font, lines, line_h = make(size)
            if _wrap_ok(draw, font, lines, max_w, max_h, size):
                sw = max(1, int(size * 0.04)) if need_stroke else 0
                return font, lines, line_h, sw
        font, lines, line_h = make(MIN_FONT)
        return font, lines, line_h, (max(1, int(MIN_FONT * 0.04)) if need_stroke else 0)

    # auto：先求自动适配字号
    fit = MIN_FONT
    for size in range(MAX_FONT, MIN_FONT - 1, -1):
        font, lines, line_h = make(size)
        if _wrap_ok(draw, font, lines, max_w, max_h, size):
            fit = size
            break

    target = int(round(fit * style["scale"]))
    target = max(MIN_FONT, min(MAX_FONT, target))
    if target > fit:
        # 放大后超框：从目标字号往下找第一个放得下的
        for size in range(target, fit - 1, -1):
            font, lines, line_h = make(size)
            if _wrap_ok(draw, font, lines, max_w, max_h, size):
                sw = max(1, int(size * 0.04)) if need_stroke else 0
                return font, lines, line_h, sw
        target = fit

    size = max(MIN_FONT, min(MAX_FONT, target))
    font, lines, line_h = make(size)
    sw = max(1, int(size * 0.04)) if need_stroke else 0
    return font, lines, line_h, sw


def _valid_translation(trans: str) -> bool:
    """译文像不像中文：汉字占比低说明是乱码/占位，不排版也不擦字。"""
    body = trans.replace(" ", "")
    if not body:
        return False
    cjk = sum(1 for c in body if "\u4e00" <= c <= "\u9fff")
    return cjk / len(body) >= 0.3


def _auto_color(pil: Image.Image, bbox: list[float]) -> str:
    """按擦字后底图在 bbox 内的平均亮度决定字色：深底白字、浅底黑字。

    取中间 80% 区域采样，避开气泡描边；与前端编辑态同一规则，保证预览 / 编辑 / 导出一致。
    """
    x1, y1, x2, y2 = [int(round(v)) for v in bbox]
    x1, y1 = max(0, x1), max(0, y1)
    x2, y2 = min(pil.width, x2), min(pil.height, y2)
    if x2 - x1 < 4 or y2 - y1 < 4:
        return "#111111"
    px, py = int((x2 - x1) * 0.1), int((y2 - y1) * 0.1)
    box = (x1 + px, y1 + py, x2 - px, y2 - py)
    mean = ImageStat.Stat(pil.crop(box).convert("L")).mean[0]
    return "#FFFFFF" if mean < 128 else "#111111"


def _hex_rgb(color: str) -> tuple[int, int, int]:
    return (int(color[1:3], 16), int(color[3:5], 16), int(color[5:7], 16))


def render_translated(img_bgr: np.ndarray, items: list[dict], style: dict | None = None) -> np.ndarray:
    """在擦干净的背景上排中文。对白/旁白用黑字居中；拟声词加小旁注。

    style 支持：
      font_path / font_size_mode(auto|fixed) / font_scale / font_size / font_weight
    """
    st = normalize_style(style)
    pil = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)).convert("RGB")
    draw = ImageDraw.Draw(pil)
    h_img, w_img = pil.height, pil.width

    for it in items:
        trans = (it.get("translation") or "").strip()
        if not trans or not _valid_translation(trans):
            continue
        x1, y1, x2, y2 = [int(round(v)) for v in it["bbox"]]
        x1, y1 = max(0, x1), max(0, y1)
        x2, y2 = min(w_img, x2), min(h_img, y2)
        if x2 - x1 < 6 or y2 - y1 < 6:
            continue
        kind = it.get("kind") or classify_item(it)

        if kind == "sfx":
            # 拟声词：保留原图，在框右下角加小号旁注
            size = int((y2 - y1) * 0.35 * st["scale"])
            size = max(10, min(26, size))
            base = st["path"] or default_font_path()
            bold_path = bold_font_path(base) if st["weight"] == "bold" else None
            font = _load_font(bold_path or base, size)
            stroke = max(1, int(size * 0.04)) if (st["weight"] == "bold" and not bold_path) else 0
            label = f"（{trans}）"
            tw = draw.textlength(label, font=font)
            tx = x1 + max(0, (x2 - x1 - tw) // 2)
            ty = min(h_img - size - 2, y2 + 2)
            # 半透明底衬，避免压字
            draw.rectangle(
                [tx - 3, ty - 2, tx + tw + 3, ty + size + 3],
                fill=(255, 255, 255),
                outline=(200, 60, 60),
            )
            draw.text((tx, ty), label, font=font, fill=(180, 30, 30), stroke_width=stroke, stroke_fill=(180, 30, 30))
            continue

        # 对白 / 旁白：文字框内居中排版
        pad_x = max(4, int((x2 - x1) * 0.06))
        pad_y = max(4, int((y2 - y1) * 0.08))
        max_w = max(10, (x2 - x1) - 2 * pad_x)
        max_h = max(10, (y2 - y1) - 2 * pad_y)
        custom = (it.get("color") or "").strip()
        if not (len(custom) == 7 and custom.startswith("#")):
            custom = ""
        auto = _auto_color(pil, [x1, y1, x2, y2])
        it["auto_color"] = auto
        text_color = custom or auto
        fill = _hex_rgb(text_color)
        font, lines, line_h, stroke = _fit_text(draw, trans, max_w, max_h, st)
        if text_color.upper() == "#FFFFFF":
            stroke_w = max(stroke, 1)
            stroke_fill = (30, 30, 30, 120)
        else:
            stroke_w = max(stroke, 2)
            stroke_fill = (255, 255, 255, 235)
        total_h = line_h * len(lines)
        ty = y1 + (y2 - y1 - total_h) // 2
        for line in lines:
            tw = draw.textlength(line, font=font)
            tx = x1 + (x2 - x1 - tw) / 2
            draw.text(
                (tx, ty),
                line,
                font=font,
                fill=fill,
                stroke_width=stroke_w,
                stroke_fill=stroke_fill,
            )
            ty += line_h

    return cv2.cvtColor(np.array(pil), cv2.COLOR_RGB2BGR)


def item_blocks(items: list[dict], style: dict | None = None) -> list[dict]:
    """给前端人工干预编辑用的结构化文字块。

    返回 [{id, bbox, original_text, translated_text, font_size, kind}]；
    font_size 是当前样式下自动排版的参考字号（前端可再微调）。
    """
    st = normalize_style(style)
    probe = ImageDraw.Draw(Image.new("RGB", (8, 8)))
    blocks: list[dict] = []
    for idx, it in enumerate(items):
        x1, y1, x2, y2 = [int(round(v)) for v in it["bbox"]]
        trans = (it.get("translation") or "").strip()
        kind = it.get("kind") or classify_item(it)
        font_size = 0
        if trans and _valid_translation(trans):
            if kind == "sfx":
                font_size = max(10, min(26, int((y2 - y1) * 0.35 * st["scale"])))
            else:
                pad_x = max(4, int((x2 - x1) * 0.06))
                pad_y = max(4, int((y2 - y1) * 0.08))
                try:
                    font, _, _, _ = _fit_text(
                        probe, trans, max(10, (x2 - x1) - 2 * pad_x), max(10, (y2 - y1) - 2 * pad_y), st
                    )
                    font_size = int(getattr(font, "size", 0))
                except Exception:
                    font_size = 0
        blocks.append(
            {
                "id": it.get("item_id") or f"b{idx}",
                "bbox": [x1, y1, x2, y2],
                "original_text": it.get("text") or "",
                "translated_text": trans,
                "font_size": font_size,
                "kind": kind,
            }
        )
    return blocks
