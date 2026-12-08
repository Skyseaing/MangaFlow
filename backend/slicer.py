"""长条漫切片：按留白带切分，带重叠，避免气泡被拦腰截断。"""
from __future__ import annotations

import cv2
import numpy as np


def find_slices(
    img: np.ndarray,
    min_h: int = 1600,
    max_h: int = 2400,
    overlap: int = 200,
) -> list[tuple[int, int]]:
    """返回若干 (y0, y1) 切片区间；图不高时整体返回一片。"""
    h = img.shape[0]
    if h <= max_h:
        return [(0, h)]

    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    # 每行的"有内容程度"：非白像素比例；切在最少内容处
    ink = (gray < 246).mean(axis=1)

    ranges: list[tuple[int, int]] = []
    start = 0
    while True:
        if start + max_h >= h:
            ranges.append((start, h))
            break
        lo, hi = start + min_h, start + max_h
        cut = lo + int(np.argmin(ink[lo:hi]))
        ranges.append((start, cut))
        start = cut - overlap
        if start <= 0 or start >= h - 10:
            ranges.append((max(start, 0), h))
            break
    # 合并过短的尾段
    if len(ranges) > 1 and ranges[-1][1] - ranges[-1][0] < 300:
        y0, y1 = ranges[-2]
        ranges[-2] = (y0, ranges[-1][1])
        ranges.pop()
    return ranges
