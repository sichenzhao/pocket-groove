// Optional browser smoke test. Requires Playwright + Chromium and Python.
// Starts a mocked local Ollama, exercises REAL Pocket Groove server and UI.
// No claim about vision model accuracy.
const {spawn}=require("node:child_process");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {chromium}=require("playwright");
const {parseMidi}=require("../web/midi.js");
const root=path.resolve(__dirname,"..");
const mock=spawn("python3",["-u","-c",`
import sys,threading
sys.path.insert(0,"tests")
from test_image import MockOllama
import server as pg
import local_library
local_library.ROOT=pg.WORK/"test-library"
import score_image as si
from http.server import ThreadingHTTPServer
mock=ThreadingHTTPServer(("127.0.0.1",0),MockOllama)
threading.Thread(target=mock.serve_forever,daemon=True).start()
original=si.recognize
si.recognize=lambda *args,**kw: original(*args,**kw,port=mock.server_address[1])
pg.main()
`,"--port","18766","--no-browser"],{cwd:root,stdio:["ignore","pipe","pipe"]});
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZYAAAAASUVORK5CYII=","base64");
const delay=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 let browser;
 try{
  for(let i=0;i<30;i++){try{if((await fetch("http://127.0.0.1:18766/api/session")).ok)break}catch{}await delay(100)}
  browser=await chromium.launch({...(process.env.CHROMIUM_PATH?{executablePath:process.env.CHROMIUM_PATH}:{}),headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
  const page=await browser.newPage({viewport:{width:1480,height:1000},acceptDownloads:true});
  const errors=[];page.on("pageerror",error=>errors.push(error.message));
  await page.goto("http://127.0.0.1:18766/");
  await page.waitForSelector("#savedList option",{state:"attached"});
  if(process.env.PG_SCREENSHOT)await page.screenshot({path:"docs/studio.png"});
  await page.locator("#imageFile").setInputFiles({name:"test.png",mimeType:"image/png",buffer:png});
  assert.equal(await page.locator("#recognizeImage").isEnabled(),true);
  await page.locator("#recognizeImage").click();
  await page.waitForFunction(()=>document.querySelector("#imageInfo").textContent.includes("识别完成"));
  assert.match(await page.locator("#sheetMeta").innerText(),/3 小节.*97 BPM/);
  assert.match(await page.locator("#sheetWarnings").innerText(),/检查镲片/);
  assert.equal(await page.locator("#noteRows tr").count(),7);
  assert.match(await page.locator("#noteRows tr").nth(3).locator("select").innerText(),/开踩镲/);
  assert.equal(await page.locator("#noteRows tr").nth(3).locator("select").inputValue(),"46");
  await page.locator("#correctBpm").fill("110");await page.locator("#applyBpm").click();
  assert.match(await page.locator("#sheetMeta").innerText(),/110 BPM/);
  const [download]=await Promise.all([page.waitForEvent("download"),page.locator("#exportMidi").click()]);
  const bytes=fs.readFileSync(await download.path());const midi=parseMidi(bytes);
  assert.ok(Math.abs(midi.tempo-110)<.001);assert.ok(Math.abs(midi.duration-12*60/110)<.001);
  assert.deepEqual(midi.notes.map(n=>n.note),[36,42,38,46,49,38,53]);
  await page.locator("#addTime").fill("9.5");await page.locator("#addDrum").selectOption("46");await page.locator("#addNote").click();
  assert.equal(await page.locator("#noteRows tr").count(),8);
  assert.equal(await page.locator("#metro").isEnabled(),true);
  await page.locator("#play").click();await page.waitForTimeout(200);assert.equal(await page.locator("#sessionState").textContent(),"PLAYING");
  await page.locator("#play").click();
  await page.waitForFunction(()=>document.querySelector("#saveState").textContent.includes("已保存"));
  await page.reload();
  await page.waitForFunction(()=>document.querySelector("#savedList option")?.textContent.startsWith("练习"));
  await page.locator("#openSaved").click();
  await page.waitForSelector("#sheetMeta");
  assert.match(await page.locator("#sheetMeta").innerText(),/110 BPM/);
  assert.equal(await page.locator("#noteRows tr").count(),8);
  await page.waitForFunction(()=>document.querySelector("#sheetOriginal").naturalWidth===1);
  assert.deepEqual(errors,[]);
  console.log("Browser image upload → actual local API → mocked Ollama → editable chart → corrected tempo → MIDI export → practice passed");
 }finally{if(browser)await browser.close();mock.kill("SIGINT")}
})().catch(e=>{console.error(e);process.exitCode=1});
