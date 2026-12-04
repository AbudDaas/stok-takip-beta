/**
 * Merkez raporları ve işlem geçmişi akışı (patron paneli).
 *
 *  - Şube bazlı satış raporu (bugün / 7 gün / 30 gün / bu ay): ciro, satış sayısı, ortalama sepet,
 *    en çok satan ürünler; finans açıksa kâr, gider, satın alma.
 *  - Şube bazlı stok raporu: çeşit, toplam stok, azalan/tükenen; finans açıksa stok değeri.
 *  - Personel etkinliği: kim hangi şubede kaç satış ve kaç işlem yaptı.
 *  - İşlem geçmişi akışı: şubelerin işlem günlükleri tek akışta (şube/kişi/metin/tarih filtresi), CSV.
 *
 * Sınırlar (dürüstçe): her şube yalnızca son 300 işlem kaydını tutar, daha eski işlemler akışta görünmez.
 * Şubeler arası transferler iki şubenin günlüğüne de yazıldığı için akışta görünür.
 * Para birimleri asla toplanmaz (para birimi başına ayrı toplam).
 */

import { state } from './00-state.js';
import { escapeHtml, formatMoney, showToast } from './02-utils.js';
import { formatCashTotals } from './29-mixed-payment.js';
import { summarizeBranch } from './39-chain-dashboard.js';
import { filterBranches } from './40-owner-console.js';

const DAY_MS = 86400000;

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Saf: dönem aralığı (ms). period: today | 7d | 30d | month */
export function periodRange(period, now = Date.now()) {
  const d = new Date(now);
  const startToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (period === "today") return { from: startToday, to: now };
  if (period === "30d") return { from: startToday - 29 * DAY_MS, to: now };
  if (period === "month") return { from: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), to: now };
  return { from: startToday - 6 * DAY_MS, to: now }; // 7d
}

function inRange(ts, range) {
  const t = new Date(ts).getTime();
  return Number.isFinite(t) && t >= range.from && t <= range.to;
}

/** Saf: tek şubenin satış raporu. */
export function branchSalesReport(branch, range, topN = 5) {
  const sales = (branch.sales || []).filter((s) => inRange(s.timestamp, range));
  const r = {
    uid: branch.uid,
    name: branch.branchName,
    currency: branch.currency || "TRY",
    count: sales.length,
    total: 0,
    profit: 0,
    avgBasket: 0,
    expenses: 0,
    purchases: 0,
    topProducts: []
  };
  const prod = new Map();
  sales.forEach((s) => {
    r.total += num(s.total);
    r.profit += s.profit != null ? num(s.profit) : num(s.total);
    (s.items || []).forEach((it) => {
      const k = it.name || "?";
      const row = prod.get(k) || { name: k, qty: 0, total: 0 };
      row.qty += num(it.qty);
      row.total += num(it.qty) * num(it.price);
      prod.set(k, row);
    });
  });
  r.avgBasket = r.count ? r.total / r.count : 0;
  (branch.expenses || []).forEach((e) => {
    if (inRange(e.timestamp, range)) r.expenses += num(e.amount);
  });
  (branch.supplierTransactions || []).forEach((t) => {
    if (t.type === "debt" && inRange(t.timestamp, range)) r.purchases += num(t.amount);
  });
  r.topProducts = [...prod.values()].sort((a, b) => b.total - a.total).slice(0, topN).map((x) => ({ ...x, qty: Math.round(x.qty * 1000) / 1000 }));
  return r;
}

/** Saf: tüm şubeler + para birimi bazında toplamlar. */
export function chainSalesReport(branches, range) {
  const rows = branches.map((b) => branchSalesReport(b, range));
  const totals = { total: {}, profit: {}, expenses: {}, purchases: {} };
  rows.forEach((r) => {
    Object.keys(totals).forEach((k) => (totals[k][r.currency] = (totals[k][r.currency] || 0) + r[k]));
  });
  return { rows, totals };
}

