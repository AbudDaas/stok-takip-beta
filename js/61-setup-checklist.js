// Yeni işletme için "başlangıç kontrol listesi" (Özet ekranının üstünde, bitince kaybolur).
import { state } from './00-state.js';

export const HIDE_KEY = "bakkal_kurulum_gizli";
export const BACKUP_KEY = "bakkal_yedek_alindi";

// Saf: hangi adım bitti
export function setupSteps(s) {
  return [
    { id: "products", tab: "tab-products", done: (s.products || []).length >= 3 },
    { id: "identity", tab: "tab-settings", done: String(s.businessName || "").trim().length > 0 },
    { id: "sale", tab: "tab-kasa", done: (s.sales || []).length > 0 },
    { id: "backup", tab: "tab-settings", done: !!s.backedUp }
  ];
}

export function setupProgress(steps) {
  const done = steps.filter((x) => x.done).length;
  return { done, total: steps.length, complete: done === steps.length };
}

function safeGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}

export function markBackupDone() {
  try { localStorage.setItem(BACKUP_KEY, "1"); } catch { /* özel pencere */ }
}

export function renderSetupChecklist() {
  const el = document.getElementById("setupChecklist");
  if (!el) return;
  // yalnız işletme sahibi görür; çalışan ve şube görünümünde gösterme
  if (state.staffAccess || state.viewingBranchUid || !state.currentUser || safeGet(HIDE_KEY) === "1") {
    el.style.display = "none";
    return;
  }
  const steps = setupSteps({ products: state.products, businessName: state.businessName, sales: state.sales, backedUp: safeGet(BACKUP_KEY) === "1" });
  const prog = setupProgress(steps);
  if (prog.complete) {
    el.style.display = "none";
    return;
  }
  el.style.display = "block";
  el.innerHTML = `
    <p class="card-title">${state.t("setupTitle")} (${prog.done}/${prog.total})</p>
    ${steps.map((st) => `
      <button type="button" class="setup-step${st.done ? " done" : ""}" data-tab="${st.tab}" ${st.done ? "disabled" : ""}>
        <span aria-hidden="true">${st.done ? "✅" : "⬜"}</span> ${state.t("setupStep_" + st.id)}
      </button>`).join("")}
    <button type="button" class="setup-hide" id="setupHideBtn">${state.t("setupHide")}</button>`;
  el.querySelectorAll(".setup-step:not(.done)").forEach((b) => {
    b.addEventListener("click", () => {
      const nav = document.querySelector(`.nav-btn[data-tab="${b.dataset.tab}"]`);
      if (nav) nav.click();
    });
  });
  const hide = document.getElementById("setupHideBtn");
  if (hide) hide.addEventListener("click", () => {
    try { localStorage.setItem(HIDE_KEY, "1"); } catch { /* özel pencere */ }
    el.style.display = "none";
  });
}
