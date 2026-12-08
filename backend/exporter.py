"""M4 导出：整章成品导成 PDF 或 CBZ。"""
from __future__ import annotations

import zipfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def export_pdf(pages: list[np.ndarray], out_path: Path, dpi: int = 150) -> None:
    imgs = [Image.fromarray(cv2.cvtColor(p, cv2.COLOR_BGR2RGB)) for p in pages]
    if not imgs:
        raise ValueError("没有可导出的页面")
    imgs[0].save(out_path, "PDF", save_all=True, append_images=imgs[1:], resolution=dpi)


def export_cbz(pages: list[np.ndarray], out_path: Path) -> None:
    with zipfile.ZipFile(out_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for i, p in enumerate(pages, 1):
            ok, buf = cv2.imencode(".png", p)
            if not ok:
                raise RuntimeError(f"第 {i} 页编码失败")
            zf.writestr(f"{i:03d}.png", buf.tobytes())


def export(pages: list[np.ndarray], fmt: str, out_path: Path) -> None:
    fmt = fmt.lower().lstrip(".")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "pdf":
        export_pdf(pages, out_path)
    elif fmt in ("cbz", "zip"):
        export_cbz(pages, out_path)
    else:
        raise ValueError(f"不支持的导出格式: {fmt}")