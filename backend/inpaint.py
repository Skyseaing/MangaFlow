"""M4 擦字：白/纯色气泡走掩膜回填，彩色背景交给 LaMa 修复。

逐条文字框处理：
1. 外扩一圈取环带，判断是否纯色气泡（高亮像素占比高、颜色方差小）。
2. 文字框内用「与背景色差异大」的像素得到笔画掩膜；闭运算填笔画空洞，
   椭圆核膨胀盖住抗锯齿边、JPG 噪点和底部小标点。
3. 纯色气泡：掩膜与气泡内部浅色连通域取交集（避免压到黑框线），
   直接用采样背景色填充——不走 inpaint，避免白气泡被涂抹成灰印。
4. 彩色背景：把掩膜并进整图 mask，最后统一 LaMa 修复。
"""
from __future__ import annotations

import os
import re
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

from .render import _valid_translation

from .paths import app_root

ort.set_default_logger_severity(3)

ROOT = app_root()
MODELS = ROOT / "models"
LAMA_MODEL = MODELS / "lama-large.onnx"

_lama = None
_lama_key: tuple | None = None


def _load_lama():
    global _lama, _lama_key
    from . import settings as st

    try:
        local = st.load_settings().get("local") or {}
    except Exception:  # noqa: BLE001
        local = {}
    mode = local.get("performance") if local.get("performance") in ("eco", "balanced", "turbo") else "balanced"
    gpu = local.get("gpu") is not False
    key = (gpu, mode)
    if _lama is not None and _lama_key == key:
        return _lama
    if not LAMA_MODEL.exists():
        return None
    try:
        avail = set(ort.get_available_providers())
    except Exception:  # noqa: BLE001
        avail = set()
    providers = ["CPUExecutionProvider"]
    if gpu:
        for p in ("CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"):
            if p in avail:
                providers = [p]
                break
    try:
        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        if providers == ["CPUExecutionProvider"] and mode == "eco":
            opts.intra_op_num_threads = max(1, (os.cpu_count() or 2) // 2)
        _lama = ort.InferenceSession(str(LAMA_MODEL), sess_options=opts, providers=providers)
        _lama_key = key
    except Exception:  # noqa: BLE001
        _lama = ort.InferenceSession(str(LAMA_MODEL), providers=["CPUExecutionProvider"])
        _lama_key = key
    return _lama


def _ring_stats(img: np.ndarray, x1: int, y1: int, x2: int, y2: int, pad: int = 8):
    """取文字框外扩 pad 的环带像素，返回其中位数颜色与标准差。"""
    h, w = img.shape[:2]
    ry1, ry2 = max(0, y1 - pad), min(h, y2 + pad)
    rx1, rx2 = max(0, x1 - pad), min(w, x2 + pad)
    ring = img[ry1:ry2, rx1:rx2]
    if ring.size == 0:
        return None, 255.0
    inner = np.zeros(ring.shape[:2], bool)
    iy1, iy2 = max(0, y1 - ry1), min(ring.shape[0], y2 - ry1)
    ix1, ix2 = max(0, x1 - rx1), min(ring.shape[1], x2 - rx1)
    if iy2 > iy1 and ix2 > ix1:
        inner[iy1:iy2, ix1:ix2] = True
    px = ring[~inner]
    if px.size == 0:
        return None, 255.0
    return np.median(px, axis=0), float(px.std(axis=0).mean())


def _bubble_mode(roi: np.ndarray, text_mask: np.ndarray) -> tuple[bool, np.ndarray | None]:
    """判断文字背后的底色，返回 (是否纯色底, 回填色)。

    纯色底 = 文字框内浅色像素占 45% 以上、且这些浅色像素够亮且颜色均匀；
    或文字笔画紧邻一圈像素满足同样条件（应对文字框把白气泡切得很窄的情况）。
    回填色取「浅色像素的中位色」，白气泡就是白，不会把周围发色涂进来。
    """
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    light = gray >= 215
    if float(light.mean()) >= 0.45:
        px = roi[light]
        if px.size and float(np.median(px, axis=0).mean()) >= 205 and float(px.std(axis=0).mean()) <= 22:
            return True, np.median(px, axis=0).astype(np.uint8)
    if text_mask.sum() >= 4:
        near = cv2.dilate(text_mask.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))) > 0
        ring = near & ~text_mask
        if ring.sum() >= 8:
            rp = roi[ring]
            ring_light = gray[ring] >= 215
            if float(ring_light.mean()) >= 0.5:
                px = rp[ring_light]
                if float(np.median(px, axis=0).mean()) >= 205 and float(px.std(axis=0).mean()) <= 22:
                    return True, np.median(px, axis=0).astype(np.uint8)
    return False, None


