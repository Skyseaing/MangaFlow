import io
import re
import uuid
import zipfile
from pathlib import Path
from typing import List, Tuple

import cv2
import fitz  # PyMuPDF
import numpy as np
from PIL import Image

from ..config import PROJECTS_DIR
from .. import database as db

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def natural_sort_key(text: str):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", text)]


def smart_slice_webtoon(img: Image.Image, target_height: int = 2000, min_height: int = 1200) -> List[Image.Image]:
    """针对网页长条漫截图，优先在水平留白处切片，避免拦腰截断气泡。"""
    w, h = img.size
    if h <= target_height * 1.25:
        return [img]

    gray = np.array(img.convert("L"), dtype=np.float32)
    row_std = gray.std(axis=1)

    slices: List[Image.Image] = []
    y = 0
    while y < h:
        if h - y <= target_height * 1.25:
            slices.append(img.crop((0, y, w, h)))
            break

        search_start = min(y + min_height, h - 1)
        search_end = min(y + int(target_height * 1.2), h - 1)
        window = row_std[search_start:search_end]

        if len(window) == 0:
            cut_y = min(y + target_height, h)
        else:
            # 找方差最小（最接近纯色留白）的行
            best_offset = int(np.argmin(window))
            if window[best_offset] < 8.0:
                cut_y = search_start + best_offset
            else:
                cut_y = min(y + target_height, h)

        slices.append(img.crop((0, y, w, cut_y)))
        y = cut_y

    return slices


def _save_pil_image(img: Image.Image, out_path: Path) -> Tuple[int, int]:
    rgb = img.convert("RGB")
    rgb.save(out_path, format="PNG")
    return rgb.size


def ingest_files(project_name: str, files: List[Tuple[str, bytes]]) -> dict:
    """接收上传的文件列表（散图 / CBZ / ZIP / PDF / 长条漫），解包归一化并入库。"""
    project_id = uuid.uuid4().hex[:12]
    proj_dir = PROJECTS_DIR / project_id
    orig_dir = proj_dir / "original"
    orig_dir.mkdir(parents=True, exist_ok=True)

    raw_images: List[Tuple[str, Image.Image]] = []
    source_types = set()

    for filename, content in sorted(files, key=lambda x: natural_sort_key(x[0])):
        ext = Path(filename).suffix.lower()
        if ext in IMAGE_EXTS:
            source_types.add("images")
            img = Image.open(io.BytesIO(content))
            raw_images.append((Path(filename).stem, img))
        elif ext in {".cbz", ".zip"}:
            source_types.add("cbz")
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                names = [
                    n for n in zf.namelist()
                    if not n.endswith("/")
                    and "__MACOSX" not in n
                    and Path(n).suffix.lower() in IMAGE_EXTS
                ]
                names.sort(key=natural_sort_key)
                for n in names:
                    img = Image.open(io.BytesIO(zf.read(n)))
                    raw_images.append((Path(n).stem, img))
        elif ext == ".pdf":
            source_types.add("pdf")
            doc = fitz.open(stream=content, filetype="pdf")
            for idx, page in enumerate(doc):
                pix = page.get_pixmap(dpi=220)
                img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
                raw_images.append((f"{Path(filename).stem}_p{idx+1:03d}", img))
            doc.close()

    if not raw_images:
        raise ValueError("未在上传文件中找到支持的图像（JPG/PNG/WebP/PDF/CBZ/ZIP）。")

    is_webtoon = any((img.height / max(img.width, 1)) > 2.5 for _, img in raw_images)
    source_type = "webtoon" if is_webtoon else (next(iter(source_types)) if len(source_types) == 1 else "mixed")

    project = db.create_project(project_id, project_name, source_type, is_webtoon=is_webtoon)

    page_index = 0
    for stem, img in raw_images:
        w, h = img.size
        if h / max(w, 1) > 2.5:
            slices = smart_slice_webtoon(img)
            group_id = f"{stem}_{uuid.uuid4().hex[:6]}"
            for s_idx, s_img in enumerate(slices):
                page_id = uuid.uuid4().hex[:12]
                out_path = orig_dir / f"{page_index:04d}.png"
                sw, sh = _save_pil_image(s_img, out_path)
                db.add_page(
                    page_id=page_id,
                    project_id=project_id,
                    page_index=page_index,
                    original_path=str(out_path),
                    width=sw,
                    height=sh,
                    slice_group=group_id,
                    slice_index=s_idx,
                )
                page_index += 1
        else:
            page_id = uuid.uuid4().hex[:12]
            out_path = orig_dir / f"{page_index:04d}.png"
            sw, sh = _save_pil_image(img, out_path)
            db.add_page(
                page_id=page_id,
                project_id=project_id,
                page_index=page_index,
                original_path=str(out_path),
                width=sw,
                height=sh,
            )
            page_index += 1

    project["total_pages"] = page_index
    project["done_pages"] = 0
    return project