/** Saf: personel etkinliği = satışlar (staffName) + işlem günlüğü kayıtları (actor). */
export function staffActivity(branches, range) {
  const map = new Map();
  const get = (b, name) => {
    const k = b.uid + "|" + name;
    if (!map.has(k)) map.set(k, { branch: b.branchName, branchUid: b.uid, currency: b.currency || "TRY", staff: name, salesCount: 0, total: 0, actions: 0 });
    return map.get(k);
  };
  branches.forEach((b) => {
    (b.sales || []).forEach((s) => {
      if (!inRange(s.timestamp, range)) return;
      const row = get(b, s.staffName || "—");
      row.salesCount++;
      row.total += num(s.total);
    });
    (b.auditLog || []).forEach((e) => {
      if (!inRange(e.timestamp, range)) return;
      get(b, e.actor || "—").actions++;
    });
  });
  return [...map.values()].sort((a, b) => b.salesCount - a.salesCount || b.actions - a.actions);
}

/** Saf: işlem geçmişi akışı (en yeni önce). */
export function activityFeed(branches, { range, actor = "", text = "", limit = 200 } = {}) {
  const a = actor.trim().toLowerCase();
  const q = text.trim().toLowerCase();
  const rows = [];
  branches.forEach((b) => {
    (b.auditLog || []).forEach((e) => {
      if (range && !inRange(e.timestamp, range)) return;
      if (a && !String(e.actor || "").toLowerCase().includes(a)) return;
      if (q && !(String(e.action || "") + " " + String(e.details || "")).toLowerCase().includes(q)) return;
      rows.push({ branch: b.branchName, branchUid: b.uid, timestamp: e.timestamp, actor: e.actor || "", action: e.action || "", details: e.details || "" });
    });
  });
  return rows.sort((x, y) => new Date(y.timestamp) - new Date(x.timestamp)).slice(0, limit);
}