def _inner_light_mask(roi: np.ndarray, bg_color: np.ndarray) -> np.ndarray:
    """气泡内部浅色连通域：从 ROI 中心取连通域，兜底整块 ROI。"""
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    light = (gray > 225).astype(np.uint8)
    if light.sum() == 0:
        return np.ones(light.shape, bool)
    n, labels, stats, _ = cv2.connectedComponentsWithStats(light, connectivity=8)
    if n <= 1:
        return light.astype(bool)
    h, w = light.shape
    cx, cy = w // 2, h // 2
    lab = labels[min(h - 1, cy), min(w - 1, cx)]
    if lab == 0:  # 中心不是浅色：取面积最大的一块
        areas = stats[1:, cv2.CC_STAT_AREA]
        lab = 1 + int(areas.argmax())
    return labels == lab


def _text_mask(roi: np.ndarray, bg_color: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """文字笔画掩膜：与背景色差异大的暗像素 → 闭运算 → 椭圆膨胀。

    返回 (膨胀后的掩膜, 未膨胀的笔画核心)，核心用来在纯色气泡里兜住文字本体。
    """
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY)
    diff = np.abs(roi.astype(np.int16) - bg_color.astype(np.int16)).mean(axis=2)
    dark = ((gray < 210) & (diff > 36)).astype(np.uint8)
    kh = max(3, (roi.shape[1] // 80) * 2 + 3)
    kw = max(3, (roi.shape[0] // 80) * 2 + 3)
    kernel_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kh | 1, kw | 1))
    closed = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, kernel_close, iterations=2)
    kernel_dilate = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    return cv2.dilate(closed, kernel_dilate, iterations=1) > 0, dark > 0


def _mask_rois(mask: np.ndarray, pad: int = 64) -> list[tuple[int, int, int, int]]:
    """把待修复 mask 拆成局部 ROI：外扩 pad、相邻区域合并，面积过大则回退整图。

    返回空列表表示「不划算做局部修复，整图跑一次更省」。
    """
    m = (mask > 0).astype(np.uint8) * 255
    if not m.any():
        return []
    h, w = m.shape[:2]
    n, _labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    rects = [
        (int(s[0]), int(s[1]), int(s[0] + s[2]), int(s[1] + s[3]))
        for s in stats[1:]
        if int(s[4]) >= 12
    ]
    if not rects:
        return []
    # 近邻合并：间距小于 2*pad 的矩形并成一整块，避免同一气泡拆成多次推理
    reach = pad * 2
    changed = True
    while changed and len(rects) > 1:
        changed = False
        merged: list[tuple[int, int, int, int]] = []
        while rects:
            ax1, ay1, ax2, ay2 = rects.pop()
            for b in list(rects):
                bx1, by1, bx2, by2 = b
                if ax1 - reach <= bx2 and bx1 <= ax2 + reach and ay1 - reach <= by2 and by1 <= ay2 + reach:
                    ax1, ay1 = min(ax1, bx1), min(ay1, by1)
                    ax2, ay2 = max(ax2, bx2), max(ay2, by2)
                    rects.remove(b)
                    changed = True
            merged.append((ax1, ay1, ax2, ay2))
        rects = merged

    rois: list[tuple[int, int, int, int]] = []
    area = 0
    for x1, y1, x2, y2 in rects:
        rx1, ry1 = max(0, x1 - pad), max(0, y1 - pad)
        rx2, ry2 = min(w, x2 + pad), min(h, y2 + pad)
        if rx2 - rx1 < 8 or ry2 - ry1 < 8:
            continue
        area += (rx2 - rx1) * (ry2 - ry1)
        rois.append((rx1, ry1, rx2, ry2))
    # ROI 太多或覆盖整图大半：整图一次推理反而更快
    if len(rois) > 24 or area > 0.62 * h * w:
        return []
    return rois


def _lama_run(img: np.ndarray, mask: np.ndarray, x1: int, y1: int, x2: int, y2: int) -> None:
    """对 img 的局部矩形跑 LaMa，并把修复结果贴回原位（就地）。"""
    lama = _load_lama()
    if lama is None:
        return
    sub = img[y1:y2, x1:x2].astype(np.float32)
    m = (mask[y1:y2, x1:x2] > 0).astype(np.float32)
    h, w = sub.shape[:2]
    H = (h + 63) // 64 * 64
    W = (w + 63) // 64 * 64
    canvas = np.zeros((H, W, 3), np.float32)
    canvas[:h, :w] = sub
    mm = np.zeros((H, W), np.float32)
    mm[:h, :w] = m
    x = canvas[:, :, ::-1].transpose(2, 0, 1)[None] / 255.0
    y = lama.run(None, {"image": x, "mask": mm[None, None]})[0]
    out = (y[0].transpose(1, 2, 0)[:, :, ::-1] * 255.0).clip(0, 255).astype(np.uint8)[:h, :w]
    sel = m > 0
    img[y1:y2, x1:x2][sel] = out[sel]


def _lama_inpaint(img: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """LaMa 修复：优先局部 ROI 裁剪推理，不划算时回退整图。"""
    lama = _load_lama()
    if lama is None:
        return img
    rois = _mask_rois(mask)
    if rois:
        for x1, y1, x2, y2 in rois:
            _lama_run(img, mask, x1, y1, x2, y2)
        return img
    h, w = img.shape[:2]
    H = (h + 63) // 64 * 64
    W = (w + 63) // 64 * 64
    canvas = np.zeros((H, W, 3), np.float32)
    canvas[:h, :w] = img.astype(np.float32)
    m = np.zeros((H, W), np.float32)
    m[:h, :w] = (mask > 0).astype(np.float32)
    x = canvas[:, :, ::-1].transpose(2, 0, 1)[None] / 255.0
    y = lama.run(None, {"image": x, "mask": m[None, None]})[0]
    out = (y[0].transpose(1, 2, 0)[:, :, ::-1] * 255.0).clip(0, 255).astype(np.uint8)
    result = img.copy()
    sel = mask > 0
    result[sel] = out[:h, :w][sel]
    return result


_ALLOWED_CHARS = set(
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
    " \n\r\t,.'\"!?;:-…()[]&~’‘“”—–♥"
)


def _plausible_english(text: str) -> bool:
    """原文像不像真实英文台词：至少一个 3+ 字母词，且非常见符号极少。

    中文图里 OCR 出的乱码（如 'IOSOKIRD $—# 1$ .... . .'）会带大量 $—#× 等符号，
    或者只有「OS PL 83」这种拼不成词的碎片，这类内容不可靠，不擦也不排。
    """
    if not re.search(r"[A-Za-z]{3,}", text):
        return False
    bad = sum(1 for c in text if c not in _ALLOWED_CHARS)
    limit = max(1, len(text) // 15)
    return bad <= limit


def _erasable(it: dict) -> bool:
    """只有识别与翻译都可信时才擦除；否则保留原图，避免把台词框擦成空白。"""
    text = (it.get("text") or "").strip()
    trans = (it.get("translation") or "").strip()
    if not text or not trans or trans.startswith("【译】"):
        return False
    if not _plausible_english(text):
        return False
    return _valid_translation(trans)


def erase_items(img_bgr: np.ndarray, items: list[dict]) -> np.ndarray:
    """擦除译文区域：纯色气泡按掩膜回填背景色，彩色背景交给 LaMa。拟声词保留原图。"""
    out = img_bgr.copy()
    complex_mask = np.zeros(out.shape[:2], np.uint8)
    h, w = out.shape[:2]

    for it in items:
        if it.get("kind") == "sfx":
            continue
        if not _erasable(it):
            continue
        x1, y1, x2, y2 = [int(round(v)) for v in it["bbox"]]
        # 外扩 4px，把描边与抗锯齿边一起收进来
        x1, y1 = max(0, x1 - 4), max(0, y1 - 4)
        x2, y2 = min(w, x2 + 4), min(h, y2 + 4)
        if x2 - x1 < 4 or y2 - y1 < 4:
            continue

        color, _ = _ring_stats(img_bgr, x1, y1, x2, y2, pad=6)
        if color is None:
            color = np.array([255, 255, 255], np.uint8)
        color = color.astype(np.uint8)
        roi = img_bgr[y1:y2, x1:x2]
        text_mask, dark_core = _text_mask(roi, color)
        solid, fill = _bubble_mode(roi, text_mask)
        if solid and fill is not None:
            # 白/浅色底：只在气泡内部浅色区域内擦（避开黑框线），
            # 文字本体（dark_core）单独并进来，保证笔画被填干净。
            inner = _inner_light_mask(roi, color)
            sel = text_mask & (inner | dark_core)
            if sel.sum() < 6:
                seg = text_mask
            else:
                seg = sel
            sub = out[y1:y2, x1:x2]
            sub[seg] = fill
        else:
            complex_mask[y1:y2, x1:x2] = np.maximum(
                complex_mask[y1:y2, x1:x2], text_mask.astype(np.uint8) * 255
            )

    if complex_mask.any():
        out = _lama_inpaint(out, complex_mask)
    return out
