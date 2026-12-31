/**
 * Kasa açılış bakiyesi.
 *
 * Gün başında çekmecede ne kadar nakit olduğu (işletme birimi + dolar ayrı) kaydedilir.
 * Gün sonu sayımında "olması gereken" nakit = açılış + bugünkü nakit satışlar.
 * Böylece sayım farkı gerçek kasayı yansıtır. Dolar, kayıt anındaki kurla işletme
 * birimine çevrilerek toplanır (kur kayda yazılır).
 */

import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { formatMoney, genId, showToast } from './02-utils.js';
import { getActorName, logAudit } from './03-staff-roles.js';
import { currentShiftId } from './63-shifts.js';
import { isBlindCash } from './47-staff-permissions.js';
import { latestRate, sanitizeRate } from './27-currency.js';

/** Yerel takvime göre "YYYY-MM-DD". */
export function dayKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function num(v) {
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Saf: o günün açılış kaydı (yoksa null). */
export function getOpeningFor(sessions, key) {
  return (sessions || []).find((s) => s.date === key && s.kind !== "move" && s.kind !== "shift") || null;
}

/** Saf: açılışın işletme birimindeki toplam değeri (dolar kayıttaki kurla çevrilir). */
export function openingValueLocal(session) {
  if (!session) return 0;
  const usd = num(session.usd);
  const rate = sanitizeRate(session.rate);
  return Math.round((num(session.local) + (usd && rate ? usd * rate : 0)) * 100) / 100;
}

/**
 * Saf: o gün için açılışı ekler ya da günceller (yeni dizi döner).
 * Hata: usd > 0 ama kur yoksa → { error: "rate" }
 */
export function upsertOpening(sessions, { key, local, usd, rate, by, now, id }) {
  const l = num(local);
  const u = num(usd);
  const r = sanitizeRate(rate);
  if (u > 0 && !r) return { error: "rate" };
  const entry = { id: id || genId(), date: key, local: l, usd: u, rate: u > 0 ? r : 0, by: by || "", updatedAt: now || new Date().toISOString() };
  const rest = (sessions || []).filter((s) => !(s.date === key && s.kind !== "move" && s.kind !== "shift"));
  return { sessions: [...rest, entry].slice(-800), entry };
}

export function saveCashOpening() {
  if (isBlindCash(state.currentStaff) && getOpeningFor(state.cashSessions, dayKey())) return;
  const localEl = document.getElementById("cashOpeningLocal");
  const usdEl = document.getElementById("cashOpeningUsd");
  const usdValue = state.currency !== "USD" && usdEl ? usdEl.value : "";
  const res = upsertOpening(state.cashSessions, {
    key: dayKey(),
    local: localEl.value,
    usd: usdValue,
    rate: latestRate(state.exchangeRates, state.currency),
    by: getActorName()
  });
  if (res.error) {
    showToast(state.t("cashRateRequired"), "error");
    return;
  }
  state.cashSessions = res.sessions;
  logAudit("Kasa açılış bakiyesi girildi", `${formatMoney(res.entry.local, state.currency)}${res.entry.usd ? " + " + formatMoney(res.entry.usd, "USD") : ""}`);
  save();
  localEl.value = "";
  if (usdEl) usdEl.value = "";
  showToast(state.t("cashOpeningSaved"), "success");
  renderCashOpening();
  document.dispatchEvent(new CustomEvent("cash-opening-changed"));
}

export function setBlindNote(id, beforeId, text) {
  let n = document.getElementById(id);
  if (!text) { if (n) n.style.display = "none"; return; }
  const anchor = document.getElementById(beforeId);
  if (!n && anchor) {
    n = document.createElement("p");
    n.id = id;
    n.className = "card-subtitle";
    n.style.fontWeight = "700";
    anchor.parentElement.insertBefore(n, anchor);
  }
  if (n) { n.textContent = text; n.style.display = ""; }
}

export function renderCashOpening() {
  renderCashMoves();
  const cur = document.getElementById("cashOpeningCurrent");
  if (!cur) return;
  const usdEl = document.getElementById("cashOpeningUsd");
  if (usdEl) usdEl.style.display = state.currency === "USD" ? "none" : "";
  const s = getOpeningFor(state.cashSessions, dayKey());
  const blind = isBlindCash(state.currentStaff);
  // Kör kasa: tutar hiç gösterilmez; girildiyse alanlar kapanır (tek sefer)
  if (cur.parentElement) cur.parentElement.style.display = blind ? "none" : "";
  ["cashOpeningUsd", "cashOpeningLocal", "saveCashOpeningBtn"].forEach((id) => {
    const e = document.getElementById(id);
    if (e) e.style.display = blind && s ? "none" : id === "cashOpeningUsd" && state.currency === "USD" ? "none" : "";
  });
  setBlindNote("blindOpeningNote", "cashOpeningLocal", blind && s ? "✔ " + state.t("cashOpeningSaved") : "");
  if (blind) return;
  if (!s) {
    cur.textContent = state.t("cashOpeningNone");
    return;
  }
  cur.textContent = [s.local ? formatMoney(s.local, state.currency) : "", s.usd ? formatMoney(s.usd, "USD") : ""].filter(Boolean).join(" + ") || formatMoney(0, state.currency);
}


// ---------------------------------------------------------------------------
// Kasa hareketleri (vardiya içi nakit giriş/çıkış)
// Kasadan market alışverişi, tedarikçi ödemesi, para ekleme gibi satış olmayan
// nakit hareketleri kaydedilir; gün sonu "olması gereken nakit" buna göre hesaplanır.
// ---------------------------------------------------------------------------

/** Saf: bir günün kasa hareketleri. */
export function cashMovesFor(sessions, key) {
  return (sessions || []).filter((s) => s.kind === "move" && s.date === key);
}

/** Saf: net nakit hareketi (giriş − çıkış), 2 ondalık. */
export function netCashMoves(moves) {
  const total = (moves || []).reduce((sum, m) => sum + (m.dir === "in" ? 1 : -1) * (Number(m.amount) || 0), 0);
  return Math.round(total * 100) / 100;
}

/**
 * Saf: hareket ekler. Hata: tutar geçersiz → { error: "amount" }, sebep boş → { error: "reason" }.
 * Çıkış için sebep zorunludur (hırsızlık/kayıp takibi).
 */
export function addCashMove(sessions, { key, dir, amount, reason, by, now, id, shiftId }) {
  const a = num(amount);
  if (!a) return { error: "amount" };
  const why = String(reason || "").trim().slice(0, 120);
  if (dir === "out" && !why) return { error: "reason" };
  const entry = { id: id || genId(), kind: "move", date: key, dir: dir === "in" ? "in" : "out", amount: a, reason: why, by: by || "", at: now || new Date().toISOString(), ...(shiftId ? { shiftId } : {}) };
  return { sessions: [...(sessions || []), entry].slice(-800), entry };
}

const MOVE_TEXT = {
  tr: { in: "Giriş", out: "Çıkış", none: "Bugün kasa hareketi yok", amount: "Geçerli bir tutar gir", reason: "Çıkış için sebep yaz" },
  en: { in: "In", out: "Out", none: "No cash movements today", amount: "Enter a valid amount", reason: "Enter a reason for cash out" },
  ar: { in: "إيداع", out: "سحب", none: "لا توجد حركات نقدية اليوم", amount: "أدخل مبلغاً صحيحاً", reason: "اكتب سبب السحب" }
};

function moveText() {
  return MOVE_TEXT[document.documentElement.lang || "tr"] || MOVE_TEXT.tr;
}

export function saveCashMove() {
  const dirEl = document.getElementById("cashMoveDir");
  const amountEl = document.getElementById("cashMoveAmount");
  const reasonEl = document.getElementById("cashMoveReason");
  if (!dirEl || !amountEl) return;
  const res = addCashMove(state.cashSessions, { key: dayKey(), dir: dirEl.value, amount: amountEl.value, reason: reasonEl ? reasonEl.value : "", by: getActorName(), shiftId: currentShiftId() });
  if (res.error) {
    showToast(moveText()[res.error], "error");
    return;
  }
  state.cashSessions = res.sessions;
  logAudit(res.entry.dir === "in" ? "Kasaya nakit girişi" : "Kasadan nakit çıkışı", `${formatMoney(res.entry.amount, state.currency)}${res.entry.reason ? " — " + res.entry.reason : ""}`);
  save();
  amountEl.value = "";
  if (reasonEl) reasonEl.value = "";
  document.dispatchEvent(new CustomEvent("cash-opening-changed"));
}

export function renderCashMoves() {
  const el = document.getElementById("cashMoveList");
  if (!el) return;
  const T = moveText();
  const moves = cashMovesFor(state.cashSessions, dayKey());
  if (!moves.length) {
    el.textContent = T.none;
    return;
  }
  el.innerHTML = "";
  moves
    .slice()
    .reverse()
    .forEach((m) => {
      const row = document.createElement("div");
      row.className = "card-subtitle";
      row.style.margin = "2px 0";
      const time = new Date(m.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      row.textContent = `${time} · ${m.dir === "in" ? "+" : "−"}${formatMoney(m.amount, state.currency)} · ${T[m.dir]}${m.reason ? " · " + m.reason : ""}${m.by ? " (" + m.by + ")" : ""}`;
      el.appendChild(row);
    });
}
