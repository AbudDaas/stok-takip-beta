/**
 * Şubeler arası stok transferi (patron paneli).
 *
 * Gönderen şubenin stoğu azalır, alan şubenin stoğu artar. İki şube belgesi AYNI
 * Firestore işlemi (transaction) içinde güncellenir: ya ikisi birden değişir, ya hiçbiri.
 * İşlem içinde stok yeniden okunup doğrulanır; ekran eskiyse bile fazla stok gönderilemez.
 *
 * Kurallar:
 *  - Yalnız aynı para birimindeki şubeler arasında (maliyet/fiyat karışmasın).
 *  - Önce gönderen şubenin DEPO stoğundan, sonra raftan düşer; alan şubede RAFA eklenir.
 *  - Alan şubede ürün yoksa (barkod / ad eşleşmesi) aynı bilgilerle yeni ürün açılır.
 *  - Her iki şubenin stok hareketlerine ve işlem geçmişine (auditLog) kayıt düşer;
 *    patronun belgesinde `transfers` listesine de yazılır.
 *
 * Sınır (dürüstçe): şube o anda açıksa ve aynı anda satış yaparsa, şube tarafı kendi
 * verisini kaydederken transferi ezmemesi için uygulama sayfayı canlı dinler; yine de
 * çok yoğun anlarda transferi şube kapalıyken veya sakin saatte yapmak daha güvenlidir.
 */

import { state } from './00-state.js';
import { escapeHtml, genId, showToast } from './02-utils.js';
import { getActorName } from './03-staff-roles.js';
import { buildMovement, STOCK_MOVEMENT_COLLECTION } from './25-stock-movements.js';

const TRANSFER_LOG_MAX = 200;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function round3(n) {
  return Math.round(num(n) * 1000) / 1000;
}

export function productKey(p) {
  return p.barcode ? "b:" + p.barcode : "n:" + String(p.name || "").trim().toLowerCase();
}

/** Saf: miktarı birime göre normalleştirir ("adet" tam sayı, "kg" 3 hane). null = geçersiz. */
export function normalizeQty(qty, unit) {
  const q = num(qty);
  if (!(q > 0)) return null;
  if (unit === "kg") return round3(q);
  return Number.isInteger(q) ? q : null;
}

/**
 * Saf: transferi ürün listelerine uygular (girdileri DEĞİŞTİRMEZ).
 * Dönüş: { ok:true, src, dst, out:{product,before,after,wTake,sTake}, in:{product,before,after,created} }
 *     veya { ok:false, error:"missing"|"qty"|"stock" }
 */
export function applyTransfer(srcProducts, dstProducts, key, qty) {
  const si = srcProducts.findIndex((p) => productKey(p) === key);
  if (si < 0) return { ok: false, error: "missing" };
  const sp = srcProducts[si];
  const q = normalizeQty(qty, sp.unit);
  if (q == null) return { ok: false, error: "qty" };
  const shelf = num(sp.qty);
  const wh = num(sp.warehouseQty);
  if (q > shelf + wh + 1e-9) return { ok: false, error: "stock" };

  const wTake = Math.min(wh, q);
  const sTake = round3(q - wTake);
  const newSp = { ...sp, warehouseQty: round3(wh - wTake), qty: round3(shelf - sTake) };
  if (sp.warehouseQty === undefined && wTake === 0) delete newSp.warehouseQty;
  const src = srcProducts.map((p, i) => (i === si ? newSp : p));

  const di = dstProducts.findIndex((p) => productKey(p) === key);
  let dst;
  let inInfo;
  if (di >= 0) {
    const dp = dstProducts[di];
    const before = num(dp.qty);
    const updated = { ...dp, qty: round3(before + q) };
    dst = dstProducts.map((p, i) => (i === di ? updated : p));
    inInfo = { product: updated, before, after: updated.qty, created: false };
  } else {
    const created = {
      id: genId(),
      name: sp.name,
      category: sp.category || "",
      qty: q,
      min: num(sp.min),
      price: num(sp.price),
      costPrice: num(sp.costPrice),
      barcode: sp.barcode || "",
      unit: sp.unit === "kg" ? "kg" : "adet"
    };
    dst = [...dstProducts, created];
    inInfo = { product: created, before: 0, after: q, created: true };
  }
  return {
    ok: true,
    qty: q,
    src,
    dst,
    out: { product: newSp, before: round3(shelf + wh), after: round3(newSp.qty + num(newSp.warehouseQty)), wTake, sTake },
    in: inInfo
  };
}

