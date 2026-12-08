import json
import sqlite3
import time
from typing import Any, Dict, List, Optional
from .config import DB_FILE


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_FILE), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                source_type TEXT NOT NULL,
                is_webtoon INTEGER DEFAULT 0,
                glossary_json TEXT DEFAULT '{}',
                created_at REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS pages (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                page_index INTEGER NOT NULL,
                slice_group TEXT DEFAULT '',
                slice_index INTEGER DEFAULT 0,
                original_path TEXT NOT NULL,
                clean_path TEXT DEFAULT '',
                translated_path TEXT DEFAULT '',
                status TEXT DEFAULT 'pending',
                error_msg TEXT DEFAULT '',
                bubbles_json TEXT DEFAULT '[]',
                width INTEGER DEFAULT 0,
                height INTEGER DEFAULT 0,
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            """
        )
        conn.commit()
    finally:
        conn.close()


def create_project(project_id: str, name: str, source_type: str, is_webtoon: bool = False) -> Dict[str, Any]:
    conn = get_conn()
    now = time.time()
    try:
        conn.execute(
            "INSERT INTO projects (id, name, source_type, is_webtoon, glossary_json, created_at) VALUES (?, ?, ?, ?, '{}', ?)",
            (project_id, name, source_type, 1 if is_webtoon else 0, now),
        )
        conn.commit()
        return {
            "id": project_id,
            "name": name,
            "source_type": source_type,
            "is_webtoon": is_webtoon,
            "glossary": {},
            "created_at": now,
        }
    finally:
        conn.close()


def list_projects() -> List[Dict[str, Any]]:
    conn = get_conn()
    try:
        rows = conn.execute(
            """
            SELECT p.*,
                   COUNT(pg.id) AS total_pages,
                   SUM(CASE WHEN pg.status = 'done' THEN 1 ELSE 0 END) AS done_pages
            FROM projects p
            LEFT JOIN pages pg ON p.id = pg.project_id
            GROUP BY p.id
            ORDER BY p.created_at DESC
            """
        ).fetchall()
        result = []
        for r in rows:
            d = dict(r)
            d["is_webtoon"] = bool(d["is_webtoon"])
            d["glossary"] = json.loads(d.pop("glossary_json") or "{}")
            d["done_pages"] = d["done_pages"] or 0
            result.append(d)
        return result
    finally:
        conn.close()


def get_project(project_id: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        r = conn.execute("SELECT * FROM projects WHERE id = ?", (project_id,)).fetchone()
        if not r:
            return None
        d = dict(r)
        d["is_webtoon"] = bool(d["is_webtoon"])
        d["glossary"] = json.loads(d.pop("glossary_json") or "{}")
        return d
    finally:
        conn.close()


def update_glossary(project_id: str, glossary: Dict[str, str]) -> None:
    conn = get_conn()
    try:
        conn.execute(
            "UPDATE projects SET glossary_json = ? WHERE id = ?",
            (json.dumps(glossary, ensure_ascii=False), project_id),
        )
        conn.commit()
    finally:
        conn.close()


def delete_project(project_id: str) -> None:
    conn = get_conn()
    try:
        conn.execute("DELETE FROM pages WHERE project_id = ?", (project_id,))
        conn.execute("DELETE FROM projects WHERE id = ?", (project_id,))
        conn.commit()
    finally:
        conn.close()


def add_page(
    page_id: str,
    project_id: str,
    page_index: int,
    original_path: str,
    width: int,
    height: int,
    slice_group: str = "",
    slice_index: int = 0,
) -> None:
    conn = get_conn()
    try:
        conn.execute(
            """
            INSERT INTO pages (id, project_id, page_index, slice_group, slice_index, original_path, width, height)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (page_id, project_id, page_index, slice_group, slice_index, original_path, width, height),
        )
        conn.commit()
    finally:
        conn.close()


def list_pages(project_id: str) -> List[Dict[str, Any]]:
    conn = get_conn()
    try:
        rows = conn.execute(
            "SELECT * FROM pages WHERE project_id = ? ORDER BY page_index ASC",
            (project_id,),
        ).fetchall()
        res = []
        for r in rows:
            d = dict(r)
            d["bubbles"] = json.loads(d.pop("bubbles_json") or "[]")
            res.append(d)
        return res
    finally:
        conn.close()


def get_page(page_id: str) -> Optional[Dict[str, Any]]:
    conn = get_conn()
    try:
        r = conn.execute("SELECT * FROM pages WHERE id = ?", (page_id,)).fetchone()
        if not r:
            return None
        d = dict(r)
        d["bubbles"] = json.loads(d.pop("bubbles_json") or "[]")
        return d
    finally:
        conn.close()


def update_page(
    page_id: str,
    status: Optional[str] = None,
    clean_path: Optional[str] = None,
    translated_path: Optional[str] = None,
    bubbles: Optional[List[Dict[str, Any]]] = None,
    error_msg: Optional[str] = None,
) -> None:
    fields = []
    values: List[Any] = []
    if status is not None:
        fields.append("status = ?")
        values.append(status)
    if clean_path is not None:
        fields.append("clean_path = ?")
        values.append(clean_path)
    if translated_path is not None:
        fields.append("translated_path = ?")
        values.append(translated_path)
    if bubbles is not None:
        fields.append("bubbles_json = ?")
        values.append(json.dumps(bubbles, ensure_ascii=False))
    if error_msg is not None:
        fields.append("error_msg = ?")
        values.append(error_msg)
    if not fields:
        return
    values.append(page_id)
    conn = get_conn()
    try:
        conn.execute(f"UPDATE pages SET {', '.join(fields)} WHERE id = ?", values)
        conn.commit()
    finally:
        conn.close()
