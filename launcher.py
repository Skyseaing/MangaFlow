"""漫画汉化器 · 懒人启动器。

双击即用：自动选端口 → 启动本地服务 → 打开浏览器。
打包后（PyInstaller）是安静模式，右下角托盘里可以「打开页面 / 退出」。

开发环境直接运行：python launcher.py（默认不带托盘，Ctrl+C 退出）
带托盘调试：python launcher.py --tray
"""
from __future__ import annotations

import ctypes
import json
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

APP_NAME = "漫画汉化器"
DEFAULT_PORT = 8018
PORT_SPAN = 40
LOG_NAME = "launcher.log"


def app_dir() -> Path:
    """exe 所在目录（打包后）或项目根（开发环境）。"""
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


BASE = app_dir()


def log(msg: str) -> None:
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        data = BASE / "data"
        data.mkdir(parents=True, exist_ok=True)
        with (data / LOG_NAME).open("a", encoding="utf-8") as fh:
            fh.write(f"[{stamp}] {msg}\n")
    except OSError:
        pass
    if not getattr(sys, "frozen", False):
        print(msg)


def message_box(text: str) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(0, text, APP_NAME, 0x10)
    except Exception:  # noqa: BLE001
        pass


def health(port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1.5) as resp:
            return resp.status == 200 and json.loads(resp.read().decode("utf-8")).get("ok") is True
    except Exception:  # noqa: BLE001
        return False


def find_running() -> int | None:
    """找已经跑起来的实例（默认端口附近的健康检查）。"""
    for port in range(DEFAULT_PORT, DEFAULT_PORT + PORT_SPAN):
        if health(port):
            return port
    return None


def pick_port() -> int:
    for port in range(DEFAULT_PORT, DEFAULT_PORT + PORT_SPAN):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
                return port
            except OSError:
                continue
    raise RuntimeError(f"从 {DEFAULT_PORT} 起连续 {PORT_SPAN} 个端口都被占用")


def wait_ready(port: int, timeout: float = 150.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        if health(port):
            return True
        time.sleep(0.4)
    return False


def serve(port: int) -> None:
    import io
    import traceback

    # windowed（无控制台）模式下 stdout/stderr 为 None，uvicorn 日志会崩，先兜底
    if sys.stdout is None:
        sys.stdout = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = io.TextIOWrapper(io.BytesIO(), encoding="utf-8")
    os.environ["COMIC_BASE_DIR"] = str(BASE)
    try:
        import uvicorn  # noqa: PLC0415
        from backend.main import app  # noqa: PLC0415

        uvicorn.run(app, host="127.0.0.1", port=port, log_config=None, access_log=False)
    except Exception:  # noqa: BLE001
        log("服务启动失败：\n" + traceback.format_exc())


def make_icon():
    from PIL import Image, ImageDraw, ImageFont  # noqa: PLC0415

    img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((2, 2, 62, 62), radius=14, fill="#e0523d")
    try:
        font = ImageFont.truetype("C:/Windows/Fonts/msyh.ttc", 34)
        draw.text((32, 34), "汉", font=font, fill="white", anchor="mm")
    except Exception:  # noqa: BLE001
        draw.ellipse((20, 20, 44, 44), fill="white")
    return img


def run_tray(port: int) -> None:
    import pystray  # noqa: PLC0415

    url = f"http://127.0.0.1:{port}"

    def open_page(tray_icon, _item):
        webbrowser.open(url)

    def quit_app(tray_icon, _item):
        tray_icon.stop()

    tray = pystray.Icon(
        "comic-translator",
        make_icon(),
        APP_NAME,
        menu=pystray.Menu(
            pystray.MenuItem("打开页面", open_page, default=True),
            pystray.MenuItem("退出", quit_app),
        ),
    )
    tray.run()


def main() -> int:
    os.environ.setdefault("COMIC_BASE_DIR", str(BASE))
    log(f"启动器启动：{BASE}")

    running = find_running()
    if running:
        log(f"已有实例在 {running}，直接打开浏览器")
        webbrowser.open(f"http://127.0.0.1:{running}")
        return 0

    try:
        port = pick_port()
        log(f"使用端口 {port}")
        threading.Thread(target=serve, args=(port,), daemon=True).start()
        if not wait_ready(port):
            raise RuntimeError("服务启动超时，详情见 data/launcher.log")
    except Exception as exc:  # noqa: BLE001
        log(f"启动失败：{exc}")
        message_box(f"{APP_NAME} 启动失败：\n{exc}\n\n日志文件：{BASE / 'data' / LOG_NAME}")
        return 1

    url = f"http://127.0.0.1:{port}"
    webbrowser.open(url)
    log(f"服务就绪：{url}")

    want_tray = getattr(sys, "frozen", False) or "--tray" in sys.argv
    if want_tray:
        try:
            run_tray(port)
            log("启动器退出")
            return 0
        except Exception as exc:  # noqa: BLE001
            log(f"托盘不可用：{exc}")

    log(f"服务运行中：{url}（关闭本进程即退出）")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        log("收到退出信号")
    log("启动器退出")
    return 0


if __name__ == "__main__":
    sys.exit(main())
