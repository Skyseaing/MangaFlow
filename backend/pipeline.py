"""单页漫画翻译流水线：文本检测（ONNX）→ 英文 OCR（PP-OCRv5 ONNX）→ 翻译 → 叠加层渲染。"""
from __future__ import annotations

import importlib.util
import os
import re
import threading
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from . import settings as st

from .paths import app_root

ort.set_default_logger_severity(3)  # 抑制 onnxruntime 的初始化日志

ROOT = app_root()
MODELS = ROOT / "models"
DET_MODEL = MODELS / "comic-text-detector.onnx"
REC_MODEL = MODELS / "en_PP-OCRv5_rec_mobile.onnx"
REC_YML = MODELS / "en_PP-OCRv5_rec_mobile.yml"

FONT_CN = r"C:\Windows\Fonts\msyh.ttc"
FONT_EN = r"C:\Windows\Fonts\comic.ttf"

_det = None
_rec = None
_chars = None
_session_key: tuple | None = None
_load_lock = threading.Lock()
_ja_ocr = None

JAPANESE_OCR_HINT = (
    "日语 OCR 模型未安装：请运行 pip install manga-ocr 后重试（首次识别会自动下载模型）。"
)


class OcrUnavailable(RuntimeError):
    """指定语种的 OCR 模型不可用。"""


def ocr_status() -> dict:
    """各语种 OCR 就绪状态：en 依赖内置 ONNX 模型，ja 依赖 manga-ocr。"""
    ja_ok = importlib.util.find_spec("manga_ocr") is not None
    return {
        "en": {"ready": REC_MODEL.is_file(), "backend": "onnx", "model": REC_MODEL.name},
        "ja": {"ready": ja_ok, "backend": "manga-ocr", "model": "manga-ocr-base"},
    }


def _providers(gpu: bool) -> list[str]:
    """CUDA → DirectML → CPU：有显卡自动启用，无显卡/关闭加速时回退 CPU。"""
    if not gpu:
        return ["CPUExecutionProvider"]
    try:
        avail = set(ort.get_available_providers())
    except Exception:  # noqa: BLE001
        avail = set()
    for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"):
        if p in avail:
            return [p]
    return ["CPUExecutionProvider"]


def _perf() -> tuple[str, bool]:
    """(性能模式, 显卡加速开关)，读取持久化设置，失败回退 balanced + 开启。"""
    try:
        local = st.load_settings().get("local") or {}
    except Exception:  # noqa: BLE001
        return "balanced", True
    mode = local.get("performance") if local.get("performance") in ("eco", "balanced", "turbo") else "balanced"
    gpu = local.get("gpu") is not False
    return str(mode), bool(gpu)


def _device_of(providers: list[str]) -> str:
    p = providers[0] if providers else "CPUExecutionProvider"
    if p == "CUDAExecutionProvider":
        return "CUDA (GPU)"
    if p == "DmlExecutionProvider":
        return "DirectML (GPU)"
    return "CPU"


def _make_session(model_path: Path, gpu: bool, mode: str) -> ort.InferenceSession:
    opts = ort.SessionOptions()
    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    cpu = os.cpu_count() or 2
    # 页级 2 路并行：每页只分一半 CPU 核，避免两路推理线程总数超过物理核数互相拖慢
    opts.intra_op_num_threads = max(1, cpu // 2)
    return ort.InferenceSession(str(model_path), sess_options=opts, providers=_providers(gpu))


def _load():
    """按当前设置加载/热重载 ONNX 会话；端口不变则复用。"""
    global _det, _rec, _chars, _session_key
    mode, gpu = _perf()
    key = (gpu, mode)
    with _load_lock:
        if _det is None or _rec is None or _session_key != key:
            _det = _make_session(DET_MODEL, gpu, mode)
            _rec = _make_session(REC_MODEL, gpu, mode)
            _session_key = key
            prov = _rec.get_providers()
            print(
                f"[onnx] device={_device_of(prov)} mode={mode} gpu_accel={gpu} providers={prov}",
                flush=True,
            )
        if _chars is None:
            _chars = _parse_chars(REC_YML)
    return _det, _rec, _chars


def _parse_chars(yml: Path) -> list[str]:
    lines = yml.read_text(encoding="utf-8").splitlines()
    start = next(i for i, l in enumerate(lines) if "character_dict:" in l)
    chars = []
    for line in lines[start + 1:]:
        m = re.match(r"^  - (.+)$", line)
        if m:
            v = m.group(1).strip()
            if len(v) >= 2 and v[0] == "'" and v[-1] == "'":
                v = v[1:-1]
            chars.append(v)
        elif chars:
            break
    chars.append(" ")
    return chars


def _letterbox(img: np.ndarray, size: int = 1024) -> tuple[np.ndarray, float]:
    h, w = img.shape[:2]
    scale = size / max(h, w)
    nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
    resized = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR)
    canvas = np.zeros((size, size, 3), np.uint8)
    canvas[:nh, :nw] = resized
    return canvas, scale


