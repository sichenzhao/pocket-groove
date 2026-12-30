#!/usr/bin/env python3
"""Pocket Groove local-only server. All user media stays on localhost."""
from __future__ import annotations
import argparse, json, os, re, secrets, shutil, subprocess, sys, tempfile, threading, time, traceback, webbrowser
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import score_image
import local_library

ROOT=Path(__file__).resolve().parent
WEB=ROOT/"web"
PORT=8766
MAX_BYTES=250*1024*1024
MAX_SECONDS=600
TOKEN=secrets.token_urlsafe(32)
JOBS={}
LOCK=threading.Lock()
WORK=Path(tempfile.mkdtemp(prefix="pocket-groove-"))
BUSY=False

def update(job, **fields):
    with LOCK: job.update(fields)

def command(args, logfile, timeout=1800, env=None):
    with open(logfile,"ab") as log:
        result=subprocess.run([str(a) for a in args], stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, timeout=timeout, check=False, env=env)
    if result.returncode:
        detail=Path(logfile).read_text(errors="replace")[-1600:]
        raise RuntimeError(f"{Path(str(args[0])).name} exited {result.returncode}: {detail}")

def media_duration(path):
    result=subprocess.run(["ffprobe","-v","error","-show_entries","format=duration","-of","default=noprint_wrappers=1:nokey=1",str(path)],capture_output=True,text=True,timeout=30,check=True)
    duration=float(result.stdout.strip())
    if not 0.05<=duration<=MAX_SECONDS:
        raise ValueError("音频须为 0.05 秒至 10 分钟。")
    return duration

def available_mps():
    try:
        import torch
        return torch.backends.mps.is_available()
    except Exception:
        return False

def run_pipeline(job):
    """Decode user-supplied input, run Demucs, then ADTOF with level correction and onset alignment."""
    global BUSY
    d=Path(job["directory"])
    log=d/"pipeline.log"
    try:
        update(job,status="running",stage="解码音频")
        if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
            raise RuntimeError("缺少 FFmpeg；请按 README 安装后重新启动。")
        source=d/"input"
        wav=d/"audio.wav"
        # MediaRecorder WebM may not include a duration; normalize before measuring.
        command(["ffmpeg","-hide_banner","-nostdin","-y","-i",source,"-t",str(MAX_SECONDS+1),"-vn","-ac","2","-ar","44100","-c:a","pcm_s16le",wav],log,180)
        duration=media_duration(wav)
        stem=wav
        if not job["isolated"]:
            dev="mps" if job["accelerate"] and available_mps() else "cpu"
            update(job,stage=f"Demucs 分离鼓音轨（{dev.upper()}）")
            def separate(device):
                command([sys.executable,"-m","demucs","-n","htdemucs","--two-stems","drums","--device",device,"--out",d/"stems",wav],log)
            try:
                separate(dev)
            except Exception:
                if dev!="mps": raise
                update(job,stage="MPS 分轨失败，改用 CPU 重试")
                shutil.rmtree(d/"stems",ignore_errors=True)
                separate("cpu")
            stem=d/"stems"/"htdemucs"/"audio"/"drums.wav"
            if not stem.is_file(): raise RuntimeError("Demucs 未返回 drums.wav")
        update(job,stage="ADTOF 识别底鼓、军鼓、踩镲、通鼓、镲片")
        midi=d/"drums.mid"
        from adtof_pytorch import get_default_weights_path
        weights=get_default_weights_path()
        if not weights or not Path(weights).is_file():
            raise RuntimeError("ADTOF 权重文件缺失；请重新安装依赖。")
        command([sys.executable,ROOT/"drum_audio.py",stem,midi],log,env={**os.environ,"TORCH_FORCE_WEIGHTS_ONLY_LOAD":"1"})
        if not midi.is_file() or midi.stat().st_size<14 or midi.read_bytes()[:4]!=b"MThd":
            raise RuntimeError("ADTOF 未返回有效 MIDI。")
        # Store only the normalized user audio and generated MIDI for this session.
        shutil.rmtree(d/"stems",ignore_errors=True)
        source.unlink(missing_ok=True)
        update(job,status="done",stage="鼓谱生成完成",duration=duration)
    except Exception as e:
        update(job,status="error",stage="处理失败",error=str(e)[-1800:])
        traceback.print_exc()
    finally:
        with LOCK: BUSY=False

def run_image(job):
    global BUSY
    source=Path(job["directory"])/"input"
    try:
        update(job,status="running",stage="本地视觉模型逐小节识别（可能需要几分钟）")
        result=score_image.recognize(source.read_bytes(),job["model"],job["bpm_override"],job["assume_meter"])
        update(job,status="done",stage="图片鼓谱生成完成，请校对",result=result)
    except Exception as e:
        update(job,status="error",stage="图片识别失败",error=str(e)[-1800:])
        traceback.print_exc()
    finally:
        source.unlink(missing_ok=True)
        with LOCK: BUSY=False

