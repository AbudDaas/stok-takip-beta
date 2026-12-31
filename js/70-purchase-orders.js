// Satın alma siparişi + mal kabul: tedarikçiye sipariş → teslimatta (kısmi olabilir) stoğa giriş, maliyet ve borç.
// Veri: state.purchaseOrders = [{ id, supplierId, supplierName, status:"open|partial|received|cancelled", items:[{productId,name,qty,cost,received}], note, createdAt, closedAt? }]
import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, formatTL, genId, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { recordStockMovement } from './25-stock-movements.js';

const r2 = (n) => Math.round(n * 100) / 100;
const num = (v) => {
  const n = Number(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : Number.NaN;
};

export function poTotal(po) {
  return r2((po.items || []).reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.cost) || 0), 0));
}

// Hata: supplier | items | qty
export function createPO(list, { supplierId, supplierName, items, note, now, id }) {
  if (!supplierId) return { error: "supplier" };
  const clean = [];
  for (const it of items || []) {
    const qty = num(it.qty);
    if (!it.name || Number.isNaN(qty) || qty <= 0) return { error: "qty" };
    const cost = it.cost === "" || it.cost == null ? 0 : num(it.cost);
    if (Number.isNaN(cost)) return { error: "qty" };
    clean.push({ productId: it.productId || null, name: String(it.name).slice(0, 80), qty, cost: r2(cost), received: 0 });
  }
  if (!clean.length) return { error: "items" };
  const po = { id: id || genId(), supplierId, supplierName: supplierName || "", status: "open", items: clean, note: String(note || "").trim().slice(0, 200), createdAt: now || new Date().toISOString() };
  return { list: [...(list || []), po].slice(-300), po };
}

export function remaining(item) {
  return Math.max(0, r2((Number(item.qty) || 0) - (Number(item.received) || 0)));
}

function statusOf(items) {
  if (items.every((i) => remaining(i) === 0)) return "received";
  return items.some((i) => (Number(i.received) || 0) > 0) ? "partial" : "open";
}

// lines: [{ idx, qty }]. Kalanın üstü sessizce kırpılır. Dönüş receipt = gelen kalemler
export function receivePO(list, id, { lines, now }) {
  const po = (list || []).find((p) => p.id === id);
  if (!po || !["open", "partial"].includes(po.status)) return { error: "missing" };
  const items = po.items.map((i) => ({ ...i }));
  const receipt = [];
  for (const l of lines || []) {
    const it = items[l.idx];
    const q = num(l.qty);
    if (!it || Number.isNaN(q) || q <= 0) continue;
    const take = Math.min(q, remaining(it));
    if (take <= 0) continue;
    it.received = r2((Number(it.received) || 0) + take);
    receipt.push({ productId: it.productId, name: it.name, qty: r2(take), cost: it.cost });
  }
  if (!receipt.length) return { error: "nothing" };
  const status = statusOf(items);
  const next = { ...po, items, status, ...(status === "received" ? { closedAt: now || new Date().toISOString() } : {}) };
  return { list: list.map((p) => (p === po ? next : p)), receipt };
}

export function cancelPO(list, id, { now } = {}) {
  const po = (list || []).find((p) => p.id === id);
  if (!po || !["open", "partial"].includes(po.status)) return { error: "missing" };
  return { list: list.map((p) => (p === po ? { ...po, status: "cancelled", closedAt: now || new Date().toISOString() } : p)) };
}

export function openPOs(list) {
  return (list || []).filter((p) => p.status === "open" || p.status === "partial");
}

export function receiptTotal(receipt) {
  return r2(receipt.reduce((s, r) => s + r.qty * (r.cost || 0), 0));
}

// Stoğa işler. dest: "depo" | "raf". Maliyet > 0 ise son alış maliyeti olarak yazılır.
// Dönüş: değişimler (hareket kaydı için) + bulunamayan kalem sayısı
export function applyReceipt(products, receipt, dest) {
  const changes = [];
  let missing = 0;
  for (const r of receipt) {
    const p = (products || []).find((x) => (r.productId && x.id === r.productId) || x.name === r.name);
    if (!p) { missing++; continue; }
    const key = dest === "raf" ? "qty" : "warehouseQty";
    const before = Number(p[key]) || 0;
    p[key] = r2(before + r.qty);
    if (r.cost > 0) p.costPrice = r.cost;
    changes.push({ product: p, before, after: p[key], location: dest === "raf" ? undefined : "depo" });
  }
  return { changes, missing };
}

