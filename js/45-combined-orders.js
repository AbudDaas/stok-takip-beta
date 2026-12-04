/**
 * Birleşik sipariş listesi (patron paneli).
 *
 * Tüm şubelerin eksik/azalan ürünlerini TEK listede toplar:
 *  - Her şube için sipariş ihtiyacı (28-order-planning: satış hızı × tedarik/güvenlik/kapsama günü;
 *    satış geçmişi yoksa stok ≤ minimum ise minimumun iki katına tamamlama).
 *  - Aynı ürün (barkod / ad) şubeler arasında toplanır, hangi şubenin kaç istediği görünür.
 *  - Tedarikçiye göre gruplanır; WhatsApp metni / CSV olarak dışa aktarılır.
 *  - "Şubeye göre" görünümü: hangi şube ne sipariş etmeli + son tedarikçi alımları.
 *
 * Sınırlar (dürüstçe): şubelerin gerçekte tedarikçiye verdiği siparişler sistemde tutulmaz;
 * "son alımlar" yalnızca şubenin tedarikçi hesabına kaydettiği borç (veresiye alım) kayıtlarıdır,
 * peşin alımlar görünmez. Tutarlar şubelerin kendi alış maliyetine göre tahmindir.
 * Farklı para birimleri asla toplanmaz.
 */

import { state } from './00-state.js';
import { escapeHtml, formatMoney, showToast } from './02-utils.js';
import { buildSalesIndex, ORDER_DEFAULTS, planOrder, roundOrderQty, soldQuantities, velocityFrom } from './28-order-planning.js';
import { formatCashTotals } from './29-mixed-payment.js';
import { filterBranches } from './40-owner-console.js';

const DAY_MS = 86400000;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
function r3(n) {
  return Math.round(num(n) * 1000) / 1000;
}
function keyOf(p) {
  return p.barcode ? "b:" + p.barcode : "n:" + String(p.name || "").trim().toLowerCase();
}

/** Saf: bir şubenin sipariş ihtiyacı. */
export function branchNeeds(branch, opts = {}, now = Date.now()) {
  const o = { ...ORDER_DEFAULTS, ...opts };
  const index = buildSalesIndex(branch.sales || [], now);
  const supplierName = new Map((branch.suppliers || []).map((s) => [s.id, s.name]));
  const out = [];
  (branch.products || []).forEach((p) => {
    const stock = num(p.qty) + num(p.warehouseQty);
    const sold = soldQuantities(index, p);
    const { avgDaily } = velocityFrom(sold.d7, sold.d30);
    let qty = 0;
    let cases = 0;
    let reason = "";
    if (avgDaily > 0) {
      const plan = planOrder({ stock, avgDaily, leadDays: o.leadDays, safetyDays: o.safetyDays, coverDays: o.coverDays, unit: p.unit, caseSize: p.caseSize });
      if (plan.needsOrder && plan.orderQty > 0) {
        qty = plan.orderQty;
        cases = plan.cases;
        reason = "velocity";
      }
    } else if (num(p.min) > 0 && stock <= num(p.min)) {
      const rounded = roundOrderQty(num(p.min) * 2 - stock, p.unit, p.caseSize);
      qty = rounded.qty;
      cases = rounded.cases;
      reason = "min";
    }
    if (qty > 0) {
      out.push({
        branchUid: branch.uid,
        branchName: branch.branchName,
        currency: branch.currency || "TRY",
        key: keyOf(p),
        name: p.name,
        unit: p.unit === "kg" ? "kg" : "adet",
        stock: r3(stock),
        orderQty: qty,
        cases,
        reason,
        costPrice: num(p.costPrice),
        supplier: p.supplierId ? supplierName.get(p.supplierId) || "" : "",
        daysLeft: avgDaily > 0 ? stock / avgDaily : null
      });
    }
  });
  return out;
}

