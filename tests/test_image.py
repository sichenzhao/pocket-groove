"""Image OCR API test against a local simulated Ollama server; no real model inference."""
import base64, json, sys, threading, time, unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import score_image as si
import server as pg
from test_server import request

PNG=base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZYAAAAASUVORK5CYII=")
EXAMPLE={"meter":"4/4","bpm":97,"bars":[
    {"hits":[{"step":0,"drums":[36,42]},{"step":4,"drums":[38]}, {"step":7,"drums":[46]}],"warning":""},
    {"hits":[{"step":0,"drums":[49]},{"step":13.5,"drums":[53,38]}],"warning":"检查镲片"},
    {"hits":[],"warning":""}
],"warnings":["请核对原谱"]}
class MockOllama(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path=="/api/chat"
        payload=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert payload["model"] in si.MODELS and payload["stream"] is False
        assert base64.b64decode(payload["messages"][0]["images"][0])==PNG
        assert payload["format"]==si.SCHEMA
        compact=json.loads(json.dumps(EXAMPLE))
        for bar in compact["bars"]:
            bar["hits"]=[[hit["step"],*hit["drums"]] for hit in bar["hits"]]
        body=json.dumps({"message":{"content":json.dumps(compact)},"done":True}).encode()
        self.send_response(200);self.send_header("Content-Length",str(len(body)));self.end_headers();self.wfile.write(body)

class TestImage(unittest.TestCase):
    def test_validation(self):
        r=si.validate(EXAMPLE)
        self.assertEqual(r["bars"],3);self.assertEqual(r["bpm"],97)
        self.assertEqual([n["note"] for n in r["notes"]],[36,42,38,46,49,38,53])
        self.assertEqual(r["notes"][-1]["beat"],7.375)
        self.assertIn("第 2 小节：检查镲片",r["warnings"])
        self.assertEqual(si.validate(EXAMPLE,100)["bpm"],100)
        for obj in [
            {**EXAMPLE,"bpm":0},{**EXAMPLE,"meter":"other"},{**EXAMPLE,"meter":"unknown"},
            {**EXAMPLE,"bars":[]},{**EXAMPLE,"bars":[{"hits":[{"step":16,"drums":[36]}],"warning":""}]},
            {**EXAMPLE,"bars":[{"hits":[{"step":0,"drums":[127]}],"warning":""}]}
        ]:
            with self.assertRaises(ValueError): si.validate(obj)
        self.assertEqual(si.validate({**EXAMPLE,"meter":"unknown"},assume_meter=True)["bars"],3)
    def test_ollama_and_http(self):
        mock=ThreadingHTTPServer(("127.0.0.1",0),MockOllama)
        threading.Thread(target=mock.serve_forever,daemon=True).start()
        original=si.recognize
        si.recognize=lambda *args,**kw: original(*args,**kw,port=mock.server_address[1])
        srv=ThreadingHTTPServer(("127.0.0.1",0),pg.Handler);pg.PORT=srv.server_address[1]
        threading.Thread(target=srv.serve_forever,daemon=True).start()
        try:
            port=pg.PORT
            hdr={"X-Pocket-Token":json.loads(request(port,"GET","/api/session")[1])["token"],"Origin":f"http://127.0.0.1:{port}"}
            self.assertEqual(request(port,"POST","/api/image",PNG)[0],403)
            self.assertEqual(request(port,"POST","/api/image",PNG,{**hdr,"X-Image-Model":"cloud"})[0],400)
            status,data=request(port,"POST","/api/image",PNG,hdr);self.assertEqual(status,202)
            path="/api/jobs/"+json.loads(data)["id"]
            for i in range(80):
                result=json.loads(request(port,"GET",path,headers=hdr)[1])
                if result["status"] in ("done","error"):break
                time.sleep(.05)
            self.assertEqual(result["status"],"done",result)
            self.assertEqual(result["result"],si.validate(EXAMPLE))
            self.assertEqual(request(port,"GET",path+"/audio",headers=hdr)[0],404)
            self.assertFalse((Path(pg.JOBS[json.loads(data)["id"]]["directory"])/"input").exists())
        finally:
            srv.shutdown();srv.server_close();mock.shutdown();mock.server_close();si.recognize=original
    def test_retry_with_metadata(self):
        si._cache.clear()
        self.addCleanup(si._cache.clear)
        missing={**EXAMPLE,"meter":"unknown","bpm":0}
        with patch.object(si,"_infer",return_value=missing) as infer:
            with self.assertRaises(ValueError): si.recognize(PNG,si.MODELS[0])
            with self.assertRaises(ValueError): si.recognize(PNG,si.MODELS[0],110)
            for bpm in (110,120):
                self.assertEqual(si.recognize(PNG,si.MODELS[0],bpm,True),si.validate(missing,bpm,True))
            self.assertEqual(infer.call_count,1)
            si.recognize(PNG,si.MODELS[1],110,True)
            si.recognize(PNG+b"x",si.MODELS[0],110,True)
            self.assertEqual(infer.call_count,3)

    def test_invalid_image(self):
        with self.assertRaises(ValueError):si.recognize(b"not an image",si.MODELS[0])

if __name__=="__main__":unittest.main()
