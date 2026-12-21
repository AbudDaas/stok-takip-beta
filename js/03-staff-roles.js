import { state } from './00-state.js';
import { persistAudit } from './54-audit-store.js';
import { locale, save } from './01-firebase-core.js';
import { escapeHtml, genId, showToast } from './02-utils.js';
import { reapplySimpleModeIfSet } from './18-settings-backup.js';
import { switchTab } from './20-navigation.js';
import { enterOwnerMode, leaveOwnerMode, OWNER_TABS } from './40-owner-console.js';
import { blockedFor } from './47-staff-permissions.js';
import { resolveRole, applyRoleToStaff, startTabFor } from './67-role-presets.js';
import { roleText, roleOptionsHtml, selectedRoleOf, fillRoleSelect, renderCustomRoles, applyPermissionUI } from './68-role-ui.js';
import { allowAdd } from './59-plans.js';
import { createLoginFlow, disableStaffLogin, syncAccess } from './49-staff-accounts.js';
import { clearPinFailures, hashPin, isHashedPin, lockRemainingMs, registerPinFailure, verifyPin } from './42-pin-security.js';

export function applyAccountTypeUI() {
    const isAdminUser = state.currentUser && state.currentUser.uid === state.ADMIN_UID;
    const isPatron = state.accountType === "patron";
    const operationalTabs = ["tab-products", "tab-kasa", "tab-scan", "tab-sales", "tab-veresiye", "tab-orders", "tab-pricechanges"];

    // Yönetici (sen) her zaman her şeyi görür.
    if (!(isPatron && !state.viewingBranchUid && !isAdminUser)) leaveOwnerMode();
    if (isAdminUser) {
      operationalTabs.forEach((tabId) => {
        const btn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
        if (btn) btn.style.display = "flex";
      });
      const branchesBtn = document.getElementById("branchesNavBtn");
      if (branchesBtn) branchesBtn.style.display = "flex";
      return;
    }

    // Bir şubeyi görüntülerken, o şubenin tam ekranını göster (kısıtlama uygulama).
    if (state.viewingBranchUid) {
      operationalTabs.forEach((tabId) => {
        const btn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
        if (btn) btn.style.display = "flex";
      });
      return;
    }

    // Patron hesabı: yönetim paneli (yan menü, üst çubuk, genel bakış).
    if (isPatron) {
      enterOwnerMode();
      const active = document.querySelector(".tab-panel.active");
      if (!active || !OWNER_TABS.includes(active.id)) switchTab("tab-owner-overview");
      return;
    }

    // Şube ya da tekil bakkal/market hesabı: normal sekmeler görünür, Şubelerim gizli.
    operationalTabs.forEach((tabId) => {
      const btn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
      if (btn) btn.style.display = "flex";
    });
    const branchesBtn = document.getElementById("branchesNavBtn");
    if (branchesBtn) branchesBtn.style.display = "none";
  }

export function getActorName() {
    return state.currentStaff ? `${state.currentStaff.name} (${roleText(state.currentStaff)})` : (state.currentUser && state.currentUser.email) || "?";
  }

export function logAudit(action, details) {
    const actorName = getActorName();
    state.auditLog.push({
      timestamp: new Date().toISOString(),
      actor: actorName,
      action,
      details: details || ""
    });
    if (state.auditLog.length > 300) {
      state.auditLog = state.auditLog.slice(state.auditLog.length - 300);
    }
    // Kalıcı, değiştirilemez kopya (isletmeler/{id}/denetim)
    persistAudit(action, details, actorName);
  }

export function renderAuditLog() {
    const listEl = document.getElementById("auditLogList");
    const emptyEl = document.getElementById("auditLogEmptyState");
    if (!listEl) return;

    const sorted = [...state.auditLog].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp)).slice(0, 100);
    if (!sorted.length) {
      listEl.innerHTML = "";
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";

    listEl.innerHTML = sorted
      .map((entry) => {
        const d = new Date(entry.timestamp);
        const dateStr = d.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        return `
          <div class="audit-log-row">
            <p class="audit-log-action">${escapeHtml(entry.action)}</p>
            <p class="audit-log-meta">${dateStr} · ${escapeHtml(entry.actor)}${entry.details ? " · " + escapeHtml(entry.details) : ""}</p>
          </div>`;
      })
      .join("");
  }

