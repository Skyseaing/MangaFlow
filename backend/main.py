"""漫画汉化器后端：单页 / 章节批量导入 → 检测/OCR/翻译 → 返回结构化结果。"""
from __future__ import annotations

import asyncio
import concurrent.futures as cf
import ctypes
import json
import os
import queue
import re
import shutil
import subprocess
import threading
import time
import urllib.request
import uuid
from pathlib import Path

import cv2
import numpy as np
from fastapi import Body, FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from starlette.background import BackgroundTask
from pydantic import BaseModel

from .loader import ALLOWED_EXTS, load_pages
from .pipeline import OcrUnavailable, detect, recognize, render_overlay, read_image, translate_texts, write_image
from .slicer import find_slices
from .inpaint import erase_items
from .render import available_fonts, classify_item, default_font_path, item_blocks, render_translated
from .exporter import export as export_pages
from . import settings as st
from . import translate as translator
from .paths import app_root
from .translate import translate_texts_stream

ROOT = app_root()
DATA = ROOT / "data"
UPLOADS = DATA / "uploads"
OUTPUTS = DATA / "outputs"
CHAPTERS = DATA / "chapters"
EXPORTS = DATA / "exports"
GLOSSARY = DATA / "glossary.json"
FONTS = ROOT / "fonts"
for d in (UPLOADS, OUTPUTS, CHAPTERS, EXPORTS):
    d.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="漫画汉化器")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


def _perf() -> tuple[str, bool]:
    """(性能模式, 显卡加速开关)，读取持久化设置。"""
    try:
        local = st.load_settings().get("local") or {}
    except Exception:  # noqa: BLE001
        return "balanced", True
    mode = local.get("performance") if local.get("performance") in ("eco", "balanced", "turbo") else "balanced"
    return str(mode), bool(local.get("gpu") is not False)


def _process_workers() -> int:
    """检测/OCR 并行页数：eco 1、balanced 2、turbo min(4,CPU)；GPU 模式下上限 2 避免争抢显存。"""
    mode, gpu = _perf()
    cpu = os.cpu_count() or 2
    if mode == "eco":
        n = 1
    elif mode == "turbo":
        n = min(4, cpu)
    else:
        n = 2
    if gpu and n > 2:
        n = 2
    return max(1, n)


def _draft_prescreen(pages: list[tuple[str, "np.ndarray"]]):
    """检测前用 OpenCV 毫秒级初筛草稿页（低饱和 / 高留白），返回 (保留页, 跳过页)。"""
    if not pages:
        return [], []
    signals = [(name, img, _draft_signal(img)) for name, img in pages]
    median_s = float(np.median([s for _, _, (s, _) in signals]))
    if median_s <= 35:
        return [(name, img) for name, img, _ in signals], []
    kept, skipped = [], []
    for name, img, (mean_s, white_ratio) in signals:
        if mean_s < 18 or white_ratio > 0.82:
            skipped.append((name, img, "疑似草稿图"))
        else:
            kept.append((name, img))
    return kept, skipped


def _process_pages(
    pages, auto_slice: bool, skip_draft: bool = False, on_page=None, source_lang: str = "en"
):
    """多页并行「检测 + 批量 OCR」。

    返回 (processed[(页名, 切片图, items)], skipped[(页名, 原图, 原因)])。
    on_page(done, total) 在每页（或切片）完成后调用，可直接 emit SSE。
    """
    from concurrent.futures import ThreadPoolExecutor

    pages, pre_skipped = _draft_prescreen(pages) if skip_draft else (pages, [])
    tasks: list[tuple[str, "np.ndarray"]] = []
    for name, img in pages:
        h = img.shape[0]
        ranges = find_slices(img) if (auto_slice and h > 2400) else [(0, h)]
        for i, (y0, y1) in enumerate(ranges):
            sub = img[y0:y1].copy()
            pname = name if len(ranges) == 1 else f"{Path(name).stem}_slice{i + 1:02d}.png"
            tasks.append((pname, sub))
    if not tasks:
        return [], pre_skipped

    out: list = [None] * len(tasks)
    lock = threading.Lock()
    done = 0

    def work(idx: int):
        nonlocal done
        pname, sub = tasks[idx]
        boxes = detect(sub)
        items = recognize(sub, boxes, source_lang=source_lang)
        out[idx] = (pname, sub, items)
        with lock:
            done += 1
            finished = done
        if on_page is not None:
            on_page(finished, len(tasks))

    workers = min(_process_workers(), len(tasks))
    if workers <= 1:
        for i in range(len(tasks)):
            work(i)
    else:
        with ThreadPoolExecutor(max_workers=workers) as ex:
            list(ex.map(work, range(len(tasks))))
    return [p for p in out if p], pre_skipped


def _text_char_count(items) -> int:
    """有效字母/汉字数，用于判定无文字页。"""
    n = 0
    for it in items:
        for ch in it.get("text") or "":
            if ch.isalnum() or "\u4e00" <= ch <= "\u9fff":
                n += 1
    return n


def _draft_signal(img) -> tuple[float, float]:
    """(平均饱和度, 高白留白占比)，用于判定草稿/线稿页。"""
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    mean_s = float(hsv[:, :, 1].mean())
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    white_ratio = float((gray > 240).mean())
    return mean_s, white_ratio


def _filter_processed(processed, skip_no_text: bool, skip_draft: bool):
    """过滤无文字/草稿页，返回 (保留页, 跳过页[(name, img, reason)])。"""
    signals = [_draft_signal(sub) for _, sub, _ in processed]
    median_s = float(np.median([s for s, _ in signals])) if signals else 0.0
    # 过滤发生在翻译前：先按原文补一次 kind，便于区分对话与拟声词
    for _, _, items in processed:
        for it in items:
            if not it.get("kind"):
                it["kind"] = classify_item(it)
    dialogue_only = [
        [it for it in items if (it.get("kind") or "dialogue") == "dialogue"] for _, _, items in processed
    ]
    kept, skipped = [], []
    for i, (name, sub, items) in enumerate(processed):
        # 只统计对话文本：拟声词多为画面音效，不足以支撑「有字页」
        valid = _text_char_count(dialogue_only[i]) if skip_draft else _text_char_count(items)
        reason = None
        if skip_no_text and _text_char_count(items) < 2:
            reason = "无文字"
        elif skip_draft:
            mean_s, white_ratio = signals[i]
            if median_s > 35 and (mean_s < 18 or (white_ratio > 0.78 and valid <= 1)):
                reason = "疑似草稿图"
        if reason:
            skipped.append((name, sub, reason))
        else:
            kept.append((name, sub, items))
    return kept, skipped


def _materialize_skipped(skipped):
    out = []
    for name, img, reason in skipped:
        pid = uuid.uuid4().hex[:12]
        write_image(UPLOADS / f"{pid}.png", img)
        out.append(
            {
                "page_id": pid,
                "name": name,
                "width": int(img.shape[1]),
                "height": int(img.shape[0]),
                "image_url": f"/api/files/uploads/{pid}.png",
                "reason": reason,
            }
        )
    return out


def _translate_items(processed, source_lang: str = "en"):
    """跨页批量翻译，回填 translation（一次 API 调用完成整章）。"""
    texts = [it["text"] for _, _, items in processed for it in items]
    if texts:
        trans = translate_texts(texts, source_lang=source_lang)
        k = 0
        for _, _, items in processed:
            for it in items:
                it["translation"] = trans[k] if k < len(trans) else it["text"]
                k += 1
    for _, _, items in processed:
        for it in items:
            it["kind"] = classify_item(it)
    return processed


def _materialize(processed):
    """保存页图与叠加图，返回给前端的页数据。"""
    pages = []
    for name, img, items in processed:
        pid = uuid.uuid4().hex[:12]
        write_image(UPLOADS / f"{pid}.png", img)
        overlay = render_overlay(img, items)
        write_image(OUTPUTS / f"{pid}_overlay.png", overlay)
        pages.append(
            {
                "page_id": pid,
                "name": name,
                "width": int(img.shape[1]),
                "height": int(img.shape[0]),
                "image_url": f"/api/files/uploads/{pid}.png",
                "overlay_url": f"/api/files/outputs/{pid}_overlay.png",
                "items": items,
            }
        )
    return pages


