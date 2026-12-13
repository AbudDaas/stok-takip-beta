import { state } from "./00-state.js";
import { escapeHtml, formatTL } from "./02-utils.js";
import { MEMBER_QR_PREFIX, cardLink, copyText, ensureCard, joinLink, watchJoins, openQrModal, publishCard, retryClaims, renderJoinRequests, revertStamp, visitStatus, visitSummary, waNumber } from "./53-loyalty-cards.js";

export { MEMBER_QR_PREFIX };
/** Saf: üye QR metninden müşteri kimliği; başka bir kod ise null. */
export function parseMemberQr(text) {
  const t = String(text || "").trim();
  if (!t.startsWith(MEMBER_QR_PREFIX)) return null;
  const id = t.slice(MEMBER_QR_PREFIX.length).trim();
  return id || null;
}

/** Saf: ödenen tutardan kazanılan puan (veresiye ve geçersiz oran puan vermez). */
export function pointsForSale(total, earnRate) {
  const rate = Number(earnRate) > 0 ? Number(earnRate) : 10;
  const t = Number(total) || 0;
  return t > 0 ? Math.floor(t / rate) : 0;
}

/**
 * Saf: kullanılmak istenen puanı gerçek indirime çevirir.
 * Eldeki puanı ve indirim üst sınırını (sepet tutarı) aşmaz; puan hesaptan DÜŞÜLMEZ (satış bitince düşülür).
 */
export function planRedemption(available, requested, redeemRate, maxDiscount) {
  const rate = Number(redeemRate) > 0 ? Number(redeemRate) : 10;
  const cap = Math.max(0, Math.floor((Number(maxDiscount) || 0) * rate));
  const points = Math.max(0, Math.min(Math.floor(Number(requested) || 0), Math.floor(Number(available) || 0), cap));
  return { points, discount: points / rate };
}

/** Saf: iade edilen tutar kadar kazanılmış puanı geri alır (bakiye 0'ın altına inmez). */
export function pointsToReverse(refund, earnRate, balance) {
  return Math.min(Math.max(0, Number(balance) || 0), pointsForSale(refund, earnRate));
}

/** Satış iptal edilince: kazanılan puanı geri al, harcanan puanı iade et. */
export function reverseSaleLoyalty(sale) {
  if (!sale || !sale.customerId) return;
  const c = (state.customers || []).find((x) => x.id === sale.customerId);
  if (!c) return;
  const earned = Number(sale.loyaltyEarned) || 0;
  const used = Number(sale.loyaltyUsed) || 0;
  c.loyaltyPoints = Math.max(0, (Number(c.loyaltyPoints) || 0) - earned + used);
  if (sale.loyaltyStamp || sale.loyaltyRewardUsed) {
    revertStamp(c, sale);
    publishCard(c);
  }
}

/** Kasada üye QR'ı okutulduysa true döner ve müşteriyi seçer (seçim işlevi dışarıdan verilir). */
export function handleMemberScan(text, selectCustomer) {
  const id = parseMemberQr(text);
  if (!id) return false;
  const c = (state.customers || []).find((x) => x.id === id);
  if (!c) return "unknown";
  selectCustomer(id);
  return c;
}