export async function saveOwnerPin() {
    const value = document.getElementById("ownerPinInput").value.trim();
    if (!/^\d{4,6}$/.test(value)) {
      showToast(state.t("ownerPinInvalid"), "error");
      return;
    }
    const hashed = await hashPin(value);
    state.ownerPin = hashed;
    const targetRef = state.originalDocRef || state.docRef;
    if (targetRef) {
      targetRef.set({ ownerPin: hashed }, { merge: true }).catch((e) => console.error("Sahip PIN'i kaydedilemedi", e));
    }
    document.getElementById("ownerPinInput").value = "";
    renderOwnerPinStatus();
    showToast(state.t("ownerPinSaved"), "success");
  }

export function renderOwnerPinStatus() {
    const statusEl = document.getElementById("ownerPinStatus");
    if (!statusEl) return;
    statusEl.textContent = state.ownerPin ? state.t("ownerPinIsSet") : state.t("ownerPinNotSet");
    statusEl.style.color = state.ownerPin ? "var(--green-text)" : "var(--red-text)";
  }

export function renderStaffList() {
    const listEl = document.getElementById("staffList");
    const emptyEl = document.getElementById("staffEmptyState");
    if (!listEl) return;
    fillRoleSelect();
    renderCustomRoles();

    if (!state.staffMembers.length) {
      listEl.innerHTML = "";
      emptyEl.style.display = "block";
      return;
    }
    emptyEl.style.display = "none";

    listEl.innerHTML = state.staffMembers
      .map((s, i) => {
        return `
          <div class="staff-row">
            <div>
              <p class="staff-row-name">${escapeHtml(s.name)}</p>
              <select class="staff-role-change" data-index="${i}" aria-label="${escapeHtml(roleText(s))}">${roleOptionsHtml(selectedRoleOf(s))}</select>
            </div>
            <span>
              ${s.authUid ? `<small class="staff-login-email">${escapeHtml(s.authEmail || "")}</small>` : `<button type="button" class="staff-login-btn" data-index="${i}">${escapeHtml(state.t("staffLoginCreateBtn"))}</button>`}
              <button class="staff-remove-btn" data-index="${i}" aria-label="Kaldır"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
            </span>
          </div>`;
      })
      .join("");

    listEl.querySelectorAll(".staff-role-change").forEach((sel) => {
      sel.addEventListener("change", async () => {
        const member = state.staffMembers[Number(sel.dataset.index)];
        if (!member) return;
        const r = applyRoleToStaff(state.staffMembers, member.id, sel.value, state.staffRoles);
        if (!r.ok) return;
        state.staffMembers = r.list;
        save();
        const updated = state.staffMembers.find((x) => x.id === member.id);
        if (updated && updated.authUid) await syncAccess((state.originalDocRef || state.docRef).id, updated);
        logAudit("Çalışan rolü değişti", `${member.name} → ${sel.value}`);
        showToast(state.t("staffRoleSaved"), "success");
        renderStaffList();
      });
    });
    listEl.querySelectorAll(".staff-remove-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const member = state.staffMembers[Number(btn.dataset.index)];
        if (member) await disableStaffLogin(member); // giriş hesabı varsa erişimi kapat
        state.staffMembers.splice(Number(btn.dataset.index), 1);
        save();
        renderStaffList();
        showToast(state.t("staffRemoved"), "success");
      });
    });
    listEl.querySelectorAll(".staff-login-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const member = state.staffMembers[Number(btn.dataset.index)];
        const ownBusinessId = (state.originalDocRef || state.docRef).id;
        if (member) await createLoginFlow(ownBusinessId, member);
      });
    });
  }