def _save_chapter(cid: str, data: dict) -> None:
    (CHAPTERS / f"{cid}.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8"
    )


def _load_chapter(cid: str) -> dict:
    f = CHAPTERS / f"{cid}.json"
    if not f.exists():
        raise HTTPException(404, "章节不存在")
    return json.loads(f.read_text(encoding="utf-8"))


def _find_page(data: dict, page_id: str) -> dict:
    for p in data["pages"]:
        if p["page_id"] == page_id:
            return p
    raise HTTPException(404, "页面不存在")


def _load_glossary() -> dict[str, str]:
    if GLOSSARY.exists():
        try:
            return json.loads(GLOSSARY.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _render_page_final(page: dict, force_clean: bool = False, style: dict | None = None):
    """擦字（带无字底图缓存）+ 嵌字，生成并返回最新效果图与 URL。

    style 只在预览/出图时使用——擦干净的底图是缓存的，改样式重排不需要重新翻译。
    """
    pid = page["page_id"]
    clean_path = OUTPUTS / f"{pid}_clean.png"
    final_path = OUTPUTS / f"{pid}_final.png"

    clean = None
    if not force_clean and clean_path.exists():
        clean = read_image(clean_path)
    if clean is None:
        src = UPLOADS / f"{pid}.png"
        if not src.exists():
            return None, None
        clean = erase_items(read_image(src), page["items"])
        write_image(clean_path, clean)

    done = render_translated(clean.copy(), page["items"], style)
    write_image(final_path, done)
    url = f"/api/files/outputs/{pid}_final.png?t={int(time.time() * 1000)}"
    page["final_url"] = url
    # 无字底图（供前端分层编辑：底层底图 + 手绘涂白层 + 译文层）
    page["clean_url"] = f"/api/files/outputs/{pid}_clean.png?t={int(time.time() * 1000)}"
    return done, url


def _page_workers(count: int) -> int:
    """整章并行渲染线程数：按性能模式（eco 1 / balanced 2 / turbo 最多 4），且不超过 CPU 核数。"""
    mode, _gpu = _perf()
    cpu = os.cpu_count() or 2
    if mode == "eco":
        n = 1
    elif mode == "turbo":
        n = min(4, cpu)
    else:
        n = 2
    return max(1, min(n, count))


def _render_pages_parallel(
    pages: list[dict],
    style: dict | None,
    on_progress=None,
    stop: threading.Event | None = None,
    force_clean: bool = False,
):
    """整章多页并行擦字 + 嵌字，返回按原页序的 (page, done_image)。

    擦字有 clean 缓存：改字体/字号/颜色时这里只做毫秒级重排文字。
    on_progress(done, total) 在每页完成后调用（内部加锁，可直接 emit SSE）。
    stop 置位后不再开始新的页（用于「取消整章渲染」）。
    """
    if not pages:
        return []
    results: list = [None] * len(pages)
    total = len(pages)
    done_count = 0
    lock = threading.Lock()

    def work(idx: int):
        if stop is not None and stop.is_set():
            return
        p = pages[idx]
        done, _ = _render_page_final(p, force_clean=force_clean, style=style)
        results[idx] = (p, done)
        nonlocal done_count
        with lock:
            done_count += 1
            finished = done_count
        if on_progress is not None:
            on_progress(finished, total)

    workers = _page_workers(total)
    if workers <= 1:
        for i in range(total):
            work(i)
        return results
    with cf.ThreadPoolExecutor(max_workers=workers) as pool:
        list(pool.map(work, range(total)))
    return results


class ItemPatch(BaseModel):
    page_id: str
    index: int
    translation: str | None = None
    locked: bool | None = None
    color: str | None = None


class RenderStyle(BaseModel):
    """译文字体样式。前端存 localStorage，按需随请求传（不传即默认样式）。"""

    font_path: str | None = None
    font_size_mode: str = "auto"  # auto | fixed
    font_scale: float = 1.0  # auto 模式的缩放倍率 0.7 ~ 1.5
    font_size: int = 0  # fixed 模式的字号 px（12 ~ 48）
    font_weight: str = "normal"  # normal | bold


def _style_dict(style: "RenderStyle | None") -> dict | None:
    return style.model_dump() if style is not None else None


def _parse_font_style(raw: str | None) -> dict | None:
    """表单/查询参数里的 JSON 字符串 → 样式字典；非法或缺省返回 None。"""
    if not raw:
        return None
    try:
        return RenderStyle.model_validate(json.loads(raw)).model_dump()
    except Exception:
        return None


@app.get("/api/health")
def health():
    return {"ok": True}


def _build_chapter(
    pages: list, lang: str, auto_slice: bool, skip_no_text: bool, skip_draft: bool
) -> dict:
    """对已加载的页做检测/OCR/过滤/翻译，保存章节并返回章节数据。

    供 /api/chapter 与批量排队 worker 共用；失败抛 ValueError（转 400）。
    """
    cid = uuid.uuid4().hex[:12]
    t_start = time.perf_counter()
    try:
        processed, pre_skipped = _process_pages(
            pages, auto_slice, skip_draft=skip_draft, source_lang=lang
        )
    except OcrUnavailable as e:
        raise ValueError(str(e)) from e
    t_ocr = time.perf_counter()
    processed, skipped = _filter_processed(processed, skip_no_text, skip_draft)
    skipped = pre_skipped + skipped
    if not processed:
        raise ValueError("所有页面都被过滤了：请关闭过滤开关或换一组图片")
    translated = _translate_items(processed, lang)
    t_trans = time.perf_counter()
    data = {
        "chapter_id": cid,
        "source_lang": lang,
        "pages": _materialize(translated),
        "skipped_pages": _materialize_skipped(skipped),
    }
    t_mat = time.perf_counter()
    _save_chapter(cid, data)
    text_count = sum(len(p["items"]) for p in data["pages"])
    print(
        f"[perf] chapter={cid} pages={len(data['pages'])} items={text_count} "
        f"ocr={t_ocr - t_start:.2f}s translate={t_trans - t_ocr:.2f}s "
        f"materialize={t_mat - t_trans:.2f}s total={time.perf_counter() - t_start:.2f}s",
        flush=True,
    )
    return data


@app.post("/api/chapter")
async def chapter(
    files: list[UploadFile] = File(...),
    auto_slice: bool = True,
    skip_no_text: bool = False,
    skip_draft: bool = False,
    source_lang: str = "en",
):
    """多文件上传（散图/PDF/CBZ），整章处理，返回按页排列的结果。

    source_lang: en（默认，内置英文 OCR）/ ja（日语漫画，走 manga-ocr）。

    skip_no_text / skip_draft 打开后，检测+OCR 完成即过滤对应页，
    不进入翻译/擦字/嵌字，跳过记录写入 chapter.skipped_pages。
    """
    cid = uuid.uuid4().hex[:12]
    tmp = UPLOADS / cid
    tmp.mkdir(parents=True, exist_ok=True)
    pages = []
    for f in files:
        suffix = Path(f.filename or "").suffix.lower()
        if suffix not in ALLOWED_EXTS:
            raise HTTPException(400, f"不支持的格式: {suffix}")
        orig = Path(f.filename or "page").name
        dst = tmp / f"{uuid.uuid4().hex[:8]}_{orig}"
        dst.write_bytes(await f.read())
        loaded = load_pages([dst])
        for name, img in loaded:
            if len(loaded) > 1:
                name = f"{Path(orig).stem}_{name}"
            else:
                name = orig
            pages.append((name, img))
    if not pages:
        raise HTTPException(400, "没有解析出任何页面")
    lang = "ja" if str(source_lang).lower() == "ja" else "en"
    try:
        data = _build_chapter(pages, lang, auto_slice, skip_no_text, skip_draft)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    return data


@app.post("/api/process")
async def process(file: UploadFile = File(...)):
    """单页接口（兼容旧调用）。"""
    suffix = Path(file.filename or "page.png").suffix.lower()
    if suffix not in ALLOWED_EXTS:
        raise HTTPException(400, f"不支持的格式: {suffix}")
    pid = uuid.uuid4().hex[:12]
    src = UPLOADS / f"{pid}{suffix}"
    src.write_bytes(await file.read())
    pages = load_pages([src])
    if not pages:
        raise HTTPException(400, "图片无法解码")
    data = _materialize(_translate_items(_process_pages(pages, True)[0]))
    if len(data) == 1:
        return data[0]
    return {"chapter_id": pid, "pages": data}


# ---------------------------------------------------------------- 批量排队模式
QUEUE_DIR = DATA / "queue"
QUEUE_FILE = DATA / "queue.json"
QUEUE_DIR.mkdir(parents=True, exist_ok=True)
_queue_lock = threading.Lock()
_queue_worker_lock = threading.Lock()
_queue_worker_running = False


def _now_ms() -> int:
    return int(time.time() * 1000)


def _queue_load() -> dict:
    try:
        data = json.loads(QUEUE_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("jobs"), list):
            return data
    except Exception:
        pass
    return {"jobs": []}


def _queue_save(data: dict) -> None:
    tmp = QUEUE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(QUEUE_FILE)


def _queue_set(job_id: str, **fields) -> None:
    with _queue_lock:
        data = _queue_load()
        for j in data["jobs"]:
            if j.get("id") == job_id:
                j.update(fields)
                break
        _queue_save(data)


def _queue_recover() -> None:
    """服务重启后把卡在 processing 的任务放回 queued，避免永久卡住。"""
    with _queue_lock:
        data = _queue_load()
        changed = False
        for j in data["jobs"]:
            if j.get("status") == "processing":
                j["status"] = "queued"
                j["started_at"] = None
                changed = True
        if changed:
            _queue_save(data)


def _queue_ensure_worker() -> None:
    global _queue_worker_running
    with _queue_worker_lock:
        if _queue_worker_running:
            return
        _queue_worker_running = True
    threading.Thread(target=_queue_worker_loop, daemon=True).start()


def _queue_worker_loop() -> None:
    """串行处理：每次取最靠前的 queued 任务，处理完再取下一本。"""
    global _queue_worker_running
    try:
        while True:
            with _queue_lock:
                data = _queue_load()
                job = next((j for j in data["jobs"] if j.get("status") == "queued"), None)
                if job is None:
                    break
                job["status"] = "processing"
                job["started_at"] = _now_ms()
                _queue_save(data)
            job_id = job["id"]
            try:
                path = QUEUE_DIR / job["saved_name"]
                if not path.is_file():
                    raise ValueError("排队文件已丢失")
                pages = load_pages([path])
                if not pages:
                    raise ValueError("无法解析任何页面")
                lang = "ja" if job.get("lang") == "ja" else "en"
                chapter = _build_chapter(
                    pages,
                    lang,
                    bool(job.get("auto_slice", True)),
                    bool(job.get("skip_no_text", False)),
                    bool(job.get("skip_draft", False)),
                )
                _queue_set(
                    job_id,
                    status="done",
                    chapter_id=chapter["chapter_id"],
                    pages=len(chapter["pages"]),
                    items=sum(len(p["items"]) for p in chapter["pages"]),
                    finished_at=_now_ms(),
                )
                print(f"[queue] done {job_id} chapter={chapter['chapter_id']}", flush=True)
            except Exception as e:  # noqa: BLE001 - 单本失败不影响后续
                _queue_set(job_id, status="error", error=str(e)[:300], finished_at=_now_ms())
                print(f"[queue] error {job_id}: {e}", flush=True)
    finally:
        with _queue_worker_lock:
            _queue_worker_running = False


@app.post("/api/queue/upload")
async def queue_upload(
    files: list[UploadFile] = File(...),
    auto_slice: bool = True,
    skip_no_text: bool = False,
    skip_draft: bool = False,
    source_lang: str = "en",
):
    """批量排队：每个文件作为独立章节，按顺序一本一本处理并保存到历史。"""
    data = _queue_load()
    lang = "ja" if str(source_lang).lower() == "ja" else "en"
    added = 0
    for f in files:
        suffix = Path(f.filename or "").suffix.lower()
        if suffix not in ALLOWED_EXTS:
            raise HTTPException(400, f"不支持的格式: {suffix}")
        job_id = uuid.uuid4().hex[:12]
        orig = Path(f.filename or "book").name
        saved_name = f"{job_id}_{orig}"
        (QUEUE_DIR / saved_name).write_bytes(await f.read())
        data["jobs"].append(
            {
                "id": job_id,
                "filename": orig,
                "saved_name": saved_name,
                "status": "queued",
                "chapter_id": None,
                "pages": 0,
                "items": 0,
                "error": None,
                "created_at": _now_ms(),
                "started_at": None,
                "finished_at": None,
                "lang": lang,
                "auto_slice": auto_slice,
                "skip_no_text": skip_no_text,
                "skip_draft": skip_draft,
            }
        )
        added += 1
    with _queue_lock:
        _queue_save(data)
    _queue_ensure_worker()
    return {"ok": True, "added": added, "jobs": data["jobs"]}


@app.get("/api/queue")
def queue_status():
    return {"jobs": _queue_load()["jobs"]}


@app.post("/api/queue/{job_id}/cancel")
def queue_cancel(job_id: str):
    with _queue_lock:
        data = _queue_load()
        job = next((j for j in data["jobs"] if j.get("id") == job_id), None)
        if not job:
            raise HTTPException(404, "任务不存在")
        if job.get("status") == "processing":
            raise HTTPException(400, "正在处理，无法取消")
        if job.get("status") == "queued":
            job["status"] = "cancelled"
            job["finished_at"] = _now_ms()
            _queue_save(data)
            try:
                (QUEUE_DIR / job["saved_name"]).unlink(missing_ok=True)
            except Exception:
                pass
            return {"ok": True}
    raise HTTPException(400, "该任务已结束")


@app.post("/api/queue/clear")
def queue_clear():
    """清空已结束（完成/失败/取消）的任务记录与排队文件。"""
    with _queue_lock:
        data = _queue_load()
        active = [j for j in data["jobs"] if j.get("status") in ("queued", "processing")]
        removed = [j for j in data["jobs"] if j.get("status") not in ("queued", "processing")]
        data["jobs"] = active
        _queue_save(data)
    for job in removed:
        try:
            (QUEUE_DIR / job["saved_name"]).unlink(missing_ok=True)
        except Exception:
            pass
    return {"ok": True, "removed": len(removed)}


_queue_recover()
if any(j.get("status") == "queued" for j in _queue_load()["jobs"]):
    _queue_ensure_worker()


@app.get("/api/chapters")
def list_chapters(limit: int = 20):
    """列出最近处理过的历史章节，方便前端快速切换。"""
    files = sorted(CHAPTERS.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    out = []
    for f in files[: max(1, min(limit, 50))]:
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            pages = d.get("pages") or []
            if not pages:
                continue
            first = pages[0]
            out.append(
                {
                    "chapter_id": d.get("chapter_id") or f.stem,
                    "title": d.get("title", ""),
                    "page_count": len(pages),
                    "first_page_name": first.get("name", ""),
                    "cover_url": first.get("final_url") or first.get("image_url", ""),
                    "updated_at": int(f.stat().st_mtime * 1000),
                }
            )
        except Exception:
            continue
    return out


@app.get("/api/chapter/{cid}")
def get_chapter(cid: str):
    data = _load_chapter(cid)
    for p in data.get("pages", []):
        final_path = OUTPUTS / f"{p['page_id']}_final.png"
        if final_path.is_file() and not p.get("final_url"):
            p["final_url"] = f"/api/files/outputs/{p['page_id']}_final.png?t={int(final_path.stat().st_mtime * 1000)}"
    return data


@app.post("/api/chapter/{cid}/restore/{page_id}")
def restore_skipped_page(cid: str, page_id: str):
    """把被自动过滤的页恢复回章节：重新 OCR + 翻译 + 渲染，追加到 pages 末尾。"""
    data = _load_chapter(cid)
    skipped = data.get("skipped_pages") or []
    hit = next((s for s in skipped if s.get("page_id") == page_id), None)
    if not hit:
        raise HTTPException(404, "该页不在跳过列表中")
    src = UPLOADS / f"{page_id}.png"
    if not src.is_file():
        raise HTTPException(404, "跳过页的原图已丢失")
    img = read_image(src)
    lang = "ja" if str(data.get("source_lang") or "en").lower() == "ja" else "en"
    items = recognize(img, detect(img), source_lang=lang)
    for it in items:
        it["translation"] = it["text"]
    texts = [it["text"] for it in items if (it.get("text") or "").strip()]
    if texts:
        try:
            for it, zh in zip([i for i in items if (i.get("text") or "").strip()], translate_texts(texts)):
                it["translation"] = zh
        except Exception:
            pass
    for it in items:
        it["kind"] = classify_item(it)

    pid = page_id
    write_image(UPLOADS / f"{pid}.png", img)
    write_image(OUTPUTS / f"{pid}_overlay.png", render_overlay(img, items))
    page = {
        "page_id": pid,
        "name": hit.get("name", f"{pid}.png"),
        "width": int(img.shape[1]),
        "height": int(img.shape[0]),
        "image_url": f"/api/files/uploads/{pid}.png",
        "overlay_url": f"/api/files/outputs/{pid}_overlay.png",
        "items": items,
    }
    _render_page_final(page)

    data.setdefault("pages", []).append(page)
    data["skipped_pages"] = [s for s in skipped if s.get("page_id") != page_id]
    _save_chapter(cid, data)
    return data


class ChapterRename(BaseModel):
    title: str | None = None
    name: str | None = None


class BatchDelete(BaseModel):
    ids: list[str] = []


def _page_asset_files(pid: str) -> list[Path]:
    return [
        UPLOADS / f"{pid}.png",
        OUTPUTS / f"{pid}_clean.png",
        OUTPUTS / f"{pid}_final.png",
        OUTPUTS / f"{pid}_overlay.png",
    ]


def _delete_chapter_data(cid: str) -> bool:
    """删除章节 JSON、每页的原图/底图/效果图，以及该章的上传临时目录。"""
    f = CHAPTERS / f"{cid}.json"
    if not f.is_file():
        return False
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
    except Exception:
        data = {}
    for p in data.get("pages", []) or []:
        pid = p.get("page_id") or ""
        if not pid:
            continue
        for fp in _page_asset_files(pid):
            try:
                fp.unlink(missing_ok=True)
            except OSError:
                pass
    for fp in EXPORTS.glob(f"{cid}.*"):
        try:
            fp.unlink(missing_ok=True)
        except OSError:
            pass
    shutil.rmtree(UPLOADS / cid, ignore_errors=True)
    f.unlink(missing_ok=True)
    return True


@app.patch("/api/chapters/{cid}")
def rename_chapter(cid: str, body: ChapterRename):
    data = _load_chapter(cid)
    title = (body.title or body.name or "").strip()
    if not title:
        raise HTTPException(400, "章节名不能为空")
    if len(title) > 80:
        raise HTTPException(400, "章节名最多 80 个字")
    data["title"] = title
    _save_chapter(cid, data)
    return {"ok": True, "chapter_id": cid, "title": title}


@app.delete("/api/chapters/{cid}")
def delete_chapter(cid: str):
    if not _delete_chapter_data(cid):
        raise HTTPException(404, "章节不存在")
    return {"ok": True, "deleted": 1}


@app.post("/api/chapters/batch-delete")
def batch_delete_chapters(body: BatchDelete):
    ids = [str(i) for i in (body.ids or []) if i]
    deleted = sum(1 for cid in ids if _delete_chapter_data(cid))
    return {"ok": True, "deleted": deleted}


@app.patch("/api/chapter/{cid}/items")
def patch_item(cid: str, body: ItemPatch):
    data = _load_chapter(cid)
    page = _find_page(data, body.page_id)
    if body.index < 0 or body.index >= len(page["items"]):
        raise HTTPException(400, "条目越界")
    it = page["items"][body.index]
    if body.translation is not None:
        it["translation"] = body.translation
    if body.locked is not None:
        it["locked"] = body.locked
    if body.color is not None:
        c = body.color.strip()
        if c and not (len(c) == 7 and c.startswith("#")):
            raise HTTPException(400, "颜色格式应为 #RRGGBB")
        it["color"] = c or None
    _save_chapter(cid, data)
    return it


class NoiseCleanPayload(BaseModel):
    page_id: str | None = None
    threshold: float = 0.35


class RestoreItemsPayload(BaseModel):
    page_id: str
    items: list[dict] = []


@app.post("/api/chapter/{cid}/clean-noise")
def clean_noise(cid: str, body: NoiseCleanPayload):
    """清理低置信度噪点框：只删 score < threshold 且未锁定的条目，返回删除明细供前端撤销。"""
    data = _load_chapter(cid)
    targets = [p for p in data.get("pages", []) if body.page_id is None or p.get("page_id") == body.page_id]
    removed: list[dict] = []
    for p in targets:
        keep = []
        for i, it in enumerate(p.get("items", [])):
            low = float(it.get("score") or 1) < body.threshold
            if low and not it.get("locked"):
                removed.append({"page_id": p["page_id"], "index": i, "item": it})
            else:
                keep.append(it)
        p["items"] = keep
    if removed:
        _save_chapter(cid, data)
    return {"removed": removed, "count": len(removed)}


@app.post("/api/chapter/{cid}/restore-items")
def restore_items(cid: str, body: RestoreItemsPayload):
    """把 clean-noise 删掉的条目按原索引插回（前端 Ctrl+Z 撤销用）。"""
    data = _load_chapter(cid)
    page = _find_page(data, body.page_id)
    items = list(page.get("items", []))
    for entry in sorted(body.items, key=lambda x: int(x.get("index", 0))):
        idx = max(0, min(int(entry.get("index", 0)), len(items)))
        items.insert(idx, entry.get("item") or {})
    page["items"] = items
    _save_chapter(cid, data)
    return {"ok": True, "count": len(items)}


@app.post("/api/chapter/{cid}/retranslate")
def _refresh_empty_ocr_and_kind(pages: list[dict], source_lang: str) -> bool:
    """重译前补跑空文本框 OCR，并按最新规则刷新未锁定条目的 kind（对白/拟声词）。"""
    changed = False
    for p in pages:
        empty_idx = [
            i for i, it in enumerate(p.get("items") or [])
            if not it.get("locked") and not (it.get("text") or "").strip() and it.get("bbox")
        ]
        if empty_idx:
            src = UPLOADS / f"{p['page_id']}.png"
            if src.is_file():
                try:
                    img = read_image(src)
                    boxes = [p["items"][i] for i in empty_idx]
                    rec = recognize(img, boxes, source_lang=source_lang)
                    for i, r in zip(empty_idx, rec):
                        t = (r.get("text") or "").strip()
                        if t:
                            p["items"][i]["text"] = t
                            changed = True
                except Exception:
                    pass
        for it in p.get("items") or []:
            if not it.get("locked"):
                new_kind = classify_item(it)
                if it.get("kind") != new_kind:
                    it["kind"] = new_kind
                    changed = True
    return changed


def retranslate(cid: str, page_id: str | None = None):
    """重译指定页（或整章）中未锁定的条目；注入术语表。"""
    data = _load_chapter(cid)
    targets = [p for p in data["pages"] if (page_id is None or p["page_id"] == page_id)]
    lang = "ja" if str(data.get("source_lang") or "en").lower() == "ja" else "en"
    ocr_changed = _refresh_empty_ocr_and_kind(targets, lang)
    refs, texts = [], []
    for p in targets:
        for i, it in enumerate(p["items"]):
            if not it.get("locked") and it.get("text"):
                texts.append(it["text"])
                refs.append((p["page_id"], i))
    if texts:
        trans = translate_texts(texts, glossary=_load_glossary(), source_lang=lang)
        for (pid, i), t in zip(refs, trans):
            _find_page(data, pid)["items"][i]["translation"] = t
        _save_chapter(cid, data)
    elif ocr_changed:
        _save_chapter(cid, data)
    return {"updated": len(texts), "warning": translator.LAST_ERROR}


@app.post("/api/chapter/{cid}/polish")
def polish(cid: str, page_id: str | None = None):
    """单独触发「汉化组口吻润色」：只润色已有译文，跳过短句/锁定/重复句。"""
    data = _load_chapter(cid)
    targets = [p for p in data["pages"] if (page_id is None or p["page_id"] == page_id)]
    refs, texts = [], []
    for p in targets:
        for i, it in enumerate(p["items"]):
            if it.get("locked"):
                continue
            t = (it.get("translation") or "").strip()
            if t:
                texts.append(t)
                refs.append((p["page_id"], i))
    if not texts:
        return {"updated": 0, "warning": "没有可润色的译文（为空或已锁定）"}
    out = translator.polish_texts(texts, glossary=_load_glossary())
    changed = 0
    for (pid, i), t in zip(refs, out):
        it = _find_page(data, pid)["items"][i]
        if t and t != it.get("translation"):
            it["translation"] = t
            changed += 1
    if changed:
        _save_chapter(cid, data)
    return {"updated": changed, "warning": translator.LAST_ERROR}


@app.get("/api/fonts")
def list_fonts():
    """可用中文字体：项目 fonts/ 目录 + Windows 常见系统字体。

    返回 [{id, name, path, source}]，前端在「文字样式」里做下拉选择。
    """
    fonts = available_fonts(FONTS)
    return {"fonts": fonts, "default": default_font_path()}


def _load_glossary_raw() -> dict:
    """术语表原始结构 {groups: {组名: {英文: 中文}}, active: 组名}，兼容旧的平铺 dict。"""
    try:
        raw = json.loads(GLOSSARY.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {"groups": {}, "active": ""}
    if isinstance(raw, dict) and isinstance(raw.get("groups"), dict):
        groups = {
            str(k): {str(a): str(b) for a, b in (v or {}).items() if str(a).strip()}
            for k, v in raw["groups"].items()
        }
        active = str(raw.get("active") or (next(iter(groups), "")))
        return {"groups": groups, "active": active}
    if isinstance(raw, dict):
        flat = {str(k): str(v) for k, v in raw.items() if str(k).strip() and str(v).strip()}
        return {"groups": ({"默认": flat} if flat else {}), "active": "默认" if flat else ""}
    return {"groups": {}, "active": ""}


@app.get("/api/glossary")
def get_glossary():
    return _load_glossary_raw()


class GlossaryPayload(BaseModel):
    groups: dict[str, dict[str, str]] = {}
    active: str = ""


@app.put("/api/glossary")
def put_glossary(body: GlossaryPayload):
    groups = {
        str(k): {str(a): str(b) for a, b in (v or {}).items() if str(a).strip()}
        for k, v in (body.groups or {}).items()
    }
    if not groups:
        groups = {"默认": {}}
    active = body.active if body.active in groups else next(iter(groups))
    GLOSSARY.write_text(
        json.dumps({"groups": groups, "active": active}, ensure_ascii=False, indent=1),
        encoding="utf-8",
    )
    return {"ok": True, "count": len(groups.get(active) or {}), "groups": len(groups), "active": active}


class OnlineCfg(BaseModel):
    provider: str = "deepseek"
    api_key: str | None = None
    base_url: str = ""
    model: str = ""


class LocalCfg(BaseModel):
    framework: str = "ollama"
    base_url: str = ""
    model: str = ""
    concurrent: int | None = None
    performance: str | None = None
    gpu: bool | None = None


class TranslateCfg(BaseModel):
    target_lang: str | None = None
    style: str | None = None
    style_custom: str | None = None
    character_notes: str | None = None
    few_shot: str | None = None
    enable_polish: bool | None = None


class SettingsPayload(BaseModel):
    engine: str = "online"
    online: OnlineCfg = OnlineCfg()
    local: LocalCfg = LocalCfg()
    translate: TranslateCfg = TranslateCfg()


@app.get("/api/settings")
def get_settings():
    """当前翻译引擎设置（API Key 不回传，只返回掩码）。"""
    return st.public_settings()


@app.put("/api/settings")
def put_settings(body: SettingsPayload):
    """保存翻译引擎设置；api_key 传空/不传表示保留原值。"""
    st.save_settings(body.model_dump())
    return st.public_settings()


@app.post("/api/settings/test")
def test_settings(body: SettingsPayload):
    """用草稿配置真实翻译一句，验证在线/本地引擎是否可用。"""
    payload = body.model_dump()
    if (payload.get("engine") or "online") == "online" and not (
        (payload["online"].get("api_key") or "").strip()
    ):
        # 草稿里没重填密钥时，用已保存的密钥测试
        payload["online"]["api_key"] = st.load_settings()["online"].get("api_key") or ""
    return translator.test_engine(payload)


@app.get("/api/local/scan")
def scan_local_models():
    """探测本机可用的离线推理服务（Ollama / LM Studio / llama.cpp / vLLM）。"""
    return {"services": st.scan_local()}


# ---------------- 本机硬件检测与模型下载（本地模型向导） ----------------

_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _http_json(url: str, timeout: float = 1.5):
    """直连 JSON（绕过系统代理，本地 11434 不走代理）。"""
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    with _OPENER.open(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _gpu_info() -> tuple[str | None, float]:
    try:
        proc = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        line = next((l for l in (proc.stdout or "").splitlines() if l.strip()), "")
        name, _, mem = line.partition(",")
        name = name.strip()
        vram = round(float(mem.strip()) / 1024, 1) if mem.strip() else 0.0
        return (name or None), vram
    except Exception:
        return None, 0.0


def _total_ram_gb() -> float:
    try:
        class _MemStatusEx(ctypes.Structure):
            _fields_ = [
                ("dwLength", ctypes.c_uint32),
                ("dwMemoryLoad", ctypes.c_uint32),
                ("ullTotalPhys", ctypes.c_uint64),
                ("ullAvailPhys", ctypes.c_uint64),
                ("ullTotalPageFile", ctypes.c_uint64),
                ("ullAvailPageFile", ctypes.c_uint64),
                ("ullTotalVirtual", ctypes.c_uint64),
                ("ullAvailVirtual", ctypes.c_uint64),
                ("ullAvailExtendedVirtual", ctypes.c_uint64),
            ]

        status = _MemStatusEx()
        status.dwLength = ctypes.sizeof(_MemStatusEx)
        if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            return round(status.ullTotalPhys / (1024**3), 1)
    except Exception:
        pass
    try:
        with open("/proc/meminfo", encoding="utf-8") as f:
            for line in f:
                if line.startswith("MemTotal:"):
                    return round(int(line.split()[1]) / (1024**2), 1)
    except Exception:
        pass
    return 0.0


@app.get("/api/system/hardware")
def system_hardware():
    """检测显卡 / 内存与 Ollama 状态，供设置面板做模型适配提示。"""
    gpu_name, vram_gb = _gpu_info()
    ram_gb = _total_ram_gb()
    base = (st.load_settings()["local"].get("base_url") or "http://127.0.0.1:11434").strip()
    running = False
    installed: list[str] = []
    try:
        data = _http_json(base.rstrip("/") + "/api/tags", timeout=1.5)
        if isinstance(data, dict):
            running = True
            installed = sorted(
                str(m.get("name"))
                for m in (data.get("models") or [])
                if isinstance(m, dict) and m.get("name")
            )
    except Exception:
        running = False
    return {
        "gpu_name": gpu_name,
        "vram_gb": vram_gb,
        "ram_gb": ram_gb,
        "ollama_running": running,
        "installed_models": installed,
        "base_url": base,
    }


class LocalPullPayload(BaseModel):
    base_url: str = "http://127.0.0.1:11434"
    model: str


def _sse_frame(obj: dict) -> str:
    return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n"


def _iter_pull(base_url: str, model: str):
    """把 Ollama 的流式 pull 响应翻译成统一的 SSE 进度事件。"""
    url = base_url.rstrip("/") + "/api/pull"
    body = json.dumps({"model": model, "stream": True}).encode("utf-8")
    req = urllib.request.Request(
        url, data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with _OPENER.open(req, timeout=900) as resp:
            for raw in resp:
                line = raw.decode("utf-8", "ignore").strip()
                if not line:
                    continue
                try:
                    data = json.loads(line)
                except Exception:
                    continue
                status = str(data.get("status") or "")
                total = float(data.get("total") or 0)
                completed = float(data.get("completed") or 0)
                percent = round(completed / total * 100, 1) if total else None
                yield _sse_frame(
                    {
                        "stage": "pull",
                        "status": status,
                        "completed": completed,
                        "total": total,
                        "percent": percent,
                    }
                )
                if status == "success":
                    yield _sse_frame({"stage": "done", "status": "success", "percent": 100})
                    return
        yield _sse_frame({"stage": "done", "status": "success", "percent": 100})
    except Exception as exc:  # noqa: BLE001
        msg = str(exc)
        if "urlopen error" in msg or "refused" in msg.lower() or "timed out" in msg.lower():
            msg = "连不上 Ollama，请确认它已启动（默认 127.0.0.1:11434）"
        yield _sse_frame({"stage": "error", "message": msg[:200]})


@app.post("/api/local/pull")
def pull_local_model(payload: LocalPullPayload):
    """流式代理 Ollama 的模型下载；前端据此展示进度、网速与剩余时间。"""
    base = (payload.base_url or "http://127.0.0.1:11434").strip()
    model = (payload.model or "").strip()
    if not model:
        raise HTTPException(400, "缺少模型名")
    return StreamingResponse(
        _iter_pull(base, model),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/files/{kind}/{name}")
def get_file(kind: str, name: str):
    if kind not in {"uploads", "outputs", "exports"} or "/" in name or "\\" in name or ".." in name:
        raise HTTPException(400, "非法路径")
    path = (DATA / kind / name).resolve()
    if not path.is_file():
        raise HTTPException(404, "文件不存在")
    return FileResponse(path)


@app.post("/api/chapter/{cid}/preview")
async def preview_chapter(
    cid: str,
    request: Request,
    page_id: str | None = None,
    force_clean: bool = False,
    style: RenderStyle | None = Body(None),
):
    """生成单页或整章的汉化效果图，供前端预览确认后再导出。

    style 为可选的字体样式；擦字底图有缓存，改样式只会重排文字，不会重新翻译。
    客户端中途关闭（前端 AbortController）时，渲染线程会在下一页前停止。
    """
    data = _load_chapter(cid)
    targets = [p for p in data["pages"] if (page_id is None or p["page_id"] == page_id)]
    if not targets:
        raise HTTPException(404, "页面不存在")

    stop = threading.Event()
    finished = threading.Event()

    async def watch_disconnect():
        while not finished.is_set():
            try:
                if await request.is_disconnected():
                    stop.set()
                    return
            except Exception:  # noqa: BLE001
                return
            await asyncio.sleep(0.3)

    watcher = asyncio.create_task(watch_disconnect())
    try:
        pairs = await asyncio.to_thread(
            _render_pages_parallel, targets, _style_dict(style), None, stop, force_clean
        )
    finally:
        finished.set()
        watcher.cancel()

    rendered = [
        {
            "page_id": p["page_id"],
            "final_url": p.get("final_url"),
            "clean_url": p.get("clean_url"),
        }
        for p, _done in pairs
        if p.get("final_url")
    ]
    _save_chapter(cid, data)
    if page_id is not None:
        if not rendered:
            raise HTTPException(400, "原图缺失，无法渲染效果图")
        out = rendered[0]
        # 文字块 + 无字底图：前端人工干预编辑用
        out["blocks"] = item_blocks(targets[0]["items"], _style_dict(style))
        out["width"] = targets[0].get("width")
        out["height"] = targets[0].get("height")
        return out
    return {"pages": rendered, "count": len(rendered)}


class TranslateOnePayload(BaseModel):
    text: str
    glossary: dict[str, str] | None = None


@app.post("/api/translate")
def translate_one(body: TranslateOnePayload):
    """单句翻译：人工编辑里「重翻此句」，只翻这一句，不整页重跑。"""
    text = (body.text or "").strip()
    if not text:
        return {"translation": ""}
    glossary = body.glossary if body.glossary is not None else _load_glossary()
    try:
        out = translate_texts([text], glossary)
        return {"translation": (out[0] if out else "")}
    except Exception as e:  # noqa: BLE001
        raise HTTPException(500, f"翻译失败：{e}")


@app.post("/api/chapter/{cid}/export")
def export_chapter(cid: str, format: str = "pdf", font_style: str = ""):
    """整章擦字 + 嵌字，导出 PDF 或 CBZ；font_style 可选，保持与预览一致的字体样式。"""
    data = _load_chapter(cid)
    style = _parse_font_style(font_style)
    pages = [done for _p, done in _render_pages_parallel(data["pages"], style) if done is not None]
    if not pages:
        raise HTTPException(400, "没有可导出的页面")
    _save_chapter(cid, data)
    fmt = "zip" if format.lower() in ("cbz", "zip") else format.lower()
    out = EXPORTS / f"{cid}.{fmt}"
    export_pages(pages, fmt, out)
    return {"url": f"/api/files/exports/{out.name}", "format": fmt, "pages": len(pages)}


# ---------- SSE 流式进度 ----------


def _sse_stream(run, request=None, background=None):
    """把 run(emit, stop) 放到工作线程执行，边跑边用 SSE 推送进度事件。

    emit(dict) 推一条 data 事件；stop 在客户端断开时置位，run 内部应尽快退出。
    工作线程的队列经桥接线程转入 asyncio 队列，协程每 0.5 秒检查一次连接，
    断开即停掉工作线程，避免白跑并落盘半成品。
    """
    q: queue.Queue = queue.Queue()
    stop = threading.Event()
    aq: asyncio.Queue = asyncio.Queue()

    def worker():
        try:
            run(q.put, stop)
        except Exception as e:  # noqa: BLE001
            q.put(
                {
                    "stage": "error",
                    "percent": 0,
                    "message": f"处理失败：{e}",
                    "error": f"{type(e).__name__}: {e}",
                }
            )
        finally:
            q.put(None)

    def pump(loop):
        while True:
            ev = q.get()
            try:
                loop.call_soon_threadsafe(aq.put_nowait, ev)
            except RuntimeError:  # 事件循环已关闭
                return
            if ev is None:
                return

    async def gen():
        loop = asyncio.get_running_loop()
        threading.Thread(target=worker, daemon=True).start()
        threading.Thread(target=pump, args=(loop,), daemon=True).start()
        try:
            yield ": connected\n\n"
            idle = 0.0
            while True:
                try:
                    ev = await asyncio.wait_for(aq.get(), timeout=0.5)
                except asyncio.TimeoutError:
                    idle += 0.5
                    if idle >= 10:
                        idle = 0.0
                        yield ": ping\n\n"
                    if request is not None and await request.is_disconnected():
                        stop.set()
                        break
                    continue
                idle = 0.0
                if ev is None:
                    break
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        finally:
            stop.set()

    return StreamingResponse(
        gen(),
        media_type="text/event-stream",
        background=background,
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


def _translate_mode() -> str:
    return "local" if (st.load_settings() or {}).get("engine") == "local" else "online"


def _stream_retranslate(cid: str, page_id: str | None, style: dict | None, emit, stop):
    data = _load_chapter(cid)
    targets = [p for p in data["pages"] if (page_id is None or p["page_id"] == page_id)]
    lang = "ja" if str(data.get("source_lang") or "en").lower() == "ja" else "en"
    ocr_changed = _refresh_empty_ocr_and_kind(targets, lang)
    jobs = [
        (p, i, it)
        for p in targets
        for i, it in enumerate(p["items"])
        if not it.get("locked") and (it.get("text") or "").strip()
    ]
    if not jobs:
        emit(
            {
                "stage": "done",
                "percent": 100,
                "message": "没有需要重译的条目",
                "data": {"pages": [], "updated": 0},
            }
        )
        return

    total = len(jobs)
    if _translate_mode() == "local":
        emit(
            {
                "stage": "loading_model",
                "percent": 36,
                "message": "正在连接本地模型（首次冷启动较慢）…",
            }
        )
    else:
        emit({"stage": "translating", "percent": 40, "message": "正在请求在线模型…"})

    def on_progress(done, _total, latest, skipped=0, stage="translating"):
        if stop.is_set():
            return
        if stage == "polish":
            if done < _total:
                msg = f"正在进行汉化组口语润色（{done}/{_total} 句）…"
            else:
                msg = "正在进行汉化组口语润色…"
            emit(
                {
                    "stage": "polish",
                    "percent": 88,
                    "current": done,
                    "total": _total,
                    "message": msg,
                    "preview": latest or "",
                }
            )
            return
        suffix = f"（已去重跳过 {skipped} 句重复文本）" if skipped else ""
        if done < _total:
            msg = f"正在翻译第 {done}/{_total} 句{suffix}…"
        else:
            msg = f"正在整理译文…{suffix}"
        emit(
            {
                "stage": "translating",
                "percent": round(40 + 50 * done / max(1, _total)),
                "current": done,
                "total": _total,
                "skipped": skipped,
                "message": msg,
                "preview": latest or "",
            }
        )

    trans = translate_texts_stream(
        [it["text"] for _, _, it in jobs],
        glossary=_load_glossary(),
        on_progress=on_progress,
        source_lang=lang,
    )
    for (p, i, it), zh in zip(jobs, trans):
        p["items"][i]["translation"] = zh
    _save_chapter(cid, data)

    if targets:
        emit(
            {
                "stage": "render",
                "percent": 90,
                "page_count": len(targets),
                "message": f"正在擦字并嵌字（{len(targets)} 页并行）…",
            }
        )

        def on_page(done, total_pages):
            if stop.is_set():
                return
            emit(
                {
                    "stage": "render",
                    "percent": 90 + round(10 * done / max(1, total_pages)),
                    "page_count": total_pages,
                    "message": f"正在擦字并嵌字（{done}/{total_pages} 页）…",
                }
            )

        _render_pages_parallel(targets, style, on_progress=on_page, force_clean=ocr_changed)
    _save_chapter(cid, data)

    emit(
        {
            "stage": "done",
            "percent": 100,
            "message": "翻译完成",
            "data": {
                "pages": [
                    {"page_id": p["page_id"], "items": p["items"], "final_url": p.get("final_url")}
                    for p in targets
                ],
                "updated": total,
                "warning": translator.LAST_ERROR,
            },
        }
    )


def _stream_upload(
    cid: str,
    saved,
    auto_slice: bool,
    style: dict | None,
    emit,
    stop,
    skip_no_text=False,
    skip_draft=False,
    source_lang: str = "en",
):
    pages = []
    for dst, orig in saved:
        loaded = load_pages([dst])
        if not loaded:
            continue
        for name, img in loaded:
            pages.append((orig if len(loaded) == 1 else f"{Path(orig).stem}_{name}", img))
    if not pages:
        raise RuntimeError("没有解析出任何页面")

    slices = []
    for name, img in pages:
        h = img.shape[0]
        ranges = find_slices(img) if (auto_slice and h > 2400) else [(0, h)]
        for i, (y0, y1) in enumerate(ranges):
            sub = img[y0:y1].copy()
            pname = name if len(ranges) == 1 else f"{Path(name).stem}_slice{i + 1:02d}.png"
            slices.append((pname, sub))
    total = len(slices)

    def on_page(done, total_):
        if stop.is_set():
            return
        emit(
            {
                "stage": "detect",
                "percent": 3 + round(12 * done / max(1, total_)),
                "page_index": done - 1,
                "page_count": total_,
                "message": f"正在检测文字区域（{done}/{total_} 页）…",
            }
        )

    processed, pre_skipped = _process_pages(
        slices, False, skip_draft=skip_draft, on_page=on_page, source_lang=source_lang
    )
    if stop.is_set():
        return
    if processed:
        emit({"stage": "ocr", "percent": 35, "message": f"原文识别完成（{len(processed)} 页）"})
    processed, skipped_meta = _filter_processed(processed, skip_no_text, skip_draft)
    if not processed:
        raise RuntimeError("所有页面都被过滤了：请关闭过滤开关或换一组图片")
    skipped_meta = [(n, img, "疑似草稿图") for n, img, _ in pre_skipped] + skipped_meta
    skipped_pages = _materialize_skipped(skipped_meta)

    jobs = [
        (items, i)
        for _, _, items in processed
        for i in range(len(items))
        if (items[i].get("text") or "").strip()
    ]
    if jobs:
        if _translate_mode() == "local":
            emit(
                {
                    "stage": "loading_model",
                    "percent": 36,
                    "message": "正在加载本地模型（首次冷启动较慢）…",
                }
            )
        else:
            emit({"stage": "translating", "percent": 40, "message": "正在请求在线模型…"})

        def on_tr(done, t, latest, skipped=0, stage="translating"):
            if stop.is_set():
                return
            if stage == "polish":
                if done < t:
                    msg = f"正在进行汉化组口语润色（{done}/{t} 句）…"
                else:
                    msg = "正在进行汉化组口语润色…"
                emit(
                    {
                        "stage": "polish",
                        "percent": 88,
                        "current": done,
                        "total": t,
                        "message": msg,
                        "preview": latest or "",
                    }
                )
                return
            suffix = f"（已去重跳过 {skipped} 句重复文本）" if skipped else ""
            if done < t:
                msg = f"正在翻译第 {done}/{t} 句{suffix}…"
            else:
                msg = f"正在整理译文…{suffix}"
            emit(
                {
                    "stage": "translating",
                    "percent": 40 + round(50 * done / max(1, t)),
                    "current": done,
                    "total": t,
                    "skipped": skipped,
                    "message": msg,
                    "preview": latest or "",
                }
            )

        trans = translate_texts_stream(
            [items[i]["text"] for items, i in jobs],
            glossary=_load_glossary(),
            on_progress=on_tr,
            source_lang=source_lang,
        )
        for (items, i), zh in zip(jobs, trans):
            items[i]["translation"] = zh

    for _, _, items in processed:
        for it in items:
            it["kind"] = classify_item(it)

    out_pages = []
    for pname, sub, items in processed:
        if stop.is_set():
            return
        pid = uuid.uuid4().hex[:12]
        write_image(UPLOADS / f"{pid}.png", sub)
        write_image(OUTPUTS / f"{pid}_overlay.png", render_overlay(sub, items))
        out_pages.append(
            {
                "page_id": pid,
                "name": pname,
                "width": int(sub.shape[1]),
                "height": int(sub.shape[0]),
                "image_url": f"/api/files/uploads/{pid}.png",
                "overlay_url": f"/api/files/outputs/{pid}_overlay.png",
                "items": items,
            }
        )
    if out_pages:
        emit(
            {
                "stage": "render",
                "percent": 90,
                "page_count": len(out_pages),
                "message": f"正在擦字并嵌字（{len(out_pages)} 页并行）…",
            }
        )

        def on_page(done, total_pages):
            if stop.is_set():
                return
            emit(
                {
                    "stage": "render",
                    "percent": 90 + round(10 * done / max(1, total_pages)),
                    "page_count": total_pages,
                    "message": f"正在擦字并嵌字（{done}/{total_pages} 页）…",
                }
            )

        _render_pages_parallel(out_pages, style, on_progress=on_page)

    data = {"chapter_id": cid, "pages": out_pages, "skipped_pages": skipped_pages}
    _save_chapter(cid, data)
    emit({"stage": "done", "percent": 100, "message": "完成", "data": data, "warning": translator.LAST_ERROR})


@app.post("/api/chapter/stream")
async def chapter_stream(
    request: Request,
    files: list[UploadFile] = File(...),
    auto_slice: bool = True,
    font_style: str = Form(""),
    skip_no_text: bool = False,
    skip_draft: bool = False,
    source_lang: str = "en",
):
    """流式导入：SSE 推送 detect / ocr / loading_model / translating / render 进度。

    font_style（可选）为 JSON 字符串，例如 {"font_size_mode":"fixed","font_size":28}。
    """
    style = _parse_font_style(font_style)
    cid = uuid.uuid4().hex[:12]
    tmp = UPLOADS / cid
    tmp.mkdir(parents=True, exist_ok=True)
    saved = []
    for f in files:
        suffix = Path(f.filename or "").suffix.lower()
        if suffix not in ALLOWED_EXTS:
            raise HTTPException(400, f"不支持的格式: {suffix}")
        orig = Path(f.filename or "page").name
        dst = tmp / f"{uuid.uuid4().hex[:8]}_{orig}"
        dst.write_bytes(await f.read())
        saved.append((dst, orig))
    lang = "ja" if str(source_lang).lower() == "ja" else "en"
    return _sse_stream(
        lambda emit, stop: _stream_upload(
            cid,
            saved,
            auto_slice,
            style,
            emit,
            stop,
            skip_no_text=skip_no_text,
            skip_draft=skip_draft,
            source_lang=lang,
        ),
        request,
        BackgroundTask(shutil.rmtree, str(tmp), True),
    )


@app.post("/api/chapter/{cid}/retranslate/stream")
async def retranslate_stream(
    cid: str,
    request: Request,
    page_id: str | None = None,
    font_style: str = "",
):
    """流式重译：SSE 推送逐句翻译进度与逐页渲染进度。"""
    _load_chapter(cid)
    style = _parse_font_style(font_style)
    return _sse_stream(lambda emit, stop: _stream_retranslate(cid, page_id, style, emit, stop), request)

# ---- 磁盘缓存统计与清理 ----

def _human_size(n: int) -> str:
    size = float(max(0, n))
    for unit in ("B", "KB", "MB", "GB"):
        if size < 1024 or unit == "GB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.2f} {unit}"
        size /= 1024
    return f"{size:.2f} GB"


def _dir_usage(path: Path) -> tuple[int, int]:
    count = 0
    total = 0
    if path.is_dir():
        for p in path.rglob("*"):
            if p.is_file():
                try:
                    total += p.stat().st_size
                    count += 1
                except OSError:
                    continue
    return count, total


def _referenced_page_ids() -> set[str]:
    refs: set[str] = set()
    for f in CHAPTERS.glob("*.json"):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        for key in ("pages", "skipped_pages"):
            for pg in d.get(key, []) or []:
                pid = pg.get("page_id")
                if pid:
                    refs.add(str(pid))
    return refs


def _orphan_files() -> list[Path]:
    """不再属于任何现有章节的单页图片（底图/效果图/叠加图/原图）。"""
    refs = _referenced_page_ids()
    out: list[Path] = []
    for p in OUTPUTS.glob("*"):
        if not p.is_file():
            continue
        m = re.match(r"^([0-9a-f]{6,})_(final|clean|overlay)\.png$", p.name)
        if m and m.group(1) not in refs:
            out.append(p)
    for p in UPLOADS.glob("*.png"):
        if p.stem not in refs:
            out.append(p)
    return out


def _storage_snapshot() -> dict:
    uploads_c, uploads_b = _dir_usage(UPLOADS)
    outputs_c, outputs_b = _dir_usage(OUTPUTS)
    exports_c, exports_b = _dir_usage(EXPORTS)
    chapters_c, chapters_b = _dir_usage(CHAPTERS)
    orphans = _orphan_files()
    orphan_b = 0
    for p in orphans:
        try:
            orphan_b += p.stat().st_size
        except OSError:
            pass
    total_b = uploads_b + outputs_b + exports_b + chapters_b
    total_c = uploads_c + outputs_c + exports_c + chapters_c
    return {
        "uploads": {"count": uploads_c, "bytes": uploads_b, "human": _human_size(uploads_b)},
        "outputs": {"count": outputs_c, "bytes": outputs_b, "human": _human_size(outputs_b)},
        "exports": {"count": exports_c, "bytes": exports_b, "human": _human_size(exports_b)},
        "chapters": {"count": chapters_c, "bytes": chapters_b, "human": _human_size(chapters_b)},
        "total": {"count": total_c, "bytes": total_b, "human": _human_size(total_b)},
        "cleanable": {
            "bytes": exports_b + orphan_b,
            "human": _human_size(exports_b + orphan_b),
            "exports_bytes": exports_b,
            "orphan_bytes": orphan_b,
            "orphans": len(orphans),
        },
    }


class StorageCleanup(BaseModel):
    targets: list[str] = []


@app.get("/api/storage/stats")
def storage_stats():
    """缓存占用统计（含可安全清理的空间）。"""
    return _storage_snapshot()


@app.post("/api/storage/cleanup")
def storage_cleanup(body: StorageCleanup = StorageCleanup()):
    """默认清理导出包 + 孤立残留图；保留现有章节的正常数据。"""
    targets = [t for t in (body.targets or []) if t in ("exports", "orphans")]
    if not targets:
        targets = ["exports", "orphans"]
    freed = 0
    files = 0
    if "exports" in targets:
        for p in EXPORTS.rglob("*"):
            if p.is_file():
                try:
                    freed += p.stat().st_size
                    p.unlink()
                    files += 1
                except OSError:
                    continue
    if "orphans" in targets:
        for p in _orphan_files():
            try:
                freed += p.stat().st_size
                p.unlink()
                files += 1
            except OSError:
                continue
    return {
        "ok": True,
        "freed_bytes": freed,
        "freed": _human_size(freed),
        "files": files,
        "stats": _storage_snapshot(),
    }


@app.get("/api/ocr/status")
def ocr_models_status():
    """各源语言 OCR 模型就绪状态，供前端做安装提示。"""
    from . import pipeline as _pipeline  # noqa: PLC0415

    return _pipeline.ocr_status()


# ---- 生产环境 / 懒人包：直接托管 frontend/dist 静态页面（免 Node.js） ----
FRONTEND_DIST = ROOT / "frontend" / "dist"
if (FRONTEND_DIST / "index.html").is_file():
    from fastapi.staticfiles import StaticFiles  # noqa: PLC0415

    _assets_dir = FRONTEND_DIST / "assets"
    if _assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="frontend-assets")

    @app.get("/", include_in_schema=False)
    def serve_frontend_root():
        return FileResponse(str(FRONTEND_DIST / "index.html"))

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            raise HTTPException(404, "Not Found")
        target = (FRONTEND_DIST / full_path).resolve()
        try:
            target.relative_to(FRONTEND_DIST.resolve())
        except ValueError:
            raise HTTPException(404, "Not Found")
        if target.is_file():
            return FileResponse(str(target))
        return FileResponse(str(FRONTEND_DIST / "index.html"))