const TEXT = {
 tr:{title:"Müşteri kulübü",subtitle:"Kim ne sıklıkla geliyor, kaç damgası var — hepsi burada.",customers:"Kayıtlı müşteri",points:"Mevcut puan",stampsTotal:"Hazır hediye",sales:"Müşterili satış",revenue:"Müşteri cirosu",search:"İsim veya telefon ara…",visits:"alışveriş",last:"Son alışveriş",never:"Henüz alışveriş yok",pointsUnit:"puan",stampUnit:"damga",gift:"hediye",qr:"Üye QR",card:"Kart",hint:"Kasada müşteriyi tanımak için bu QR kodu okutun.",close:"Kapat",empty:"Müşteri bulunamadı.",privacy:"Müşteri bilgileri yalnızca işletmenizin kayıtlarında kullanılır.",noQr:"QR kod kütüphanesi yüklenemedi.",fAll:"Hepsi",fActive:"Aktif",fSleeping:"Uyuyan",fLost:"Kayıp",daysAgo:"gün önce",today:"bugün",miss:"Özledik",join:"Müşteri QR'ı",joinHint:"Müşteri bu QR'ı okutunca katalog açılır; \"Damga kartım\" bölümüne fişindeki kodu, adını ve telefonunu yazar. Kartı kendiliğinden açılır. Yazdırıp kasaya as.",print:"Yazdır (afiş)",posterTitle:"Damga kartını aç",posterLine:"QR'ı okut, fişindeki kodu, adını ve telefonunu yaz.",posterLine2:"Her alışverişte damga biriktir, hediyeni kap!",copyLink:"Bağlantıyı kopyala",copied:"Bağlantı kopyalandı.",cardHint:"Müşteri bu QR'ı okutarak kartını telefonuna açar.",sendWa:"WhatsApp ile gönder",refresh:"Yenile",cardMsg:"Merhaba {n}, damga kartın hazır. Her alışverişte damga biriktir, hediyeni kap: {u}",missMsg:"Merhaba {n}, seni özledik! Bu hafta uğrarsan damga kartına ekstra özen gösteririz."},
 en:{title:"Customer club",subtitle:"Who comes how often and how many stamps they have.",customers:"Registered customers",points:"Current points",stampsTotal:"Gifts ready",sales:"Customer-linked sales",revenue:"Customer revenue",search:"Search name or phone…",visits:"purchases",last:"Last purchase",never:"No purchases yet",pointsUnit:"points",stampUnit:"stamps",gift:"gift",qr:"Member QR",card:"Card",hint:"Scan this QR code to identify the customer at checkout.",close:"Close",empty:"No customers found.",privacy:"Customer information stays in your business records.",noQr:"QR library could not be loaded.",fAll:"All",fActive:"Active",fSleeping:"Sleeping",fLost:"Lost",daysAgo:"days ago",today:"today",miss:"Miss you",join:"Customer QR",joinHint:"Scanning this QR opens the catalog; customers enter the receipt code, name and phone in the Stamp card section. Print it and hang it at the till.",print:"Print poster",posterTitle:"Open your stamp card",posterLine:"Scan the QR, then enter the receipt code, your name and phone.",posterLine2:"Collect a stamp on every purchase and win a gift!",copyLink:"Copy link",copied:"Link copied.",cardHint:"The customer scans this QR to open their card on their phone.",sendWa:"Send via WhatsApp",refresh:"Refresh",cardMsg:"Hi {n}, your stamp card is ready. Collect stamps on every purchase and win a gift: {u}",missMsg:"Hi {n}, we miss you! Drop by this week and we'll take extra care of your stamp card."},
 ar:{title:"نادي العملاء",subtitle:"من يأتي وكم مرة وكم ختماً لديه.",customers:"العملاء المسجلون",points:"النقاط الحالية",stampsTotal:"هدايا جاهزة",sales:"مشتريات مرتبطة بعميل",revenue:"إيرادات العملاء",search:"ابحث بالاسم أو الهاتف…",visits:"مشتريات",last:"آخر عملية شراء",never:"لا توجد مشتريات بعد",pointsUnit:"نقطة",stampUnit:"ختم",gift:"هدية",qr:"رمز العضوية",card:"البطاقة",hint:"امسح الرمز للتعرّف على العميل عند الدفع.",close:"إغلاق",empty:"لم يتم العثور على عملاء.",privacy:"تُحفظ معلومات العملاء ضمن سجلات متجرك.",noQr:"تعذّر تحميل مكتبة QR.",fAll:"الكل",fActive:"نشط",fSleeping:"خامل",fLost:"مفقود",daysAgo:"يوم مضى",today:"اليوم",miss:"اشتقنا",join:"رمز العميل",joinHint:"عند مسح الرمز يفتح الكتالوج؛ يكتب العميل رمز الإيصال واسمه وهاتفه في قسم بطاقة الأختام. اطبعه وعلّقه عند الصندوق.",print:"طباعة الملصق",posterTitle:"افتح بطاقة الأختام",posterLine:"امسح الرمز واكتب رمز الإيصال واسمك وهاتفك.",posterLine2:"اجمع ختماً مع كل عملية شراء واربح هدية!",copyLink:"نسخ الرابط",copied:"تم نسخ الرابط.",cardHint:"يمسح العميل هذا الرمز لفتح بطاقته على هاتفه.",sendWa:"إرسال عبر واتساب",refresh:"تحديث",cardMsg:"مرحباً {n}، بطاقة الأختام جاهزة. اجمع ختماً مع كل عملية شراء واربح هدية: {u}",missMsg:"مرحباً {n}، اشتقنا لك! مرّ علينا هذا الأسبوع."}
};
const labels=()=>TEXT[document.documentElement.lang||"tr"]||TEXT.tr;
let segment = "all";

