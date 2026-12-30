// Dependency-free simulated DOM test of the real studio controller.
// This is not a visual-browser or model-inference test.
const vm=require("node:vm"),fs=require("node:fs"),assert=require("node:assert/strict");
const {parseMidi,writeMidi}=require("../web/midi.js");
const html=fs.readFileSync(__dirname+"/../web/index.html","utf8");
class El{
 constructor(tag){this.tag=tag;this.listeners={};this.children=[];this.style={setProperty(){}};this.classList={toggle(){},remove(){}};this.value="";this.hidden=false;this.checked=false;this.disabled=false;this.textContent="";this.files=[]}
 append(...children){this.children.push(...children)}
 replaceChildren(...children){this.children=children}
 setAttribute(){} removeAttribute(){} pause(){} load(){} click(){return this.fire("click")}
 addEventListener(type,fn){this.listeners[type]=fn}
 fire(type){return this.listeners[type]?.()}
 get options(){return this.children}
}
const els=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],new El(m[1])]));
els.editFilter.value="all";els.imageModel.value="qwen3-vl:8b-instruct";els.assumeMeter.checked=true;
const notes=[{beat:0,note:36,velocity:90},{beat:0,note:42,velocity:90},{beat:1.75,note:46,velocity:90},{beat:7.375,note:53,velocity:90}];
const result={bpm:97,bars:3,notes,warnings:["第 2 小节：检查镲片"]};
let exported=null;
const fakeURL={createObjectURL(obj){if(obj.type==="audio/midi")exported=obj;return "blob:test"},revokeObjectURL(){}};
const lanes=[{notes:[42,44,46,22,26]},{notes:[38,40,37]},{notes:[35,36]},{notes:[48,50,47]},{notes:[41,43,45]},{notes:[49,51,52,53,55,57,59]}].map((l,i)=>({...l,zh:"鼓"+i,name:"Drum "+i,color:"red"}));
const ctx={console,Blob,URL:fakeURL,window:{addEventListener(){}},document:{getElementById:id=>els[id],createElement:t=>new El(t),querySelectorAll:()=>[]},navigator:{mediaDevices:{enumerateDevices:async()=>[]}},Option:function(label,value){this.textContent=label;this.value=String(value)},setTimeout:(fn)=>{fn();return 1},clearTimeout(){},setInterval(){},clearInterval(){},lanes,defaultMap:()=>Object.fromEntries(lanes.flatMap((l,i)=>l.notes.map(n=>[n,i]))),$:id=>els[id],mode:"idle",bpm:80,songChart:null,songBuffer:null,isSong:false,stopSong(){},reset(){},clamp:(x,a,b)=>Math.max(a,Math.min(b,x)),clockFmt:v=>String(v),PGMidi:{parseMidi,writeMidi},fetch:async(path,opts)=>{
 if(path==="/api/session")return {ok:true,json:async()=>({token:"local"})};
 if(path==="/api/image"){assert.equal(opts.method,"POST");assert.equal(opts.headers["X-Image-Model"],"qwen3-vl:8b-instruct");assert.equal(opts.headers["X-Assume-Meter"],"1");return {ok:true,json:async()=>({id:"fixture"})}}
 if(path==="/api/jobs/fixture")return {ok:true,json:async()=>({status:"done",stage:"done",result})};
 throw Error("Unexpected fetch "+path)
}};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname+"/../web/studio.js","utf8"),ctx);
(async()=>{
 els.imageFile.files=[{size:12,name:"score.png",type:"image/png"}];els.imageFile.fire("change");
 assert.equal(els.recognizeImage.disabled,false);
 await els.recognizeImage.fire("click");
 assert.equal(ctx.songChart.sheet.bars,3);assert.equal(ctx.songChart.baseBpm,97);assert.equal(ctx.songChart.notes.length,4);
 assert.equal(els.sheetReview.hidden,false);assert.match(els.sheetWarnings.textContent,/检查镲片/);
 assert.equal(els.noteRows.children.length,4);assert.equal(els.noteRows.children[2].children[1].children[0].value,46);
 els.correctBpm.value="110";els.applyBpm.fire("click");
 assert.equal(ctx.songChart.baseBpm,110);assert.ok(Math.abs(ctx.songChart.notes[2].time-1.75*60/110)<1e-9);
 els.addTime.value="9.5";els.addDrum.value="44";els.addNote.fire("click");
 assert.equal(ctx.songChart.notes.length,5);assert.equal(ctx.songChart.notes.at(-1).note,44);
 els.exportMidi.fire("click");assert.ok(exported);const midi=parseMidi(await exported.arrayBuffer());
 assert.ok(Math.abs(midi.tempo-110)<.001);assert.ok(Math.abs(midi.duration-12*60/110)<.001);
 assert.deepEqual(midi.notes.map(n=>n.note),[36,42,46,53,44]);
 assert.equal(els.metro.disabled,false);
 console.log("Simulated DOM image import, chart editing, BPM correction, MIDI and metronome test passed.");
})().catch(e=>{console.error(e);process.exitCode=1});
