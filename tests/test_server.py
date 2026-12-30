import http.client, io, json, sys, threading, time, wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import server as pg
from http.server import ThreadingHTTPServer

# Test with a user-audio fixture and a tiny synthetic percussion test MIDI.
# Model inference is explicitly mocked here; this exercises only the HTTP contract.
def fake_pipeline(job):
    d=Path(job["directory"])
    pg.command(["ffmpeg","-hide_banner","-nostdin","-y","-i",d/"input","-vn","-ac","2","-ar","44100",d/"audio.wav"],d/"test.log",15)
    duration=pg.media_duration(d/"audio.wav")
    track=bytes([0,0x99,36,100,96,0x89,36,0,0,255,47,0])
    (d/"drums.mid").write_bytes(b"MThd"+bytes([0,0,0,6,0,0,0,1,1,224])+b"MTrk"+len(track).to_bytes(4,"big")+track)
    pg.update(job,status="done",stage="test fixture",duration=duration)
    with pg.LOCK: pg.BUSY=False

def request(port,method,path,body=None,headers=None):
    c=http.client.HTTPConnection("127.0.0.1",port,timeout=5)
    c.request(method,path,body=body,headers=headers or {})
    r=c.getresponse();res=r.status,r.read();c.close();return res

def main():
    original=pg.run_pipeline
    pg.run_pipeline=fake_pipeline
    srv=ThreadingHTTPServer(("127.0.0.1",0),pg.Handler);pg.PORT=srv.server_address[1]
    threading.Thread(target=srv.serve_forever,daemon=True).start()
    port=pg.PORT
    try:
        status,data=request(port,"GET","/");assert status==200 and b"PocketGroove" in data.replace(b"<span class=\"orange\">",b"")
        status,data=request(port,"GET","/api/session");assert status==200
        token=json.loads(data)["token"]
        assert request(port,"POST","/api/transcribe",b"x")[0]==403
        buf=io.BytesIO()
        with wave.open(buf,"wb") as w:w.setnchannels(1);w.setsampwidth(2);w.setframerate(8000);w.writeframes(b"\x00\x00"*8000)
        hdr={"X-Pocket-Token":token,"Origin":f"http://127.0.0.1:{port}","Content-Type":"application/octet-stream"}
        status,data=request(port,"POST","/api/transcribe",buf.getvalue(),hdr);assert status==202,(status,data)
        path="/api/jobs/"+json.loads(data)["id"]
        for _ in range(50):
            status,data=request(port,"GET",path,headers=hdr);result=json.loads(data)
            if result["status"]=="done":break
            time.sleep(.1)
        assert result["status"]=="done",result
        assert request(port,"GET",path+"/audio",headers=hdr)[1][:4]==b"RIFF"
        assert request(port,"GET",path+"/midi",headers=hdr)[1][:4]==b"MThd"
        print("Local HTTP + FFmpeg + MIDI response contract smoke test passed (inference mocked).")
    finally:
        srv.shutdown();srv.server_close();pg.run_pipeline=original
        pg.shutil.rmtree(pg.WORK,ignore_errors=True)
if __name__=="__main__":main()