export async function addStaffMember() {
    const name = document.getElementById("staffName").value.trim();
    const pin = document.getElementById("staffPin").value.trim();
    const roleId = document.getElementById("staffRole").value;
    const resolved = resolveRole(roleId, state.staffRoles) || resolveRole("cashier");

    if (!name || !pin) {
      showToast(state.t("staffFieldsRequired"), "error");
      return;
    }
    if (!/^\d{4}$/.test(pin)) {
      showToast(state.t("staffPinInvalid"), "error");
      return;
    }

    if (!allowAdd("staff", state.staffMembers.length)) return;
    const pinHash = await hashPin(pin);
    state.staffMembers.push({ id: genId(), name, pinHash, role: resolved.role, ...(Object.keys(resolved.perms).length ? { perms: resolved.perms } : {}), preset: resolved.preset });
    save();
    renderStaffList();
    document.getElementById("staffName").value = "";
    document.getElementById("staffPin").value = "";
    showToast(state.t("staffAdded"), "success");
  }

// Seçili çalışan kimliği oturumda (sekme) tutulur; ARTIK hesabın uid'sine bağlıdır.
// Böylece çıkış yapıp başka hesapla giren biri öncekinin yetkisini devralamaz.
const SESSION_KEY = "bakkal_current_staff_id";

function saveIdentity(id) {
    try {
      sessionStorage.setItem(SESSION_KEY, `${state.currentUser ? state.currentUser.uid : ""}|${id}`);
    } catch (e) {}
  }

function readIdentity() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY) || "";
      const cut = raw.indexOf("|");
      if (cut < 0) return null; // eski biçim ya da yok → geçersiz
      const uid = raw.slice(0, cut);
      if (!state.currentUser || uid !== state.currentUser.uid) return null;
      return raw.slice(cut + 1);
    } catch (e) {
      return null;
    }
  }

export function clearIdentity() {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

function pickerVisible() {
    const el = document.getElementById("staffPickerScreen");
    return el && el.style.display !== "none";
  }

function showPickerScreen() {
    document.getElementById("staffPickerScreen").style.display = "flex";
  }

/**
 * Giriş sonrası "kim çalışıyor?" kontrolü.
 *  - Yönetici (admin) ve patronun şubeyi görüntülemesi muaf.
 *  - Bulut hesabında sahip PIN'i yoksa ilk girişte belirletilir (PIN'siz tam yetki yok).
 *  - Personel yoksa yalnızca sahip PIN'i sorulur; personel varsa liste gelir.
 *  - Yerel (bulutsuz) kullanımda eski davranış korunur.
 */
export function checkStaffSelection() {
    if (state.staffAccess) {
      // Kendi giriş hesabıyla gelen çalışan: kimlik sabit, PIN/seçim ekranı yok.
      applyRoleRestrictionsUI();
      return;
    }
    const isAdmin = state.currentUser && state.currentUser.uid === state.ADMIN_UID;
    const cloud = Boolean(state.currentUser);
    if (isAdmin || state.viewingBranchUid || (!cloud && !state.staffMembers.length)) {
      state.currentStaff = null;
      applyRoleRestrictionsUI();
      return;
    }
    const saved = readIdentity();
    if (saved === "__owner__") {
      state.currentStaff = null;
      applyRoleRestrictionsUI();
      return;
    }
    const savedStaff = state.staffMembers.find((s) => s.id === saved);
    if (savedStaff) {
      state.currentStaff = savedStaff;
      applyRoleRestrictionsUI();
      return;
    }
    if (pickerVisible()) return; // her bildirimde ekranı sıfırlama (yazılan PIN silinmesin)
    state.currentStaff = null;
    if (cloud && !state.ownerPin) {
      showPickerScreen();
      openStaffPinView({ type: "owner-setup" });
      return;
    }
    if (!state.staffMembers.length) {
      showPickerScreen();
      openStaffPinView({ type: "owner" });
      return;
    }
    showStaffPicker();
  }

export function showStaffPicker() {
    const listEl = document.getElementById("staffPickerList");
    listEl.innerHTML = state.staffMembers
      .map((s) => {
        const roleLabel = roleText(s);
        return `
          <button class="staff-picker-btn" data-id="${s.id}">
            <span>${escapeHtml(s.name)}</span>
            <span class="staff-picker-role">${roleLabel}</span>
          </button>`;
      })
      .join("");

    listEl.querySelectorAll(".staff-picker-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const staff = state.staffMembers.find((s) => s.id === btn.dataset.id);
        if (!staff) return;
        openStaffPinView({ type: "staff", staff });
      });
    });

    document.getElementById("staffPickerListView").style.display = "block";
    document.getElementById("staffPickerPinView").style.display = "none";
    document.getElementById("staffPickerScreen").style.display = "flex";
  }

