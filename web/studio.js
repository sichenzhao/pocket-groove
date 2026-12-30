"use strict";
let inputBlob=null,inputName="",previewURL=null,jobBusy=false,recorder=null,recordStream=null,recordInterval=null,recordTimeout=null,recordStarted=0,editorPage=0,sessionToken=null;
const GM=[42,38,36,47,43,49],PER_PAGE=18;
const DRUM_LABELS={36:"底鼓",37:"边击",38:"军鼓",40:"电军鼓",41:"落地通鼓",43:"低通鼓",45:"中低通鼓",47:"中高通鼓",48:"高通鼓",50:"高通鼓 2",42:"闭踩镲",44:"脚踩镲",46:"开踩镲",49:"Crash 镲",51:"Ride 镲",52:"China 镲",53:"Ride Bell 镲帽",55:"Splash 镲",57:"Crash 2",59:"Ride 2"};
let imageFile=null,imageURL=null,chartImageURL=null,recordPending=false;
function selectDrums(el){for(const [note,label] of Object.entries(DRUM_LABELS))el.append(new Option(label,Number(note)))}
function sourceLabel(chart){return chart.sheet?"AI 图片识谱（待校对）":chart.model?"Demucs + ADTOF 识别与手动校正":"用户提供的 MIDI 鼓谱"}
function imageInfo(msg){$("imageInfo").textContent=msg}
function imageControls(){const disabled=jobBusy||!!recordStream||recordPending;for(const id of ["imageFile","imageModel","imageBpm","assumeMeter"])$(id).disabled=disabled;$("recognizeImage").disabled=disabled||!imageFile}
function setSheetEditor(on){
 $("sheetReview").hidden=!on;$("noteTimeHead").textContent=on?"全谱拍位（从 1 开始）":"时间（秒）";
 $("addTime").placeholder=on?"全谱拍位（从 1 开始）":"时间 / 秒";$("addTime").min=on?"1":"0";
 $("addDrum").replaceChildren();if(on)selectDrums($("addDrum"));else selectOptions($("addDrum"));
}
const LANE_MAP=defaultMap();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function showInfo(msg){$("audioInfo").textContent=msg}
function selectOptions(el){
 lanes.forEach((l,i)=>{const o=document.createElement("option");o.value=i;o.textContent=l.zh+" / "+l.name;el.append(o)});
}
selectOptions($("addDrum"));selectOptions($("editFilter"));
async function requestApi(path,opts={}){
 if(!sessionToken){const r=await fetch("/api/session");if(!r.ok)throw Error("本地引擎未运行");const session=await r.json();sessionToken=session.token;}
 const r=await fetch(path,{...opts,headers:{"X-Pocket-Token":sessionToken,...opts.headers}});
 if(!r.ok){let message="请求失败 "+r.status;try{const obj=await r.json();message=obj.error||message}catch{}throw Error(message)}
 return r;
}
function setBusy(v,stage=""){
 jobBusy=v;$("analysisProgress").hidden=!v;$("analysisStage").textContent=stage;
 ["audioFile","record","midiFile","clearAudio","isolated","accelerate","audioInput"].forEach(id=>$(id).disabled=v);
 $("transcribe").disabled=v||!inputBlob;imageControls();
}
function updateSrc(blob,name,savedId){
 window.libraryStore?.source("audio",blob,name,savedId);
 if(mode==="running")togglePlay();
 $("localAudio").pause();
 if(previewURL)URL.revokeObjectURL(previewURL);
 inputBlob=blob;inputName=name;previewURL=URL.createObjectURL(blob);
 $("localAudio").src=previewURL;$("localAudio").hidden=false;
 $("clearAudio").hidden=false;$("transcribe").disabled=false;
 songBuffer=null;songChart=null;isSong=false;$("useSong").hidden=true;chooseLesson(selected);
 showInfo(name+" · "+(blob.size/(1024*1024)).toFixed(1)+" MB · 已准备，点击 AI 转录");
}
async function decodeAudio(raw){
 const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error("当前浏览器不支持 WebAudio");
 const ac=new C();
 try{return await ac.decodeAudioData(raw.slice(0))}finally{await ac.close().catch(()=>{})}
}
$("audioFile").addEventListener("change",()=>{const file=$("audioFile").files[0];if(!file)return;if(file.size>250*1024*1024){showInfo("文件超过 250 MB，请先截取一段。");$("audioFile").value="";return}updateSrc(file,file.name)});
$("clearAudio").addEventListener("click",()=>{
 if(jobBusy)return;
 if(previewURL)URL.revokeObjectURL(previewURL);previewURL=null;inputBlob=null;inputName="";songChart=null;songBuffer=null;
 $("localAudio").pause();$("localAudio").removeAttribute("src");$("localAudio").load();$("localAudio").hidden=true;
 $("clearAudio").hidden=true;$("transcribe").disabled=true;$("useSong").hidden=true;$("audioFile").value="";$("midiFile").value="";showInfo("还未选择音频");chooseLesson(selected);
});
$("localAudio").addEventListener("play",()=>{if(mode==="running")togglePlay()});
async function refreshInputs(){
 try{const devices=await navigator.mediaDevices.enumerateDevices();const prev=$("audioInput").value;
 $("audioInput").replaceChildren(new Option("默认麦克风 / 线路输入",""));
 devices.filter(d=>d.kind==="audioinput"&&d.deviceId!=="default").forEach(d=>$("audioInput").append(new Option(d.label||"音频输入设备",d.deviceId)));
 if([...$("audioInput").options].some(o=>o.value===prev))$("audioInput").value=prev
 }catch{}
}
function releaseRecording(){if(recordStream){recordStream.getTracks().forEach(t=>t.stop());recordStream=null}clearInterval(recordInterval);clearTimeout(recordTimeout);recordInterval=null;recordTimeout=null;recordPending=false;imageControls()}
$("record").addEventListener("click",async()=>{
 if(jobBusy)return;
 if(recorder?.state==="recording"){recorder.stop();return}
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){showInfo("此浏览器不支持录音，请用电脑 Chrome。");return}
 try{
  recordPending=true;imageControls();$("record").disabled=true;const deviceId=$("audioInput").value;
  recordStream=await navigator.mediaDevices.getUserMedia({audio:{...(deviceId?{deviceId:{exact:deviceId}}:{}),echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
  recordPending=false;imageControls();await refreshInputs();const chunks=[];const mime=["audio/webm;codecs=opus","audio/mp4","audio/webm"].find(x=>MediaRecorder.isTypeSupported(x));
  recorder=mime?new MediaRecorder(recordStream,{mimeType:mime}):new MediaRecorder(recordStream);
  recorder.ondataavailable=e=>{if(e.data.size>0)chunks.push(e.data)};
  recorder.onerror=e=>{releaseRecording();$("record").textContent="● 录制音频输入";$("record").disabled=false;$("audioFile").disabled=false;$("midiFile").disabled=false;$("transcribe").disabled=!inputBlob;$("clearAudio").disabled=false;showInfo("录音失败，请重试。")};
  recorder.onstop=()=>{const mimeType=recorder.mimeType;releaseRecording();$("record").textContent="● 录制音频输入";$("record").disabled=false;$("audioFile").disabled=false;$("midiFile").disabled=false;$("clearAudio").disabled=false;
    const blob=new Blob(chunks,{type:mimeType});if(blob.size)updateSrc(blob,"Mac 音频输入 · "+new Date().toLocaleTimeString());else showInfo("没有录到音频，请检查输入设备。")
  };
  recorder.start(500);recordStarted=Date.now();$("record").textContent="■ 停止录音";$("record").disabled=false;$("audioFile").disabled=true;$("midiFile").disabled=true;$("transcribe").disabled=true;$("clearAudio").disabled=true;
  showInfo("正在录音：0:00 · 播放或演奏你自己的音频。");
  recordInterval=setInterval(()=>showInfo("正在录音："+clockFmt((Date.now()-recordStarted)/1000)+" · 点击停止完成"),500);
  recordTimeout=setTimeout(()=>{if(recorder?.state==="recording")recorder.stop()},600000);
 }catch(error){releaseRecording();$("record").disabled=false;showInfo("无法访问麦克风 / 线路输入："+error.message+"。请允许浏览器访问相应音频设备。")}
});
window.addEventListener("pagehide",releaseRecording);
refreshInputs();
function dedupeNotes(notes){
 const out=[];let lastByLane={};
 for(const n of notes.sort((a,b)=>a.time-b.time)){
  if(n.time<0||!Number.isFinite(n.time)||!Number.isInteger(n.lane))continue;
  if(lastByLane[n.lane]!==undefined&&n.time-lastByLane[n.lane]<.018)continue;
  out.push(n);lastByLane[n.lane]=n.time;
 }
 return out;
}
function makeChart(midi,buffer,name,model){
 const parsed=PGMidi.parseMidi(midi);
 const notes=dedupeNotes(parsed.notes.filter(n=>Number.isInteger(LANE_MAP[n.note])).map((n,i)=>({...n,id:i+1,lane:LANE_MAP[n.note]})));
 if(!notes.length)throw Error("没有检测到支持的鼓音符。可尝试更清楚的音频或纯鼓音轨。");
 const duration=buffer?.duration||Math.max(parsed.duration,notes.at(-1).time+.5);
 const safe=notes.filter(n=>n.time<=duration);
 if(!safe.length)throw Error("MIDI 与音频时长不匹配。");
 let estimate=null;try{if(buffer)estimate=estimateBpm(buffer)}catch{}
 if(chartImageURL){URL.revokeObjectURL(chartImageURL);chartImageURL=null}
 songBuffer=buffer;songChart={notes:safe,name,duration,baseBpm:estimate?.bpm||Math.max(40,Math.min(220,Math.round(parsed.tempo||100))),model,nextId:notes.length+1};
 window.libraryStore?.chart();
 activateSong();renderEditor();
}
function activateSong(){
 if(!songChart)return;
 stopSong();isSong=true;bpm=Math.round(songChart.baseBpm);$("bpm").value=bpm;$("loop").checked=false;$("metro").checked=!songBuffer;$("metro").disabled=!!songBuffer;
 $("timeLabel").textContent=songChart.sheet?"TIME SIGNATURE":"PLAYBACK";$("barLabel").textContent=songChart.sheet?"BAR":"DURATION";$("lessonTitle").textContent=songChart.name;$("lessonDesc").textContent=sourceLabel(songChart)+" · "+songChart.notes.length+" 个击打 · "+clockFmt(songChart.duration);
 $("difficulty").textContent="自定义";[...document.querySelectorAll(".level-bars i")].forEach(el=>el.classList.remove("on"));
 [...$("lessonList").children].forEach(el=>{el.classList.remove("active");el.setAttribute("aria-pressed","false")});
 $("tipText").textContent=songBuffer?"音符按实际录音中的时间同步。调低 BPM 可慢速练习（音高也会一起降低）。转录有误时可在下方编辑。":"已加载鼓谱；没有伴奏，节拍器可以辅助跟打。可导出 MIDI 后与自己的音频关联。";
 $("syncStatus").textContent=songChart.sheet?"原谱 BPM "+songChart.baseBpm+" · 4/4 · 请对照原图检查鼓点": "参考 BPM "+songChart.baseBpm+" · 原速 100% · 拍线为参考，实际音符时间来自 MIDI。";
 setSheetEditor(!!songChart.sheet);if(songChart.sheet)renderSheetReview();
 $("transcriptionEditor").hidden=false;$("useSong").hidden=false;reset();renderEditor();
}
$("useSong").addEventListener("click",activateSong);
$("transcribe").addEventListener("click",async()=>{
 if(!inputBlob||jobBusy)return;
 if(mode==="running")togglePlay();$("localAudio").pause();
 setBusy(true,"正在传送到本机模型");
 showInfo(inputName+" · 分析中（完成后可练习和编辑）");
 try{
  const initial=await (await requestApi("/api/transcribe",{method:"POST",headers:{"Content-Type":"application/octet-stream","X-Isolated":$("isolated").checked?"1":"0","X-Accelerate":$("accelerate").checked?"1":"0"},body:inputBlob})).json();
  const path="/api/jobs/"+initial.id;
  while(true){
   const result=await (await requestApi(path)).json();$("analysisStage").textContent=result.stage;
   if(result.status==="error")throw Error(result.error||"模型处理失败");
   if(result.status==="done")break;
   await pause(1300);
  }
  $("analysisStage").textContent="载入 MIDI 与音频";
  const [midi,raw]=await Promise.all([requestApi(path+"/midi").then(r=>r.arrayBuffer()),requestApi(path+"/audio").then(r=>r.arrayBuffer())]);
  const buffer=await decodeAudio(raw);
  makeChart(midi,buffer,inputName.replace(/\.[^.]+$/,""),true);
  editorPage=0;renderEditor();
  showInfo("完成："+songChart.notes.length+" 个已检测鼓点。可练习、修改或导出 MIDI。");
 }catch(error){showInfo("处理失败："+error.message);console.error(error)}
 finally{setBusy(false)}
});
$("imageFile").addEventListener("change",()=>{
 const file=$("imageFile").files[0];if(!file)return;
 if(file.size>20*1024*1024||!file.size){imageInfo("请选择不超过 20 MB 的图片。");$("imageFile").value="";return}
 if(imageURL)URL.revokeObjectURL(imageURL);
 window.libraryStore?.source("image",file,file.name);
 imageFile=file;imageURL=URL.createObjectURL(file);$("imagePreview").src=imageURL;$("imagePreview").hidden=false;
 imageControls();imageInfo(file.name+" · 点击识别并生成练习");
});
function renderSheetReview(){
 if(!songChart?.sheet)return;
 const sh=songChart.sheet;$("sheetMeta").textContent=sh.bars+" 小节 · 4/4 · "+songChart.baseBpm+" BPM";$("sheetModel").textContent=sh.model;
 $("sheetOriginal").src=chartImageURL;$("correctBpm").value=songChart.baseBpm;
 $("sheetWarnings").textContent=sh.warnings.length?sh.warnings.join("\n"):"模型未报告具体疑点，但仍需对照原谱校验。";
}
$("recognizeImage").addEventListener("click",async()=>{
 if(!imageFile||jobBusy||recordStream||recordPending)return;
 const file=imageFile,override=$("imageBpm").value,model=$("imageModel").value;
 if(override&&(!Number.isFinite(Number(override))||Number(override)<40||Number(override)>220)){imageInfo("BPM 请输入 40–220。");return}
 if(mode==="running")togglePlay();$("localAudio").pause();
 setBusy(true,"正在准备本地图片识别");imageInfo("正在识别，较长的谱面可能需要几分钟。");
 try{
  const job=await (await requestApi("/api/image",{method:"POST",headers:{"Content-Type":"application/octet-stream","X-Image-Model":model,"X-Image-Bpm":override,"X-Assume-Meter":$("assumeMeter").checked?"1":"0"},body:file})).json();
  for(let delay=50;;delay=Math.min(500,delay*2)){
   const status=await (await requestApi("/api/jobs/"+job.id)).json();$("analysisStage").textContent=status.stage;imageInfo(status.stage);
   if(status.status==="error")throw Error(status.error||"图片识别失败");
   if(status.status==="done"){
    const r=status.result;if(!r?.notes?.length)throw Error("没有识别到鼓点");
    const notes=r.notes.map((n,i)=>({...n,time:n.beat*60/r.bpm,lane:LANE_MAP[n.note],id:i+1})).filter(n=>Number.isInteger(n.lane));
    if(!notes.length)throw Error("未发现支持的鼓件");
    if(chartImageURL)URL.revokeObjectURL(chartImageURL);chartImageURL=URL.createObjectURL(file);
    songBuffer=null;songChart={notes,name:file.name.replace(/\.[^.]+$/,""),duration:r.bars*4*60/r.bpm,baseBpm:r.bpm,model:false,nextId:notes.length+1,sheet:{bars:r.bars,model,warnings:r.warnings||[]}};
    window.libraryStore?.chart();
    editorPage=0;$("editFilter").value="all";activateSong();imageInfo("识别完成："+r.bars+" 小节 / "+notes.length+" 个击打。请在下方校对。");break;
   }
   await pause(delay);
  }
 }catch(error){imageInfo("图片识别失败："+error.message);console.error(error)}
 finally{setBusy(false)}
});
$("applyBpm").addEventListener("click",()=>{
 if(!songChart?.sheet)return;
 const newBpm=Number($("correctBpm").value);if(!Number.isFinite(newBpm)||newBpm<40||newBpm>220){imageInfo("原谱 BPM 请输入 40–220。");return}
 const ratio=songChart.baseBpm/newBpm;songChart.notes.forEach(n=>n.time*=ratio);songChart.duration*=ratio;songChart.baseBpm=newBpm;window.libraryStore?.edit();activateSong();
});
$("midiFile").addEventListener("change",async()=>{
 const file=$("midiFile").files[0];if(!file||jobBusy)return;if(mode==="running")togglePlay();
 setBusy(true,"正在读入 MIDI");
 try{
  let buffer=null;if(inputBlob){try{buffer=await decodeAudio(await inputBlob.arrayBuffer())}catch{showInfo("无法播放该音频格式，先使用静音 MIDI 练习。")}}
  window.libraryStore?.source("midi",file,file.name);
  makeChart(await file.arrayBuffer(),buffer,file.name.replace(/\.[^.]+$/,""),false);editorPage=0;renderEditor();showInfo("已导入 "+songChart.notes.length+" 个鼓点。"+(buffer?"音频已关联。":"当前仅 MIDI（无音频）。"))
 }catch(error){showInfo("MIDI 读取失败："+error.message)}
 finally{setBusy(false);$("midiFile").value=""}
});
function updateNote(n,fields,rerender=true){
 if(mode==="running")togglePlay();
 Object.assign(n,fields);songChart.notes.sort((a,b)=>a.time-b.time);
 if(!songBuffer)songChart.duration=songChart.sheet?songChart.sheet.bars*4*60/songChart.baseBpm:Math.max(.5,(songChart.notes.at(-1)?.time||0)+.5);
 $("lessonDesc").textContent=sourceLabel(songChart)+" · "+songChart.notes.length+" 个击打 · "+clockFmt(songChart.duration);
 window.libraryStore?.edit();
 reset();if(rerender)renderEditor();
}
function renderEditor(){
 if(!songChart)return;
 const all=songChart.notes;const filter=$("editFilter").value;const list=filter==="all"?all:all.filter(n=>n.lane===Number(filter));
 $("chartSummary").textContent=all.length+" 个音符 · "+(songChart.sheet?"图片识谱 · "+songChart.sheet.bars+" 小节 · "+songChart.baseBpm+" BPM":songChart.model?"ADTOF + 频谱分析（通鼓高低音为估计值，力度固定）":"用户 MIDI")+" · "+clockFmt(songChart.duration);
 $("laneCounts").replaceChildren();
 lanes.forEach((l,i)=>{
  const button=document.createElement("button");button.style.setProperty("--lane",l.color);button.classList.toggle("selected",filter===String(i));button.innerHTML='<i></i>'+l.zh+" "+all.filter(n=>n.lane===i).length;button.onclick=()=>{$("editFilter").value=filter===String(i)?"all":String(i);editorPage=0;renderEditor()};$("laneCounts").append(button);
 });
 editorPage=Math.max(0,Math.min(editorPage,Math.max(0,Math.ceil(list.length/PER_PAGE)-1)));
 $("notePage").textContent=(editorPage+1)+" / "+Math.max(1,Math.ceil(list.length/PER_PAGE));$("previousNotes").disabled=editorPage===0;$("nextNotes").disabled=(editorPage+1)*PER_PAGE>=list.length;
 $("noteRows").replaceChildren();
 list.slice(editorPage*PER_PAGE,(editorPage+1)*PER_PAGE).forEach(n=>{
  const tr=document.createElement("tr"),time=document.createElement("input"),lane=document.createElement("select"),vel=document.createElement("input"),del=document.createElement("button");
  const sheet=!!songChart.sheet, beat=n.time*songChart.baseBpm/60;
  time.type="number";time.step=sheet?"any":".001";time.min=sheet?"1":"0";time.max=String(sheet?1+songChart.sheet.bars*4-.001:songBuffer?.duration||600);time.value=sheet?String(Number((beat+1).toFixed(5))):n.time.toFixed(3);time.setAttribute("aria-label",sheet?"全谱拍位":"击打时间");
  time.onchange=()=>{const v=Number(time.value);if(time.value.trim()!==""&&Number.isFinite(v)&&v>=Number(time.min)&&v<=Number(time.max))updateNote(n,{time:sheet?(v-1)*60/songChart.baseBpm:v});else renderEditor()};
  if(sheet){selectDrums(lane);lane.value=n.note;lane.onchange=()=>{const note=Number(lane.value);updateNote(n,{lane:LANE_MAP[note],note})}}
  else{selectOptions(lane);lane.value=n.lane;lane.onchange=()=>{const i=Number(lane.value);updateNote(n,{lane:i,note:GM[i]})}}
  lane.setAttribute("aria-label","鼓件");
  vel.type="number";vel.min="1";vel.max="127";vel.value=n.velocity;vel.setAttribute("aria-label","MIDI 力度");vel.onchange=()=>{updateNote(n,{velocity:clamp(Math.round(Number(vel.value)||80),1,127)})};
  del.textContent="删除";del.setAttribute("aria-label","删除该击打");del.onclick=()=>{if(mode==="running")togglePlay();songChart.notes=songChart.notes.filter(x=>x!==n);updateNote({},{});};
  for(const item of [time,lane,vel,del]){const td=document.createElement("td");td.append(item);if(sheet&&item===time){const cap=document.createElement("span");cap.className="beat-caption";cap.textContent="第 "+(Math.floor((beat+1e-7)/4)+1)+" 小节 · "+Number((((beat+1e-7)%4)+1).toFixed(3))+" 拍";td.append(cap)}tr.append(td)}$("noteRows").append(tr);
 });
}
$("editFilter").addEventListener("change",()=>{editorPage=0;renderEditor()});
$("previousNotes").addEventListener("click",()=>{editorPage--;renderEditor()});
$("nextNotes").addEventListener("click",()=>{editorPage++;renderEditor()});
$("addNote").addEventListener("click",()=>{
 if(!songChart)return;const v=Number($("addTime").value),sheet=!!songChart.sheet,selected=Number($("addDrum").value),note=sheet?selected:GM[selected],lane=sheet?LANE_MAP[note]:selected,time=sheet?(v-1)*60/songChart.baseBpm:v;
 if($("addTime").value===""||!Number.isFinite(time)||time<0||(sheet?time>=songChart.duration:time>(songBuffer?.duration||600))){if(sheet)imageInfo("请输入有效的全谱拍位。");else showInfo("请输入有效的击打时间。");return}
 const n={time,lane,note,velocity:100,id:songChart.nextId++};songChart.notes.push(n);updateNote(n,{});$("addTime").value="";
});
$("exportMidi").addEventListener("click",()=>{
 if(!songChart)return;const bytes=PGMidi.writeMidi(songChart.notes,songChart.baseBpm,songChart.duration);
 const url=URL.createObjectURL(new Blob([bytes],{type:"audio/midi"}));const a=document.createElement("a");a.href=url;a.download=(songChart.name.replace(/[\\/:*?"<>|]/g,"_")||"PocketGroove")+"-drums.mid";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)
});
