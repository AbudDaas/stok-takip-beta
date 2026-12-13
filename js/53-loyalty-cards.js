/**
 * Damga kartı (video: QuickStamp mantığı) — müşteri telefonuna "kart" sayfası, her alışverişte damga,
 * N. damgada hediye, işletme sahibi için "kim ne sıklıkla geliyor" listesi.
 *
 * DÜRÜST NOT: Apple/Google Wallet kartı ve "100 metre yakında bildirim" YOK (ikisi ayrı geliştirici hesabı /
 * yerel uygulama ister). Yerine: kart.html web sayfası (telefonun ana ekranına eklenir) + üye QR'ı.
 *
 * Veri akışı (Firestore, ek sunucu yok):
 *  - loyaltyJoins/{id}  : müşteri kart.html'den katılma isteği bırakır (herkes oluşturabilir, yalnız işletme okur)
 *  - loyaltyCards/{id}  : müşterinin kart görüntüsü (id tahmin edilemez; herkes TEK belgeyi okuyabilir, listeleyemez)
 *    id = katılma isteğinin id'si ya da el ile oluşturulan rastgele kimlik.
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
function baseUrl() {
  return new URL("kart.html", location.href).href;
}
export function joinLink() {
  const id = bizId();
  return id ? `${baseUrl()}?b=${encodeURIComponent(id)}&n=${encodeURIComponent(state.businessName || "")}` : "";
}
export function cardLink(cardId) {
  return `${baseUrl()}?c=${encodeURIComponent(cardId)}`;
}

/** Kartı buluta yazar (hata sessiz; satışı asla engellemez). */
export function publishCard(c) {
  if (!c || !c.cardId || !state.db || !bizId()) return;
  const payload = cardPayload(c, {
    sales: state.sales,
    businessId: bizId(),
    shopName: state.businessName,
    brandColor: state.brandColor,
    goal: state.loyaltyStampGoal,
    rewardText: state.loyaltyReward
  });
  state.db.collection("loyaltyCards").doc(c.cardId).set(payload).catch((e) => console.error("Kart güncellenemedi", e));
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

/* ---------------- Katılma istekleri ---------------- */
let joins = [];
let lastFetch = 0;
let unsubJoins = null;
let watchedBiz = null;
let autoBusy = false;

/**
 * Katılma isteklerini canlı izler. Sadakat açıksa istek GELİR GELMEZ otomatik onaylanır
 * (müşteri kartı birkaç saniyede açılır); kapalıysa listede bekler. Uygulama açık değilken gelen
 * istek, uygulama açılınca işlenir.
 */
export function watchJoins() {
  if (!state.db || !bizId() || watchedBiz === bizId()) return;
  if (unsubJoins) unsubJoins();
  watchedBiz = bizId();
  unsubJoins = state.db
    .collection("loyaltyJoins")
    .where("businessId", "==", watchedBiz)
    .onSnapshot(
      (snap) => {
        joins = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderJoinRequests();
        autoApproveJoins();
      },
      () => {
        watchedBiz = null;
      }
    );
}

async function autoApproveJoins() {
  if (autoBusy || !state.loyaltyEnabled) return;
  autoBusy = true;
  try {
    for (const j of [...joins]) await approveJoin(j.id, true);
  } finally {
    autoBusy = false;
  }
}

export async function loadJoinRequests(force) {
  if (!state.db || !bizId()) return;
  if (!force && Date.now() - lastFetch < 20000) return;
  lastFetch = Date.now();
  try {
    const snap = await state.db.collection("loyaltyJoins").where("businessId", "==", bizId()).get();
    joins = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  } catch (e) {
    joins = [];
  }
  renderJoinRequests();
}

export function renderJoinRequests() {
  const box = document.getElementById("loyaltyJoinBox");
  if (!box) return;
  if (!joins.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML =
    `<p class="card-subtitle" style="margin:6px 0;font-weight:700;">🔔 ${escapeHtml(state.t("loyaltyJoinTitle"))} (${joins.length})</p>` +
    joins
      .map(
        (j) => `<div class="reminder-row"><div><p class="reminder-name">${escapeHtml(j.name || "")}</p><p class="reminder-meta">${escapeHtml(j.phone || "")}</p></div>
        <div style="display:flex;gap:8px;"><button type="button" class="btn btn-sm btn-primary" data-join-ok="${escapeHtml(j.id)}">${escapeHtml(state.t("approveBtn"))}</button>
        <button type="button" class="btn btn-sm btn-danger" data-join-no="${escapeHtml(j.id)}" aria-label="x"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div></div>`
      )
      .join("");
  box.querySelectorAll("[data-join-ok]").forEach((b) => b.addEventListener("click", () => approveJoin(b.dataset.joinOk)));
  box.querySelectorAll("[data-join-no]").forEach((b) => b.addEventListener("click", () => rejectJoin(b.dataset.joinNo)));
}

export async function approveJoin(id, silent) {
  const j = joins.find((x) => x.id === id);
  if (!j) return;
  const digits = String(j.phone || "").replace(/\D/g, "").slice(-10);
  // Aynı telefon zaten kayıtlıysa yeni müşteri açma, mevcut müşteriye kartı bağla.
  let c = digits.length >= 7 ? state.customers.find((x) => String(x.phone || "").replace(/\D/g, "").slice(-10) === digits) : null;
  if (!c) {
    c = { id: genId(), name: String(j.name || "").trim() || "—", phone: String(j.phone || "").trim(), loyaltyPoints: 0, stamps: 0, rewards: 0 };
    state.customers.push(c);
  }
  c.cardId = id;
  publishCard(c);
  try {
    await state.db.collection("loyaltyJoins").doc(id).delete();
  } catch (e) {
    console.error("İstek silinemedi", e);
  }
  joins = joins.filter((x) => x.id !== id);
  save();
  if (!silent) showToast(state.t("loyaltyJoinApproved"), "success");
  import("./20-navigation.js").then((m) => m.renderAll());
}

export async function rejectJoin(id) {
  try {
    await state.db.collection("loyaltyJoins").doc(id).delete();
  } catch (e) {
    console.error("İstek silinemedi", e);
  }
  joins = joins.filter((x) => x.id !== id);
  renderJoinRequests();
}