/** Saf: ön kontrol (ekrandaki verilerle). */
export function checkTransfer(from, to, key, qty) {
  if (!from || !to || from.uid === to.uid) return { ok: false, error: "same" };
  if ((from.currency || "TRY") !== (to.currency || "TRY")) return { ok: false, error: "currency" };
  const r = applyTransfer(from.products || [], to.products || [], key, qty);
  return r.ok ? { ok: true, qty: r.qty } : r;
}

/** Saf: işlem kaydı nesnesi. */
export function buildTransferRecord({ from, to, product, qty, actor, note, now }) {
  return {
    id: genId(),
    timestamp: now || new Date().toISOString(),
    status: "completed",
    from: from.uid,
    fromName: from.branchName,
    to: to.uid,
    toName: to.branchName,
    productName: product.name,
    key: productKey(product),
    unit: product.unit === "kg" ? "kg" : "adet",
    qty,
    actor: actor || "?",
    note: note || ""
  };
}

function toastError(code) {
  const map = { same: "transferErrSame", currency: "transferErrCurrency", stock: "transferErrStock", qty: "transferErrQty", missing: "transferErrMissing", forbidden: "transferErrForbidden" };
  showToast(state.t(map[code] || "transferFail"), "error");
}

/**
 * Transferi uygular. Dönüş: { ok:true, record } veya { ok:false, error }.
 */
export async function executeTransfer({ fromUid, toUid, key, qty, note }) {
  const branches = state.loadedBranches || [];
  const from = branches.find((b) => b.uid === fromUid);
  const to = branches.find((b) => b.uid === toUid);
  const pre = checkTransfer(from, to, key, qty);
  if (!pre.ok) {
    toastError(pre.error);
    return pre;
  }
  if (!state.db || !state.currentUser) {
    toastError("fail");
    return { ok: false, error: "fail" };
  }
  const actor = getActorName();
  const refA = state.db.collection("isletmeler").doc(fromUid);
  const refB = state.db.collection("isletmeler").doc(toUid);
  const nowIso = new Date().toISOString();
  let result;
  try {
    result = await state.db.runTransaction(async (tx) => {
      const [a, b] = await Promise.all([tx.get(refA), tx.get(refB)]);
      const da = a.exists ? a.data() : null;
      const db = b.exists ? b.data() : null;
      const mine = state.currentUser.uid;
      if (!da || !db || da.chainOwnerUid !== mine || db.chainOwnerUid !== mine || da.accountDisabled === true || db.accountDisabled === true) {
        return { ok: false, error: "forbidden" };
      }
      if ((da.currency || "TRY") !== (db.currency || "TRY")) return { ok: false, error: "currency" };
      const r = applyTransfer(da.products || [], db.products || [], key, qty);
      if (!r.ok) return r;
      const detail = `${r.out.product.name}: ${r.qty} ${r.out.product.unit} · ${from.branchName} → ${to.branchName}`;
      const mkAudit = (action) => ({ timestamp: nowIso, actor, action, details: detail });
      const trim = (list) => (list.length > 300 ? list.slice(list.length - 300) : list);
      tx.update(refA, { products: r.src, auditLog: trim([...(da.auditLog || []), mkAudit("Şubeye transfer (çıkış)")]), _rev: num(da._rev) + 1 });
      tx.update(refB, { products: r.dst, auditLog: trim([...(db.auditLog || []), mkAudit("Şubeden transfer (giriş)")]), _rev: num(db._rev) + 1 });
      return { ok: true, r };
    });
  } catch (e) {
    console.error("Transfer başarısız", e);
    showToast(state.t("transferFail"), "error");
    return { ok: false, error: "fail" };
  }
  if (!result.ok) {
    toastError(result.error);
    return result;
  }

  const r = result.r;
  const record = buildTransferRecord({ from, to, product: r.out.product, qty: r.qty, actor, note, now: nowIso });
  // Stok hareketleri (en iyi çaba: yazılamazsa transfer yine geçerlidir).
  [
    { ref: refA, type: "transfer_out", info: r.out, other: to.branchName },
    { ref: refB, type: "transfer_in", info: r.in, other: from.branchName }
  ].forEach((x) => {
    const m = buildMovement({
      product: x.info.product,
      type: x.type,
      before: x.info.before,
      after: x.info.after,
      location: "raf",
      ref: record.id,
      note: x.other + (note ? " · " + note : ""),
      actor,
      now: nowIso
    });
    x.ref.collection(STOCK_MOVEMENT_COLLECTION).doc(m.id).set(m).catch((e) => console.warn("Transfer stok hareketi yazılamadı", e && e.code));
  });

  state.transfers = [record, ...(state.transfers || [])].slice(0, TRANSFER_LOG_MAX);
  const own = state.originalDocRef || state.docRef;
  if (own) own.set({ transfers: state.transfers }, { merge: true }).catch((e) => console.error("Transfer kaydı yazılamadı", e));
  showToast(state.t("transferDone"), "success");
  return { ok: true, record };
}

