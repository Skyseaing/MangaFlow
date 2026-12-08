"""项目根目录解析。

开发环境：项目根（backend 包的上一级）。
懒人包（PyInstaller 打包后）：优先使用环境变量 COMIC_BASE_DIR（exe 所在目录），
让 data/、models/、fonts/、frontend/dist 都跟随 exe 的位置走。
"""
from __future__ import annotations

import os
from pathlib import Path


def app_root() -> Path:
    env = os.environ.get("COMIC_BASE_DIR")
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parent.parent