function csvCell(v) {
  const s = String(v == null ? "" : v);
  return /[;"\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(headers, rows) {
  return "﻿" + [headers, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
}

/** Saf: akış CSV'si. */
export function feedCsv(rows, headers = ["Tarih", "Şube", "Kişi", "İşlem", "Ayrıntı"]) {
  return toCsv(headers, rows.map((r) => [r.timestamp, r.branch, r.actor, r.action, r.details]));
}

/** Saf: satış raporu CSV'si. */
export function salesCsv(rows, finance, headers = ["Şube", "Satış sayısı", "Ciro", "Ortalama sepet", "Kâr", "Gider", "Satın alma", "Para birimi"]) {
  const body = rows.map((r) => [r.name, r.count, r.total.toFixed(2), r.avgBasket.toFixed(2), finance ? r.profit.toFixed(2) : "", finance ? r.expenses.toFixed(2) : "", finance ? r.purchases.toFixed(2) : "", r.currency]);
  return toCsv(headers, body);
}

// ---------------- Ekran ----------------

const ui = { period: "7d", actor: "", text: "" };
let lastFeed = [];
let lastSales = [];

function el(id) {
  return document.getElementById(id);
}
function t(k) {
  return state.t(k);
}
function line(left, right, sub) {
  return `<div class="owner-line"><span>${left}${sub ? `<small> · ${sub}</small>` : ""}</span><b>${right}</b></div>`;
}
function empty(key) {
  return `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t(key))}</p>`;
}

function download(name, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function renderChainReports(allBranches) {
  if (!el("reportsSales")) return;
  const branches = filterBranches(allBranches || [], state.ownerBranchFilter);
  const now = Date.now();
  const range = periodRange(ui.period, now);
  const finance = Boolean(state.chainShowFinance);
  const sym = (n, cur) => escapeHtml(formatMoney(n, cur));

  // 1. Satış raporu
  const rep = chainSalesReport(branches, range);
  lastSales = rep.rows;
  el("reportsSalesTotal").textContent = `${t("reportsTotalSales")}: ${formatCashTotals(rep.totals.total)}` + (finance ? ` · ${t("reportsProfit")}: ${formatCashTotals(rep.totals.profit)}` : "");
  el("reportsSales").innerHTML = rep.rows.length
    ? rep.rows
        .map((r) => {
          const sub = [`${r.count} ${t("reportsSalesCount")}`, `${t("reportsAvgBasket")} ${formatMoney(r.avgBasket, r.currency)}`];
          if (finance) sub.push(`${t("reportsProfit")} ${formatMoney(r.profit, r.currency)}`, `${t("reportsExpenses")} ${formatMoney(r.expenses, r.currency)}`, `${t("reportsPurchases")} ${formatMoney(r.purchases, r.currency)}`);
          const top = r.topProducts.length ? `<small style="display:block;color:var(--text-muted);">${escapeHtml(t("reportsTopProducts"))}: ${r.topProducts.map((p) => escapeHtml(p.name) + " (" + p.qty + ")").join(", ")}</small>` : "";
          return line(escapeHtml(r.name), sym(r.total, r.currency), escapeHtml(sub.join(" · "))) + top;
        })
        .join("")
    : empty("reportsNoSales");
  el("reportsFinanceHint").style.display = finance ? "none" : "block";

  // 2. Stok raporu
  const sums = branches.map((b) => summarizeBranch(b, state.currency, now));
  el("reportsStock").innerHTML = sums.length
    ? sums
        .map((s) => {
          const sub = [`${s.productCount} ${t("reportsProductsWord")}`, `${t("reportsLow")} ${s.lowCount}`, `${t("reportsOut")} ${s.outCount}`];
          if (finance) sub.push(`${t("reportsStockValue")} ${formatMoney(s.stockCost, s.currency)}`);
          return line(escapeHtml(s.name), `${s.totalQty}`, escapeHtml(sub.join(" · ")));
        })
        .join("")
    : empty("reportsNoSales");

  // 3. Personel etkinliği
  const staff = staffActivity(branches, range).slice(0, 30);
  el("reportsStaff").innerHTML = staff.length
    ? staff
        .map((x) => line(escapeHtml(x.staff), `${x.salesCount} ${escapeHtml(t("reportsSalesCount"))}`, `${escapeHtml(x.branch)} · ${escapeHtml(formatMoney(x.total, x.currency))} · ${x.actions} ${escapeHtml(t("reportsActions"))}`))
        .join("")
    : empty("reportsNoActivity");

  // 4. İşlem geçmişi akışı
  lastFeed = activityFeed(branches, { range, actor: ui.actor, text: ui.text });
  el("reportsFeed").innerHTML = lastFeed.length
    ? lastFeed
        .slice(0, 80)
        .map((e) => {
          const when = new Date(e.timestamp).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
          return line(escapeHtml(e.action), `<small>${escapeHtml(when)}</small>`, `${escapeHtml(e.branch)} · ${escapeHtml(e.actor)}${e.details ? " · " + escapeHtml(e.details) : ""}`);
        })
        .join("")
    : empty("reportsNoActivity");
}

export function initChainReports() {
  if (!el("reportsPeriod")) return;
  const rerender = () => renderChainReports(state.loadedBranches || []);
  el("reportsPeriod").addEventListener("change", () => {
    ui.period = el("reportsPeriod").value;
    rerender();
  });
  el("reportsActor").addEventListener("input", () => {
    ui.actor = el("reportsActor").value;
    rerender();
  });
  el("reportsText").addEventListener("input", () => {
    ui.text = el("reportsText").value;
    rerender();
  });
  el("reportsCsvSales").addEventListener("click", () => {
    if (!lastSales.length) return showToast(t("reportsNoSales"), "info");
    const h = [t("reportsColBranch"), t("reportsSalesCount"), t("reportsTotalSales"), t("reportsAvgBasket"), t("reportsProfit"), t("reportsExpenses"), t("reportsPurchases"), t("ordersColCurrency")];
    download(`satis-raporu-${new Date().toISOString().slice(0, 10)}.csv`, salesCsv(lastSales, Boolean(state.chainShowFinance), h));
  });
  el("reportsCsvFeed").addEventListener("click", () => {
    if (!lastFeed.length) return showToast(t("reportsNoActivity"), "info");
    const h = [t("reportsColDate"), t("reportsColBranch"), t("reportsColActor"), t("reportsColAction"), t("reportsColDetails")];
    download(`islem-gecmisi-${new Date().toISOString().slice(0, 10)}.csv`, feedCsv(lastFeed, h));
  });
}
