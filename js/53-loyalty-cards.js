/**
 * Damga kartı (video: QuickStamp mantığı) — müşteri telefonuna "kart" sayfası, her alışverişte damga,
 * N. damgada hediye, işletme sahibi için "kim ne sıklıkla geliyor" listesi.
 *
 * DÜRÜST NOT: Apple/Google Wallet kartı ve "100 metre yakında bildirim" YOK (ikisi ayrı geliştirici hesabı /
 * yerel uygulama ister). Yerine: kart.html web sayfası (telefonun ana ekranına eklenir) + üye QR'ı.
 *
 * Akış (Firestore, ek sunucu yok):
 *  1. Satış bitince fişe/ekrana 6 haneli, tek kullanımlık KOD yazılır (sale.loyaltyCode).
 *  2. Müşteri katalogdaki karttan ad + telefon + kodu yazar → loyaltyClaims/{id} (herkes oluşturabilir, yalnız işletme okur).
 *  3. İşletmenin uygulaması açıkken isteği izler: kodu satışla eşleştirir, damga işler, kartı (loyaltyCards/{id}) günceller.
 *     Yeni üye için onay istenebilir (loyaltyApproveNew). Sonuç kartın lastResult alanıyla müşteriye döner.
 */

import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, genId, showToast } from './02-utils.js';

export const MEMBER_QR_PREFIX = "BAKKAL-MEMBER|";

