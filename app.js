// بطاقة الوفاء — نسخة تجريبية محلية (MVP)
// كلشي محفوظ في localStorage ديال المتصفح. ما كاين لا خادم لا قاعدة بيانات لا فلوس.
// QR حقيقي (qr.js بلا مكتبة). النسخة الحقيقية: قاعدة بيانات مشتركة + حسابات حقيقية.

"use strict";

const cafeId = (new URLSearchParams(location.search).get("cafe") || "default").toLowerCase().replace(/[^a-z0-9-]/g,"").slice(0,40) || "default";
const STORAGE_KEY = "cafe-loyalty-v2:" + cafeId;
const DAY = 24 * 60 * 60 * 1000;
const BIZ_TYPES={cafe:{icon:"☕",label:"مقهى",reward:"خصم 50% على مشروبك القادم"},clothing:{icon:"👕",label:"محل ملابس",reward:"خصم 20% على مشترياتك القادمة"},restaurant:{icon:"🍽️",label:"مطعم",reward:"طبق مجاني في زيارتك القادمة"},salon:{icon:"💇",label:"صالون تجميل",reward:"خدمة مجانية في زيارتك القادمة"},grocery:{icon:"🛒",label:"بقالة",reward:"خصم مميز على مشترياتك القادمة"},bakery:{icon:"🥐",label:"مخبزة وحلويات",reward:"قطعة مجانية في زيارتك القادمة"},other:{icon:"🏪",label:"محل",reward:"تخفيض مميز لك وحدك"}};
const bizMeta=(t)=>BIZ_TYPES[t]||BIZ_TYPES.other;
function localRegistry(){try{return JSON.parse(localStorage.getItem("loyalty-businesses")||"{}")}catch(e){return{}}}

// ---------- الحالة ----------
function seedState() {
  const now = Date.now();
  return {
    settings: {
      cafeName: (localRegistry()[cafeId]||{}).name || "مقهى النور",
      businessType: (localRegistry()[cafeId]||{}).businessType || "cafe",
      stampsNeeded: (localRegistry()[cafeId]||{}).stampsNeeded || 5,
      reward: (localRegistry()[cafeId]||{}).reward || "خصم 50% على مشروبك القادم",
      inactiveDays: 30,
      staffPin: "1234", // رمز تجريبي — بدلو من الإعدادات
    },
    customers: [
      // زبناء تجريبيين باش لوحة مول المقهى تبان خدامة من الأول
      { code: "CL-DEMO1", name: "سارة (تجريبي)", phone: "0600000001", consent: true,
        stamps: 3, totalStamps: 8, rewardsUsed: 1, createdAt: now - 80 * DAY, lastVisit: now - 45 * DAY },
      { code: "CL-DEMO2", name: "عمر (تجريبي)", phone: "0600000002", consent: false,
        stamps: 1, totalStamps: 6, rewardsUsed: 1, createdAt: now - 70 * DAY, lastVisit: now - 38 * DAY },
      { code: "CL-DEMO3", name: "ليلى (تجريبي)", phone: "0600000003", consent: true,
        stamps: 4, totalStamps: 4, rewardsUsed: 0, createdAt: now - 12 * DAY, lastVisit: now - 2 * DAY },
    ],
    log: [],
    myCode: null,
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) { const s = JSON.parse(raw);
      if (!s || typeof s!=="object" || !s.settings || !Array.isArray(s.customers)) throw 0;
      s.log = Array.isArray(s.log)?s.log:[];
      if(!BIZ_TYPES[s.settings.businessType])s.settings.businessType="cafe";
      s.settings.stampsNeeded = Math.min(20,Math.max(2,parseInt(s.settings.stampsNeeded)||5));
      s.settings.inactiveDays = Math.min(365,Math.max(1,parseInt(s.settings.inactiveDays)||30));
      if (!/^\d{4,8}$/.test(s.settings.staffPin||"")) s.settings.staffPin="1234";
      s.customers=s.customers.filter(c=>c&&c.code&&c.phone).map(c=>({...c,stamps:Math.max(0,+c.stamps||0),totalStamps:Math.max(0,+c.totalStamps||0),rewardsUsed:Math.max(0,+c.rewardsUsed||0),lastStampDate:/^\d{4}-\d{2}-\d{2}$/.test(c.lastStampDate||"")?c.lastStampDate:null}));
      return s; }
  } catch (e) { /* إلا تخربات البيانات، نبداو من جديد */ }
  const s = seedState();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  return s;
}

