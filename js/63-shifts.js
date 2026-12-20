// Kasiyer bazlı vardiya: aç (açılış nakdi) → kapat (sayılan nakit) → fark.
// Kayıtlar state.cashSessions içinde { kind:"shift", ... } olarak durur (yeni Firestore alanı yok).
// Beklenen nakit = açılış + vardiya penceresindeki O KASİYERİN nakit satışları + penceredeki net kasa hareketi.
// Not: gün sonu Z raporu gibi, iadeler beklenen nakitten düşülmez.
import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, formatMoney, genId, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { currentStaffInfo, OWNER_ID } from './33-staff-sales-report.js';

const r2 = (n) => Math.round(n * 100) / 100;

function amount(v) {
  if (v === "" || v === null || v === undefined) return Number.NaN;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? r2(n) : Number.NaN;
}

export function isShift(s) {
  return !!s && s.kind === "shift";
}

export function openShiftFor(sessions, staffId) {
  return (sessions || []).find((s) => isShift(s) && s.staffId === staffId && !s.closedAt) || null;
}

export function openShifts(sessions) {
  return (sessions || []).filter((s) => isShift(s) && !s.closedAt);
}

// Hata: { error: "amount" } geçersiz tutar, { error: "open" } zaten açık vardiya var
export function openShift(sessions, { staffId, staffName, openingCash, now, id }) {
  const a = amount(openingCash);
  if (Number.isNaN(a)) return { error: "amount" };
  if (openShiftFor(sessions, staffId)) return { error: "open" };
  const entry = { id: id || genId(), kind: "shift", staffId, staffName: staffName || "", openingCash: a, openedAt: now || new Date().toISOString() };
  return { sessions: [...(sessions || []), entry].slice(-800), entry };
}

// Pencere [from, to] içindeki nakit satış toplamı (yalnız o kasiyer)
export function shiftCashSales(shift, sales, to) {
  const from = new Date(shift.openedAt).getTime();
  const end = new Date(to || shift.closedAt || Date.now()).getTime();
  let sum = 0;
  for (const s of sales || []) {
    if (s.staffId !== shift.staffId || s.paymentType !== "nakit") continue;
    const t = new Date(s.timestamp).getTime();
    if (t >= from && t <= end) sum += Number(s.total) || 0;
  }
  return r2(sum);
}

export function shiftMoves(shift, sessions, to) {
  const from = new Date(shift.openedAt).getTime();
  const end = new Date(to || shift.closedAt || Date.now()).getTime();
  let sum = 0;
  for (const m of sessions || []) {
    if (!m || m.kind !== "move") continue;
    const t = new Date(m.at).getTime();
    if (t >= from && t <= end) sum += (m.dir === "in" ? 1 : -1) * (Number(m.amount) || 0);
  }
  return r2(sum);
}

export function shiftExpected(shift, sales, sessions, to) {
  return r2((Number(shift.openingCash) || 0) + shiftCashSales(shift, sales, to) + shiftMoves(shift, sessions, to));
}

export function closeShift(sessions, id, { counted, sales, now }) {
  const c = amount(counted);
  if (Number.isNaN(c)) return { error: "amount" };
  const shift = (sessions || []).find((s) => isShift(s) && s.id === id && !s.closedAt);
  if (!shift) return { error: "missing" };
  const closedAt = now || new Date().toISOString();
  const expected = shiftExpected(shift, sales, sessions, closedAt);
  const closed = { ...shift, closedAt, counted: c, expected, difference: r2(c - expected) };
  return { sessions: sessions.map((s) => (s === shift ? closed : s)), entry: closed };
}

export function closedShifts(sessions, limit = 10) {
  return (sessions || []).filter((s) => isShift(s) && s.closedAt).sort((a, b) => new Date(b.closedAt) - new Date(a.closedAt)).slice(0, limit);
}

