// Rol arayüzü: rol seçimi, özel roller kartı, yetkilerin ekrana uygulanması. Saf mantık: 67-role-presets.js.
import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, showToast } from './02-utils.js';
import { PERMISSIONS, normalizePerms } from './47-staff-permissions.js';
import { PRESET_IDS, addCustomRole, removeCustomRole, detachRole, roleLabelOf } from './67-role-presets.js';

const TXT = {
  tr: {
    preset_manager: "Yönetici", preset_cashier: "Deneyimli kasiyer", preset_newcashier: "Yeni kasiyer", preset_warehouse: "Depo çalışanı",
    title: "🎭 Özel roller", hint: "Kendi rolünü oluştur: temel rolü seç, yetkileri aç/kapat. Oluşturunca yukarıdaki personel formunda rol olarak çıkar.", name: "Rol adı (örn. Sadece satış)",
    base: "Temel rol", baseCashier: "Kasiyer gibi", baseManager: "Yönetici gibi", save: "Rolü kaydet", remove: "Sil", none: "Henüz özel rol yok",
    errName: "Rol adı yaz", errDuplicate: "Bu adda bir rol zaten var", errLimit: "En fazla 20 özel rol", added: "Rol kaydedildi", removed: "Rol silindi", changeRole: "Rol", roleSaved: "Rol güncellendi"
  },
  en: {
    preset_manager: "Manager", preset_cashier: "Experienced cashier", preset_newcashier: "New cashier", preset_warehouse: "Warehouse staff",
    title: "🎭 Custom roles", hint: "Create your own role: pick a base role and toggle permissions. It appears as a role in the staff form above.", name: "Role name (e.g. Sales only)",
    base: "Base role", baseCashier: "Like cashier", baseManager: "Like manager", save: "Save role", remove: "Delete", none: "No custom roles yet",
    errName: "Enter a role name", errDuplicate: "A role with this name exists", errLimit: "At most 20 custom roles", added: "Role saved", removed: "Role deleted", changeRole: "Role", roleSaved: "Role updated"
  },
  ar: {
    preset_manager: "مدير", preset_cashier: "كاشير متمرس", preset_newcashier: "كاشير جديد", preset_warehouse: "موظف مستودع",
    title: "🎭 أدوار مخصصة", hint: "أنشئ دورك الخاص: اختر الدور الأساسي وفعّل الصلاحيات. سيظهر كدور في نموذج الموظفين أعلاه.", name: "اسم الدور (مثال: بيع فقط)",
    base: "الدور الأساسي", baseCashier: "مثل الكاشير", baseManager: "مثل المدير", save: "حفظ الدور", remove: "حذف", none: "لا توجد أدوار مخصصة بعد",
    errName: "اكتب اسم الدور", errDuplicate: "يوجد دور بهذا الاسم", errLimit: "20 دوراً مخصصاً كحد أقصى", added: "تم حفظ الدور", removed: "تم حذف الدور", changeRole: "الدور", roleSaved: "تم تحديث الدور"
  }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;

export function roleText(staff) {
  const l = roleLabelOf(staff, state.staffRoles);
  return l.name || (l.key.startsWith("preset_") ? T()[l.key] : state.t(l.key));
}

// <option> listesi: hazır roller + özel roller
export function roleOptionsHtml(selected) {
  const t = T();
  const presets = ["cashier", "newcashier", "warehouse", "manager"].filter((id) => PRESET_IDS.includes(id));
  const opts = presets.map((id) => `<option value="${id}" ${selected === id ? "selected" : ""}>${escapeHtml(t["preset_" + id])}</option>`);
  (state.staffRoles || []).forEach((r) => opts.push(`<option value="${escapeHtml(r.id)}" ${selected === r.id ? "selected" : ""}>${escapeHtml(r.name)}</option>`));
  return opts.join("");
}

// Çalışanın şu anki rol seçimi (preset yoksa temel role göre)
export function selectedRoleOf(staff) {
  if (staff.preset) return staff.preset;
  return staff.role === "manager" ? "manager" : "cashier";
}

export function fillRoleSelect() {
  const sel = document.getElementById("staffRole");
  if (!sel) return;
  const keep = sel.value || "cashier";
  sel.innerHTML = roleOptionsHtml(keep);
  if (![...sel.options].some((o) => o.value === keep)) sel.value = "cashier";
}

function cardOf(id) {
  const e = document.getElementById(id);
  return e ? e.closest(".card") : null;
}

// Yetkileri ekrana uygular (her seferinde önce sıfırlar: çalışan değişince eski gizleme kalmasın)
export function applyPermissionUI(blocked) {
  ["cashOpeningCurrent", "cashMoveAmount", "zReportActual"].forEach((id) => {
    const c = cardOf(id);
    if (c) c.style.display = blocked.noCashbox ? "none" : "";
  });
  const noSell = blocked.tabs.includes("tab-kasa");
  const list = document.getElementById("salesList");
  if (list) list.style.display = noSell ? "none" : "";
  const disc = document.getElementById("cartDiscount");
  if (disc) {
    disc.disabled = !!blocked.noDiscount;
    if (blocked.noDiscount) disc.value = 0;
  }
}

function defaultsFor(base) {
  const o = {};
  PERMISSIONS.forEach((p) => { o[p.key] = base === "manager" ? p.managerDefault : p.cashierDefault; });
  return o;
}

export function renderCustomRoles() {
  const box = document.getElementById("customRolesBox");
  if (!box) return;
  // yalnız işletme sahibi (çalışan hesabı/PIN girişi değil) rol tanımlar
  if (state.currentStaff || state.staffAccess) { box.style.display = "none"; return; }
  box.style.display = "";
  const t = T();
  const roles = state.staffRoles || [];
  const permLabel = (p) => escapeHtml(state.t(p.label));
  let html = `<p class="card-title">${t.title}</p><p class="card-subtitle">${t.hint}</p>`;
  html += roles.length ? "" : `<p class="card-subtitle">${t.none}</p>`;
  roles.forEach((r) => {
    html += `<p class="card-subtitle" style="margin:3px 0;"><b>${escapeHtml(r.name)}</b> (${r.base === "manager" ? t.baseManager : t.baseCashier}) <button type="button" class="btn role-del-btn" data-id="${escapeHtml(r.id)}">${t.remove}</button></p>`;
  });
  html += `<input type="text" id="roleName" maxlength="30" placeholder="${t.name}" />
    <select id="roleBase" aria-label="${t.base}"><option value="cashier">${t.baseCashier}</option><option value="manager">${t.baseManager}</option></select>
    <div id="rolePerms">${PERMISSIONS.map((p) => `<label class="checkbox-row"><input type="checkbox" class="role-perm" data-key="${p.key}" /> <span>${permLabel(p)}</span></label>`).join("")}</div>
    <button type="button" class="btn btn-block" id="roleSaveBtn">${t.save}</button>`;
  box.innerHTML = html;

  const setChecks = (base) => {
    const d = defaultsFor(base);
    box.querySelectorAll(".role-perm").forEach((c) => { c.checked = !!d[c.dataset.key]; });
  };
  setChecks("cashier");
  document.getElementById("roleBase").addEventListener("change", (e) => setChecks(e.target.value));
  document.getElementById("roleSaveBtn").addEventListener("click", async () => {
    const perms = {};
    box.querySelectorAll(".role-perm").forEach((c) => { perms[c.dataset.key] = c.checked; });
    const base = document.getElementById("roleBase").value;
    const r = addCustomRole(state.staffRoles, { name: document.getElementById("roleName").value, base, perms });
    if (!r.ok) return showToast({ name: t.errName, duplicate: t.errDuplicate, limit: t.errLimit }[r.error] || t.errName, "error");
    state.staffRoles = r.roles;
    save();
    const { logAudit } = await import('./03-staff-roles.js');
    logAudit("Özel rol oluşturuldu", r.roles[r.roles.length - 1].name);
    showToast(t.added, "success");
    fillRoleSelect();
    renderCustomRoles();
  });
  box.querySelectorAll(".role-del-btn").forEach((b) => b.addEventListener("click", async () => {
    const r = removeCustomRole(state.staffRoles, b.dataset.id);
    if (!r.ok) return;
    state.staffRoles = r.roles;
    state.staffMembers = detachRole(state.staffMembers, b.dataset.id);
    save();
    const { logAudit } = await import('./03-staff-roles.js');
    logAudit("Özel rol silindi", b.dataset.id);
    showToast(t.removed, "success");
    fillRoleSelect();
    renderCustomRoles();
    const { renderStaffList } = await import('./03-staff-roles.js');
    renderStaffList();
  }));
}

export { normalizePerms };
