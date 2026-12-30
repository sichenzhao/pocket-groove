"""Private flat file store. Only server-generated IDs are used for file paths."""
import json
import os
import re
import secrets
import shutil
import tempfile
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent / ".pocket-groove"
ID = r"[a-f0-9]{32}"
LIMITS = {"audio":250, "image":20, "midi":20, "chart":10}


def atomic(path, write):
    with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as f:
        try:
            write(f)
            f.flush()
            os.fsync(f.fileno())
            os.replace(f.name, path)
        finally:
            Path(f.name).unlink(missing_ok=True)


def metadata(key):
    if not re.fullmatch(ID, key):
        raise ValueError("无效编号")
    return json.loads((ROOT / (key+".json")).read_bytes())


def save(handler, kind, key):
    size = int(handler.headers.get("Content-Length", 0))
    if not 0 < size <= LIMITS[kind]*1024**2:
        raise ValueError("文件为空或过大")
    ROOT.mkdir(mode=0o700, exist_ok=True)
    if key:
        if kind != "chart" or metadata(key)["kind"] != kind:
            raise ValueError("不可覆盖原件")
    else:
        key = secrets.token_hex(16)
    info = dict(id=key, kind=kind, name=unquote(handler.headers.get("X-Name",""))[:512])
    if kind == "chart":
        data = handler.rfile.read(size)
        obj = json.loads(data)
        if not isinstance(obj,dict) or not isinstance(obj.get("notes"),list):
            raise ValueError("练习谱无效")
        for field in ("audio","image","midi"):
            ref = obj.get(field)
            if ref and (not isinstance(ref,str) or metadata(ref)["kind"] != field):
                raise ValueError("关联文件无效")
        atomic(ROOT/(key+".data"), lambda f:f.write(data))
    else:
        def copy(f):
            remaining = size
            while remaining:
                chunk = handler.rfile.read(min(remaining, 1024**2))
                if not chunk:
                    raise ValueError("传输中断")
                f.write(chunk)
                remaining -= len(chunk)
        atomic(ROOT/(key+".data"), copy)
    atomic(ROOT/(key+".json"), lambda f:f.write(json.dumps(info).encode()))
    handler.send_json(info)


def serve(handler, path, post=False):
    match = re.fullmatch(r"/api/library(?:/(audio|image|midi|chart)(?:/("+ID+r"))?)?",path)
    if not match:
        return handler.send_json({"error":"Not found"},404)
    kind,key = match.groups()
    try:
        if post and kind:
            return save(handler,kind,key)
        if not post and not kind:
            items = []
            for file in ROOT.glob("*.json"):
                if re.fullmatch(ID,file.stem):
                    items.append({**metadata(file.stem),"modified":file.stat().st_mtime})
            return handler.send_json(sorted(items,key=lambda i:-i["modified"]))
        if not post and key and metadata(key)["kind"] == kind:
            with (ROOT/(key+".data")).open("rb") as f:
                handler.send_response(200)
                handler.send_header("Content-Type","application/octet-stream")
                handler.send_header("Content-Length",str(os.fstat(f.fileno()).st_size))
                handler.end_headers()
                shutil.copyfileobj(f,handler.wfile)
            return
        return handler.send_json({"error":"Not found"},404)
    except FileNotFoundError:
        return handler.send_json({"error":"找不到本地文件"},404)
    except ValueError as e:
        return handler.send_json({"error":str(e)},400)
    except OSError:
        return handler.send_json({"error":"本地读写失败，请检查磁盘空间和权限"},500)
