// HIGOKO v0.2 — same-origin Cloudflare Pages API
const $ = (id) => document.getElementById(id);
let mode = "chat";
let history = [];
let busy = false;

function toast(message){
  const el=$("toast"); el.textContent=message; el.classList.add("show");
  setTimeout(()=>el.classList.remove("show"),3200);
}
function setMode(next){
  mode=next; history=[]; $("messages").innerHTML=""; $("welcome").style.display="block";
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.mode===mode));
  $("modeTitle").textContent=mode==="game"?"HIGOKO Game Studio":"HIGOKO Chat";
  $("modeSubtitle").textContent=mode==="game"?"حوّل فكرتك إلى خطة لعبة":"مساعدك الذكي";
  $("modeIcon").textContent=mode==="game"?"▣":"✦";
  $("welcomeText").textContent=mode==="game"?"صف اللعبة التي تحلم بصناعتها، ولنحوّلها إلى خطة تطوير عملية.":"مساحة واحدة للتفكير، التعلّم، وصناعة الأفكار.";
  const prompts=mode==="game"?[
    ["▣","صمّم لعبة جديدة","الفكرة إلى خطة","أريد لعبة مغامرات ثلاثية الأبعاد في عالم مفتوح"],
    ["⌘","خطط للعبة Godot","المشاهد والأنظمة","ضع خطة مشروع لعبة Godot للهاتف"],
    ["◇","طوّر فكرة لعبتي","تحسين التصميم","ساعدني في تصميم أسلوب لعب ممتع ومتوازن"]
  ]:[
    ["✧","اشرح لي مفهوماً صعباً","تبسيط وتعلّم","اشرح لي فكرة الذكاء الاصطناعي بطريقة بسيطة"],
    ["⌘","خطط لمشروع برمجي","من الفكرة إلى التنفيذ","ساعدني في كتابة خطة لمشروع برمجي"],
    ["◇","ابتكر فكرة جديدة","عصف ذهني","أعطني أفكاراً إبداعية لمشروع جديد"]
  ];
  $("suggestions").innerHTML=prompts.map(p=>`<button class="suggestion" data-prompt="${p[3]}"><b>${p[0]}</b><span>${p[1]}</span><small>${p[2]}</small></button>`).join("");
  $("prompt").placeholder=mode==="game"?"صف اللعبة التي تريد بناءها...":"اكتب رسالتك إلى HIGOKO...";
  $("sidebar").classList.remove("open");
}
function addMessage(role,text){
  const row=document.createElement("div"); row.className=`message ${role}`;
  const avatar=document.createElement("div"); avatar.className="avatar"; avatar.textContent=role==="user"?"أنت":"H";
  const bubble=document.createElement("div"); bubble.className="bubble"; bubble.textContent=text;
  row.append(avatar,bubble); $("messages").append(row); row.scrollIntoView({behavior:"smooth",block:"end"});
}
async function send(text){
  text=(text||$("prompt").value).trim(); if(!text||busy)return;
  if(text.length>6000){toast("الرسالة طويلة جداً. اختصرها إلى 6000 حرف.");return;}
  busy=true; $("send").disabled=true; $("prompt").value=""; $("welcome").style.display="none";
  history.push({role:"user",content:text}); addMessage("user",text);
  const loading=document.createElement("div"); loading.className="typing"; loading.textContent="HIGOKO يفكر..."; $("messages").append(loading);
  try{
    const res=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:history,mode})});
    const data=await res.json();
    if(!res.ok)throw new Error(data.error||data.detail||"حدث خطأ أثناء الاتصال.");
    const reply=data.reply||data.response||"لم يصل رد من النموذج.";
    history.push({role:"assistant",content:reply}); loading.remove(); addMessage("assistant",reply);
  }catch(err){
    loading.remove();
    const msg=err.message==="Failed to fetch"?"تعذّر الوصول إلى خادم HIGOKO. تأكد من نشر إصدار Cloud Edition وإضافة ربط Workers AI.":err.message;
    addMessage("assistant",msg); toast(msg); history.pop();
  }finally{busy=false;$("send").disabled=false;$("prompt").focus();}
}
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>setMode(b.dataset.mode)));
$("newChat").addEventListener("click",()=>{history=[];$("messages").innerHTML="";$("welcome").style.display="block";$("sidebar").classList.remove("open")});
$("clearChat").addEventListener("click",()=>{history=[];$("messages").innerHTML="";$("welcome").style.display="block"});
$("send").addEventListener("click",()=>send());
$("prompt").addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send()}});
$("prompt").addEventListener("input",e=>{e.target.style.height="auto";e.target.style.height=Math.min(e.target.scrollHeight,180)+"px"});
$("suggestions").addEventListener("click",e=>{const b=e.target.closest("[data-prompt]");if(b)send(b.dataset.prompt)});
$("menuToggle").addEventListener("click",()=>$("sidebar").classList.toggle("open"));
async function health(){
  try{const r=await fetch("/api/health");if(!r.ok)throw 0;const d=await r.json();
    $("connectionText").textContent=d.aiReady?"متصل · HIGOKO Core":"الموقع يعمل · الذكاء يحتاج إعداداً";
    if(d.aiReady)$("connectionText").parentElement.classList.add("online");
  }catch{$("connectionText").textContent="تعذّر فحص الخادم";}
}
health(); setMode("chat");