def _nms(boxes: np.ndarray, scores: np.ndarray, iou_thr: float = 0.45) -> list[int]:
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = (x2 - x1) * (y2 - y1)
    order = scores.argsort()[::-1]
    keep = []
    while order.size > 0:
        i = int(order[0])
        keep.append(i)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(x1[i], x1[rest])
        yy1 = np.maximum(y1[i], y1[rest])
        xx2 = np.minimum(x2[i], x2[rest])
        yy2 = np.minimum(y2[i], y2[rest])
        inter = np.clip(xx2 - xx1, 0, None) * np.clip(yy2 - yy1, 0, None)
        iou = inter / (areas[i] + areas[rest] - inter + 1e-6)
        order = rest[np.where(iou <= iou_thr)[0]]
    return keep


def detect(img_bgr: np.ndarray, conf_thr: float = 0.30) -> list[dict]:
    """返回原图坐标系下的文本框列表 [{bbox:[x1,y1,x2,y2], score}]。"""
    det, _, _ = _load()
    h, w = img_bgr.shape[:2]
    canvas, scale = _letterbox(img_bgr)
    x = canvas[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255.0
    blk, _seg, _det = det.run(None, {"images": x})
    blk = blk[0]  # (64512, 7)，坐标/宽高已是 1024 画布上的绝对像素
    obj = blk[:, 4]
    cls_score = blk[:, 5:].max(axis=1)
    score = obj * cls_score
    mask = score > conf_thr
    cand = blk[mask]
    scores = score[mask]
    keep_min = (cand[:, 2] > 6) & (cand[:, 3] > 6)
    cand, scores = cand[keep_min], scores[keep_min]
    x1 = (cand[:, 0] - cand[:, 2] / 2) / scale
    y1 = (cand[:, 1] - cand[:, 3] / 2) / scale
    x2 = (cand[:, 0] + cand[:, 2] / 2) / scale
    y2 = (cand[:, 1] + cand[:, 3] / 2) / scale
    boxes = np.stack([x1, y1, x2, y2], axis=1)
    boxes[:, [0, 2]] = boxes[:, [0, 2]].clip(0, w)
    boxes[:, [1, 3]] = boxes[:, [1, 3]].clip(0, h)
    keep = _nms(boxes, scores, 0.45)
    out = []
    for i in keep:
        b = boxes[i]
        if b[2] - b[0] < 6 or b[3] - b[1] < 6:
            continue
        out.append({"bbox": [float(b[0]), float(b[1]), float(b[2]), float(b[3])], "score": float(scores[i])})
    out.sort(key=lambda d: (d["bbox"][1], d["bbox"][0]))
    return out


def _ctc_decode(logits: np.ndarray, chars: list[str], valid_steps: int | None = None) -> str:
    idx = logits.argmax(axis=-1)  # (T,)
    if valid_steps is not None:
        idx = idx[: max(1, min(valid_steps, idx.shape[0]))]
    res = []
    prev = -1
    for t in idx:
        t = int(t)
        if t != 0 and t != prev and 1 <= t <= len(chars):
            res.append(chars[t - 1])
        prev = t
    return "".join(res)


def _fix_ocr_text(s: str) -> str:
    s = s.replace("''", "'").replace("’", "'").replace("‘", "'").replace("`", "'")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def _proj_segments(active: np.ndarray, min_h: int = 4) -> list[tuple[int, int]]:
    segs, start = [], None
    for y, a in enumerate(active):
        if a and start is None:
            start = y
        elif not a and start is not None:
            if y - start >= min_h:
                segs.append((start, y))
            start = None
    if start is not None and len(active) - start >= min_h:
        segs.append((start, len(active)))
    return segs


def _pad_segments(segs: list[tuple[int, int]], total_h: int, pad: int = 3) -> list[tuple[int, int]]:
    if not segs:
        return []
    out = []
    for i, (y0, y1) in enumerate(segs):
        lo = 0 if i == 0 else (segs[i - 1][1] + y0) // 2
        hi = total_h if i == len(segs) - 1 else (y1 + segs[i + 1][0]) // 2
        out.append((max(lo, y0 - pad), min(hi, y1 + pad)))
    return out


def _split_by_valleys(sub: np.ndarray, y0: int, min_gap: int) -> list[tuple[int, int]]:
    sh = sub.shape[0]
    gx = cv2.Sobel(sub, cv2.CV_32F, 1, 0, ksize=3)
    energy = np.abs(gx).mean(axis=1)
    smooth = np.convolve(energy, np.ones(3, np.float32) / 3, mode="same")
    mean_v = float(smooth.mean())
    cuts = [0]
    for y in range(4, sh - 4):
        if smooth[y] < mean_v * 0.88 and smooth[y] <= smooth[y - 1] and smooth[y] <= smooth[y + 1]:
            if y - cuts[-1] >= min_gap:
                cuts.append(y)
    cuts.append(sh)
    if len(cuts) >= 3:
        out = [(y0 + cuts[i], y0 + cuts[i + 1]) for i in range(len(cuts) - 1) if cuts[i + 1] - cuts[i] >= 8]
        if len(out) >= 2:
            return out
    return [(y0, y0 + sh)]


def _split_tall_segment(crop: np.ndarray, gray: np.ndarray, y0: int, y1: int) -> list[tuple[int, int]]:
    """对彩色背景/粗描边导致粘连的超高段，按纯白字芯/纯黑字芯或投影波谷二次切行。"""
    sub_bgr = crop[y0:y1, :]
    sub = gray[y0:y1, :]
    sh, sw = sub.shape[:2]
    thr = max(2, int(sw * 0.03))
    min_gap = max(14, int(sw * 0.10))
    tall_thr = max(42, int(sw * 0.38))

    # 彩色漫画里的白字描边：高亮且低饱和度（过滤掉彩色皮肤/背景高光）
    chroma = sub_bgr.max(axis=2).astype(np.int16) - sub_bgr.min(axis=2).astype(np.int16)
    pure_white = (sub >= 235) & (chroma <= 25)
    white_text = (sub >= 205) & (chroma <= 45)
    black_text = (sub <= 65) & (chroma <= 45)

    best: list[tuple[int, int]] = []
    for mask in (pure_white, white_text, black_text, sub >= 185, sub <= 70):
        proj = mask.sum(axis=1)
        segs = _proj_segments(proj > thr, min_h=8)
        if len(segs) > len(best):
            best = segs
    if len(best) >= 2:
        padded = _pad_segments(best, sh, pad=3)
        out: list[tuple[int, int]] = []
        for a, b in padded:
            if b - a >= tall_thr:
                out.extend(_split_by_valleys(sub[a:b, :], y0 + a, min_gap))
            else:
                out.append((y0 + a, y0 + b))
        return out

    return _split_by_valleys(sub, y0, min_gap)


def _split_text_lines(crop: np.ndarray) -> list[tuple[int, int]]:
    """按水平投影把多行文字切成行段；遇到彩色背景/描边粘连的超高段自动二次切行。"""
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    if binary.mean() > 127:  # 黑底白字 → 反成白底黑字
        binary = 255 - binary
    proj = (binary > 0).sum(axis=1)
    segs = _proj_segments(proj > 2, min_h=4)
    if not segs:
        segs = [(0, h)]

    # 检查是否存在多行粘连的超高段，逐一拆开
    refined: list[tuple[int, int]] = []
    tall_thr = max(42, int(w * 0.38))
    for y0, y1 in segs:
        if y1 - y0 >= tall_thr:
            refined.extend(_split_tall_segment(crop, gray, y0, y1))
        else:
            refined.append((y0, y1))
    return refined


def _ocr_lines_batch(lines: list[np.ndarray], rec, chars: list[str], batch_size: int = 8) -> list[str]:
    """把一页的多个文字行按宽度分桶、桶内等高缩放并右侧补齐，一次推理一批。

    分桶避免把短行强行补到最长行宽度，CPU 上能明显减少无效计算；
    桶内只有 1 行时直接单条推理，不引入 padding。
    """
    if not lines:
        return []
    texts = [""] * len(lines)
    buckets: dict[int, list[tuple[int, np.ndarray]]] = {}
    for idx, line in enumerate(lines):
        h, w = line.shape[:2]
        tw = max(32, min(3200, int(round(48 * w / h / 32) * 32)))
        img = cv2.resize(line, (tw, 48), interpolation=cv2.INTER_LINEAR)
        key = ((img.shape[1] + 63) // 64) * 64
        buckets.setdefault(key, []).append((idx, img, tw))
    for items in buckets.values():
        for start in range(0, len(items), batch_size):
            chunk = items[start : start + batch_size]
            if len(chunk) == 1:
                idx, img, _tw = chunk[0]
                texts[idx] = _rec_single(img, rec, chars)
                continue
            bw = max(p.shape[1] for _, p, _ in chunk)
            arr = np.zeros((len(chunk), 3, 48, bw), np.float32)
            for i, (_, p, _tw) in enumerate(chunk):
                x = p[:, :, ::-1].astype(np.float32) / 255.0
                x = (x - 0.5) / 0.5
                t = x.transpose(2, 0, 1)
                arr[i, :, :, : t.shape[2]] = t
            logits = rec.run(None, {"x": arr})[0]
            for i, (idx, _p, tw) in enumerate(chunk):
                texts[idx] = _ctc_decode(logits[i], chars, valid_steps=-(-tw // 4))
    return texts


def _rec_single(img: np.ndarray, rec, chars: list[str]) -> str:
    x = img[:, :, ::-1].astype(np.float32) / 255.0
    x = (x - 0.5) / 0.5
    x = x.transpose(2, 0, 1)[None]
    return _ctc_decode(rec.run(None, {"x": x})[0][0], chars)


def recognize(
    img_bgr: np.ndarray, boxes: list[dict], on_progress=None, source_lang: str = "en"
) -> list[dict]:
    """整页批量 OCR：en 走 PP-OCRv5 批量推理；ja 走 manga-ocr（懒加载、竖排友好）。"""
    if source_lang == "ja":
        return _recognize_ja(img_bgr, boxes, on_progress)
    _, rec, chars = _load()
    total = len(boxes)
    if not total:
        return []
    line_jobs: list[tuple[int, np.ndarray]] = []
    for bi, b in enumerate(boxes):
        x1, y1, x2, y2 = [int(v) for v in b["bbox"]]
        x1, y1 = max(0, x1), max(0, y1)
        crop = img_bgr[y1:max(0, y2), x1:max(0, x2)]
        if crop.size == 0:
            continue
        segs = _split_text_lines(crop)
        if not segs:
            segs = [(0, crop.shape[0])]
        for (ly0, ly1) in segs:
            line = crop[ly0:ly1, :]
            if line.shape[0] < 4 or line.shape[1] < 4:
                continue
            line_jobs.append((bi, line))
    texts = _ocr_lines_batch([line for _, line in line_jobs], rec, chars)
    parts: list[list[str]] = [[] for _ in range(total)]
    for (bi, _line), t in zip(line_jobs, texts):
        t = _fix_ocr_text(t)
        if t:
            parts[bi].append(t)
    out = [{**b, "text": " ".join(parts[i])} for i, b in enumerate(boxes)]
    if on_progress:
        on_progress(total, total)
    return out


def _manga_ocr():
    """懒加载 manga-ocr（仅日语漫画时初始化，未安装则给出友好提示）。"""
    global _ja_ocr
    with _load_lock:
        if _ja_ocr is None:
            if importlib.util.find_spec("manga_ocr") is None:
                raise OcrUnavailable(JAPANESE_OCR_HINT)
            from manga_ocr import MangaOcr  # noqa: PLC0415

            _ja_ocr = MangaOcr()
    return _ja_ocr


def _order_ja_boxes(boxes: list[dict]) -> list[dict]:
    """日语漫画阅读顺序：先右列后左列，同列从上到下。"""
    if len(boxes) <= 1:
        return list(boxes)
    heights = [max(1, b["bbox"][3] - b["bbox"][1]) for b in boxes]
    col_tol = max(16, int(sum(heights) / len(heights) * 0.7))
    ordered = sorted(boxes, key=lambda b: (-b["bbox"][2], b["bbox"][1]))
    cols: list[list[dict]] = []
    cur: list[dict] = []
    cur_x2: float | None = None
    for b in ordered:
        x2 = float(b["bbox"][2])
        if cur_x2 is None or abs(x2 - cur_x2) <= col_tol:
            cur.append(b)
            cur_x2 = x2 if cur_x2 is None else min(cur_x2, x2)
        else:
            cols.append(sorted(cur, key=lambda c: c["bbox"][1]))
            cur = [b]
            cur_x2 = x2
    if cur:
        cols.append(sorted(cur, key=lambda c: c["bbox"][1]))
    return [b for col in cols for b in col]


def _recognize_ja(img_bgr: np.ndarray, boxes: list[dict], on_progress=None) -> list[dict]:
    """日语漫画 OCR：逐框识别；竖排文本框（高 > 宽*1.3）整块喂给 manga-ocr。"""
    from PIL import Image  # noqa: PLC0415

    ocr = _manga_ocr()
    total = len(boxes)
    ordered = _order_ja_boxes(boxes)
    out: list[dict] = []
    for i, b in enumerate(ordered):
        x1, y1, x2, y2 = [int(v) for v in b["bbox"]]
        x1, y1 = max(0, x1), max(0, y1)
        crop = img_bgr[y1:max(0, y2), x1:max(0, x2)]
        txt = ""
        if crop.size:
            pil = Image.fromarray(cv2.cvtColor(crop, cv2.COLOR_BGR2RGB))
            try:
                txt = (ocr(pil) or "").strip()
            except Exception:  # noqa: BLE001
                txt = ""
        out.append({**b, "text": txt})
        if on_progress and total:
            on_progress(i + 1, total)
    return out


def translate_texts(
    texts: list[str], glossary: dict[str, str] | None = None, source_lang: str = "en"
) -> list[str]:
    """翻译层：DeepSeek → Gemini → 占位（见 backend/translate.py）。"""
    from .translate import translate_texts as _translate
    return _translate(texts, glossary=glossary, source_lang=source_lang)


def render_overlay(img_bgr: np.ndarray, items: list[dict]) -> np.ndarray:
    """在气泡位置叠加半透明白底 + 中文译文（阅读层）。"""
    from PIL import Image, ImageDraw, ImageFont

    pil = Image.fromarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)).convert("RGBA")
    layer = Image.new("RGBA", pil.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    font_path = FONT_CN if Path(FONT_CN).exists() else FONT_EN
    for it in items:
        if not it.get("translation"):
            continue
        x1, y1, x2, y2 = [int(v) for v in it["bbox"]]
        draw.rectangle([x1, y1, x2, y2], fill=(255, 255, 255, 210), outline=(220, 60, 60, 255), width=2)
        size = max(12, min(28, int((y2 - y1) * 0.42)))
        font = ImageFont.truetype(font_path, size)
        txt = it["translation"]
        # 手动换行
        max_w = max(10, x2 - x1 - 8)
        lines, cur = [], ""
        for ch in txt:
            if draw.textlength(cur + ch, font=font) > max_w and cur:
                lines.append(cur)
                cur = ch
            else:
                cur += ch
        if cur:
            lines.append(cur)
        total_h = len(lines) * (size + 3)
        ty = y1 + max(2, (y2 - y1 - total_h) // 2)
        for ln in lines:
            draw.text((x1 + 4, ty), ln, font=font, fill=(20, 20, 20, 255))
            ty += size + 3
    out = Image.alpha_composite(pil, layer).convert("RGB")
    return cv2.cvtColor(np.array(out), cv2.COLOR_RGB2BGR)


def process_page(img_bgr: np.ndarray, with_translation: bool = True) -> tuple[np.ndarray, list[dict]]:
    boxes = detect(img_bgr)
    items = recognize(img_bgr, boxes)
    if with_translation:
        texts = [it["text"] for it in items]
        trans = translate_texts(texts)
        for it, t in zip(items, trans):
            it["translation"] = t
    return render_overlay(img_bgr, items), items


def read_image(path) -> np.ndarray:
    """支持中文路径的读图。"""
    data = np.fromfile(str(path), dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR)


def write_image(path, img: np.ndarray) -> None:
    """支持中文路径的写图。"""
    ext = Path(path).suffix or ".png"
    ok, buf = cv2.imencode(ext, img)
    if not ok:
        raise RuntimeError(f"无法编码图片: {path}")
    buf.tofile(str(path))
