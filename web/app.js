"use strict";
const $=id=>document.getElementById(id);
const lanes=[
 {name:"HI-HAT",zh:"踩镲",key:"D",color:"#e4c570",notes:[42,44,46,22,26],icon:"hihat"},
 {name:"SNARE",zh:"军鼓",key:"F",color:"#82bcf5",notes:[38,40,37],icon:"drum"},
 {name:"KICK",zh:"底鼓",key:"J",color:"#ea9d73",notes:[35,36],icon:"kick"},
 {name:"HIGH TOM",zh:"高通鼓",key:"K",color:"#b7a4ed",notes:[48,50,47],icon:"drum"},
 {name:"LOW TOM",zh:"低通鼓",key:"L",color:"#9fd4af",notes:[41,43,45],icon:"drum"},
 {name:"CYMBAL",zh:"镲片",key:";",color:"#edb3d0",notes:[49,51,52,53,55,57,59],icon:"cymbal"}
];
const lessons=[
 {id:"four",title:"稳住四拍",name:"Basic 4/4",bpm:80,level:1,desc:"底鼓第 1、3 拍，军鼓第 2、4 拍，踩镲每拍一次。",tip:"先把四拍打匀，听底鼓与军鼓交替的感觉。手脚配合比速度更重要。",grid:[1,0,1,0,1,0,1,0,1],p:[[0,0],[1,0],[2,0],[3,0],[0,2],[2,2],[1,1],[3,1]]},
 {id:"eight",title:"八分踩镲",name:"8th Note Groove",bpm:85,level:1,desc:"保持底鼓和军鼓的交替，同时让右手均匀打出八分音符。",tip:"数 1-and-2-and-3-and-4-and，右手每个音节都敲一次，别让脚影响右手。",grid:[1,1,1,0,1,0,1,0,1],p:[...Array.from({length:8},(_,i)=>[i/2,0]),[0,2],[2,2],[1,1],[3,1]]},
 {id:"syncop",title:"切分底鼓",name:"Syncopated Kick",bpm:90,level:2,desc:"稳定踩镲和军鼓，练习落在弱拍上的底鼓。",tip:"慢速练习第 2 拍后的 and，保持军鼓始终落在第 2 和 4 拍。",grid:[1,1,1,1,0,1,1,1,0],p:[...Array.from({length:8},(_,i)=>[i/2,0]),[0,2],[1.5,2],[2,2],[3.5,2],[1,1],[3,1]]},
 {id:"fill",title:"通鼓过门",name:"Four-bar Fill",bpm:90,level:2,desc:"前三小节保持节奏，第四小节练习军鼓与通鼓的短过门。",tip:"过门不要加速。第四小节数着拍子从高通鼓到低通鼓，再回到下一小节第一拍。",grid:[1,0,1,1,1,0,0,1,1],p:[...Array.from({length:8},(_,i)=>[i/2,0]),[0,2],[2,2],[1,1],[3,1]],fill:[[0,0],[0,2],[0.5,0],[1,1],[1.5,1],[2,3],[2.5,3],[3,4],[3.5,4]]},
 {id:"sixteen",title:"十六分手脚",name:"16th Note Control",bpm:65,level:3,desc:"练习均匀的十六分踩镲，在军鼓和底鼓之间保持稳定。",tip:"非常慢也没关系。双手交替分配踩镲，先求均匀，再提高 BPM。",grid:[1,1,1,1,1,1,0,1,1],p:[...Array.from({length:16},(_,i)=>[i/4,0]),[0,2],[1.75,2],[2.5,2],[1,1],[3,1]]}
];
function load(key,fallback){try{const v=localStorage.getItem(key);return v===null?fallback:JSON.parse(v)}catch{return fallback}}
function save(key,val){try{localStorage.setItem(key,JSON.stringify(val))}catch{}}
let selected=Math.max(0,lessons.findIndex(l=>l.id===load("pg-lesson","four")));
let bpm=lessons[selected].bpm, latency=Number(load("pg-latency",0))||0;
let noteMap=load("pg-noteMap",null)||defaultMap();
let mode="idle",startAt=0,pausedBeat=-4,events=[],nextBar=0,metroBeat=-4,score={perfect:0,good:0,miss:0,extra:0,combo:0,best:0},lastJudgement=0, lastBeat=-99, audioCtx=null, sourceUrl=null;
let songChart=null,isSong=false,songBuffer=null,songSource=null,songAnchor=0,songClock=false;
function stopSong(){if(songSource){try{songSource.stop()}catch{}try{songSource.disconnect()}catch{}songSource=null}songClock=false}
function songSeconds(beat){return beat*60/(songChart?.baseBpm||bpm)}
function startSongClock(pos){
 stopSong(); if(!isSong||!audioCtx)return;
 songClock=true;songAnchor=audioCtx.currentTime-pos*beatMs()/1000;
 if(!songBuffer)return;
 const offset=Math.max(0,songSeconds(pos));
 if(offset>=songBuffer.duration)return;
 const node=audioCtx.createBufferSource();node.buffer=songBuffer;node.playbackRate.value=bpm/songChart.baseBpm;
 node.connect(audioCtx.destination);node.start(audioCtx.currentTime+Math.max(0,-pos*beatMs()/1000),offset);songSource=node;
}
function chartEnd(){return isSong?songChart.duration*songChart.baseBpm/60:nextBar*4}
function makeSongEvents(){events=songChart.notes.map(n=>({beat:n.time*songChart.baseBpm/60,lane:n.lane,note:n.note,state:"pending"}));}
let midiAccess=null, activeInput=null, learning=false, tapTimes=[];
let flashes=Array(lanes.length).fill(0);
const grid=$("chart"),ctx=grid.getContext("2d");
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const beatMs=()=>60000/bpm;
function defaultMap(){return Object.fromEntries(lanes.flatMap((lane,i)=>lane.notes.map(n=>[n,i])))}
function laneIcon(type) {
 const svgStart='<svg class="pad-icon" viewBox="0 0 32 22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
 if(type==="hihat")return svgStart+'<path d="M4 7 Q16 1 28 7 Q16 10 4 7zM4 11 Q16 6 28 11 Q16 14 4 11zM16 11v8M11 20h10"/></svg>';
 if(type==="cymbal")return svgStart+'<path d="M3 8 Q16 0 29 8 Q16 14 3 8zM16 9v10M11 20h10"/></svg>';
 if(type==="kick")return svgStart+'<circle cx="16" cy="11" r="9"/><circle cx="16" cy="11" r="6"/><path d="m9 17-3 4m17-4 3 4"/></svg>';
 return svgStart+'<ellipse cx="16" cy="6" rx="12" ry="4"/><path d="M4 6v10c0 5 24 5 24 0V6M8 10v6m16-6v6"/></svg>'
}
const padEls=lanes.map((l,i)=>{
 const el=document.createElement("button");el.className="pad";el.style.setProperty("--color",l.color);el.setAttribute("aria-label",l.name+" "+l.zh+" 按键 "+l.key);el.innerHTML=laneIcon(l.icon)+'<span class="pad-name">'+l.name+'</span><span class="pad-zh">'+l.zh+'</span><kbd>'+l.key+'</kbd>';el.addEventListener("pointerdown",e=>{e.preventDefault();hit(i,performance.now(),"touch")});el.addEventListener("click",e=>{if(e.detail===0)hit(i,performance.now(),"touch")});$("pads").append(el);
 const opt=document.createElement("option");opt.value=i;opt.textContent=l.name+" · "+l.zh;$("learnLane").append(opt);return el;
});
lessons.forEach((l,i)=>{
 const el=document.createElement("button");el.className="lesson-button";el.innerHTML='<span class="lesson-icon"><span class="pattern-icon">'+l.grid.map(v=>'<i class="'+(v?"on":"")+'"></i>').join("")+'</span></span><span><strong>'+l.title+'</strong><small>'+l.name+' · '+l.bpm+' BPM</small></span>';el.addEventListener("click",()=>chooseLesson(i));$("lessonList").append(el)
});
function chooseLesson(i){
 isSong=false;stopSong();$("timeLabel").textContent="TIME SIGNATURE";$("timeValue").textContent="4 / 4";$("barLabel").textContent="BAR";$("metro").disabled=false;$("transcriptionEditor").hidden=true;selected=i;save("pg-lesson",lessons[i].id);bpm=lessons[i].bpm;$("bpm").value=bpm;reset();
 const l=lessons[i];$("lessonTitle").textContent=l.title;$("lessonDesc").textContent=l.desc;$("tipText").textContent=l.tip;$("difficulty").textContent=["","入门","进阶","挑战"][l.level];
 [...document.querySelectorAll(".level-bars i")].forEach((el,j)=>el.classList.toggle("on",j<l.level));
 [...$("lessonList").children].forEach((el,j)=>{el.classList.toggle("active",i===j);el.setAttribute("aria-pressed",String(i===j))});
}
function addBar(bar){
 const l=lessons[selected],pattern=l.fill&&bar%4===3?l.fill:l.p;
 for(const [beat,lane] of pattern)events.push({beat:bar*4+beat,lane,state:"pending"});
 if(l.fill&&bar%4===0)events.push({beat:bar*4,lane:5,state:"pending"});
}
function ensureEvents(to){
 if(isSong){if(!events.length)makeSongEvents();return}
 const limit=$("loop").checked?Infinity:8;
 while(nextBar<limit&&nextBar*4<=to){addBar(nextBar);nextBar++}
}
function clearScore(){score={perfect:0,good:0,miss:0,extra:0,combo:0,best:0};renderScore()}
function reset(){
 stopSong();mode="idle";pausedBeat=-4;events=[];nextBar=0;metroBeat=-4;lastBeat=-99;clearScore();$("readyOverlay").hidden=false;$("countdown").hidden=true;$("judgement").textContent="准备就绪";$("judgement").style.color="";$("timingValue").textContent="— ms";$("timingPin").style.left="50%";$("barNumber").innerHTML="01 <em>/ 08</em>";setStatus();ensureEvents(8);draw(-0.8,performance.now());updateBeats(-1)
}
function setStatus(){
 $("sessionState").textContent=({idle:"READY",running:"PLAYING",paused:"PAUSED",finished:"COMPLETE"})[mode];
 $("play").textContent=mode==="running"?"Ⅱ 暂停":mode==="paused"?"▶ 继续":mode==="finished"?"▶ 再练一次":"▶ 开始练习";
}
function getBeat(now=performance.now()){if(mode!=="running")return pausedBeat;if(songClock&&audioCtx&&isSong)return (audioCtx.currentTime-songAnchor+(now-performance.now())/1000)/(beatMs()/1000);return (now-startAt)/beatMs()}
function wakeAudio(){try{if(!audioCtx){const C=window.AudioContext||window.webkitAudioContext;if(C)audioCtx=new C()} if(audioCtx?.state==="suspended")audioCtx.resume().catch(()=>{})}catch{}}
function playMetronome(accent,delay=0){if(!audioCtx||audioCtx.state!=="running")return;const t=audioCtx.currentTime+delay,osc=audioCtx.createOscillator(),gain=audioCtx.createGain();osc.type="sine";osc.frequency.setValueAtTime(accent?1400:900,t);gain.gain.setValueAtTime(.0001,t);gain.gain.exponentialRampToValueAtTime(.15,t+.002);gain.gain.exponentialRampToValueAtTime(.0001,t+.032);osc.connect(gain).connect(audioCtx.destination);osc.start(t);osc.stop(t+.036)}
function begin(sync=false){
 wakeAudio();
 if(sync||mode==="idle"||mode==="finished"){
  events=[];nextBar=0;clearScore();$("timingValue").textContent="— ms";$("timingPin").style.left="50%";pausedBeat=sync?0:-4;ensureEvents(8);
 }
 $("localAudio").pause();startAt=performance.now()-pausedBeat*beatMs();startSongClock(pausedBeat);metroBeat=Math.ceil(pausedBeat-0.05);lastBeat=-99;mode="running";$("readyOverlay").hidden=true;setStatus();
 if(sync){$("syncStatus").textContent=isSong?"已从音频开头开始。":"已跳过预备拍 · "+bpm+" BPM。";$("judgement").textContent="同步成功";$("judgement").style.color="#a5e4b9"}
}
function togglePlay(){
 if(mode==="running"){pausedBeat=getBeat();stopSong();mode="paused";$("countdown").hidden=true;setStatus();$("judgement").textContent="已暂停";return}
 begin(false)
}
function updateBpm(value){
 const newBpm=clamp(Math.round(Number(value)||bpm),40,220);
 const pos=getBeat();bpm=newBpm;$("bpm").value=bpm;
 if(mode==="running"){startAt=performance.now()-pos*beatMs();startSongClock(pos);metroBeat=Math.ceil(pos)}
 if(isSong&&songChart.sheet)$("syncStatus").textContent="练习速度 "+Math.round(bpm/songChart.baseBpm*100)+"% · 原谱 BPM "+songChart.baseBpm;
 else if(isSong)$("syncStatus").textContent="练习速度 "+Math.round(bpm/songChart.baseBpm*100)+"% · 推测 BPM "+songChart.baseBpm+"（拍线仅供参考，音符跟随原始时间）";
}
function clockFmt(t){t=Math.max(0,Math.floor(t));return Math.floor(t/60)+":"+String(t%60).padStart(2,"0")}
function updateBeats(beat){
 if(isSong&&songChart.sheet){const idx=((Math.floor(beat)%4)+4)%4,bar=Math.max(1,Math.min(songChart.sheet.bars,Math.floor(beat/4)+1));[...$("beatLights").children].forEach((el,i)=>el.classList.toggle("current",mode==="running"&&idx===i));$("timeValue").textContent="4 / 4";$("barNumber").textContent=String(bar).padStart(2,"0")+" / "+String(songChart.sheet.bars).padStart(2,"0");return}
 if(isSong){[...$("beatLights").children].forEach((el,i)=>el.classList.toggle("current",beat<0&&mode==="running"&&i===Math.max(0,Math.floor(beat)+4)));$("timeValue").textContent=clockFmt(songSeconds(beat));$("barNumber").textContent=clockFmt(songChart.duration);return}
 let k=Math.floor(beat),idx=((k%4)+4)%4;
 [...$("beatLights").children].forEach((el,i)=>el.classList.toggle("current",mode==="running"&&idx===i));
 const bar=beat<0?0:Math.floor(beat/4)%8;
 $("barNumber").innerHTML=String(bar+1).padStart(2,"0")+' <em>/ 08</em>';
}
function updateTiming(diff){$("timingValue").textContent=(diff>0?"+":"")+Math.round(diff)+" ms";$("timingPin").style.left=clamp(50+diff/140*50,1,99)+"%"}
function judgement(msg,color){$("judgement").textContent=msg;$("judgement").style.color=color;lastJudgement=performance.now()}
function renderScore(){
 const total=score.perfect+score.good+score.miss+score.extra;
 const acc=total?Math.round(100*(score.perfect+score.good)/total):null;
 $("accuracy").innerHTML=(acc===null?"—":acc)+'<small>%</small>';$("accuracyBar").style.width=(acc||0)+"%";
 $("combo").textContent=score.combo;$("bestCombo").textContent=score.best;
 ["perfect","good","miss","extra"].forEach(k=>$(k).textContent=score[k]);
}
function hit(lane,now,source){
 flashes[lane]=now+160;padEls[lane].classList.add("active");
 if(mode!=="running"){judgement(lanes[lane].name+" · 输入收到",lanes[lane].color);return}
 const corrected=now-(source==="midi"?latency:0),pos=getBeat(corrected);
 if(pos<-.25)return;
 let best=null,bestDist=Infinity;
 for(const ev of events){if(ev.state!=="pending"||(ev.lane!==lane&&!(isSong&&songChart.model&&ev.lane===3&&lane===4)))continue;const diff=(pos-ev.beat)*beatMs();if(Math.abs(diff)<bestDist&&Math.abs(diff)<=140){bestDist=Math.abs(diff);best=ev}}
 if(best){
  const diff=(pos-best.beat)*beatMs();best.state=bestDist<=55?"perfect":"good";score[best.state]++;score.combo++;score.best=Math.max(score.combo,score.best);updateTiming(diff);judgement(best.state==="perfect"?"PERFECT · 正拍":diff<0?"GOOD · 偏早":"GOOD · 偏晚",best.state==="perfect"?"#a5e4b9":"#f9c070");renderScore()
 }else{score.extra++;score.combo=0;judgement("EXTRA · 多余击打","#e8a29c");renderScore()}
}
function draw(beat,now){
 const rect=grid.getBoundingClientRect();if(!rect.width||!rect.height)return;
 const dpr=Math.min(window.devicePixelRatio||1,2),w=rect.width,h=rect.height;
 if(grid.width!==Math.round(w*dpr)||grid.height!==Math.round(h*dpr)){grid.width=Math.round(w*dpr);grid.height=Math.round(h*dpr)}
 ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
 const lw=w/lanes.length,hitY=h-35,spacing=(h-48)/4.7;
 for(let i=0;i<lanes.length;i++){
  ctx.fillStyle=i%2?"#202629":"#1b2023";ctx.fillRect(i*lw,0,lw,h);
  if(flashes[i]>now){ctx.fillStyle=lanes[i].color+"24";ctx.fillRect(i*lw,0,lw,h)}
  ctx.strokeStyle="#333b3e";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(i*lw+.5,0);ctx.lineTo(i*lw+.5,h);ctx.stroke();
 }
 const min=Math.floor(beat)-1,max=Math.ceil(beat+5.4);
 for(let b=min;b<=max;b+=.5){const y=hitY-(b-beat)*spacing;if(y<0||y>h)continue;const full=b%1===0;ctx.strokeStyle=b%4===0?"#606a6b":full?"#3f484b":"#2a3235";ctx.lineWidth=b%4===0?1.5:1;ctx.setLineDash(full?[]:[3,4]);ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();ctx.setLineDash([])}
 for(const ev of events){if(ev.state!=="pending")continue;const y=hitY-(ev.beat-beat)*spacing;if(y<-20||y>h+20)continue;const marg=Math.max(5,lw*.14),x=ev.lane*lw+marg,nw=lw-2*marg;
  ctx.fillStyle=lanes[ev.lane].color;ctx.globalAlpha=y>hitY+8?.35:1;ctx.beginPath();ctx.roundRect(x,y-6,nw,12,4);ctx.fill();ctx.globalAlpha=1;ctx.fillStyle="#ffffff65";ctx.fillRect(x+3,y-4,Math.max(1,nw-6),2)
 }
 ctx.fillStyle="#f2f5ee14";ctx.fillRect(0,hitY-9,w,18);ctx.strokeStyle="#e5eae4";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,hitY);ctx.lineTo(w,hitY);ctx.stroke();
 for(let i=0;i<lanes.length;i++){const x=(i+.5)*lw;ctx.beginPath();ctx.arc(x,hitY,4.5,0,Math.PI*2);ctx.fillStyle=flashes[i]>now?lanes[i].color:"#1c2325";ctx.fill();ctx.strokeStyle=lanes[i].color;ctx.lineWidth=1.5;ctx.stroke()}
}
function frame(now){
 let beat=mode==="idle"?-.8:getBeat(now);
 if(mode==="running"){
  ensureEvents(beat+6);
  const count=beat<0;
  $("countdown").hidden=!count;if(count)$("countdown").textContent=String(Math.max(1,Math.ceil(-beat)));
  if(Math.floor(beat)!==lastBeat||isSong){lastBeat=Math.floor(beat);updateBeats(beat)}
  if(beat>=metroBeat-.035){if((((!isSong||!songBuffer)&&$("metro").checked)||beat<0)&&beat<metroBeat+.2)playMetronome(metroBeat%4===0,Math.max(0,(metroBeat-beat)*beatMs()/1000));metroBeat=Math.floor(beat+.035)+1}
  let changed=false;for(const ev of events){if(ev.state==="pending"&&(beat-ev.beat)*beatMs()>Math.max(140,140+latency)){ev.state="miss";score.miss++;score.combo=0;changed=true}}
  if(changed){renderScore();if(now-lastJudgement>250)judgement("MISS · 漏拍","#f18b83")}
  if(!isSong&&events.length>1300)events=events.filter(ev=>ev.beat>beat-8||ev.state==="pending");
  if(isSong&&beat>=chartEnd()+Math.max(.3,(140+Math.max(0,latency))/beatMs())){
    stopSong();if($("loop").checked){mode="finished";begin(true)}else{mode="finished";pausedBeat=chartEnd();setStatus();$("countdown").hidden=true;judgement("练习完成","#a5e4b9")}
  }else if(!isSong&&!$("loop").checked&&beat>=nextBar*4&&nextBar>=8){mode="finished";pausedBeat=nextBar*4;setStatus();$("countdown").hidden=true;judgement("练习完成","#a5e4b9")}
 }
 padEls.forEach((el,i)=>{if(flashes[i]<now)el.classList.remove("active")});
 draw(beat,now);requestAnimationFrame(frame)
}
$("play").addEventListener("click",togglePlay);$("overlayStart").addEventListener("click",togglePlay);$("reset").addEventListener("click",reset);$("sync").addEventListener("click",()=>begin(true));
$("bpm").addEventListener("change",()=>updateBpm($("bpm").value));$("bpmDown").addEventListener("click",()=>updateBpm(bpm-1));$("bpmUp").addEventListener("click",()=>updateBpm(bpm+1));
$("tap").addEventListener("click",()=>{
 const now=performance.now();if(tapTimes.length&&now-tapTimes.at(-1)>2200)tapTimes=[];tapTimes.push(now);if(tapTimes.length>9)tapTimes.shift();
 if(tapTimes.length<3){$("syncStatus").textContent="已记录 "+tapTimes.length+" 次点击，继续跟着音乐点。";return}
 const intervals=tapTimes.slice(1).map((t,i)=>t-tapTimes[i]).sort((a,b)=>a-b);const median=intervals[Math.floor(intervals.length/2)];const kept=intervals.filter(v=>Math.abs(v-median)<median*.25);
 const measured=Math.round(60000/(kept.reduce((a,b)=>a+b,0)/kept.length));updateBpm(measured);$("syncStatus").textContent="测速："+bpm+" BPM · "+tapTimes.length+" 次点击。根据需要调整练习速度。";
});
$("loop").addEventListener("change",()=>{if(mode==="idle")reset()});
document.addEventListener("keydown",e=>{
 if(e.repeat||e.metaKey||e.altKey||e.ctrlKey||e.target.matches("input,textarea,select,summary"))return;
 if(e.code==="Space"){e.preventDefault();togglePlay();return}
 let lane=lanes.findIndex(l=>e.key.toUpperCase()===l.key);if(lane>=0){e.preventDefault();hit(lane,performance.now(),"key")}
});
$("latency").value=latency;$("latencyVal").textContent=latency+" ms";$("latency").addEventListener("input",()=>{latency=Number($("latency").value);$("latencyVal").textContent=latency+" ms";save("pg-latency",latency)});
function setMidiState(msg,connected=false){$("midiStatus").textContent=msg;$("midiDot").classList.toggle("connected",connected)}
function onMidi(e){
 const [status,note,velocity]=e.data;if((status&0xf0)!==0x90||!velocity)return;
 $("lastMidi").textContent="收到 MIDI note "+note+" · velocity "+velocity;
 if(learning){const i=Number($("learnLane").value);noteMap[note]=i;save("pg-noteMap",noteMap);learning=false;$("learnText").textContent="已将 note "+note+" 映射至 "+lanes[i].name+"。";flashes[i]=performance.now()+200;padEls[i].classList.add("active");return}
 const lane=noteMap[note];if(Number.isInteger(lane)&&lane>=0&&lane<lanes.length)hit(lane,Number.isFinite(e.timeStamp)&&Math.abs(e.timeStamp-performance.now())<1000?e.timeStamp:performance.now(),"midi");
 else $("deviceHelp").textContent="收到未映射 MIDI 音符 "+note+"，请使用鼓件映射学习。";
}
function selectMidi(id){
 if(activeInput)activeInput.onmidimessage=null;
 activeInput=midiAccess?.inputs.get(id)||null;
 if(activeInput){activeInput.onmidimessage=onMidi;setMidiState(activeInput.name||"MIDI 已连接",true);$("deviceHelp").textContent="已连接。敲一下鼓，检查相应鼓件是否亮起。";$("connectMidi").textContent="刷新设备"}
 else{setMidiState("等待电子鼓");$("deviceHelp").textContent="未找到 MIDI 输入设备。请检查 USB 连接与 Roland USB MIDI 驱动。"}
}
function refreshMidi(){
 const prev=activeInput?.id,inputs=[...midiAccess.inputs.values()].filter(x=>x.state==="connected");
 $("midiInput").replaceChildren();
 if(!inputs.length){const opt=document.createElement("option");opt.textContent="未发现设备";opt.value="";$("midiInput").append(opt);selectMidi("");return}
 for(const input of inputs){const opt=document.createElement("option");opt.value=input.id;opt.textContent=input.name||input.id;$("midiInput").append(opt)}
 const id=inputs.some(x=>x.id===prev)?prev:inputs[0].id;$("midiInput").value=id;selectMidi(id)
}
$("connectMidi").addEventListener("click",async()=>{
 if(!navigator.requestMIDIAccess){setMidiState("浏览器不支持 MIDI");$("deviceHelp").textContent="请在桌面 Chrome 或 Edge 中直接打开本网站（HTTPS），而不是在手机内置浏览器中。";return}
 try{midiAccess=await navigator.requestMIDIAccess({sysex:false});midiAccess.onstatechange=refreshMidi;refreshMidi()}catch(e){setMidiState("MIDI 权限未开启");$("deviceHelp").textContent="请允许网站访问 MIDI 设备，然后重试。"+(e.name?" ("+e.name+")":"")}
});
$("midiInput").addEventListener("change",()=>selectMidi($("midiInput").value));
$("learnBtn").addEventListener("click",()=>{$("learnPanel").hidden=!$("learnPanel").hidden;learning=false});
$("learnArm").addEventListener("click",()=>{if(!activeInput){$("learnText").textContent="请先连接 USB MIDI 设备。";return}learning=true;$("learnText").textContent="请现在敲击 "+lanes[Number($("learnLane").value)].name+"。"});
$("learnReset").addEventListener("click",()=>{noteMap=defaultMap();save("pg-noteMap",noteMap);learning=false;$("learnText").textContent="已恢复通用 MIDI 鼓映射。"});
// A local audio file is analyzed solely for an approximate global tempo; no recording or transcription.
function estimateBpm(buffer){
 const sr=buffer.sampleRate,channel=buffer.getChannelData(0),limit=Math.min(channel.length,sr*60),hop=Math.max(1,Math.round(sr/100)),env=[];
 let previous=0;const sampleSkip=Math.max(1,Math.floor(sr/10000));
 for(let p=0;p+hop<limit;p+=hop){let sum=0,n=0;for(let j=p;j<p+hop;j+=sampleSkip){const x=channel[j];sum+=x*x;n++}const rms=Math.sqrt(sum/n);env.push(Math.max(0,Math.log(1+20*rms)-Math.log(1+20*previous)));previous=rms;}
 if(env.length<500)return null;
 const avg=env.reduce((a,b)=>a+b,0)/env.length;const centered=env.map(x=>x-avg);const energy=centered.reduce((a,b)=>a+b*b,0);if(energy<.01)return null;
 let best={strength:-Infinity,bpm:0},rates=[];
 for(let lag=27;lag<=150;lag++){let sum=0;for(let i=lag;i<centered.length;i++)sum+=centered[i]*centered[i-lag];const strength=sum/energy;rates.push({lag,strength})}
 for(const r of rates){const candidate=6000/r.lag;if(candidate<40||candidate>220)continue;const bias=(candidate>=70&&candidate<=165)?1:.87;const val=r.strength*bias;if(val>best.strength)best={strength:val,bpm:candidate}}
 return best.strength<.09?null:{bpm:Math.round(best.bpm),confidence:best.strength>.23?"较高":"一般"}
}
chooseLesson(selected);requestAnimationFrame(frame);