let state = loadState(); if((window.CAFE_CONFIG||{}).mode==="supabase" && !state.myCode) state.customers=state.customers.filter(c=>!String(c.code).startsWith("CL-DEMO"));
let remoteCafe=null, remoteReady=false;
const remoteMode=()=>window.CafeRemote&&CafeRemote.configured();
function mapRemoteCustomer(c){return{id:c.id,code:c.code,name:c.name,phone:c.phone,consent:!!c.consent,stamps:c.stamps,totalStamps:c.total_stamps,rewardsUsed:c.rewards_used,createdAt:Date.parse(c.created_at),lastVisit:Date.parse(c.last_visit),lastStampDate:null};}
function upsertRemoteCustomer(c){const m=mapRemoteCustomer(c);const i=state.customers.findIndex(x=>x.id===m.id||x.code===m.code);if(i>=0)state.customers[i]={...state.customers[i],...m};else state.customers.push(m);return state.customers.find(x=>x.id===m.id);}
async function initRemote(){
  const b=$("#modeBanner");
  if(!remoteMode()){if(b)b.textContent="وضع تجريبي محلي: البيانات في هذا المتصفح فقط.";return;}
  try{
    remoteCafe=await CafeRemote.cafe(cafeId);
    if(!remoteCafe)throw new Error("cafe row missing");
    remoteReady=true;
    state.settings={...state.settings,cafeName:remoteCafe.name,businessType:remoteCafe.business_type||state.settings.businessType||"cafe",stampsNeeded:remoteCafe.stamps_needed,reward:remoteCafe.reward,inactiveDays:remoteCafe.inactive_days};
    if(b)b.textContent="متصل بـSupabase: البيانات مشتركة بين الأجهزة.";
    renderAll(); if(CafeRemote.user())await refreshOwner();
  }catch(e){remoteReady=false;if(b)b.textContent="تعذر الاتصال بـSupabase ("+e.message+") — وضع تجريبي محلي مؤقت، لا تُحفظ البيانات الحقيقية هنا.";}
}
async function refreshMyBusinesses(){
  const ul=$("#myBusinesses"); if(!ul)return;
  if(!remoteReady||!CafeRemote.user()){ul.innerHTML="<li>سجّل الدخول لعرض محلاتك.</li>";return;}
  try{const rows=await CafeRemote.myBusinesses();
    ul.innerHTML=rows.length?rows.map(r=>{const c=r.cafes||{};const cur=c.slug===cafeId;
      return `<li><div class="row"><span>${bizMeta(c.business_type).icon} <strong>${esc(c.name||c.slug)}</strong> (${esc(bizMeta(c.business_type).label)} — ${r.role==="owner"?"صاحب المحل":"موظف"})${cur?' <span class="badge">المحل الحالي</span>':""}</span>${cur?"":`<a class="wa" href="?cafe=${encodeURIComponent(c.slug)}">فتح لوحته</a>`}</div></li>`;}).join("")
      :"<li>لا يوجد محل مرتبط بحسابك بعد. إذا وصلتك دعوة، افتح رابط محلك واضغط «قبول دعوة صاحب محل».</li>";
  }catch(e){ul.innerHTML="<li>تعذر تحميل محلاتك: "+esc(e.message)+"</li>";}
}
async function refreshOwner(){
  if(!remoteReady||!CafeRemote.user())return;
  await refreshMyBusinesses();
  const [cs,tx]=await Promise.all([CafeRemote.customers(remoteCafe.id),CafeRemote.transactions(remoteCafe.id)]);
  state.customers=cs.map(mapRemoteCustomer);
  state.log=tx.map(t=>({text:t.kind+" "+t.delta,at:Date.parse(t.created_at)}));
  renderAll();
}
function save() { CafeData.save(STORAGE_KEY, state); }

// ---------- أدوات صغيرة ----------
const $ = (sel) => document.querySelector(sel);

function normalizePhone(p) {
  let d = String(p).replace(/[^\d+]/g, "");
  if (d.startsWith("+212")) d = "0" + d.slice(4);
  if (d.startsWith("212") && d.length === 12) d = "0" + d.slice(3);
  return d;
}
function validPhone(p) { return /^0[5-7]\d{8}$/.test(p); }

function makeCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code;
  do {
    code = "CL-" + Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
  } while (state.customers.some((c) => c.code === code));
  return code;
}