/** Saf: ihtiyaç satırlarını ürün + para birimi bazında birleştirir. */
export function combineOrders(rows) {
  const map = new Map();
  rows.forEach((r) => {
    const k = r.key + "|" + r.currency;
    if (!map.has(k)) map.set(k, { key: r.key, name: r.name, unit: r.unit, currency: r.currency, totalQty: 0, estCost: 0, sources: [], _sup: [] });
    const g = map.get(k);
    g.totalQty = r3(g.totalQty + r.orderQty);
    g.estCost += r.orderQty * r.costPrice;
    g.sources.push({ branchUid: r.branchUid, branchName: r.branchName, orderQty: r.orderQty, stock: r.stock, cases: r.cases, reason: r.reason });
    g._sup.push({ supplier: r.supplier, cost: r.costPrice });
  });
  const out = [];
  map.forEach((g) => {
    // Tedarikçi: en düşük pozitif maliyeti veren şubenin tedarikçisi; yoksa ilk dolu olan.
    const priced = g._sup.filter((s) => s.supplier && s.cost > 0).sort((a, b) => a.cost - b.cost);
    const supplier = (priced[0] && priced[0].supplier) || (g._sup.find((s) => s.supplier) || {}).supplier || "";
    out.push({ key: g.key, name: g.name, unit: g.unit, currency: g.currency, totalQty: g.totalQty, sources: g.sources, supplier, estCost: Math.round(g.estCost * 100) / 100 });
  });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Saf: tedarikçiye göre gruplar (atanmamışlar sonda). */
export function groupBySupplier(combined) {
  const map = new Map();
  combined.forEach((c) => {
    const k = c.supplier || "";
    if (!map.has(k)) map.set(k, { supplier: k, items: [], totals: {} });
    const g = map.get(k);
    g.items.push(c);
    g.totals[c.currency] = (g.totals[c.currency] || 0) + c.estCost;
  });
  return [...map.values()].sort((a, b) => (a.supplier === "") - (b.supplier === "") || a.supplier.localeCompare(b.supplier));
}

function qtyText(unit, q) {
  return `${q}${unit === "kg" ? " kg" : ""}`;
}

/** Saf: tedarikçiye gönderilecek WhatsApp/metin siparişi. */
export function orderText(group, { title = "Sipariş", noSupplier = "Tedarikçi atanmamış", showBranches = true } = {}) {
  const head = `${title} — ${group.supplier || noSupplier}`;
  const lines = group.items.map((c) => {
    const split = showBranches && c.sources.length > 1 ? ` (${c.sources.map((s) => `${s.branchName}: ${qtyText(c.unit, s.orderQty)}`).join(", ")})` : "";
    return `• ${c.name}: ${qtyText(c.unit, c.totalQty)}${split}`;
  });
  return [head, ...lines].join("\n");
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

/** Saf: CSV (Excel TR için ; ayracı, UTF-8 BOM). */
export function ordersCsv(combined, headers = ["Ürün", "Birim", "Toplam", "Tedarikçi", "Şubeler", "Tahmini maliyet", "Para birimi"]) {
  const rows = combined.map((c) => [
    c.name,
    c.unit,
    c.totalQty,
    c.supplier,
    c.sources.map((s) => `${s.branchName}: ${s.orderQty}`).join(" | "),
    c.estCost,
    c.currency
  ]);
  return "﻿" + [headers, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
}

/** Saf: şubelerin son tedarikçi alımları (borca yazılan), en yeni önce. */
export function recentPurchases(branches, days = 30, now = Date.now(), limit = 40) {
  const since = now - days * DAY_MS;
  const rows = [];
  branches.forEach((b) => {
    const sup = new Map((b.suppliers || []).map((s) => [s.id, s.name]));
    (b.supplierTransactions || []).forEach((t) => {
      const ts = new Date(t.timestamp).getTime();
      if (t.type === "debt" && ts >= since) {
        rows.push({ branchUid: b.uid, branchName: b.branchName, currency: b.currency || "TRY", supplier: sup.get(t.supplierId) || "", amount: num(t.amount), note: t.note || "", timestamp: t.timestamp });
      }
    });
  });
  return rows.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp))).slice(0, limit);
}

// ---------------- Ekran ----------------

const opts = { leadDays: ORDER_DEFAULTS.leadDays, coverDays: ORDER_DEFAULTS.coverDays };
let view = "combined";
let lastGroups = [];
let lastCombined = [];

function el(id) {
  return document.getElementById(id);
}
function t(k) {
  return state.t(k);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast(t("ordersCopied"), "success"), () => showToast(t("ordersCopyFail"), "error"));
  } else {
    showToast(t("ordersCopyFail"), "error");
  }
}