// ---------------------------------------------------------------------------
const TXT = {
  tr: { title: "📦 Satın alma siparişi", supplier: "Tedarikçi", product: "Ürün", qty: "Adet", cost: "Birim maliyet", addLine: "Kalem ekle", create: "Sipariş oluştur", noSupplier: "Önce tedarikçi ekle", errSupplier: "Tedarikçi seç", errItems: "En az bir kalem ekle", errQty: "Kalem miktarı/maliyeti geçersiz", errProduct: "Listeden mevcut bir ürün seç",
    open: "Bekleyen siparişler", none: "Bekleyen sipariş yok", receive: "Mal kabul", cancel: "İptal et", dest: "Giriş yeri", depo: "Depo", raf: "Raf", remaining: "kalan", received: "gelen", created: "Sipariş oluşturuldu", receivedOk: "Mal kabul edildi", cancelled: "Sipariş iptal edildi", missingProd: "bulunamayan ürün atlandı", debtQ: "Tutar tedarikçi borcuna yazılsın mı?", nothing: "Gelen miktar gir", history: "Kapanan siparişler", st: { received: "tamamlandı", cancelled: "iptal", partial: "kısmi", open: "bekliyor" }, confirmCancel: "Sipariş iptal edilsin mi? (Gelen mal geri alınmaz)" },
  en: { title: "📦 Purchase orders", supplier: "Supplier", product: "Product", qty: "Qty", cost: "Unit cost", addLine: "Add line", create: "Create order", noSupplier: "Add a supplier first", errSupplier: "Pick a supplier", errItems: "Add at least one line", errQty: "Invalid quantity/cost", errProduct: "Pick an existing product from the list",
    open: "Open orders", none: "No open orders", receive: "Receive goods", cancel: "Cancel", dest: "Put into", depo: "Warehouse", raf: "Shelf", remaining: "left", received: "received", created: "Order created", receivedOk: "Goods received", cancelled: "Order cancelled", missingProd: "unknown products skipped", debtQ: "Add the amount to the supplier balance?", nothing: "Enter a received quantity", history: "Closed orders", st: { received: "complete", cancelled: "cancelled", partial: "partial", open: "open" }, confirmCancel: "Cancel the order? (Received goods stay)" },
  ar: { title: "📦 طلبات الشراء", supplier: "المورد", product: "المنتج", qty: "الكمية", cost: "تكلفة الوحدة", addLine: "إضافة بند", create: "إنشاء الطلب", noSupplier: "أضف مورداً أولاً", errSupplier: "اختر مورداً", errItems: "أضف بنداً واحداً على الأقل", errQty: "كمية/تكلفة غير صحيحة", errProduct: "اختر منتجاً موجوداً من القائمة",
    open: "طلبات مفتوحة", none: "لا توجد طلبات مفتوحة", receive: "استلام البضاعة", cancel: "إلغاء", dest: "إدخال إلى", depo: "المستودع", raf: "الرف", remaining: "متبقي", received: "مستلم", created: "تم إنشاء الطلب", receivedOk: "تم الاستلام", cancelled: "تم إلغاء الطلب", missingProd: "منتجات غير موجودة تم تخطيها", debtQ: "هل تضيف المبلغ إلى رصيد المورد؟", nothing: "أدخل كمية مستلمة", history: "طلبات مغلقة", st: { received: "مكتمل", cancelled: "ملغى", partial: "جزئي", open: "مفتوح" }, confirmCancel: "إلغاء الطلب؟ (البضاعة المستلمة تبقى)" }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;
let draft = [];

export function renderPurchaseOrders() {
  const el = document.getElementById("poCard");
  if (!el) return;
  const t = T();
  const sup = state.suppliers || [];
  if (!sup.length) {
    el.innerHTML = `<p class="card-title">${t.title}</p><p class="card-subtitle">${t.noSupplier}</p>`;
    return;
  }
  const keep = { s: (document.getElementById("poSupplier") || {}).value };
  let html = `<p class="card-title">${t.title}</p>
    <select id="poSupplier" aria-label="${t.supplier}">${sup.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("")}</select>
    <datalist id="poProducts">${(state.products || []).map((p) => `<option value="${escapeHtml(p.name)}"></option>`).join("")}</datalist>
    <div class="form-row two-col"><input type="text" id="poProd" list="poProducts" placeholder="${t.product}" /><input type="text" inputmode="decimal" id="poQty" placeholder="${t.qty}" /></div>
    <div class="form-row two-col"><input type="text" inputmode="decimal" id="poCost" placeholder="${t.cost}" /><button type="button" class="btn" id="poAddLine">${t.addLine}</button></div>`;
  draft.forEach((d, i) => { html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(d.name)} × ${escapeHtml(String(d.qty))} ${d.cost ? "· " + formatTL(Number(String(d.cost).replace(",", "."))) : ""} <button type="button" class="btn po-del-line" data-i="${i}">✕</button></p>`; });
  html += `<button type="button" class="btn btn-primary" id="poCreate">${t.create}</button>`;

  const open = openPOs(state.purchaseOrders);
  html += `<p class="card-subtitle" style="margin-top:12px;"><b>${t.open}</b></p>`;
  if (!open.length) html += `<p class="card-subtitle">${t.none}</p>`;
  open.forEach((po) => {
    html += `<div class="po-row" data-id="${escapeHtml(po.id)}" style="border-top:1px solid var(--border,#ddd);padding:6px 0;">
      <p class="card-subtitle" style="margin:2px 0;"><b>${escapeHtml(po.supplierName)}</b> · ${new Date(po.createdAt).toLocaleDateString()} · ${formatTL(poTotal(po))} · ${t.st[po.status]}</p>`;
    po.items.forEach((it, i) => {
      const rem = remaining(it);
      html += `<div class="form-row two-col"><span class="card-subtitle">${escapeHtml(it.name)} — ${t.received} ${it.received || 0}/${it.qty}</span>${rem > 0 ? `<input type="text" inputmode="decimal" class="po-recv" data-i="${i}" value="${rem}" aria-label="${t.remaining}" />` : "<span></span>"}</div>`;
    });
    html += `<div class="form-row two-col"><select class="po-dest" aria-label="${t.dest}"><option value="depo">${t.depo}</option><option value="raf">${t.raf}</option></select><button type="button" class="btn btn-primary po-receive">${t.receive}</button></div>
      <button type="button" class="btn po-cancel">${t.cancel}</button></div>`;
  });
  const done = (state.purchaseOrders || []).filter((p) => p.status === "received" || p.status === "cancelled").slice(-5).reverse();
  if (done.length) {
    html += `<p class="card-subtitle" style="margin-top:10px;">${t.history}</p>`;
    done.forEach((p) => { html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(p.supplierName)} · ${formatTL(poTotal(p))} · ${t.st[p.status]}</p>`; });
  }
  el.innerHTML = html;
  if (keep.s) document.getElementById("poSupplier").value = keep.s;
  bind(el, t);
}