def public_job(job):
    return {k:job[k] for k in ("id","status","stage","duration","error","result","kind") if k in job}

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kw): super().__init__(*args,directory=str(WEB),**kw)
    def end_headers(self):
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'")
        super().end_headers()
    def send_json(self,data,status=200):
        payload=json.dumps(data,ensure_ascii=False).encode()
        self.send_response(status); self.send_header("Content-Type","application/json; charset=utf-8"); self.send_header("Content-Length",str(len(payload))); self.end_headers(); self.wfile.write(payload)
    def valid_host(self):
        return self.headers.get("Host","") in {f"127.0.0.1:{PORT}",f"localhost:{PORT}"}
    def authorized(self):
        return self.valid_host() and secrets.compare_digest(self.headers.get("X-Pocket-Token",""),TOKEN)
    def do_GET(self):
        if not self.valid_host(): return self.send_json({"error":"Invalid host"},403)
        path=urlparse(self.path).path
        if path=="/api/session":
            return self.send_json({"token":TOKEN,"local":True,"maxSeconds":MAX_SECONDS})
        if path.startswith("/api/library"):
            if not self.authorized(): return self.send_json({"error":"Unauthorized"},403)
            return local_library.serve(self,path)
        match=re.fullmatch(r"/api/jobs/([a-f0-9]{24})(?:/(audio|midi))?",path)
        if match:
            if not self.authorized(): return self.send_json({"error":"Unauthorized"},403)
            with LOCK: job=JOBS.get(match[1])
            if not job: return self.send_json({"error":"Unknown job"},404)
            kind=match[2]
            if not kind:
                with LOCK: info=public_job(job)
                return self.send_json(info)
            if job.get("kind")=="image": return self.send_json({"error":"Image task has no audio or MIDI file; export in editor"},404)
            if job["status"]!="done": return self.send_json({"error":"Not ready"},409)
            file=Path(job["directory"])/("audio.wav" if kind=="audio" else "drums.mid")
            self.send_response(200);self.send_header("Content-Type","audio/wav" if kind=="audio" else "audio/midi");self.send_header("Content-Length",str(file.stat().st_size));self.end_headers()
            with file.open("rb") as f: shutil.copyfileobj(f,self.wfile)
            return
        if path not in ("/","/index.html","/style.css","/app.js","/midi.js","/studio.js","/library.js","/favicon.ico"):
            return self.send_json({"error":"Not found"},404)
        super().do_GET()
    def do_POST(self):
        global BUSY
        if not self.authorized() or self.headers.get("Origin") not in (f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"):
            return self.send_json({"error":"Unauthorized"},403)
        path=urlparse(self.path).path
        if path.startswith("/api/library"):
            return local_library.serve(self,path,post=True)
        if path not in ("/api/transcribe","/api/image"): return self.send_json({"error":"Not found"},404)
        is_image=path=="/api/image"
        opts={}
        if is_image:
            model=self.headers.get("X-Image-Model",score_image.MODELS[0])
            if model not in score_image.MODELS: return self.send_json({"error":"不支持此模型"},400)
            try:
                override=self.headers.get("X-Image-Bpm","")
                bpm_override=float(override) if override else None
                if bpm_override is not None and not (40<=bpm_override<=220): raise ValueError()
            except ValueError: return self.send_json({"error":"原谱 BPM 必须在 40–220"},400)
            opts={"model":model,"bpm_override":bpm_override,"assume_meter":self.headers.get("X-Assume-Meter")=="1"}
        try: size=int(self.headers.get("Content-Length","0"))
        except ValueError: return self.send_json({"error":"Invalid size"},400)
        if not 0<size<=(score_image.MAX_IMAGE if is_image else MAX_BYTES): return self.send_json({"error":"文件太大（图片最多 20 MB，音频最多 250 MB）或为空"},413)
        with LOCK:
            if BUSY: return self.send_json({"error":"已有任务正在处理"},409)
            BUSY=True
        uid=secrets.token_hex(12)
        d=WORK/uid; d.mkdir()
        try:
            with (d/"input").open("wb") as out:
                remaining=size
                while remaining:
                    part=self.rfile.read(min(1024*1024,remaining))
                    if not part: raise IOError("上传中断")
                    out.write(part);remaining-=len(part)
            job={"kind":"image" if is_image else "audio",**opts,"id":uid,"directory":str(d),"status":"queued","stage":"准备处理","isolated":self.headers.get("X-Isolated")=="1","accelerate":self.headers.get("X-Accelerate")!="0"}
            with LOCK:
                # retain only the current and last completed task for playback
                old=[(k,v) for k,v in JOBS.items() if v["status"] in ("done","error")]
                for k,v in old[:-1]:
                    shutil.rmtree(v["directory"],ignore_errors=True);JOBS.pop(k,None)
                JOBS[uid]=job
            threading.Thread(target=run_image if is_image else run_pipeline,args=(job,),daemon=True).start()
            return self.send_json(public_job(job),202)
        except Exception as e:
            with LOCK: BUSY=False
            shutil.rmtree(d,ignore_errors=True)
            return self.send_json({"error":str(e)},500)

def main():
    global PORT
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=8766)
    parser.add_argument("--no-browser",action="store_true")
    args=parser.parse_args(); PORT=args.port
    server=ThreadingHTTPServer(("127.0.0.1",PORT),Handler)
    url=f"http://127.0.0.1:{PORT}/"
    print(f"Pocket Groove 本地练习室正在运行：{url}",flush=True)
    print("关闭窗口或按 Ctrl+C 停止；本地资料库会保留。",flush=True)
    if not args.no_browser:
        def open_ui():
            if sys.platform=="darwin" and Path("/Applications/Google Chrome.app").is_dir():
                subprocess.run(["open","-a","Google Chrome",url],check=False)
            else:
                webbrowser.open(url)
        threading.Timer(0.7,open_ui).start()
    try: server.serve_forever()
    except KeyboardInterrupt: pass
    finally:
        server.server_close(); shutil.rmtree(WORK,ignore_errors=True)

if __name__=="__main__":main()
