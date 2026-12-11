/**
 * "Özet" ana ekranı: bugünkü kasa, akıllı asistan önerisi, alacak/borç ve son hareketler.
 * Ayrıca iş koluna (bakkal, market, kasap...) ve role (admin, patron, müdür, kasiyer...) göre
 * görünümü seçer: <body data-biz="..." data-role="..."> → css/theme.css bunlara bakar.
 *
 * DÜRÜST NOT: "Akıllı asistan" kutusu kural tabanlıdır (biten/azalan stok, veresiye); yapay zekâ
 * modeli çağırmaz. Yapay zekâ sohbeti "AI Asistan" sekmesindedir.
 */

import { state } from './00-state.js';
import { escapeHtml, formatTL, getStatus } from './02-utils.js';
import { getCustomerDebt } from './06-veresiye.js';
import { isInPeriod } from './08-sales-returns.js';
import { getSupplierBalance } from './09-suppliers.js';
import { cashByCurrency, formatCashTotals } from './29-mixed-payment.js';
import { blockedFor } from './47-staff-permissions.js';

export const BUSINESS_KINDS = ["bakkal", "market", "eczane", "kirtasiye", "kasap", "manav", "firin", "diger"];

/** Saf: iş kolu anahtarı geçerli değilse "bakkal". */
export function bizKey(category) {
  return BUSINESS_KINDS.includes(category) ? category : "bakkal";
}

/** Saf: giriş türünden görünüm rolü. */
export function roleKey({ isAdmin, isPatronShell, staff }) {
  if (isAdmin) return "admin";
  if (isPatronShell) return "patron";
  if (staff) return staff.role === "manager" ? "manager" : "cashier";
  return "owner";
}

/**
 * Saf: Özet ekranının verisi.
 * snap: { sales, payments, products, customers, suppliers, currency, now }
 * fns : { debtOf(customerId), balanceOf(supplierId), statusOf(product), isToday(iso) }
 */
export function buildHome(snap, fns) {
  const sales = snap.sales || [];
  const todaySales = sales.filter((s) => fns.isToday(s.timestamp));
  const cash = cashByCurrency(sales, snap.currency, (s) => fns.isToday(s.timestamp));

  let receivable = 0;
  let receivableCount = 0;
  (snap.customers || []).forEach((c) => {
    const d = fns.debtOf(c.id);
    if (d > 0) {
      receivable += d;
      receivableCount += 1;
    }
  });
  let payable = 0;
  let payableCount = 0;
  (snap.suppliers || []).forEach((s) => {
    const b = fns.balanceOf(s.id);
    if (b > 0) {
      payable += b;
      payableCount += 1;
    }
  });

  let out = 0;
  let low = 0;
  (snap.products || []).forEach((p) => {
    const st = fns.statusOf(p);
    if (st === "tukendi") out += 1;
    else if (st === "kritik") low += 1;
  });
  let tip = { kind: "ok", n: 0 };
  if (out > 0) tip = { kind: "out", n: out };
  else if (low > 0) tip = { kind: "low", n: low };
  else if (receivableCount > 0) tip = { kind: "debt", n: receivableCount };

  const recent = [
    ...sales.map((s) => ({
      type: "sale",
      timestamp: s.timestamp,
      amount: Number(s.total) || 0,
      title: s.customerName || s.paymentType || "",
      itemCount: Array.isArray(s.items) ? s.items.length : 0,
      credit: s.paymentType === "veresiye"
    })),
    ...(snap.payments || []).map((p) => ({
      type: "collection",
      timestamp: p.timestamp,
      amount: Number(p.amount) || 0,
      title: p.customerName || "",
      itemCount: 0,
      credit: false
    }))
  ]
    .filter((m) => m.timestamp)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 5);

  return { cash, todayCount: todaySales.length, outCount: out, lowCount: low, receivable, receivableCount, payable, payableCount, tip, recent };
}

function el(id) {
  return document.getElementById(id);
}
function t(k) {
  return state.t(k);
}
function fill(key, n) {
  return t(key).replace("{n}", String(n));
}

function timeLabel(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) + (isInPeriod(iso, "today") ? "" : " · " + d.toLocaleDateString());
}

export function applyViewKinds() {
  const staff = state.currentStaff || state.staffAccess || null;
  document.body.dataset.biz = bizKey(state.businessCategory);
  document.body.dataset.role = roleKey({
    isAdmin: Boolean(state.currentUser && state.currentUser.uid === state.ADMIN_UID),
    isPatronShell: document.body.classList.contains("owner-mode"),
    staff
  });
}