export function openStaffPinView(selection) {
    state.staffPickerPendingSelection = selection;
    document.getElementById("staffPickerListView").style.display = "none";
    document.getElementById("staffPickerPinView").style.display = "block";

    const nameEl = document.getElementById("staffPickerSelectedName");
    const backBtn = document.getElementById("staffPickerBackBtn");
    if (backBtn) backBtn.style.display = selection.type === "owner-setup" || !state.staffMembers.length ? "none" : "";
    document.getElementById("staffPickerPinInput").placeholder = state.t(selection.type === "owner-setup" ? "ownerPinPh" : "staffPinEnterPh");
    if (selection.type === "owner-setup") {
      nameEl.textContent = state.t("ownerPinSetupPrompt");
    } else if (selection.type === "owner") {
      nameEl.textContent = state.t("staffOwnerSelectedLabel");
    } else {
      const roleLabel = roleText(selection.staff);
      nameEl.textContent = `${selection.staff.name} (${roleLabel})`;
    }

    const pinInput = document.getElementById("staffPickerPinInput");
    const errorEl = document.getElementById("staffPickerPinError");
    pinInput.value = "";
    errorEl.style.display = "none";
    setTimeout(() => pinInput.focus(), 50);
  }

export function staffPickerGoBack() {
    state.staffPickerPendingSelection = null;
    document.getElementById("staffPickerListView").style.display = "block";
    document.getElementById("staffPickerPinView").style.display = "none";
  }

function pinScope() {
    return state.currentUser ? state.currentUser.uid : "local";
  }

// Eski düz metin PIN'leri özete çevirir (yalnız sahip kimliğiyle, şube izlerken değil).
export async function migrateLegacyPins() {
    if (state.viewingBranchUid) return;
    let changed = false;
    if (state.ownerPin && !isHashedPin(state.ownerPin)) {
      state.ownerPin = await hashPin(state.ownerPin);
      const ref = state.originalDocRef || state.docRef;
      if (ref) ref.set({ ownerPin: state.ownerPin }, { merge: true }).catch((e) => console.error("PIN güncellenemedi", e));
    }
    for (const s of state.staffMembers) {
      if (s.pin) {
        s.pinHash = await hashPin(s.pin);
        delete s.pin;
        changed = true;
      }
    }
    if (changed) save();
  }