function bind(el, t) {
  const rerender = () => { renderPurchaseOrders(); };
  document.getElementById("poAddLine").addEventListener("click", () => {
    const name = document.getElementById("poProd").value.trim();
    const p = (state.products || []).find((x) => x.name === name);
    if (!p) return showToast(t.errProduct, "error");
    const qty = document.getElementById("poQty").value;
    const cost = document.getElementById("poCost").value || (p.costPrice || "");
    if (Number.isNaN(num(qty)) || num(qty) <= 0) return showToast(t.errQty, "error");
    draft.push({ productId: p.id, name: p.name, qty, cost });
    rerender();
  });
  el.querySelectorAll(".po-del-line").forEach((b) => b.addEventListener("click", () => { draft.splice(Number(b.dataset.i), 1); rerender(); }));
  document.getElementById("poCreate").addEventListener("click", () => {
    const sid = document.getElementById("poSupplier").value;
    const s = state.suppliers.find((x) => x.id === sid);
    const r = createPO(state.purchaseOrders, { supplierId: sid, supplierName: s && s.name, items: draft });
    if (r.error) return showToast({ supplier: t.errSupplier, items: t.errItems, qty: t.errQty }[r.error], "error");
    state.purchaseOrders = r.list;
    draft = [];
    logAudit("Satın alma siparişi", `${r.po.supplierName} — ${formatTL(poTotal(r.po))}`);
    save();
    showToast(t.created, "success");
    rerender();
  });
  el.querySelectorAll(".po-row").forEach((row) => {
    const id = row.dataset.id;
    row.querySelector(".po-receive").addEventListener("click", () => {
      const lines = [...row.querySelectorAll(".po-recv")].map((inp) => ({ idx: Number(inp.dataset.i), qty: inp.value }));
      const r = receivePO(state.purchaseOrders, id, { lines });
      if (r.error) return showToast(t.nothing, "error");
      const po = state.purchaseOrders.find((p) => p.id === id);
      const dest = row.querySelector(".po-dest").value;
      const applied = applyReceipt(state.products, r.receipt, dest);
      applied.changes.forEach((c) => recordStockMovement({ product: c.product, type: dest === "raf" ? "purchase" : "purchase", location: c.location, before: c.before, after: c.after, ref: id }));
      state.purchaseOrders = r.list;
      const total = receiptTotal(r.receipt);
      if (total > 0 && window.confirm(`${formatTL(total)}\n${t.debtQ}`)) {
        state.supplierTransactions.push({ id: genId(), supplierId: po.supplierId, type: "debt", amount: total, note: "Mal kabul", timestamp: new Date().toISOString() });
      }
      logAudit("Mal kabul", `${po.supplierName} — ${r.receipt.length} kalem, ${formatTL(total)}`);
      save();
      showToast(t.receivedOk + (applied.missing ? ` (${applied.missing} ${t.missingProd})` : ""), applied.missing ? "info" : "success");
      document.dispatchEvent(new CustomEvent("bulk-price-changed"));
    });
    row.querySelector(".po-cancel").addEventListener("click", () => {
      if (!window.confirm(t.confirmCancel)) return;
      const r = cancelPO(state.purchaseOrders, id);
      if (r.error) return;
      state.purchaseOrders = r.list;
      logAudit("Sipariş iptal", id);
      save();
      showToast(t.cancelled, "success");
      rerender();
    });
  });
}