export function renderHome() {
  applyViewKinds();
  const root = el("homeRoot");
  if (!root) return;
  const staff = state.currentStaff || state.staffAccess || null;
  const hideTotals = blockedFor(staff).hideTotals;

  const h = buildHome(
    { sales: state.sales, payments: state.payments, products: state.products, customers: state.customers, suppliers: state.suppliers, currency: state.currency },
    {
      debtOf: getCustomerDebt,
      balanceOf: getSupplierBalance,
      statusOf: getStatus,
      isToday: (iso) => isInPeriod(iso, "today")
    }
  );

  const tipText = h.tip.kind === "out" ? fill("homeTipOut", h.tip.n) : h.tip.kind === "low" ? fill("homeTipLow", h.tip.n) : h.tip.kind === "debt" ? fill("homeTipDebt", h.tip.n) : t("homeTipOk");
  const tipGo = h.tip.kind === "out" || h.tip.kind === "low" ? ["tab-orders", t("homeTipActionOrders")] : h.tip.kind === "debt" ? ["tab-veresiye", t("homeTipActionDebt")] : ["tab-ai", t("homeTipActionAi")];

  const money = (v) => (hideTotals ? "•••" : formatTL(v));
  const name = state.businessName ? escapeHtml(state.businessName) : t("homeTitle");

  const recent = h.recent.length
    ? h.recent
        .map((m) => {
          const label = m.type === "sale" ? t("homeSale") : t("homeCollection");
          const sub = m.type === "sale" ? `${m.itemCount} ${t("homeItems")} · ${timeLabel(m.timestamp)}` : timeLabel(m.timestamp);
          const cls = m.type === "collection" ? "in" : m.credit ? "wait" : "in";
          const sign = hideTotals ? "" : "+";
          return `<li class="home-move"><span class="home-dot ${cls}" aria-hidden="true"></span>
            <span class="home-move-main"><strong>${escapeHtml(label)}${m.title ? " · " + escapeHtml(m.title) : ""}</strong><small>${escapeHtml(sub)}</small></span>
            <span class="home-move-amt ${cls}">${hideTotals ? "•••" : sign + escapeHtml(formatTL(m.amount))}</span></li>`;
        })
        .join("")
    : `<li class="home-move-empty">${escapeHtml(t("homeRecentEmpty"))}</li>`;

  const critical = h.outCount + h.lowCount;
  const cashText = hideTotals ? "•••" : escapeHtml(Object.values(h.cash).some((v) => v !== 0) ? formatCashTotals(h.cash) : formatTL(0));
  const quick = QUICK_ACTIONS.filter(([tab]) => isTabAllowed(tab))
    .map(([tab, icon, key]) => `<button type="button" class="home-q home-go" data-tab="${tab}"><i class="fa-solid ${icon}" aria-hidden="true"></i><span>${escapeHtml(t(key))}</span></button>`)
    .join("");

  root.innerHTML = `
    <header class="home-head">
      <div><p class="home-hello">${escapeHtml(t("homeGreeting"))}</p><h2 class="home-title">${name}</h2></div>
    </header>
    <div class="home-top">
      <section class="home-card" aria-label="${escapeHtml(t("homeCashToday"))}">
        <span class="home-card-label">${escapeHtml(t("homeCashToday"))}</span>
        <span class="home-card-value">${cashText}</span>
        <span class="home-chip ok">${escapeHtml(fill("homeSalesCount", h.todayCount))}</span>
      </section>
      <button type="button" class="home-card home-go ${critical ? "alert" : "calm"}" data-tab="tab-orders">
        <span class="home-card-label">${escapeHtml(t("homeCritical"))}</span>
        <span class="home-card-value">${critical ? escapeHtml(fill("homeCriticalCount", critical)) : "0"}</span>
        <span class="home-chip ${critical ? "" : "ok"}">${escapeHtml(t(critical ? "homeOrderNeeded" : "homeStockOk"))}</span>
      </button>
    </div>
    <section class="home-assistant" aria-label="${escapeHtml(t("homeAssistant"))}">
      <p class="home-assistant-label"><i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> ${escapeHtml(t("homeAssistant"))}</p>
      <p class="home-assistant-text">${escapeHtml(tipText)}</p>
      <div class="home-actions">
        <button type="button" class="btn btn-primary btn-sm home-go" data-tab="${tipGo[0]}">${escapeHtml(tipGo[1])}</button>
        <button type="button" class="btn btn-sm btn-outline-soft home-go" data-tab="tab-ai">${escapeHtml(t("homeTipActionAi"))}</button>
      </div>
    </section>
    <div class="home-pair">
      <button type="button" class="home-tile in home-go" data-tab="tab-veresiye">
        <span class="home-tile-label">${escapeHtml(t("homeReceivables"))}</span>
        <span class="home-tile-value">${escapeHtml(money(h.receivable))}</span>
        <small>${escapeHtml(fill("homeCustomersWaiting", h.receivableCount))}</small>
      </button>
      <button type="button" class="home-tile out home-go" data-tab="tab-suppliers">
        <span class="home-tile-label">${escapeHtml(t("homePayables"))}</span>
        <span class="home-tile-value">${escapeHtml(money(h.payable))}</span>
        <small>${escapeHtml(fill("homeSuppliersOwed", h.payableCount))}</small>
      </button>
    </div>
    ${quick ? `<h3 class="home-section">${escapeHtml(t("homeQuick"))}</h3><div class="home-quick">${quick}</div>` : ""}
    <h3 class="home-section">${escapeHtml(t("homeRecent"))}</h3>
    <ul class="home-moves">${recent}</ul>`;
}