/** Saf: telefon → wa.me için sadece rakam (Türkiye varsayılan). */
export function waNumber(phone) {
  let d = String(phone || "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "90" + d.slice(1);
  else if (d.length === 10) d = "90" + d;
  return d;
}

/** Saf: damga ekler. Hedefe ulaşınca damga sıfırlanır (artan kalır) ve bir hediye hakkı doğar. */
export function stampPlan(stamps, rewards, goal) {
  const g = Math.max(1, Math.floor(Number(goal) || 5));
  let s = (Number(stamps) || 0) + 1;
  let r = Number(rewards) || 0;
  let granted = false;
  if (s >= g) {
    s -= g;
    r += 1;
    granted = true;
  }
  return { stamps: s, rewards: r, granted };
}

/** Saf: iptal edilen satışın damgasını geri alır. */
export function unstampPlan(stamps, rewards, goal, sale) {
  const g = Math.max(1, Math.floor(Number(goal) || 5));
  let s = Number(stamps) || 0;
  let r = Number(rewards) || 0;
  if (sale && sale.loyaltyStamp) {
    if (sale.loyaltyRewardGranted) {
      r = Math.max(0, r - 1);
      s = g - 1;
    } else {
      s = Math.max(0, s - 1);
    }
  }
  if (sale && sale.loyaltyRewardUsed) r += 1;
  return { stamps: s, rewards: r };
}

/** Saf: son ziyarete göre durum. */
export function visitStatus(lastIso, now = Date.now()) {
  if (!lastIso) return { key: "never", days: null };
  const days = Math.max(0, Math.floor((now - new Date(lastIso).getTime()) / 86400000));
  return { key: days <= 14 ? "active" : days <= 30 ? "sleeping" : "lost", days };
}

/** Saf: müşterinin satışlarından ziyaret özeti. */
export function visitSummary(customerId, sales) {
  const mine = (sales || []).filter((s) => s.customerId === customerId);
  const last = mine.reduce((a, s) => (!a || new Date(s.timestamp) > new Date(a) ? s.timestamp : a), null);
  return { count: mine.length, last };
}


export const CODE_TTL_DAYS = 7;
export const MAX_CLAIMS_PER_DAY = 3;

/** Saf: 6 haneli satış kodu; kriptografik güvenli rastgele sayı üreticisi kullanılır. */
export function makeSaleCode(sales, now = Date.now()) {
  const used = new Set(
    (sales || []).filter((x) => x.loyaltyCode && now - new Date(x.timestamp).getTime() < (CODE_TTL_DAYS + 1) * 86400000).map((x) => x.loyaltyCode)
  );
  const buf = new Uint32Array(1);
  for (let i = 0; i < 50; i++) {
    (globalThis.crypto || window.crypto).getRandomValues(buf);
    const c = String(100000 + (buf[0] % 900000));
    if (!used.has(c)) return c;
  }
  (globalThis.crypto || window.crypto).getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

/** Saf: koda uyan, kullanılmamış, süresi dolmamış satış. */
export function findClaimSale(sales, code, now = Date.now()) {
  const c = String(code || "").replace(/\D/g, "");
  if (c.length !== 6) return null;
  return (
    (sales || []).find(
      (x) => x.loyaltyCode === c && !x.loyaltyClaimedBy && !x.cancelled && now - new Date(x.timestamp).getTime() <= CODE_TTL_DAYS * 86400000
    ) || null
  );
}

/** Saf: müşterinin bugün koduyla aldığı damga sayısı. */
export function claimsToday(sales, customerId, now = new Date()) {
  const d = new Date(now);
  return (sales || []).filter((x) => {
    if (x.loyaltyClaimedBy !== customerId || !x.loyaltyClaimedAt) return false;
    const t = new Date(x.loyaltyClaimedAt);
    return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth() && t.getDate() === d.getDate();
  }).length;
}

/** Saf: telefonun son 10 hanesi (eşleştirme için). */
export function phoneKey(phone) {
  return String(phone || "").replace(/\D/g, "").slice(-10);
}

/** Saf: istek ne olacak? {action:"apply"|"reject"|"pending", reason?} */
export function decideClaim({ sale, customer, approveNew, todayCount, maxPerDay = MAX_CLAIMS_PER_DAY }) {
  if (!sale) return { action: "reject", reason: "code" };
  if (!customer) return approveNew ? { action: "pending" } : { action: "apply", create: true };
  if (todayCount >= maxPerDay) return { action: "reject", reason: "limit" };
  return { action: "apply" };
}

/** Saf: kart belgesi (yalnız müşterinin görmesi gereken alanlar; telefon YOK). */
export function cardPayload(c, ctx) {
  const v = visitSummary(c.id, ctx.sales);
  return {
    businessId: ctx.businessId,
    customerId: c.id,
    shopName: ctx.shopName || "",
    brandColor: ctx.brandColor || "",
    name: c.name || "",
    stamps: Number(c.stamps) || 0,
    goal: Math.max(1, Math.floor(Number(ctx.goal) || 5)),
    rewards: Number(c.rewards) || 0,
    rewardText: ctx.rewardText || "",
    visits: v.count,
    lastVisit: v.last || "",
    updatedAt: new Date().toISOString()
  };
}

export function randomId() {
  const a = new Uint8Array(15);
  (globalThis.crypto || window.crypto).getRandomValues(a);
  return [...a].map((b) => "abcdefghjkmnpqrstuvwxyz23456789"[b % 31]).join("");
}

function bizId() {
  return state.docRef ? state.docRef.id : null;
}
/** Katalog bağlantısı: QR bunu açar; kart katalogun içindedir (kart=1 → kart penceresi kendiliğinden açılır). */
export function joinLink() {
  const id = bizId();
  return id ? `${catalogUrl()}?id=${encodeURIComponent(id)}&kart=1` : "";
}
export function cardLink(cardId) {
  const id = bizId();
  return `${catalogUrl()}?id=${encodeURIComponent(id || "")}&c=${encodeURIComponent(cardId)}&kart=1`;
}
function catalogUrl() {
  return new URL("katalog.html", location.href).href;
}

/** Kartı buluta yazar (hata sessiz; satışı asla engellemez). */
export function publishCard(c, lastResult) {
  if (!c || !c.cardId || !state.db || !bizId()) return;
  const payload = cardPayload(c, {
    sales: state.sales,
    businessId: bizId(),
    shopName: state.businessName,
    brandColor: state.brandColor,
    goal: state.loyaltyStampGoal,
    rewardText: state.loyaltyReward
  });
  if (lastResult) payload.lastResult = lastResult;
  state.db.collection("loyaltyCards").doc(c.cardId).set(payload, { merge: true }).catch((e) => console.error("Kart güncellenemedi", e));
}

/** Üyesi olmayan istekler için "taslak kart": müşteri sonucu (onay bekliyor / kod hatalı) görsün diye. */
function publishStub(cardId, claim, lastResult, pending) {
  if (!state.db || !bizId() || !cardId) return;
  state.db
    .collection("loyaltyCards")
    .doc(cardId)
    .set({
      businessId: bizId(),
      customerId: "",
      shopName: state.businessName || "",
      brandColor: state.brandColor || "",
      name: String(claim.name || "").slice(0, 60),
      stamps: 0,
      goal: Math.max(1, Math.floor(Number(state.loyaltyStampGoal) || 5)),
      rewards: 0,
      rewardText: state.loyaltyReward || "",
      visits: 0,
      lastVisit: "",
      updatedAt: new Date().toISOString(),
      pending: Boolean(pending),
      lastResult
    })
    .catch((e) => console.error("Taslak kart yazılamadı", e));
}

/** Satış tamamlanınca: damga ekle, hediye hakkı doğduysa true döner. */
export function awardStamp(c) {
  const r = stampPlan(c.stamps, c.rewards, state.loyaltyStampGoal);
  c.stamps = r.stamps;
  c.rewards = r.rewards;
  return r.granted;
}

export function revertStamp(c, sale) {
  const r = unstampPlan(c.stamps, c.rewards, state.loyaltyStampGoal, sale);
  c.stamps = r.stamps;
  c.rewards = r.rewards;
}

/** Var olan müşteriye kart kimliği verir (yoksa) ve buluta yazar. */
export function ensureCard(c) {
  if (!c.cardId) {
    c.cardId = randomId();
    save();
  }
  publishCard(c);
  return c.cardId;
}

/* ---------------- QR penceresi (üye QR'ı ve kart bağlantısı için ortak) ---------------- */
export function openQrModal({ title, hint, text, shown, actions = [] }) {
  const modal = document.getElementById("customerQrModal");
  const target = document.getElementById("customerQrCode");
  if (!modal || !target) return;
  document.getElementById("customerQrName").textContent = title || "";
  document.getElementById("customerQrHint").textContent = hint || "";
  document.getElementById("customerQrCodeValue").textContent = shown || "";
  target.innerHTML = "";
  if (typeof QRCode === "undefined") target.textContent = "QR";
  else new QRCode(target, { text, width: 220, height: 220, correctLevel: QRCode.CorrectLevel.M });
  const box = document.getElementById("customerQrActions");
  if (box) {
    box.innerHTML = "";
    actions.forEach((a) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn btn-block" + (a.primary ? " btn-primary" : "");
      b.textContent = a.label;
      b.addEventListener("click", a.run);
      box.appendChild(b);
    });
  }
  modal.style.display = "flex";
}

export function copyText(text, okMsg) {
  const done = () => showToast(okMsg, "success");
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(() => {});
  else done();
}

/* ---------------- Müşteri istekleri (fiş kodu ile damga) ---------------- */
let claims = [];
let unsubClaims = null;
let watchedBiz = null;
let busy = false;

/** İstekleri canlı izler ve (uygulama açıkken) işler. */
export function watchJoins() {
  if (!state.db || !bizId() || watchedBiz === bizId()) return;
  if (unsubClaims) unsubClaims();
  watchedBiz = bizId();
  unsubClaims = state.db
    .collection("loyaltyClaims")
    .where("businessId", "==", watchedBiz)
    .onSnapshot(
      (snap) => {
        claims = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        processClaims();
      },
      () => {
        watchedBiz = null;
      }
    );
}

async function deleteClaim(id) {
  try {
    await state.db.collection("loyaltyClaims").doc(id).delete();
  } catch (e) {
    console.error("İstek silinemedi", e);
  }
  claims = claims.filter((x) => x.id !== id);
}

function findCustomer(claim) {
  if (claim.cardId) {
    const byCard = state.customers.find((x) => x.cardId === claim.cardId);
    if (byCard) return byCard;
  }
  const k = phoneKey(claim.phone);
  return k.length >= 7 ? state.customers.find((x) => phoneKey(x.phone) === k) || null : null;
}

async function processClaims() {
  if (busy) {
    renderJoinRequests();
    return;
  }
  busy = true;
  try {
    if (state.loyaltyEnabled && state.loyaltyMode === "stamps") {
      for (const claim of [...claims]) {
        if (pendingIds.has(claim.id)) continue;
        await handleClaim(claim);
      }
    }
  } finally {
    busy = false;
    renderJoinRequests();
  }
}

const pendingIds = new Set(); // onay bekleyen istekler (yeni üye)

async function handleClaim(claim, forceCreate) {
  const sale = findClaimSale(state.sales, claim.code);
  const customer = findCustomer(claim);
  const cardId = claim.cardId || claim.id;
  const decision = decideClaim({
    sale,
    customer,
    approveNew: forceCreate ? false : state.loyaltyApproveNew !== false,
    todayCount: customer ? claimsToday(state.sales, customer.id) : 0
  });
  if (decision.action === "pending") {
    pendingIds.add(claim.id);
    publishStub(cardId, claim, { claimId: claim.id, ok: false, reason: "pending_approval" }, true);
    return;
  }
  if (decision.action === "reject") {
    const res = { claimId: claim.id, ok: false, reason: decision.reason, at: new Date().toISOString() };
    if (customer && customer.cardId) publishCard(customer, res);
    else publishStub(cardId, claim, res, false);
    await deleteClaim(claim.id);
    return;
  }
  let c = customer;
  if (!c) {
    c = { id: genId(), name: String(claim.name || "").trim() || "—", phone: String(claim.phone || "").trim(), loyaltyPoints: 0, stamps: 0, rewards: 0, cardId };
    state.customers.push(c);
  }
  if (!c.cardId) c.cardId = cardId;
  const granted = awardStamp(c);
  sale.loyaltyStamp = true;
  sale.loyaltyRewardGranted = granted;
  sale.loyaltyClaimedBy = c.id;
  sale.loyaltyClaimedAt = new Date().toISOString();
  sale.customerId = c.id;
  sale.customerName = c.name;
  publishCard(c, { claimId: claim.id, ok: true, granted, at: sale.loyaltyClaimedAt });
  pendingIds.delete(claim.id);
  await deleteClaim(claim.id);
  save();
  if (granted) showToast(state.t("loyaltyRewardEarned"), "success");
  import("./20-navigation.js").then((m) => m.renderAll());
}

export function renderJoinRequests() {
  const box = document.getElementById("loyaltyJoinBox");
  if (!box) return;
  const list = claims.filter((x) => pendingIds.has(x.id));
  if (!list.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML =
    `<p class="card-subtitle" style="margin:6px 0;font-weight:700;">🔔 ${escapeHtml(state.t("loyaltyJoinTitle"))} (${list.length})</p>` +
    list
      .map(
        (j) => `<div class="reminder-row"><div><p class="reminder-name">${escapeHtml(j.name || "")}</p><p class="reminder-meta">${escapeHtml(j.phone || "")}</p></div>
        <div style="display:flex;gap:8px;"><button type="button" class="btn btn-sm btn-primary" data-join-ok="${escapeHtml(j.id)}">${escapeHtml(state.t("approveBtn"))}</button>
        <button type="button" class="btn btn-sm btn-danger" data-join-no="${escapeHtml(j.id)}" aria-label="x"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div></div>`
      )
      .join("");
  box.querySelectorAll("[data-join-ok]").forEach((b) => b.addEventListener("click", () => approveJoin(b.dataset.joinOk)));
  box.querySelectorAll("[data-join-no]").forEach((b) => b.addEventListener("click", () => rejectJoin(b.dataset.joinNo)));
}

export async function approveJoin(id) {
  const claim = claims.find((x) => x.id === id);
  if (!claim) return;
  pendingIds.delete(id);
  await handleClaim(claim, true);
  renderJoinRequests();
}

export async function rejectJoin(id) {
  const claim = claims.find((x) => x.id === id);
  pendingIds.delete(id);
  if (claim) publishStub(claim.cardId || claim.id, claim, { claimId: claim.id, ok: false, reason: "rejected", at: new Date().toISOString() }, false);
  await deleteClaim(id);
  renderJoinRequests();
}

/** Ayarlar değişince (sadakat açıldı/mod değişti) bekleyen istekleri yeniden dene. */
export function retryClaims() {
  processClaims();
}