export async function submitStaffPickerPin() {
    if (!state.staffPickerPendingSelection) return;
    const entered = document.getElementById("staffPickerPinInput").value.trim();
    const errorEl = document.getElementById("staffPickerPinError");
    const fail = (msg) => {
      errorEl.textContent = msg;
      errorEl.style.display = "block";
    };

    // İlk kurulum: sahip PIN'i belirle (PIN'siz tam yetki verilmez).
    if (state.staffPickerPendingSelection.type === "owner-setup") {
      if (!/^\d{4,6}$/.test(entered)) return fail(state.t("ownerPinInvalid"));
      state.ownerPin = await hashPin(entered);
      const ref = state.originalDocRef || state.docRef;
      if (ref) ref.set({ ownerPin: state.ownerPin }, { merge: true }).catch((e) => console.error("Sahip PIN'i kaydedilemedi", e));
      grantOwnerAccess();
      return;
    }

    // Kalıcı deneme sınırı: 5 hatadan sonra bekleme, her 5 hatada ikiye katlanır.
    const scope = pinScope();
    const remaining = lockRemainingMs(scope);
    if (remaining > 0) return fail(state.t("pinLocked").replace("{s}", Math.ceil(remaining / 1000)));
    const wrong = (msg) => {
      const delay = registerPinFailure(scope);
      fail(delay ? state.t("pinLocked").replace("{s}", Math.ceil(delay / 1000)) : msg);
    };

    if (state.staffPickerPendingSelection.type === "owner") {
      if (state.ownerPin && !(await verifyPin(entered, state.ownerPin))) return wrong(state.t("ownerPinWrong"));
      clearPinFailures(scope);
      grantOwnerAccess();
      migrateLegacyPins().catch((e) => console.error("PIN geçişi başarısız", e));
      return;
    }

    const staff = state.staffPickerPendingSelection.staff;
    if (!(await verifyPin(entered, staff.pinHash || staff.pin))) return wrong(state.t("staffPinWrong"));
    clearPinFailures(scope);
    state.currentStaff = staff;
    saveIdentity(staff.id);
    document.getElementById("staffPickerScreen").style.display = "none";
    applyRoleRestrictionsUI();
  }

export function enterAsOwner() {
    openStaffPinView({ type: state.ownerPin ? "owner" : "owner-setup" });
  }

export function grantOwnerAccess() {
    state.currentStaff = null;
    saveIdentity("__owner__");
    applyRoleRestrictionsUI();
  }

export function applyRoleRestrictionsUI() {
    document.getElementById("staffPickerScreen").style.display = "none";

    const blocked = blockedFor(state.currentStaff);
    const totalCard = document.getElementById("statPeriodTotalCard");
    const profitCard = document.getElementById("netProfitCard");
    const breakdownCard = document.getElementById("paymentBreakdownCard");
    const staffReportCard = document.getElementById("staffReportCard");

    // Önceki çalışandan kalmış gizlemeleri sıfırla: sekmeleri hesap türü/basit mod kurallarına göre geri getir.
    applyAccountTypeUI();
    reapplySimpleModeIfSet();
    updateSwitchUserButtonVisibility();
    if (totalCard) totalCard.style.display = blocked.hideTotals ? "none" : "";
    if (profitCard) profitCard.style.display = blocked.hideTotals ? "none" : "";
    if (breakdownCard) breakdownCard.style.display = blocked.hideTotals ? "none" : "";
    if (staffReportCard) staffReportCard.style.display = blocked.hideStaffReport ? "none" : "";
    applyPermissionUI(blocked);

    if (!blocked.restricted) return; // sahip ya da kısıtsız müdür

    blocked.tabs.forEach((tabId) => {
      const btn = document.querySelector(`.nav-btn[data-tab="${tabId}"]`);
      if (btn) btn.style.display = "none";
    });
    const adminBtn = document.getElementById("adminNavBtn");
    if (adminBtn && state.currentStaff && state.currentStaff.role !== "manager") adminBtn.style.display = "none";

    // Kısıtlı çalışan, görebildiği ilk sekmeden başlar (satış yapabiliyorsa Kasa; depo çalışanı için ürünler).
    switchTab(startTabFor(blocked));
  }

export function updateSwitchUserButtonVisibility() {
    const btn = document.getElementById("switchUserBtn");
    if (!btn) return;
    btn.style.display = !state.staffAccess && (state.staffMembers.length > 0 || (state.currentUser && state.ownerPin)) ? "inline-flex" : "none";
  }

export function switchUser() {
    state.currentStaff = null;
    clearIdentity();
    if (state.staffMembers.length) showStaffPicker();
    else {
      showPickerScreen();
      openStaffPinView({ type: state.ownerPin ? "owner" : "owner-setup" });
    }
  }