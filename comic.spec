# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller 打包配置：漫画汉化器懒人版（onedir，无控制台）。"""
from PyInstaller.utils.hooks import collect_submodules

hidden = (
    collect_submodules("backend")
    + collect_submodules("uvicorn")
    + ["pystray._win32", "pymupdf"]
)

a = Analysis(
    ["launcher.py"],
    pathex=["."],
    binaries=[],
    datas=[],
    hiddenimports=hidden,
    hookspath=[],
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "pandas", "scipy", "notebook", "IPython"],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="漫画汉化器",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    icon="build/comic.ico",
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="漫画汉化器",
)