/** Rol yüzünden gizlenen sekme düğmeleri satır içi display:none taşır (CSS'le gizlenenler sayılmaz). */
function isTabAllowed(tab) {
  const btn = document.querySelector(`.nav-btn[data-tab="${tab}"]`);
  return Boolean(btn) && btn.style.display !== "none";
}

const QUICK_ACTIONS = [
  ["tab-kasa", "fa-money-bill-register", "navKasa"],
  ["tab-scan", "fa-qrcode", "navScan"],
  ["tab-products", "fa-list", "navProducts"],
  ["tab-orders", "fa-triangle-exclamation", "navOrders"],
  ["tab-veresiye", "fa-book", "navVeresiye"],
  ["tab-suppliers", "fa-truck", "navSuppliers"],
  ["tab-expenses", "fa-file-invoice-dollar", "navExpenses"],
  ["tab-pricechanges", "fa-arrow-right-arrow-left", "navPriceChanges"]
];

const PRIMARY_TABS = ["tab-home", "tab-products", "tab-kasa", "tab-veresiye"];

/** "Diğer" çekmecesi: telefonda alt menüde yer almayan sekmeleri listeler. */
function initMoreSheet() {
  const nav = document.querySelector(".bottom-nav");
  const moreBtn = el("moreNavBtn");
  const sheet = el("moreSheet");
  if (!nav || !moreBtn || !sheet) return;
  const grid = el("moreGrid");
  const close = () => sheet.classList.remove("open");
  const open = () => {
    const items = [...nav.querySelectorAll(".nav-btn[data-tab]")].filter((b) => !PRIMARY_TABS.includes(b.dataset.tab) && b.style.display !== "none");
    grid.innerHTML = "";
    items.forEach((b) => {
      const it = document.createElement("button");
      it.type = "button";
      it.className = "more-item" + (b.classList.contains("active") ? " active" : "");
      const icon = b.querySelector("i");
      if (icon) it.appendChild(icon.cloneNode(true));
      const label = document.createElement("span");
      label.textContent = (b.querySelector("span") || b).textContent.trim();
      it.appendChild(label);
      const badge = b.querySelector(".nav-badge");
      if (badge && badge.style.display !== "none" && badge.textContent.trim()) it.appendChild(badge.cloneNode(true));
      it.addEventListener("click", () => {
        close();
        b.click();
      });
      grid.appendChild(it);
    });
    sheet.classList.add("open");
  };
  moreBtn.addEventListener("click", open);
  sheet.querySelector(".more-backdrop").addEventListener("click", close);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
  });
  const sync = () => {
    const onOther = [...nav.querySelectorAll(".nav-btn.active[data-tab]")].some((b) => !PRIMARY_TABS.includes(b.dataset.tab));
    moreBtn.classList.toggle("active", onOther);
  };
  new MutationObserver(sync).observe(nav, { attributes: true, attributeFilter: ["class"], subtree: true });
  sync();
}

export function initHome() {
  const root = el("homeRoot");
  if (!root) return;
  const go = (tab) => {
    const btn = document.querySelector(`.nav-btn[data-tab="${tab}"]`);
    // Gizli (yetkisiz) sekmeye Özet ekranından geçilemez.
    if (btn && btn.style.display !== "none") btn.click();
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest(".home-go");
    if (b) go(b.dataset.tab);
  });
  const fab = el("aiFab");
  if (fab) fab.addEventListener("click", () => go("tab-ai"));
  initMoreSheet();
}
