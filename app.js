// HIGOKO v0.3 — same-origin API مع تعدد المزوّدين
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
  return bubble;
}
const OUTCOMES={success:"نجح",network:"تعذّر الاتصال",timeout:"انتهت المهلة",auth:"مشكلة في المفتاح",quota:"نفدت الحصة",rate_limit:"حد الطلبات",transient:"خطأ مؤقت",model_unavailable:"النموذج غير متاح",request_rejected:"رُفض الطلب",not_configured:"غير مُعدّ",cooldown:"متخطّى مؤقتاً"};
// سجل صغير أسفل الرد: أي مزوّد أجاب وما حدث قبله (بدون أي مفاتيح).
function addTrace(bubble,data){
  if(!data.providerName||!Array.isArray(data.trace))return;
  const box=document.createElement("details"); box.className="trace";
  const title=document.createElement("summary");
  const switched=data.trace.some(t=>t.provider!==data.provider&&t.outcome!=="not_configured");
  title.textContent=`عبر ${data.providerName}${switched?" · بعد التحويل التلقائي":""}`;
  const list=document.createElement("ul");
  data.trace.forEach(t=>{const li=document.createElement("li");li.textContent=`${t.name}: ${OUTCOMES[t.outcome]||t.outcome}${t.attempt>1?` (محاولة ${t.attempt})`:""}`;list.append(li)});
  box.append(title,list); bubble.append(box);
}
async function send(text){
  text=(text||$("prompt").value).trim(); if(!text||busy)return;
  if(text.length>6000){toast("الرسالة طويلة جداً. اختصرها إلى 6000 حرف.");return;}
  busy=true; $("send").disabled=true; $("prompt").value=""; $("welcome").style.display="none";
  history.push({role:"user",content:text}); addMessage("user",text);
  const loading=document.createElement("div"); loading.className="typing"; loading.textContent="HIGOKO يفكر..."; $("messages").append(loading);
  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),65000);
  try{
    // الخادم يقبل 24 رسالة كحد أقصى؛ نرسل الأحدث فقط حتى لا تتوقف المحادثات الطويلة.
    const res=await fetch("/api/chat",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({messages:history.slice(-23),mode}),signal:controller.signal});
    const data=await res.json().catch(()=>({error:`رد غير متوقع من الخادم (${res.status}).`}));
    if(!res.ok)throw new Error(data.error||data.detail||"حدث خطأ أثناء الاتصال.");
    const reply=data.reply||data.response||"لم يصل رد من النموذج.";
    history.push({role:"assistant",content:reply}); loading.remove(); addTrace(addMessage("assistant",reply),data);
  }catch(err){
    loading.remove();
    const msg=err.name==="AbortError"?"تأخر الرد أكثر من اللازم. حاول مرة أخرى."
      :err instanceof TypeError?"تعذّر الوصول إلى خادم HIGOKO. تحقق من اتصال الإنترنت ومن أن الخادم يعمل."
      :err.message;
    addMessage("assistant",msg); toast(msg.split("\n")[0]); history.pop();
  }finally{clearTimeout(timer);busy=false;$("send").disabled=false;$("prompt").focus();}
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