const TXT = {
  tr: { title: "👤 Kasiyer vardiyası", none: "Açık vardiya yok", open: "Vardiyayı aç", close: "Kapat", opening: "Açılış nakdi", counted: "Sayılan nakit", amount: "Geçerli bir tutar gir", already: "Bu kasiyerin zaten açık vardiyası var", expected: "Beklenen", diff: "Fark", opened: "Vardiya açıldı", closed: "Vardiya kapatıldı", history: "Son vardiyalar", since: "açılış" },
  en: { title: "👤 Cashier shift", none: "No open shift", open: "Open shift", close: "Close", opening: "Opening cash", counted: "Counted cash", amount: "Enter a valid amount", already: "This cashier already has an open shift", expected: "Expected", diff: "Difference", opened: "Shift opened", closed: "Shift closed", history: "Recent shifts", since: "opened" },
  ar: { title: "👤 وردية الكاشير", none: "لا توجد وردية مفتوحة", open: "فتح الوردية", close: "إغلاق", opening: "النقد الافتتاحي", counted: "النقد المعدود", amount: "أدخل مبلغاً صحيحاً", already: "لدى هذا الكاشير وردية مفتوحة", expected: "المتوقع", diff: "الفرق", opened: "تم فتح الوردية", closed: "تم إغلاق الوردية", history: "آخر الورديات", since: "فُتحت" }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;

function canClose(shift) {
  const me = currentStaffInfo();
  return me.staffId === OWNER_ID || me.staffId === shift.staffId;
}

function afterChange() {
  save();
  renderShifts();
}

export function renderShifts() {
  const el = document.getElementById("shiftCard");
  if (!el) return;
  const t = T();
  const me = currentStaffInfo();
  const mine = openShiftFor(state.cashSessions, me.staffId);
  const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const money = (n) => formatMoney(n, state.currency);
  const open = openShifts(state.cashSessions);

  let html = `<p class="card-title">${t.title}</p>`;
  if (!open.length) html += `<p class="card-subtitle">${t.none}</p>`;
  open.forEach((s) => {
    const exp = shiftExpected(s, state.sales, state.cashSessions);
    html += `<div class="shift-open-row" data-id="${escapeHtml(s.id)}">
      <p class="card-subtitle" style="margin:4px 0;"><b>${escapeHtml(s.staffName)}</b> · ${t.since} ${time(s.openedAt)} · ${t.expected}: ${money(exp)}</p>
      ${canClose(s) ? `<div class="form-row two-col"><input type="text" inputmode="decimal" class="shift-counted" placeholder="${t.counted}" /><button type="button" class="btn shift-close-btn">${t.close}</button></div>` : ""}
    </div>`;
  });
  if (!mine) {
    html += `<div class="form-row two-col"><input type="text" inputmode="decimal" id="shiftOpeningInput" placeholder="${t.opening}" /><button type="button" class="btn btn-primary" id="shiftOpenBtn">${t.open}</button></div>`;
  }
  const hist = closedShifts(state.cashSessions);
  if (hist.length) {
    html += `<p class="card-subtitle" style="margin-top:10px;">${t.history}</p>`;
    hist.forEach((s) => {
      const d = s.difference;
      html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(s.staffName)} · ${time(s.openedAt)}–${time(s.closedAt)} · ${t.expected} ${money(s.expected)} · ${t.counted} ${money(s.counted)} · ${t.diff} ${d > 0 ? "+" : ""}${money(d)}</p>`;
    });
  }
  el.innerHTML = html;

  const openBtn = document.getElementById("shiftOpenBtn");
  if (openBtn) {
    openBtn.addEventListener("click", () => {
      const res = openShift(state.cashSessions, { staffId: me.staffId, staffName: me.staffName, openingCash: document.getElementById("shiftOpeningInput").value });
      if (res.error) return showToast(res.error === "open" ? t.already : t.amount, "error");
      state.cashSessions = res.sessions;
      logAudit("Vardiya açıldı", `${me.staffName} — ${money(res.entry.openingCash)}`);
      showToast(t.opened, "success");
      afterChange();
    });
  }
  el.querySelectorAll(".shift-close-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest(".shift-open-row");
      const res = closeShift(state.cashSessions, row.dataset.id, { counted: row.querySelector(".shift-counted").value, sales: state.sales });
      if (res.error) return showToast(t.amount, "error");
      state.cashSessions = res.sessions;
      logAudit("Vardiya kapatıldı", `${res.entry.staffName} — beklenen ${money(res.entry.expected)}, sayılan ${money(res.entry.counted)}, fark ${money(res.entry.difference)}`);
      showToast(t.closed, "success");
      afterChange();
    });
  });
}