function downloadCsv(combined) {
  const headers = [t("ordersColProduct"), t("ordersColUnit"), t("ordersColTotal"), t("ordersColSupplier"), t("ordersColBranches"), t("ordersColCost"), t("ordersColCurrency")];
  const blob = new Blob([ordersCsv(combined, headers)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `birlesik-siparis-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function renderCombinedOrders(allBranches) {
  const box = el("ordersContent");
  if (!box) return;
  const branches = filterBranches(allBranches || [], state.ownerBranchFilter);
  const now = Date.now();
  const rows = branches.flatMap((b) => branchNeeds(b, opts, now));
  lastCombined = combineOrders(rows);
  lastGroups = groupBySupplier(lastCombined);

  const totals = {};
  lastCombined.forEach((c) => (totals[c.currency] = (totals[c.currency] || 0) + c.estCost));
  el("ordersSummary").textContent = `${lastCombined.length} ${t("ordersItemsWord")} · ${t("ordersEstCost")}: ${formatCashTotals(totals)}`;

  document.querySelectorAll(".orders-view-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  const emptyHtml = `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("ordersNone"))}</p>`;

  if (view === "combined") {
    box.innerHTML = lastGroups.length
      ? lastGroups
          .map((g, gi) => {
            const items = g.items
              .map((c) => {
                const src = c.sources.map((s) => `${escapeHtml(s.branchName)}: ${escapeHtml(qtyText(c.unit, s.orderQty))}`).join(" · ");
                return `<div class="owner-line"><span>${escapeHtml(c.name)}<small> · ${src}</small></span><b>${escapeHtml(qtyText(c.unit, c.totalQty))}</b></div>`;
              })
              .join("");
            return `<div class="card owner-card">
              <div class="owner-section-head"><p class="owner-section-title">${escapeHtml(g.supplier || t("ordersNoSupplier"))} <small>· ${escapeHtml(formatCashTotals(g.totals))}</small></p>
              <button type="button" class="owner-link orders-copy-btn" data-group="${gi}">${escapeHtml(t("ordersCopyBtn"))}</button></div>
              ${items}</div>`;
          })
          .join("")
      : emptyHtml;
  } else {
    const byBranch = branches
      .map((b) => ({ b, list: rows.filter((r) => r.branchUid === b.uid) }))
      .filter((x) => x.list.length);
    const purchases = recentPurchases(branches, 30, now);
    box.innerHTML =
      (byBranch.length
        ? byBranch
            .map(
              ({ b, list }) => `<div class="card owner-card"><p class="owner-section-title">${escapeHtml(b.branchName)} <small>· ${list.length} ${escapeHtml(t("ordersItemsWord"))}</small></p>
              ${list
                .map((r) => `<div class="owner-line"><span>${escapeHtml(r.name)}<small> · ${escapeHtml(t("ordersStock"))} ${escapeHtml(qtyText(r.unit, r.stock))}${r.supplier ? " · " + escapeHtml(r.supplier) : ""}</small></span><b>${escapeHtml(qtyText(r.unit, r.orderQty))}</b></div>`)
                .join("")}</div>`
            )
            .join("")
        : emptyHtml) +
      `<div class="card owner-card"><p class="owner-section-title">${escapeHtml(t("ordersPurchasesTitle"))}</p><p class="card-subtitle">${escapeHtml(t("ordersPurchasesNote"))}</p>
      ${
        purchases.length
          ? purchases
              .map((p) => {
                const when = new Date(p.timestamp).toLocaleDateString(undefined, { day: "2-digit", month: "2-digit" });
                return `<div class="owner-line"><span>${escapeHtml(p.supplier || "?")}<small> · ${escapeHtml(p.branchName)} · ${escapeHtml(when)}${p.note ? " · " + escapeHtml(p.note) : ""}</small></span><b>${escapeHtml(formatMoney(p.amount, p.currency))}</b></div>`;
              })
              .join("")
          : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("ordersNoPurchases"))}</p>`
      }</div>`;
  }
}

export function initCombinedOrders() {
  const rerender = () => renderCombinedOrders(state.loadedBranches || []);
  const lead = el("ordersLead");
  const cover = el("ordersCover");
  if (!lead || !cover) return;
  lead.addEventListener("change", () => {
    opts.leadDays = Number(lead.value) || ORDER_DEFAULTS.leadDays;
    rerender();
  });
  cover.addEventListener("change", () => {
    opts.coverDays = Number(cover.value) || ORDER_DEFAULTS.coverDays;
    rerender();
  });
  document.querySelectorAll(".orders-view-btn").forEach((b) =>
    b.addEventListener("click", () => {
      view = b.dataset.view;
      rerender();
    })
  );
  el("ordersContent").addEventListener("click", (e) => {
    const btn = e.target.closest(".orders-copy-btn");
    if (!btn) return;
    const g = lastGroups[Number(btn.dataset.group)];
    if (g) copyText(orderText(g, { title: t("ordersTextTitle"), noSupplier: t("ordersNoSupplier") }));
  });
  el("ordersCopyAllBtn").addEventListener("click", () => {
    if (!lastGroups.length) return showToast(t("ordersNone"), "info");
    copyText(lastGroups.map((g) => orderText(g, { title: t("ordersTextTitle"), noSupplier: t("ordersNoSupplier") })).join("\n\n"));
  });
  el("ordersCsvBtn").addEventListener("click", () => {
    if (!lastCombined.length) return showToast(t("ordersNone"), "info");
    downloadCsv(lastCombined);
  });
}
