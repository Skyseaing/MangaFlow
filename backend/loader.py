"""章节导入：散图 / PDF / CBZ(ZIP) → 按顺序展开为页图列表。"""
from __future__ import annotations

import re
import zipfile
from pathlib import Path

import cv2
import numpy as np

from .pipeline import read_image

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
ARCHIVE_EXTS = {".cbz", ".zip"}
PDF_EXTS = {".pdf"}
ALLOWED_EXTS = IMAGE_EXTS | ARCHIVE_EXTS | PDF_EXTS


def natural_key(name: str):
    """按数字自然排序：p2 在 p10 前面。"""
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]


def _decode(data: bytes):
    arr = np.frombuffer(data, dtype=np.uint8)
    return cv2.imdecode(arr, cv2.IMREAD_COLOR)


def _load_zip(path: Path) -> list[tuple[str, np.ndarray]]:
    pages = []
    with zipfile.ZipFile(path) as z:
        names = [n for n in z.namelist() if Path(n).suffix.lower() in IMAGE_EXTS]
        names.sort(key=natural_key)
        for n in names:
            img = _decode(z.read(n))
            if img is not None:
                pages.append((Path(n).name, img))
    return pages


def _load_pdf(path: Path, dpi: int = 150) -> list[tuple[str, np.ndarray]]:
    import pymupdf

    pages = []
    doc = pymupdf.open(str(path))
    try:
        for i, page in enumerate(doc):
            pix = page.get_pixmap(dpi=dpi)
            img = _decode(pix.tobytes("png"))
            if img is not None:
                pages.append((f"p{i + 1:03d}.png", img))
    finally:
        doc.close()
    return pages


def load_pages(paths: list[Path]) -> list[tuple[str, np.ndarray]]:
    """把多个上传文件展开成 (页名, BGR 图) 列表。"""
    pages: list[tuple[str, np.ndarray]] = []
    for p in paths:
        suffix = p.suffix.lower()
        if suffix in IMAGE_EXTS:
            img = read_image(p)
            if img is not None:
                pages.append((p.name, img))
        elif suffix in PDF_EXTS:
            pages.extend(_load_pdf(p))
        elif suffix in ARCHIVE_EXTS:
            pages.extend(_load_zip(p))
    return pages