function findCustomer(query) {
  let raw = String(query).trim();
  const m = raw.match(/[?&]card=([^&#]+)/i) || raw.match(/\b(CL-[A-Z0-9]+)\b/i);
  if (m) raw = decodeURIComponent(m[1]);
  const q = raw.toUpperCase();
  const phone = normalizePhone(query);
  return state.customers.find((c) => c.code === q || c.phone === phone) || null;
}

function addLog(text) {
  state.log.unshift({ text, at: Date.now() });
  state.log = state.log.slice(0, 30);
}

function daysAgo(ts) { return Math.floor((Date.now() - ts) / DAY); }

function esc(s) {
  return String(s).replace(/[&<>"']/g, (ch) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// رابط البطاقة: QR كيحمل رابط الصفحة + كود الزبون، باش السكان يرجعو لبطاقتو.
// إلا الصفحة مفتوحة من ملف محلي (file://)، QR كيحمل الكود بوحدو.
function pageUrl() { return location.href.split(/[?#]/)[0]; }
function cardLink(code) {
  return location.protocol.startsWith("http") ? pageUrl() + "?cafe="+encodeURIComponent(cafeId)+"&card=" + encodeURIComponent(code) : code;
}
function joinLink() {
  return location.protocol.startsWith("http") ? pageUrl() + "?cafe="+encodeURIComponent(cafeId)+"&join=1" : pageUrl();
}
// رمز يومي متبدل: صورة QR ديال اليوم ما تنفعش غدا. محلياً هذا hash تاريخ فقط،
// والإنتاج خاصو توقيع خادم بسرّ (HMAC) وتحقق بتاريخ الخادم Africa/Casablanca.
function localDateKey(d=new Date()){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");}
function dailyToken(dateKey=localDateKey()){
  let h=2166136261; const s=cafeId+"|"+dateKey+"|cafe-loyalty-daily";
  for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619);}
  return dateKey.replaceAll("-","")+"-"+(h>>>0).toString(36).toUpperCase().padStart(7,"0").slice(0,7);
}
function dailyScanLink(){return pageUrl()+"?cafe="+encodeURIComponent(cafeId)+"&scan="+encodeURIComponent(dailyToken());}
function validDailyToken(t){return t===dailyToken();}
let pendingDailyScan=false;
// قاعدة المنتج: طابع واحد في النهار لكل زبون، مهما تعاود السكان.
function awardDailyStamp(customer,source){
  const today=localDateKey();
  if(customer.stamps>=state.settings.stampsNeeded) return "full";
  if(customer.lastStampDate===today) return "already";
  customer.stamps+=1; customer.totalStamps+=1; customer.lastVisit=Date.now(); customer.lastStampDate=today;
  addLog(`طابع يومي (${source}) للعميل ${customer.name} (${customer.stamps}/${state.settings.stampsNeeded})`);
  return "awarded";
}

// ---------- العرض ----------
function stampsHtml(customer) {
  const need = state.settings.stampsNeeded;
  const ready = customer.stamps >= need;
  let html = "";
  for (let i = 1; i <= need; i++) {
    const filled = i <= customer.stamps;
    html += `<span class="stamp${filled ? " filled" : ""}${ready && filled ? " reward-ready" : ""}">${filled ? bizMeta(state.settings.businessType).icon : i}</span>`;
  }
  return html;
}

function statusText(customer) {
  const need = state.settings.stampsNeeded;
  if (customer.stamps >= need)
    return `🎁 تهانينا! أكملتَ ${need} طوابع، وأصبحت مكافأتك جاهزة: ${state.settings.reward}. أرِ رمز بطاقتك للموظف لاستخدامها.`;
  const left = need - customer.stamps;
  return `لديك ${customer.stamps} من ${need} طوابع. لم يتبقَّ لك سوى ${left} ${left === 1 ? "عملية شراء واحدة" : "عمليات شراء"} لتحصل على مكافأتك (${state.settings.reward}). كل زيارة تقرّبك أكثر!`;
}

function renderHeader() {
  $("#cafeName").textContent = state.settings.cafeName;
  document.querySelectorAll(".biz-icon").forEach(el=>el.textContent=bizMeta(state.settings.businessType).icon);
  document.title="بطاقة وفاء "+state.settings.cafeName;
  $("#offerLine").textContent =
    `اجمع ${state.settings.stampsNeeded} طوابع واحصل على مكافأتك: ${state.settings.reward}`;
}

function renderMyCard() {
  const me = state.myCode ? findCustomer(state.myCode) : null;
  $("#joinForm").hidden = !!me && !switchingCard;
  $("#scanBtn").hidden = !!me;
  $("#switchCardBtn").hidden = !me;
  $("#myCard").hidden = !me;
  if (!me) return;
  $("#myName").textContent = me.name;
  $("#myCode").textContent = me.code;
  try{drawQr($("#qrCanvas"), cardLink(me.code));}catch(e){}
  $("#myStamps").innerHTML = stampsHtml(me);
  $("#myStatus").textContent = statusText(me);
  const pct = Math.min(100, Math.round(me.stamps / state.settings.stampsNeeded * 100));
  const bar = $("#myProgress"); if (bar) bar.style.width = pct + "%";
}

let staffCustomer = null;
let switchingCard=false;
function renderStaff() {
  $("#staffResult").hidden = !staffCustomer;
  if (!staffCustomer) return;
  $("#staffName").textContent = `${staffCustomer.name} — ${staffCustomer.code}`;
  $("#staffStamps").innerHTML = stampsHtml(staffCustomer);
  $("#staffStatus").textContent = statusText(staffCustomer);
  $("#redeemBtn").hidden = staffCustomer.stamps < state.settings.stampsNeeded;
  $("#addStampBtn").hidden = staffCustomer.stamps >= state.settings.stampsNeeded;
}

function renderOwner() {
  const cs = state.customers;
  $("#statCustomers").textContent = cs.length;
  $("#statStamps").textContent = cs.reduce((a, c) => a + c.totalStamps, 0);
  $("#statRewards").textContent = cs.reduce((a, c) => a + c.rewardsUsed, 0);

  const limit = state.settings.inactiveDays;
  $("#inactiveHint").textContent =
    `العملاء الذين لم يزورونا منذ ${limit} يومًا أو أكثر. لا تُرسَل الرسائل إلا إلى من وافقوا عليها، وتُرسَل يدويًا عبر واتساب.`;
  const inactive = cs
    .filter((c) => daysAgo(c.lastVisit) >= limit)
    .sort((a, b) => a.lastVisit - b.lastVisit);

  $("#inactiveList").innerHTML = inactive.length
    ? inactive.map((c) => {
        const msg = encodeURIComponent(
          `مرحبًا ${c.name.replace(" (تجريبي)", "")}، اشتقنا إليك في ${state.settings.cafeName} ☕ ` +
          `لديك ${c.stamps} طوابع في بطاقة وفائك، ومكافأة مميزة بانتظارك. يسعدنا استقبالك في أي وقت!`);
        const wa = `https://wa.me/212${c.phone.slice(1)}?text=${msg}`;
        return `<li><div class="row">
          <span><strong>${esc(c.name)}</strong> — غائب منذ ${daysAgo(c.lastVisit)} يومًا، ولديه ${c.stamps} طوابع
          ${c.consent ? '<span class="badge">وافق على الرسائل</span>' : '<span class="badge no">لم يوافق على الرسائل</span>'}</span>
          ${c.consent ? `<a class="wa" href="${wa}" target="_blank" rel="noopener">إرسال عبر واتساب</a>` : ""}
        </div></li>`;
      }).join("")
    : "<li>لا يوجد عملاء غائبون خلال هذه المدة. رائع! 🎉</li>";

  $("#logList").innerHTML = state.log.length
    ? state.log.slice(0, 10).map((l) =>
        `<li>${esc(l.text)} <span class="badge">${new Date(l.at).toLocaleString("ar-MA")}</span></li>`).join("")
    : "<li>لا توجد عمليات بعد.</li>";

  if(document.activeElement?.closest?.("#settingsForm")) { /* لا نمسح ما يكتبه المالك */ } else { $("#setCafe").value = state.settings.cafeName;
  const bt=$("#setBizType"); if(bt)bt.value=state.settings.businessType||"cafe";
  $("#setStamps").value = state.settings.stampsNeeded;
  $("#setReward").value = state.settings.reward;
  $("#setInactive").value = state.settings.inactiveDays;
  $("#setPin").value = state.settings.staffPin;
  }
  $("#posterCafe").textContent = state.settings.cafeName;
  $("#posterOffer").textContent =
    `اجمع ${state.settings.stampsNeeded} طوابع واحصل على: ${state.settings.reward}`;
  $("#dailyDate").textContent = "رمز اليوم: " + localDateKey() + " — يتجدد تلقائيًا غدًا، وصورة اليوم لا تعمل غدًا.";
  $("#displayLink").href = "display.html?cafe=" + encodeURIComponent(cafeId);
  try { drawQr($("#posterQr"), dailyScanLink()); } catch (e) {}
}

function renderAll() { renderHeader(); renderMyCard(); renderStaff(); renderOwner(); }

function setMsg(sel, text, kind) {
  const el = $(sel);
  el.textContent = text;
  el.className = "msg" + (kind ? " " + kind : "");
}

// ---------- صفحات منفصلة حسب الدور ----------
const pageRole = location.pathname.includes('admin.html')?'admin':location.pathname.includes('owner.html')?'owner':location.pathname.includes('staff.html')?'staff':'customer';
(function applyRolePage(){
  const panel = pageRole==='admin'||pageRole==='owner' ? 'owner' : pageRole;
  document.querySelector('.tabs').hidden=true;
  document.querySelectorAll('.panel').forEach(x=>x.classList.toggle('active',x.id==='tab-'+panel));
  const titles={admin:'لوحة المشرفة — إنشاء المحلات',owner:'لوحة صاحب المحل',staff:'لوحة الموظف',customer:'بطاقة وفائك'};
  document.title=titles[pageRole];
  if(pageRole==='admin'){
    // Khadija only: login + create business; hide owner business data controls
    ['.stats','#settingsForm','#posterPreview','#displayLink','#exportCsvBtn','#logList','#resetBtn','#claimInviteBtn'].forEach(sel=>{const e=document.querySelector(sel);if(e)e.hidden=true;});
    document.querySelectorAll('#tab-owner h3').forEach(h=>{if(!h.textContent.includes('إنشاء محل'))h.hidden=true;});
    const ul=document.querySelector('#inactiveList'); if(ul)ul.hidden=true;
  }
  if(pageRole==='owner'){
    const f=document.querySelector('#adminCreateForm'); if(f)f.hidden=true;
    document.querySelectorAll('#tab-owner h3').forEach(h=>{if(h.textContent.includes('إنشاء محل'))h.hidden=true;});
    const m=document.querySelector('#adminCreateMsg'); if(m)m.hidden=true;
    // staff link for this business only
    const a=document.createElement('a');a.className='poster-link';a.href='staff.html?cafe='+encodeURIComponent(cafeId);a.textContent='🔗 رابط الموظف لهذا المحل (انسخه وأعطه لموظفك)';a.target='_blank';
    document.querySelector('#tab-owner .card').appendChild(a);
    const c=document.createElement('a');c.className='poster-link';c.href='index.html?cafe='+encodeURIComponent(cafeId);c.textContent='🎴 رابط الزبناء / رمز اليوم';c.target='_blank';
    document.querySelector('#tab-owner .card').appendChild(c);
  }
})();
// ---------- التبويبات ----------
document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    document.querySelectorAll(".panel").forEach((p) =>
      p.classList.toggle("active", p.id === "tab-" + tab.dataset.tab));
  });
});

// ---------- الزبون ----------
$("#scanBtn").addEventListener("click", () => {
  pendingDailyScan=true;
  const me=state.myCode?findCustomer(state.myCode):null;
  if(me){ handleDailyScan(me); return; }
  setMsg("#joinMsg", "✨ مرحبًا بك! لقد مسحتَ رمز اليوم بنجاح. أدخل اسمك ورقم هاتفك مرة واحدة فقط، واحصل على بطاقتك وطابعك الأول وتخفيض مميز لك وحدك.", "ok");
  $("#joinName").focus();
});
async function handleDailyScan(customer){
  if(remoteReady&&customer.id){
    try{const before=customer.stamps;const updated=upsertRemoteCustomer(await CafeRemote.claimStamp(customer.id));save();renderAll();
      setMsg("#joinMsg",updated.stamps>before?`🎉 مرحبًا بك، ${updated.name}! أُضيف طابع اليوم إلى بطاقتك.`:(updated.stamps>=state.settings.stampsNeeded?`🎁 بطاقتك مكتملة ومكافأتك جاهزة.`:`مرحبًا بعودتك، ${updated.name}! حصلت على طابع اليوم من قبل.`),"ok");
    }catch(e){setMsg("#joinMsg","تعذر إضافة الطابع: "+e.message,"err");}
    return;
  }
  const r=awardDailyStamp(customer,"مسح رمز اليوم");
  save(); renderAll();
  if(r==="awarded") setMsg("#joinMsg",`🎉 مرحبًا بك، ${customer.name}! أُضيف طابع اليوم إلى بطاقتك المحفوظة. تخفيض مميز لك وحدك يقترب.`,"ok");
  else if(r==="already") setMsg("#joinMsg",`مرحبًا بعودتك، ${customer.name}! لقد حصلتَ على طابع اليوم من قبل، فلا يُضاف طابع ثانٍ اليوم. عد غدًا لمسح رمز جديد.`,"ok");
  else setMsg("#joinMsg",`🎁 مرحبًا بك، ${customer.name}! بطاقتك مكتملة ومكافأتك جاهزة، أرِها للموظف.`,"ok");
}
$("#switchCardBtn").addEventListener("click",()=>{switchingCard=true;renderMyCard();$("#joinName").focus();});

$("#joinForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = $("#joinName").value.trim();
  const phone = normalizePhone($("#joinPhone").value);
  const consent = $("#joinConsent").checked;
  if (!name || name.length>60) return setMsg("#joinMsg", "يرجى إدخال الاسم.", "err");
  if (!validPhone(phone)) return setMsg("#joinMsg", "رقم الهاتف غير صحيح. مثال: 0612345678", "err");

  if(remoteReady){
    try{const customer=upsertRemoteCustomer(await CafeRemote.join(cafeId,name,phone,consent));
      state.myCode=customer.code;switchingCard=false;save();renderAll();
      setMsg("#joinMsg",`🎉 مرحبًا بك، ${customer.name}! بطاقتك جاهزة ومحفوظة على هذا الهاتف.`,"ok");
      if(pendingDailyScan){pendingDailyScan=false;await handleDailyScan(customer);}
    }catch(err){setMsg("#joinMsg","تعذر إنشاء البطاقة: "+err.message,"err");}
    return;
  }
  let customer = state.customers.find((c) => c.phone === phone);
  if (customer) {
    customer.consent = consent; // unchecking revokes consent
    setMsg("#joinMsg", `مرحبًا بعودتك، ${customer.name}! هذه بطاقتك، ومكافأتك تقترب.`, "ok");
  } else {
    customer = {
      code: makeCode(), name, phone, consent,
      stamps: 0, totalStamps: 0, rewardsUsed: 0,
      createdAt: Date.now(), lastVisit: Date.now(),
    };
    state.customers.push(customer);
    addLog(`عميل جديد: ${name} (${customer.code})`);
    setMsg("#joinMsg", "🎉 تم إنشاء بطاقتك بنجاح! أرِ رمزها للموظف عند كل عملية شراء لتجمع طوابعك.", "ok");
  }
  state.myCode = customer.code; switchingCard=false;
  save(); renderAll();
  if(pendingDailyScan){pendingDailyScan=false;handleDailyScan(customer);}
});

// ---------- الخدام ----------
$("#staffForm").addEventListener("submit", (e) => {
  e.preventDefault();
  staffCustomer = findCustomer($("#staffQuery").value);
  setMsg("#staffMsg", staffCustomer ? "" : "لم نعثر على أي عميل بهذا الرمز أو الرقم.", staffCustomer ? "" : "err");
  renderStaff();
});

let busy=false;
$("#addStampBtn").addEventListener("click", async () => {
  if (!staffCustomer||busy) return; busy=true; setTimeout(()=>busy=false,800);
  if(remoteReady&&staffCustomer.id){try{const before=staffCustomer.stamps;staffCustomer=upsertRemoteCustomer(await CafeRemote.addStamp(staffCustomer.id));save();renderAll();setMsg("#staffMsg",staffCustomer.stamps>before?"تمت إضافة الطابع.":"حصل العميل على طابع اليوم من قبل.",staffCustomer.stamps>before?"ok":"err");}catch(e){setMsg("#staffMsg","يلزم تسجيل دخول صاحب/موظف المقهى: "+e.message,"err");}return;}
  const award=awardDailyStamp(staffCustomer,"الموظف");
  if (award==="full") return setMsg("#staffMsg", "البطاقة مكتملة — يرجى تأكيد المكافأة أولًا.", "err");
  if (award==="already") return setMsg("#staffMsg", "لقد حصل هذا العميل على طابع اليوم من قبل. طابع واحد فقط في اليوم.", "err");
  save(); renderAll();
  setMsg("#staffMsg",
    staffCustomer.stamps >= state.settings.stampsNeeded
      ? `🎁 أكمل ${staffCustomer.name} طوابعه! المكافأة جاهزة الآن.`
      : `تمت إضافة طابع إلى بطاقة ${staffCustomer.name}.`, "ok");
});

$("#redeemBtn").addEventListener("click", async () => {
  if (!staffCustomer||busy) return; busy=true; setTimeout(()=>busy=false,800);
  if (staffCustomer.stamps < state.settings.stampsNeeded)
    return setMsg("#staffMsg", "المكافأة ليست جاهزة بعد.", "err");
  if(remoteReady&&staffCustomer.id){try{staffCustomer=upsertRemoteCustomer(await CafeRemote.redeem(staffCustomer.id));save();renderAll();setMsg("#staffMsg","🎁 تم تأكيد المكافأة بنجاح.","ok");}catch(e){setMsg("#staffMsg","يلزم تسجيل دخول صاحب/موظف المقهى: "+e.message,"err");}return;}
  // المكافأة كتستعمل مرة وحدة: الطوابع كيرجعو لصفر
  staffCustomer.stamps -= state.settings.stampsNeeded;
  staffCustomer.rewardsUsed += 1;
  staffCustomer.lastVisit = Date.now();
  addLog(`تم استخدام مكافأة: ${staffCustomer.name} (${state.settings.reward})`);
  save(); renderAll();
  setMsg("#staffMsg", `🎁 تم تأكيد مكافأة ${staffCustomer.name} بنجاح، وبقيت الطوابع الزائدة في بطاقته.`, "ok");
});

// ---------- مول المقهى ----------
$("#settingsForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const stamps = parseInt($("#setStamps").value, 10);
  const inactive = parseInt($("#setInactive").value, 10);
  if (!(stamps >= 2 && stamps <= 20)) return setMsg("#settingsMsg", "يجب أن يكون عدد الطوابع بين 2 و20.", "err");
  if (!(inactive >= 1 && inactive <= 365)) return setMsg("#settingsMsg", "يجب أن تكون أيام الغياب بين 1 و365.", "err");
  state.settings = {
    cafeName: $("#setCafe").value.trim() || state.settings.cafeName,
    businessType: $("#setBizType") ? $("#setBizType").value : (state.settings.businessType||"cafe"),
    stampsNeeded: stamps,
    reward: $("#setReward").value.trim() || state.settings.reward,
    inactiveDays: inactive,
    staffPin: /^\d{4,8}$/.test($("#setPin").value.trim()) ? $("#setPin").value.trim() : state.settings.staffPin,
  };
  save(); renderAll();
  if(remoteReady){try{try{await CafeRemote.updateCafe(remoteCafe.id,{name:state.settings.cafeName,business_type:state.settings.businessType,stamps_needed:state.settings.stampsNeeded,reward:state.settings.reward,inactive_days:state.settings.inactiveDays});}catch(e1){await CafeRemote.updateCafe(remoteCafe.id,{name:state.settings.cafeName,stamps_needed:state.settings.stampsNeeded,reward:state.settings.reward,inactive_days:state.settings.inactiveDays});}}catch(err){return setMsg("#settingsMsg","حُفظ محليًا فقط؛ يلزم تسجيل دخول المالك لحفظ Supabase: "+err.message,"err");}}
  setMsg("#settingsMsg", "تم حفظ الإعدادات بنجاح.", "ok");
});

$("#resetBtn").addEventListener("click", () => {
  if(remoteReady)return setMsg("#settingsMsg","لا يمكن حذف بيانات Supabase من هنا.","err");
  if (!confirm("سيتم حذف جميع البيانات واستعادة البيانات التجريبية. هل أنت متأكد؟")) return;
  state = seedState();
  staffCustomer = null;
  save(); renderAll();
  setMsg("#settingsMsg", "تمت استعادة البيانات التجريبية.", "ok");
});

 // ---------- رمز الخدام PIN (قفل بسيط في المتصفح، ماشي حماية حقيقية) ----------
let staffUnlocked = sessionStorage.getItem("cafe-staff-unlocked") === "1";
function renderPin() {
  $("#pinForm").hidden = staffUnlocked;
  $("#staffArea").hidden = !staffUnlocked;
}
$("#pinForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if(Date.now()<(+sessionStorage.getItem("cafe-pin-lock")||0)) return setMsg("#pinMsg","يرجى الانتظار دقيقة ثم المحاولة مجددًا.","err");
  if ($("#pinInput").value.trim() === state.settings.staffPin) {
    staffUnlocked = true;
    sessionStorage.setItem("cafe-staff-unlocked", "1");
    setMsg("#pinMsg", "", "");
  } else {
    const n=(+sessionStorage.getItem("cafe-pin-fails")||0)+1; sessionStorage.setItem("cafe-pin-fails",n);
    if(n>=5){sessionStorage.setItem("cafe-pin-lock",Date.now()+60000);sessionStorage.setItem("cafe-pin-fails",0);}
    setMsg("#pinMsg", "الرمز غير صحيح. يرجى المحاولة مجددًا.", "err");
  }
  $("#pinInput").value = "";
  renderPin();
});
$("#lockBtn").addEventListener("click", () => {
  staffUnlocked = false;
  sessionStorage.removeItem("cafe-staff-unlocked");
  renderPin();
});

// ---------- تصدير CSV ----------
function csvCell(v) {
  let s = String(v == null ? "" : v);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // ضد حقن الصيغ في Excel
  return '"' + s.replace(/"/g, '""') + '"';
}
function customersCsv() {
  const head = ["code","name","phone","consent","stamps","total_stamps","rewards_used","created_at","last_visit","days_inactive"];
  const rows = state.customers.map((c) => [
    c.code, c.name, c.phone, c.consent ? "yes" : "no", c.stamps, c.totalStamps, c.rewardsUsed,
    new Date(c.createdAt).toISOString(), new Date(c.lastVisit).toISOString(), daysAgo(c.lastVisit),
  ]);
  return "\uFEFF" + [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
}
$("#exportCsvBtn").addEventListener("click", () => {
  const blob = new Blob([customersCsv()], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = cafeId+"-customers.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------- الوصول من QR ----------
// ?card=CL-XXXX : الزبون سكانا QR ديال بطاقتو. ?join=1 : سكانا ملصق المقهى.
(function fromQr() {
  const params = new URLSearchParams(location.search);
  const code = params.get("card");
  if (code && findCustomer(code)) { state.myCode = findCustomer(code).code; save(); }
  const scan=params.get("scan");
  if(scan){
    if(validDailyToken(scan)){
      pendingDailyScan=true;
      const me=state.myCode?findCustomer(state.myCode):null;
      // التأجيل حتى يترسم DOM كاملاً في أسفل الملف
      if(me) setTimeout(()=>{pendingDailyScan=false;handleDailyScan(me);},0);
      else setTimeout(()=>setMsg("#joinMsg","✨ مرحبًا بك! لقد مسحتَ رمز اليوم بنجاح. أدخل اسمك ورقم هاتفك مرة واحدة فقط، واحصل على بطاقتك وطابعك الأول وتخفيض مميز لك وحدك.","ok"),0);
    } else {
      setTimeout(()=>setMsg("#joinMsg","انتهت صلاحية هذا الرمز. يرجى مسح رمز اليوم المعروض على هاتف صاحب المقهى.","err"),0);
    }
  }
  if (params.get("join")) setMsg("#joinMsg", "✨ مرحبًا بك! يسعدنا انضمامك. أدخل اسمك ورقم هاتفك مرة واحدة فقط لتحصل على بطاقتك وتخفيض مميز لك وحدك.", "ok");
})();

$("#claimInviteBtn")?.addEventListener("click",async()=>{
  if(!remoteReady)return setMsg("#claimMsg","قبول الدعوة يعمل في وضع Supabase فقط.","err");
  if(!CafeRemote.user())return setMsg("#claimMsg","سجّل الدخول أولًا بالبريد الذي وصلته الدعوة.","err");
  try{await CafeRemote.claimInvitation(cafeId);setMsg("#claimMsg","🎉 تم قبول الدعوة. هذا المحل أصبح مرتبطًا بحسابك.","ok");await refreshOwner();}
  catch(e){setMsg("#claimMsg","تعذر قبول الدعوة: "+e.message,"err");}});
$("#adminCreateForm")?.addEventListener("submit",async(e)=>{e.preventDefault();
  const b={name:$("#newBizName").value.trim(),slug:$("#newBizSlug").value.trim().toLowerCase(),businessType:$("#newBizType").value,ownerEmail:$("#newBizOwnerEmail").value.trim().toLowerCase(),stampsNeeded:parseInt($("#newBizStamps").value,10),reward:$("#newBizReward").value.trim()};
  if(!/^[a-z0-9-]{2,40}$/.test(b.slug))return setMsg("#adminCreateMsg","المعرّف slug يجب أن يكون حروفًا إنجليزية صغيرة وأرقامًا وشرطات.","err");
  const link=pageUrl().replace(/admin\.html.*$/,"owner.html")+"?cafe="+encodeURIComponent(b.slug); const customerLink=pageUrl().replace(/admin\.html.*$/,"index.html")+"?cafe="+encodeURIComponent(b.slug);
  if(remoteReady){
    if(!CafeRemote.user())return setMsg("#adminCreateMsg","سجّلي الدخول أولًا بحساب المشرفة.","err");
    try{await CafeRemote.adminCreateBusiness(b);
      setMsg("#adminCreateMsg",`✅ تم إنشاء «${b.name}» ودعوة ${b.ownerEmail}. أرسلي له رابط المحل ${link} وادعيه من Supabase Auth لإنشاء كلمة سره، ثم يسجّل الدخول ويضغط قبول الدعوة.`,"ok");}
    catch(err){setMsg("#adminCreateMsg","تعذر الإنشاء (يلزم حساب مشرفة وتشغيل SQL التعميم): "+err.message,"err");}
    return;}
  const reg=localRegistry();reg[b.slug]={...b,ownerEmail:b.ownerEmail,invitedAt:Date.now()};localStorage.setItem("loyalty-businesses",JSON.stringify(reg));
  setMsg("#adminCreateMsg",`✅ (تجريبي محلي) تم إنشاء «${b.name}». رابط المحل: ${link} — الدعوة الحقيقية بالبريد تعمل في وضع Supabase.`,"ok");});
$("#ownerLoginForm").addEventListener("submit",async(e)=>{e.preventDefault();
  try{const u=await CafeRemote.signIn($("#ownerEmail").value.trim(),$("#ownerPassword").value);$("#ownerLogoutBtn").hidden=false;setMsg("#ownerAuthMsg","تم تسجيل الدخول: "+u.email,"ok");await refreshOwner();}
  catch(err){setMsg("#ownerAuthMsg","تعذر تسجيل الدخول: "+err.message,"err");}});
$("#ownerLogoutBtn").addEventListener("click",()=>{CafeRemote.signOut();refreshMyBusinesses();$("#ownerLogoutBtn").hidden=true;setMsg("#ownerAuthMsg","تم تسجيل الخروج.","ok");});
if(remoteMode()&&CafeRemote.user())$("#ownerLogoutBtn").hidden=false;
renderPin();
renderAll();
initRemote();
