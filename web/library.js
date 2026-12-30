"use strict";
window.libraryStore=(()=>{
 const list=$("savedList"),status=$("saveState");
 const labels={audio:"音频",image:"原图",midi:"MIDI",chart:"练习"};
 const sources={};
 let active, pending=0, error="", revision=0;
 async function refresh(selected){
  const seq=++revision;
  const items=await (await requestApi("/api/library")).json();
  if(seq!==revision)return;
  list.replaceChildren();
  for(const item of items){
   const date=new Date(item.modified*1000).toLocaleString();
   const opt=new Option(labels[item.kind]+" · "+item.name+" · "+date,item.id);
   opt.item=item;list.append(opt);
  }
  if(!items.length)list.append(new Option("暂无资料",""));
  if(selected)list.value=selected;
 }
 async function store(kind,body,name,id){
  if(!pending++)error="";
  status.textContent="正在保存到本机…";
  try{
   const path="/api/library/"+kind+(id?"/"+id:"");
   const item=await (await requestApi(path,{method:"POST",headers:{"X-Name":encodeURIComponent(name)},body})).json();
   refresh(item.id).catch(e=>status.textContent=e.message);
   return item.id;
  }catch(e){error="保存失败："+e.message;return null}
  finally{if(!--pending)status.textContent=error||"已保存到本机 · 重启后仍可打开"}
 }
 function source(kind,blob,name,id){
  sources[kind]=id||store(kind,blob,name);
 }
 function chart(){
  active={refs:songChart.sheet?{image:sources.image}:{
   audio:inputBlob?sources.audio:null,midi:songChart.model?null:sources.midi
  }};
  edit();
 }
 function edit(){
  const entry=active;
  if(!entry||!songChart)return;
  const snapshot=JSON.stringify(songChart);
  entry.queue=Promise.resolve(entry.queue).then(async()=>{
   const data=JSON.parse(snapshot);
   for(const [kind,ref] of Object.entries(entry.refs)){
    if(!ref)continue;
    data[kind]=await ref;
    if(!data[kind]){status.textContent="原件未保存，练习谱无法关联，请检查磁盘空间";return}
   }
   const id=await store("chart",JSON.stringify(data),data.name,entry.id);
   if(id)entry.id=id;
  });
 }
 async function load(kind,id){
  return requestApi("/api/library/"+kind+"/"+id);
 }
 async function restoreImage(id,name){
  const file=new File([await (await load("image",id)).blob()],name);
  if(imageURL)URL.revokeObjectURL(imageURL);
  imageFile=file;imageURL=URL.createObjectURL(file);
  $("imagePreview").src=imageURL;$("imagePreview").hidden=false;
  source("image",file,name,id);imageInfo(name+" · 已从本机打开");
  return file;
 }
 $("openSaved").addEventListener("click",async()=>{
  const item=list.selectedOptions[0]?.item;
  if(!item||jobBusy||recordPending||recordStream||pending)return;
  const {kind,id,name}=item;
  if(mode==="running")togglePlay();
  $("localAudio").pause();setBusy(true,"正在打开本地资料");
  try{
   if(kind==="image"){await restoreImage(id,name);return}
   if(kind==="audio"){updateSrc(await (await load(kind,id)).blob(),name,id);return}
   if(kind==="midi"){
    source(kind,null,name,id);
    const buffer=inputBlob?await decodeAudio(await inputBlob.arrayBuffer()):null;
    makeChart(await (await load(kind,id)).arrayBuffer(),buffer,name,false);return;
   }
   const {audio,image,midi,...data}=await (await load(kind,id)).json();
   const blob=audio?await (await load("audio",audio)).blob():null;
   const buffer=blob?await decodeAudio(await blob.arrayBuffer()):null;
   const file=image?await restoreImage(image,data.name):null;
   if(blob)updateSrc(blob,data.name,audio);
   else if(inputBlob){
    URL.revokeObjectURL(previewURL);previewURL=null;inputBlob=null;inputName="";
    $("localAudio").removeAttribute("src");$("localAudio").load();$("localAudio").hidden=true;
    $("clearAudio").hidden=true;showInfo("当前练习无伴奏");
   }
   if(chartImageURL)URL.revokeObjectURL(chartImageURL);
   chartImageURL=file?URL.createObjectURL(file):null;
   active={id,refs:{audio,image,midi}};
   songChart=data;songBuffer=buffer;editorPage=0;$("editFilter").value="all";activateSong();
   status.textContent="已打开练习 · 修改自动保存";
  }catch(e){status.textContent="打开失败："+e.message}
  finally{setBusy(false)}
 });
 window.addEventListener("beforeunload",event=>{
  if(pending){event.preventDefault();event.returnValue=true}
 });
 refresh().catch(e=>status.textContent="资料库读取失败："+e.message);
 return {source,chart,edit};
})();
