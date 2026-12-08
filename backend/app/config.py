import json
import os
from pathlib import Path
from typing import Literal, Optional
from pydantic import BaseModel

from ..paths import app_root

ROOT_DIR = app_root()
DATA_DIR = ROOT_DIR / "data"
PROJECTS_DIR = DATA_DIR / "projects"
CONFIG_FILE = DATA_DIR / "config.json"
DB_FILE = DATA_DIR / "comic_translator.db"

DATA_DIR.mkdir(parents=True, exist_ok=True)
PROJECTS_DIR.mkdir(parents=True, exist_ok=True)


class AppConfig(BaseModel):
    api_key: str = ""
    base_url: str = ""
    model_name: str = "gemini-2.5-flash"
    sfx_mode: Literal["annotate", "replace", "skip"] = "annotate"
    translation_style: Literal["colloquial", "literal", "custom"] = "colloquial"
    custom_prompt: str = ""
    max_concurrency: int = 2
    font_path: str = ""


def load_config() -> AppConfig:
    if CONFIG_FILE.exists():
        try:
            data = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            cfg = AppConfig(**data)
            if not cfg.api_key:
                cfg.api_key = os.environ.get("GEMINI_API_KEY", "")
            return cfg
        except Exception:
            pass
    return AppConfig(api_key=os.environ.get("GEMINI_API_KEY", ""))


def save_config(cfg: AppConfig) -> AppConfig:
    CONFIG_FILE.write_text(
        cfg.model_dump_json(indent=2),
        encoding="utf-8",
    )
    return cfg
