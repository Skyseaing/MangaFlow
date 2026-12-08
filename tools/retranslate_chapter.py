# -*- coding: utf-8 -*-
"""重译指定章节的所有页（跳过 locked），用于修复超时占位的那一章。"""
import json
import sys
import urllib.request

BASE = "http://127.0.0.1:8018"
CID = sys.argv[1] if len(sys.argv) > 1 else "bd647f5cbf78"

ch = json.load(urllib.request.urlopen(f"{BASE}/api/chapter/{CID}"))
pages = ch.get("pages") or []
print(f"chapter={CID} pages={len(pages)}", flush=True)

ok = 0
fail = 0
for i, pg in enumerate(pages):
    items = pg.get("items") or []
    if not items:
        continue
    pid = pg["page_id"]
    req = urllib.request.Request(
        f"{BASE}/api/chapter/{CID}/retranslate?page_id={pid}", method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            data = json.load(r)
        ok += 1
        print(f"[{i+1}/{len(pages)}] ok items={len(data.get('items') or [])} warning={data.get('warning')}", flush=True)
    except Exception as e:  # noqa: BLE001
        fail += 1
        print(f"[{i+1}/{len(pages)}] FAIL {e}", flush=True)

print(f"DONE ok={ok} fail={fail}", flush=True)
