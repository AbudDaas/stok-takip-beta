// SKT yardımcıları (saf) + Özet ekranındaki uyarı satırı.
import { state } from './00-state.js';

function dayStart(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

// "YYYY-MM-DD" -> bugünden kaç gün sonra (negatif = geçti). Geçersizse null.
export function daysLeft(dateStr, now = new Date()) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return null;
  const [y, m, d] = String(dateStr).split("-").map(Number);
  const target = new Date(y, m - 1, d);
  if (Number.isNaN(target.getTime()) || target.getMonth() !== m - 1) return null;
  return Math.round((target - dayStart(now)) / 86400000);
}

// Stokta olan ürünlerden SKT'si geçmiş ve yaklaşanlar
export function expirySummary(products, now = new Date(), soonDays = 7) {
  const expired = [];
  const soon = [];
  for (const p of products || []) {
    if (!p || !p.expiryDate || !(Number(p.qty) > 0 || Number(p.warehouseQty) > 0)) continue;
    const dl = daysLeft(p.expiryDate, now);
    if (dl === null) continue;
    if (dl < 0) expired.push(p);
    else if (dl <= soonDays) soon.push(p);
  }
  return { expired, soon };
}

// Excel/CSV hücresi -> "YYYY-MM-DD" ya da null. Kabul: 2026-12-31, 31.12.2026, 31/12/2026, Excel seri sayısı
export function parseDateCell(v) {
  if (v === null || v === undefined || v === "") return null;
  const pad = (n) => String(n).padStart(2, "0");
  const valid = (y, m, d) => {
    const t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d && y >= 2000 && y <= 2100;
  };
  if (typeof v === "number") {
    if (v < 20000 || v > 80000) return null;
    const t = new Date(Math.round((v - 25569) * 86400000));
    const y = t.getUTCFullYear(), m = t.getUTCMonth() + 1, d = t.getUTCDate();
    return valid(y, m, d) ? `${y}-${pad(m)}-${pad(d)}` : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m && valid(+m[1], +m[2], +m[3])) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (m && valid(+m[3], +m[2], +m[1])) return `${m[3]}-${pad(+m[2])}-${pad(+m[1])}`;
  return null;
}

export function renderExpiryAlert() {
  const el = document.getElementById("expiryAlert");
  if (!el) return;
  if (state.staffAccess && state.staffAccess.role === "cashier") { el.style.display = "none"; return; }
  const { expired, soon } = expirySummary(state.products);
  if (!expired.length && !soon.length) { el.style.display = "none"; return; }
  const parts = [];
  if (expired.length) parts.push(state.t("expiryAlertExpired").replace("{n}", expired.length));
  if (soon.length) parts.push(state.t("expiryAlertSoon").replace("{n}", soon.length));
  el.style.display = "block";
  el.className = "card expiry-alert" + (expired.length ? " expiry-alert-bad" : "");
  el.innerHTML = `<button type="button" class="setup-step" id="expiryAlertBtn">⏳ ${parts.join(" · ")}</button>`;
  document.getElementById("expiryAlertBtn").addEventListener("click", () => {
    const nav = document.querySelector('.nav-btn[data-tab="tab-ai"]');
    if (nav) nav.click();
  });
}