function customerStats(customer){
 const v=visitSummary(customer.id,(state.sales||[]).filter(s=>!s.cancelled));
 const revenue=(state.sales||[]).filter(s=>s.customerId===customer.id&&!s.cancelled).reduce((a,s)=>a+(Number(s.total)||0),0);
 return {count:v.count,revenue,last:v.last};
}
function sideText(c,t){
 if(state.loyaltyMode==="stamps"){
  const goal=state.loyaltyStampGoal||5, r=Number(c.rewards)||0;
  return `★ ${Number(c.stamps)||0}/${goal} ${t.stampUnit}${r?` · 🎁 ${r}`:""}`;
 }
 return `★ ${Number(c.loyaltyPoints)||0} ${t.pointsUnit}`;
}
function seenText(last,t){
 const st=visitStatus(last);
 if(st.key==="never")return t.never;
 return st.days===0?t.today:`${st.days} ${t.daysAgo}`;
}
export function renderCustomerLoyaltyCRM(){
 const root=document.getElementById("customerLoyaltyRoot"); if(!root)return;
 const t=labels(), customers=state.customers||[];
 const searchEl=document.getElementById("customerLoyaltySearch"); if(searchEl) searchEl.placeholder=t.search;
 const rows=customers.map(customer=>({customer,...customerStats(customer),status:visitStatus(customerStats(customer).last).key}));
 const stamps=state.loyaltyMode==="stamps";
 const bigNum=stamps?customers.reduce((a,c)=>a+(Number(c.rewards)||0),0):customers.reduce((a,c)=>a+(Number(c.loyaltyPoints)||0),0);
 const linked=rows.reduce((a,r)=>a+r.count,0), revenue=rows.reduce((a,r)=>a+r.revenue,0);
 const q=(searchEl?.value||"").trim().toLocaleLowerCase();
 const filtered=rows.filter(r=>(segment==="all"||r.status===segment)&&(!q||[r.customer.name,r.customer.phone].some(v=>String(v||"").toLocaleLowerCase().includes(q)))).sort((a,b)=>b.revenue-a.revenue);
 const chips=[["all",t.fAll],["active",t.fActive],["sleeping",t.fSleeping],["lost",t.fLost]].map(([k,l])=>`<button type="button" class="cloy-chip${segment===k?" on":""}" data-seg="${k}">${l}</button>`).join("");
 root.innerHTML=`
 <div class="cloy-actions-bar"><button type="button" class="btn btn-primary btn-sm" id="cloyJoinQrBtn">${t.join}</button><button type="button" class="btn btn-sm" id="cloyRefreshBtn">${t.refresh}</button></div>
 <div id="loyaltyJoinBox"></div>
 <div class="cloy-stats">
 <article class="cloy-stat"><span>${t.customers}</span><strong>${customers.length}</strong></article>
 <article class="cloy-stat"><span>${stamps?t.stampsTotal:t.points}</span><strong>${bigNum.toLocaleString()}</strong></article>
 <article class="cloy-stat"><span>${t.sales}</span><strong>${linked.toLocaleString()}</strong></article>
 <article class="cloy-stat"><span>${t.revenue}</span><strong>${escapeHtml(formatTL(revenue))}</strong></article></div>
 <div class="cloy-list-heading"><h3>${t.title}</h3><p>${t.subtitle}</p></div>
 <div class="cloy-chips">${chips}</div>
 <div class="cloy-list">${filtered.length?filtered.map(r=>`
 <article class="cloy-customer"><div class="cloy-avatar">${escapeHtml((r.customer.name||"?").trim().charAt(0).toUpperCase())}</div>
 <div class="cloy-main"><strong>${escapeHtml(r.customer.name||"—")}</strong><span>${escapeHtml(r.customer.phone||"—")} · ${r.count} ${t.visits}</span>
 <small class="cloy-st-${r.status}">${t.last}: ${seenText(r.last,t)}</small></div>
 <div class="cloy-side"><b>${escapeHtml(formatTL(r.revenue))}</b><span>${sideText(r.customer,t)}</span>
 <span class="cloy-btns"><button type="button" class="btn btn-secondary cloy-qr-btn" data-card-id="${escapeHtml(r.customer.id)}">${t.card}</button>
 <button type="button" class="btn btn-secondary cloy-qr-btn" data-customer-id="${escapeHtml(r.customer.id)}">${t.qr}</button>
 ${r.customer.phone&&r.status!=="active"&&r.status!=="never"?`<button type="button" class="btn btn-secondary cloy-qr-btn" data-miss-id="${escapeHtml(r.customer.id)}">${t.miss}</button>`:""}</span></div></article>`).join(""):`<p class="empty-state">${t.empty}</p>`}</div>
 <p class="cloy-privacy"><i class="fa-solid fa-shield-halved"></i> ${t.privacy}</p>`;
 root.querySelectorAll("[data-customer-id]").forEach(b=>b.addEventListener("click",()=>openCustomerQR(b.dataset.customerId)));
 root.querySelectorAll("[data-card-id]").forEach(b=>b.addEventListener("click",()=>openCardLink(b.dataset.cardId)));
 root.querySelectorAll("[data-miss-id]").forEach(b=>b.addEventListener("click",()=>sendMiss(b.dataset.missId)));
 root.querySelectorAll("[data-seg]").forEach(b=>b.addEventListener("click",()=>{segment=b.dataset.seg;renderCustomerLoyaltyCRM();}));
 document.getElementById("cloyJoinQrBtn")?.addEventListener("click",openJoinQr);
 document.getElementById("cloyRefreshBtn")?.addEventListener("click",()=>{watchJoins();renderJoinRequests();});
 renderJoinRequests();
 watchJoins();
 retryClaims();
 const cb=document.getElementById("closeCustomerQrBtn"); if(cb) cb.textContent=t.close;
}
function openJoinQr(){
 const t=labels(), url=joinLink(); if(!url)return;
 openQrModal({title:t.join,hint:t.joinHint,text:url,shown:url,actions:[{label:t.print,primary:true,run:()=>printPoster(url,t)},{label:t.copyLink,run:()=>copyText(url,t.copied)}]});
}
function printPoster(url,t){
 const img=document.querySelector("#customerQrCode img"), cv=document.querySelector("#customerQrCode canvas");
 const src=(img&&img.src&&img.src.startsWith("data:"))?img.src:(cv?cv.toDataURL("image/png"):(img?img.src:""));
 const w=window.open("","_blank"); if(!w)return;
 const shop=escapeHtml(state.businessName||"");
 w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(t.posterTitle)}</title><style>@page{size:A5;margin:12mm}body{font-family:system-ui,Segoe UI,Arial,sans-serif;text-align:center;color:#2A211B;margin:0;padding:10mm}h1{font-size:30px;margin:6px 0}h2{font-size:20px;margin:0 0 14px;color:#A9553A}img{width:300px;height:300px;margin:10px auto;display:block}p{font-size:18px;margin:6px 0}</style></head><body><h2>${shop}</h2><h1>${escapeHtml(t.posterTitle)}</h1><img src="${src}" alt="QR"><p>${escapeHtml(t.posterLine)}</p><p><b>${escapeHtml(t.posterLine2)}</b></p></body></html>`);
 w.document.close(); w.focus(); setTimeout(()=>w.print(),400);
}
function openCardLink(id){
 const c=(state.customers||[]).find(x=>x.id===id); if(!c)return;
 const t=labels(), cardId=ensureCard(c), url=cardLink(cardId);
 const actions=[{label:t.copyLink,run:()=>copyText(url,t.copied)}];
 const wa=waNumber(c.phone);
 if(wa)actions.unshift({label:t.sendWa,primary:true,run:()=>window.open(`https://wa.me/${wa}?text=${encodeURIComponent(t.cardMsg.replace("{n}",c.name||"").replace("{u}",url))}`,"_blank")});
 openQrModal({title:c.name||t.card,hint:t.cardHint,text:url,shown:url,actions});
}
function sendMiss(id){
 const c=(state.customers||[]).find(x=>x.id===id); if(!c)return;
 const t=labels(), wa=waNumber(c.phone); if(!wa)return;
 window.open(`https://wa.me/${wa}?text=${encodeURIComponent(t.missMsg.replace("{n}",c.name||""))}`,"_blank");
}
function openCustomerQR(id){
 const c=(state.customers||[]).find(x=>x.id===id); if(!c)return;
 const t=labels();
 openQrModal({title:c.name||t.title,hint:t.hint,text:MEMBER_QR_PREFIX+c.id,shown:c.id});
}
export function initCustomerLoyaltyCRM(){
 document.getElementById("customerLoyaltySearch")?.addEventListener("input",renderCustomerLoyaltyCRM);
 const modal=document.getElementById("customerQrModal");
 document.getElementById("closeCustomerQrBtn")?.addEventListener("click",()=>{modal.style.display="none";});
 modal?.addEventListener("click",e=>{if(e.target.id==="customerQrModal")e.currentTarget.style.display="none";});
}