// ---------------- Ekran ----------------

function el(id) {
  return document.getElementById(id);
}

function fmt(unit, q) {
  return `${q}${unit === "kg" ? " kg" : ""}`;
}

export function renderTransferHistory() {
  const box = el("transferHistory");
  if (!box) return;
  const list = (state.transfers || []).filter((x) => x.status === "completed").slice(0, 30);
  box.innerHTML = list.length
    ? list
        .map((x) => {
          const when = new Date(x.timestamp).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
          return `<div class="owner-line"><span>${escapeHtml(x.productName)}<small> · ${escapeHtml(x.fromName)} → ${escapeHtml(x.toName)} · ${escapeHtml(x.actor || "")} · ${escapeHtml(when)}${x.note ? " · " + escapeHtml(x.note) : ""}</small></span><b>${escapeHtml(fmt(x.unit, x.qty))}</b></div>`;
        })
        .join("")
    : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(state.t("transferHistoryEmpty"))}</p>`;
}

function selectedBranches() {
  const branches = state.loadedBranches || [];
  return { branches, from: branches.find((b) => b.uid === el("transferFrom").value), to: branches.find((b) => b.uid === el("transferTo").value) };
}

function fillProductSelect() {
  const sel = el("transferProduct");
  if (!sel) return;
  const { from } = selectedBranches();
  const q = (el("transferSearch").value || "").trim().toLowerCase();
  const keep = sel.value;
  const items = ((from && from.products) || [])
    .filter((p) => num(p.qty) + num(p.warehouseQty) > 0 && (!q || String(p.name || "").toLowerCase().includes(q) || String(p.barcode || "").includes(q)))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  sel.innerHTML =
    `<option value="">${escapeHtml(state.t("transferProductPh"))}</option>` +
    items.map((p) => `<option value="${escapeHtml(productKey(p))}">${escapeHtml(p.name)} (${escapeHtml(fmt(p.unit, round3(num(p.qty) + num(p.warehouseQty))))})</option>`).join("");
  if (keep && items.some((p) => productKey(p) === keep)) sel.value = keep;
  updateAvail();
}

function updateAvail() {
  const out = el("transferAvail");
  if (!out) return;
  const { from } = selectedBranches();
  const key = el("transferProduct").value;
  const p = from && key ? (from.products || []).find((x) => productKey(x) === key) : null;
  out.textContent = p ? state.t("transferAvail").replace("{q}", fmt(p.unit, round3(num(p.qty) + num(p.warehouseQty)))) : "";
}

export function renderTransferPanel(branches) {
  const fromSel = el("transferFrom");
  const toSel = el("transferTo");
  if (!fromSel || !toSel) return;
  const keepFrom = fromSel.value;
  const keepTo = toSel.value;
  const opts = (branches || []).map((b) => `<option value="${escapeHtml(b.uid)}">${escapeHtml(b.branchName)}</option>`).join("");
  fromSel.innerHTML = `<option value="">${escapeHtml(state.t("transferFromPh"))}</option>` + opts;
  toSel.innerHTML = `<option value="">${escapeHtml(state.t("transferToPh"))}</option>` + opts;
  if ((branches || []).some((b) => b.uid === keepFrom)) fromSel.value = keepFrom;
  if ((branches || []).some((b) => b.uid === keepTo)) toSel.value = keepTo;
  const note = el("transferNeedTwo");
  if (note) note.style.display = (branches || []).length < 2 ? "block" : "none";
  fillProductSelect();
  renderTransferHistory();
}

export async function submitTransferForm() {
  const { from, to } = selectedBranches();
  const key = el("transferProduct").value;
  const qty = el("transferQty").value;
  const note = el("transferNote").value.trim();
  if (!from || !to || !key) return toastError("same");
  const product = (from.products || []).find((p) => productKey(p) === key);
  const pre = checkTransfer(from, to, key, qty);
  if (!pre.ok) return toastError(pre.error);
  const msg = state
    .t("transferConfirm")
    .replace("{qty}", fmt(product.unit, pre.qty))
    .replace("{name}", product.name)
    .replace("{from}", from.branchName)
    .replace("{to}", to.branchName);
  if (!confirm(msg)) return;
  const btn = el("transferBtn");
  btn.disabled = true;
  try {
    const r = await executeTransfer({ fromUid: from.uid, toUid: to.uid, key, qty: pre.qty, note });
    if (r.ok) {
      el("transferQty").value = "";
      el("transferNote").value = "";
      await refreshBranches();
    }
  } finally {
    btn.disabled = false;
  }
}

async function refreshBranches() {
  const { loadBranches } = await import('./13-branches-chain.js');
  loadBranches();
}

/** Asistan önerisinden tek tıkla transfer (onay penceresiyle). */
export async function transferFromSuggestion(fromUid, toUid, key, qty) {
  const branches = state.loadedBranches || [];
  const from = branches.find((b) => b.uid === fromUid);
  const to = branches.find((b) => b.uid === toUid);
  const product = from && (from.products || []).find((p) => productKey(p) === key);
  const pre = checkTransfer(from, to, key, qty);
  if (!pre.ok || !product) return toastError(pre.error || "missing");
  const msg = state
    .t("transferConfirm")
    .replace("{qty}", fmt(product.unit, pre.qty))
    .replace("{name}", product.name)
    .replace("{from}", from.branchName)
    .replace("{to}", to.branchName);
  if (!confirm(msg)) return;
  const r = await executeTransfer({ fromUid, toUid, key, qty: pre.qty, note: "" });
  if (r.ok) await refreshBranches();
}

export function initTransfer() {
  const on = (id, ev, fn) => {
    const n = el(id);
    if (n) n.addEventListener(ev, fn);
  };
  on("transferFrom", "change", fillProductSelect);
  on("transferSearch", "input", fillProductSelect);
  on("transferProduct", "change", updateAvail);
  on("transferBtn", "click", submitTransferForm);
  const box = el("assistantTransfers");
  if (box) {
    box.addEventListener("click", (e) => {
      const b = e.target.closest(".asst-transfer-btn");
      if (!b) return;
      transferFromSuggestion(b.dataset.from, b.dataset.to, b.dataset.key, Number(b.dataset.qty));
    });
  }
}
