import { state } from "./00-state.js";
import { escapeHtml, formatTL } from "./02-utils.js";

const TEXT = {
 tr:{title:"Müşteri kulübü",subtitle:"Müşterilerini, alışverişlerini ve sadakat puanlarını takip et.",customers:"Kayıtlı müşteri",points:"Mevcut puan",sales:"Müşterili satış",revenue:"Müşteri cirosu",search:"İsim veya telefon ara…",visits:"alışveriş",last:"Son alışveriş",never:"Henüz alışveriş yok",pointsUnit:"puan",qr:"Üye QR",hint:"Kasada müşteriyi tanımak için bu QR kodu okutun.",close:"Kapat",empty:"Müşteri bulunamadı.",privacy:"Müşteri bilgileri yalnızca işletmenizin kayıtlarında kullanılır.",noQr:"QR kod kütüphanesi yüklenemedi."},
 en:{title:"Customer club",subtitle:"Track customers, purchases and loyalty points.",customers:"Registered customers",points:"Current points",sales:"Customer-linked sales",revenue:"Customer revenue",search:"Search name or phone…",visits:"purchases",last:"Last purchase",never:"No purchases yet",pointsUnit:"points",qr:"Member QR",hint:"Scan this QR code to identify the customer at checkout.",close:"Close",empty:"No customers found.",privacy:"Customer information stays in your business records.",noQr:"QR library could not be loaded."},
 ar:{title:"نادي العملاء",subtitle:"تابع العملاء والمشتريات ونقاط الولاء.",customers:"العملاء المسجلون",points:"النقاط الحالية",sales:"مشتريات مرتبطة بعميل",revenue:"إيرادات العملاء",search:"ابحث بالاسم أو الهاتف…",visits:"مشتريات",last:"آخر عملية شراء",never:"لا توجد مشتريات بعد",pointsUnit:"نقطة",qr:"رمز العضوية",hint:"امسح الرمز للتعرّف على العميل عند الدفع.",close:"إغلاق",empty:"لم يتم العثور على عملاء.",privacy:"تُحفظ معلومات العملاء ضمن سجلات متجرك.",noQr:"تعذّر تحميل مكتبة QR."}
};

export const MEMBER_QR_PREFIX = "BAKKAL-MEMBER|";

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

const labels=()=>TEXT[document.documentElement.lang||"tr"]||TEXT.tr;

function customerStats(customer){
 const sales=(state.sales||[]).filter(s=>s.customerId===customer.id&&!s.cancelled);
 return {count:sales.length,revenue:sales.reduce((a,s)=>a+(Number(s.total)||0),0),
 last:sales.reduce((a,s)=>!a||new Date(s.timestamp)>new Date(a)?s.timestamp:a,null)};
}
export function renderCustomerLoyaltyCRM(){
 const root=document.getElementById("customerLoyaltyRoot"); if(!root)return;
 const t=labels(), customers=state.customers||[];
 const searchEl=document.getElementById("customerLoyaltySearch"); if(searchEl) searchEl.placeholder=t.search;
 const rows=customers.map(customer=>({customer,...customerStats(customer)}));
 const points=customers.reduce((a,c)=>a+(Number(c.loyaltyPoints)||0),0);
 const linked=rows.reduce((a,r)=>a+r.count,0), revenue=rows.reduce((a,r)=>a+r.revenue,0);
 const q=(document.getElementById("customerLoyaltySearch")?.value||"").trim().toLocaleLowerCase();
 const filtered=rows.filter(r=>!q||[r.customer.name,r.customer.phone].some(v=>String(v||"").toLocaleLowerCase().includes(q))).sort((a,b)=>b.revenue-a.revenue);
 root.innerHTML=`
 <div class="cloy-stats">
 <article class="cloy-stat"><span>${t.customers}</span><strong>${customers.length}</strong></article>
 <article class="cloy-stat"><span>${t.points}</span><strong>${points.toLocaleString()}</strong></article>
 <article class="cloy-stat"><span>${t.sales}</span><strong>${linked.toLocaleString()}</strong></article>
 <article class="cloy-stat"><span>${t.revenue}</span><strong>${escapeHtml(formatTL(revenue))}</strong></article></div>
 <div class="cloy-list-heading"><h3>${t.title}</h3><p>${t.subtitle}</p></div>
 <div class="cloy-list">${filtered.length?filtered.map(r=>`
 <article class="cloy-customer"><div class="cloy-avatar">${escapeHtml((r.customer.name||"?").trim().charAt(0).toUpperCase())}</div>
 <div class="cloy-main"><strong>${escapeHtml(r.customer.name||"—")}</strong><span>${escapeHtml(r.customer.phone||"—")} · ${r.count} ${t.visits}</span>
 <small>${t.last}: ${r.last?new Date(r.last).toLocaleDateString():t.never}</small></div>
 <div class="cloy-side"><b>${escapeHtml(formatTL(r.revenue))}</b><span>★ ${Number(r.customer.loyaltyPoints)||0} ${t.pointsUnit}</span>
 <button type="button" class="btn btn-secondary cloy-qr-btn" data-customer-id="${escapeHtml(r.customer.id)}">${t.qr}</button></div></article>`).join(""):`<p class="empty-state">${t.empty}</p>`}</div>
 <p class="cloy-privacy"><i class="fa-solid fa-shield-halved"></i> ${t.privacy}</p>`;
 root.querySelectorAll("[data-customer-id]").forEach(b=>b.addEventListener("click",()=>openCustomerQR(b.dataset.customerId)));
}
function openCustomerQR(id){
 const c=(state.customers||[]).find(x=>x.id===id); if(!c)return;
 const modal=document.getElementById("customerQrModal"),target=document.getElementById("customerQrCode"); if(!modal||!target)return;
 const t=labels();
 document.getElementById("customerQrName").textContent=c.name||t.title;
 document.getElementById("customerQrHint").textContent=t.hint;
 document.getElementById("closeCustomerQrBtn").textContent=t.close;
 document.getElementById("customerQrCodeValue").textContent=c.id; target.innerHTML="";
 if(typeof QRCode==="undefined")target.textContent=t.noQr;
 else new QRCode(target,{text:MEMBER_QR_PREFIX+c.id,width:220,height:220,correctLevel:QRCode.CorrectLevel.M});
 modal.style.display="flex";
}
export function initCustomerLoyaltyCRM(){
 document.getElementById("customerLoyaltySearch")?.addEventListener("input",renderCustomerLoyaltyCRM);
 document.getElementById("closeCustomerQrBtn")?.addEventListener("click",()=>{document.getElementById("customerQrModal").style.display="none";});
 document.getElementById("customerQrModal")?.addEventListener("click",e=>{if(e.target.id==="customerQrModal")e.currentTarget.style.display="none";});
}
