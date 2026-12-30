"use strict";
// Standard MIDI File parser. Retains only explicit percussion note-on events.
(function(root){
 function parseMidi(raw){
  const b=raw instanceof Uint8Array?raw:new Uint8Array(raw),v=new DataView(b.buffer,b.byteOffset,b.byteLength);
  let i=0; const check=n=>{if(i+n>b.length)throw Error("MIDI 文件不完整")};
  const u8=()=>{check(1);return b[i++]}, u16=()=>{check(2);const n=v.getUint16(i);i+=2;return n},u32=()=>{check(4);const n=v.getUint32(i);i+=4;return n};
  const tag=()=>String.fromCharCode(u8(),u8(),u8(),u8());
  function vlq(end){let n=0;for(let k=0;k<4;k++){if(i>=end)throw Error("MIDI 数据不完整");const x=u8();n=(n<<7)|(x&127);if(!(x&128))return n}throw Error("MIDI 时间值无效")}
  if(tag()!=="MThd")throw Error("不是标准 MIDI 文件");
  const h=u32(),header=i;if(h<6)throw Error("无效 MIDI header");
  const format=u16(),count=u16(),ppq=u16();if(format>1||ppq&0x8000||!ppq||!count)throw Error("不支持此 MIDI 时间格式");
  i=header+h;let notes=[],tempos=[{tick:0,us:500000}],maxTick=0;
  for(let track=0;track<count;track++){
   if(tag()!=="MTrk")throw Error("缺少 MIDI 音轨");const len=u32(),end=i+len;if(end>b.length)throw Error("MIDI 音轨不完整");
   let tick=0,run=0;
   while(i<end){tick+=vlq(end);maxTick=Math.max(maxTick,tick);let status=u8(),first=null;
    if(status<128){if(!run)throw Error("MIDI running status 无效");first=status;status=run}else if(status<240)run=status;
    if(status===255){const type=u8(),length=vlq(end);if(i+length>end)throw Error("MIDI meta event 不完整");
     if(type===81&&length===3){const us=(b[i]<<16)|(b[i+1]<<8)|b[i+2];if(us>0)tempos.push({tick,us})}
     i+=length;if(type===47){i=end;break}continue
    }
    if(status===240||status===247){const len=vlq(end);i+=len;if(i>end)throw Error("MIDI sysex 不完整");run=0;continue}
    if(status>=240)throw Error("不支持 MIDI system event");
    const type=status>>4,ch=status&15,a=first===null?u8():first;
    const c=type===12||type===13?0:u8();
    if(type===9&&ch===9&&c>0)notes.push({tick,note:a,velocity:c})
   }
   i=end;
  }
  tempos.sort((a,b)=>a.tick-b.tick);let sec=0,last=0,us=500000;const timeline=[];
  for(const t of tempos){sec+=(t.tick-last)*us/(ppq*1e6);last=t.tick;us=t.us;timeline.push({...t,sec})}
  function seconds(tick){let lo=0,hi=timeline.length;while(lo+1<hi){const m=(lo+hi)>>1;if(timeline[m].tick<=tick)lo=m;else hi=m}const t=timeline[lo];return t.sec+(tick-t.tick)*t.us/(ppq*1e6)}
  notes=notes.sort((a,b)=>a.tick-b.tick).map(n=>({time:seconds(n.tick),note:n.note,velocity:n.velocity}));
  return {notes, duration:seconds(maxTick), tempo:60000000/timeline.filter(t=>t.tick===0).at(-1).us};
 }
 function writeMidi(notes,bpm=120,duration=0){
  // Constant reference tempo, preserving explicit note times and trailing rests.
  if(!Number.isFinite(bpm)||bpm<40||bpm>220)throw Error("BPM 无效");
  const us=Math.round(60000000/bpm),ticksPerSecond=480*1e6/us;
  const be32=n=>[(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255],vlen=n=>{let out=[n&127];while(n>>=7)out.unshift((n&127)|128);return out};
  const events=notes.flatMap(n=>{let tick=Math.max(0,Math.round(n.time*ticksPerSecond));return [{tick,bytes:[0x99,n.note,Math.max(1,Math.min(127,n.velocity||80))]},{tick:tick+Math.max(1,Math.round(.035*ticksPerSecond)),bytes:[0x89,n.note,0]}]});
  events.sort((a,b)=>a.tick-b.tick);const track=[0,255,81,3,(us>>16)&255,(us>>8)&255,us&255,0,255,88,4,4,2,24,8];let last=0;
  for(const e of events){track.push(...vlen(e.tick-last),...e.bytes);last=e.tick}
  track.push(...vlen(Math.max(0,Math.round(duration*ticksPerSecond)-last)),255,47,0);
  return new Uint8Array([77,84,104,100,0,0,0,6,0,0,0,1,1,224,77,84,114,107,...be32(track.length),...track]);
 }
 root.PGMidi={parseMidi,writeMidi};
 if(typeof module!=="undefined")module.exports=root.PGMidi;
})(typeof window==="undefined"?globalThis:window);
