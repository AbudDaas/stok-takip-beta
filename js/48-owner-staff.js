/**
 * Çalışanlar (patron paneli): şubelere müdür / kasiyer ata, yetkilerini belirle, son etkinliği gör.
 *
 * Değişiklik, şube belgesinde bir Firestore işlemiyle (okuyup değiştirip yazma) yapılır; böylece
 * şube aynı anda başka bir çalışan eklese bile liste ezilmez. Her değişiklik şubenin işlem
 * günlüğüne (auditLog) patronun adıyla yazılır.
 *
 * PIN'ler düz metin değil özet (hash) olarak saklanır ve burada ASLA gösterilmez.
 * Yetki kısıtları arayüzdedir (bkz. 47-staff-permissions.js).
 */

import { state } from './00-state.js';
import { escapeHtml, genId, showToast } from './02-utils.js';
import { getActorName } from './03-staff-roles.js';
import { hashPin } from './42-pin-security.js';
import { createLoginFlow, disableStaffLogin, hasLogin, syncAccess } from './49-staff-accounts.js';
import { filterBranches } from './40-owner-console.js';
import { addStaffToList, effectivePerms, lastActivity, PERMISSIONS, removeStaffFromList, setStaffPerm, setStaffRole } from './47-staff-permissions.js';

function el(id) {
  return document.getElementById(id);
}
function t(k) {
  return state.t(k);
}

const ERR = { name: "staffFieldsRequired", pin: "staffPinInvalid", role: "staffFieldsRequired", duplicate: "ownerStaffDuplicate", missing: "ownerStaffMissing" };

/**
 * Şubenin çalışan listesini işlemle günceller. mutate(list) → {ok, list|error}.
 * Dönüş: {ok:true} | {ok:false, error}
 */
async function updateBranchStaff(branchUid, mutate, auditAction, auditDetails) {
  if (!state.db || !state.currentUser) return { ok: false, error: "fail" };
  const ref = state.db.collection("isletmeler").doc(branchUid);
  const actor = getActorName();
  try {
    const res = await state.db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      const d = doc.exists ? doc.data() : null;
      if (!d || d.chainOwnerUid !== state.currentUser.uid || d.accountDisabled === true) return { ok: false, error: "forbidden" };
      const r = mutate(d.staffMembers || []);
      if (!r.ok) return r;
      const log = [...(d.auditLog || []), { timestamp: new Date().toISOString(), actor, action: auditAction, details: auditDetails }];
      tx.update(ref, { staffMembers: r.list, auditLog: log.length > 300 ? log.slice(log.length - 300) : log, _rev: (Number(d._rev) || 0) + 1 });
      return { ok: true, list: r.list };
    });
    return res;
  } catch (e) {
    console.error("Çalışan güncellenemedi", e);
    return { ok: false, error: "fail" };
  }
}

async function run(branchUid, mutate, action, details, successKey, staffId) {
  const r = await updateBranchStaff(branchUid, mutate, action, details);
  if (r.ok && staffId) {
    // Rol/yetki değiştiyse giriş hesabının erişim kaydını eşitle (kurallar buna bakar).
    const member = (r.list || []).find((s) => s.id === staffId);
    if (member) await syncAccess(branchUid, member);
  }
  if (r.ok) {
    showToast(t(successKey), "success");
    const { loadBranches } = await import('./13-branches-chain.js');
    loadBranches();
  } else {
    showToast(t(ERR[r.error] || (r.error === "forbidden" ? "transferErrForbidden" : "ownerStaffFail")), "error");
  }
  return r;
}

export function renderOwnerStaff(allBranches) {
  const box = el("ownerStaffList");
  if (!box) return;
  const sel = el("ownerStaffBranch");
  const keep = sel.value;
  sel.innerHTML = `<option value="">${escapeHtml(t("ownerStaffBranchPh"))}</option>` + (allBranches || []).map((b) => `<option value="${escapeHtml(b.uid)}">${escapeHtml(b.branchName)}</option>`).join("");
  if ((allBranches || []).some((b) => b.uid === keep)) sel.value = keep;

  const branches = filterBranches(allBranches || [], state.ownerBranchFilter);
  const open = new Set([...box.querySelectorAll("details[open]")].map((d) => d.dataset.k));
  box.innerHTML = branches.length
    ? branches
        .map((b) => {
          const staff = b.staffMembers || [];
          const rows = staff.length
            ? staff
                .map((s) => {
                  const eff = effectivePerms(s);
                  const act = lastActivity(b, s);
                  const when = act ? new Date(act.timestamp).toLocaleString(undefined, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : t("ownerStaffNoActivity");
                  const k = b.uid + "|" + s.id;
                  const perms = PERMISSIONS.map(
                    (p) => `<label class="checkbox-row"><input type="checkbox" class="owner-perm-check" data-branch="${escapeHtml(b.uid)}" data-id="${escapeHtml(s.id)}" data-key="${p.key}" ${eff[p.key] ? "checked" : ""} /> <span>${escapeHtml(t(p.label))}</span></label>`
                  ).join("");
                  return `<div class="owner-staff-row">
                    <div class="owner-line"><span>${escapeHtml(s.name)}<small> · ${escapeHtml(t("ownerStaffLast"))}: ${escapeHtml(when)}</small></span>
                      <span>
                        <select class="owner-role-select" data-branch="${escapeHtml(b.uid)}" data-id="${escapeHtml(s.id)}">
                          <option value="manager" ${s.role === "manager" ? "selected" : ""}>${escapeHtml(t("staffRoleManager"))}</option>
                          <option value="cashier" ${s.role !== "manager" ? "selected" : ""}>${escapeHtml(t("staffRoleCashier"))}</option>
                        </select>
                        ${hasLogin(s) ? `<small>${escapeHtml(s.authEmail || "")}</small>` : `<button type="button" class="staff-login-btn owner-staff-login" data-branch="${escapeHtml(b.uid)}" data-id="${escapeHtml(s.id)}">${escapeHtml(t("staffLoginCreateBtn"))}</button>`}
                        <button type="button" class="staff-remove-btn owner-staff-remove" data-branch="${escapeHtml(b.uid)}" data-id="${escapeHtml(s.id)}" data-name="${escapeHtml(s.name)}" aria-label="${escapeHtml(t("ownerStaffRemove"))}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
                      </span></div>
                    <details data-k="${escapeHtml(k)}" ${open.has(k) ? "open" : ""}><summary>${escapeHtml(t("ownerStaffPerms"))}</summary>${perms}</details>
                  </div>`;
                })
                .join("")
            : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("ownerStaffNone"))}</p>`;
          return `<div class="card owner-card"><p class="owner-section-title">${escapeHtml(b.branchName)} <small>· ${staff.length}</small></p>${rows}</div>`;
        })
        .join("")
    : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("ownerStaffNoBranch"))}</p>`;
}

export async function addOwnerStaff() {
  const branchUid = el("ownerStaffBranch").value;
  const name = el("ownerStaffName").value.trim();
  const pin = el("ownerStaffPin").value.trim();
  const role = el("ownerStaffRole").value;
  if (!branchUid || !name || !pin) return showToast(t("staffFieldsRequired"), "error");
  if (!/^\d{4}$/.test(pin)) return showToast(t("staffPinInvalid"), "error");
  const pinHash = await hashPin(pin);
  const r = await run(branchUid, (list) => addStaffToList(list, { id: genId(), name, pinHash, role }), "Çalışan eklendi (merkez)", `${name} (${role})`, "staffAdded");
  if (r.ok) {
    el("ownerStaffName").value = "";
    el("ownerStaffPin").value = "";
  }
}

export function initOwnerStaff() {
  if (!el("ownerStaffAddBtn")) return;
  el("ownerStaffAddBtn").addEventListener("click", addOwnerStaff);
  const box = el("ownerStaffList");
  box.addEventListener("change", (e) => {
    const sel = e.target.closest(".owner-role-select");
    if (sel) {
      run(sel.dataset.branch, (list) => setStaffRole(list, sel.dataset.id, sel.value), "Çalışan rolü değişti (merkez)", `${sel.dataset.id} → ${sel.value}`, "ownerStaffSaved", sel.dataset.id);
      return;
    }
    const chk = e.target.closest(".owner-perm-check");
    if (chk) {
      run(chk.dataset.branch, (list) => setStaffPerm(list, chk.dataset.id, chk.dataset.key, chk.checked), "Çalışan yetkisi değişti (merkez)", `${chk.dataset.id}: ${chk.dataset.key}=${chk.checked}`, "ownerStaffSaved", chk.dataset.id);
    }
  });
  box.addEventListener("click", async (e) => {
    const loginBtn = e.target.closest(".owner-staff-login");
    if (loginBtn) {
      const branch = (state.loadedBranches || []).find((b) => b.uid === loginBtn.dataset.branch);
      const member = branch && (branch.staffMembers || []).find((x) => x.id === loginBtn.dataset.id);
      if (member) {
        const r = await createLoginFlow(branch.uid, member);
        if (r.ok) {
          const { loadBranches } = await import('./13-branches-chain.js');
          loadBranches();
        }
      }
      return;
    }
    const btn = e.target.closest(".owner-staff-remove");
    if (!btn) return;
    if (!confirm(t("ownerStaffRemoveConfirm").replace("{name}", btn.dataset.name))) return;
    const br = (state.loadedBranches || []).find((b) => b.uid === btn.dataset.branch);
    const target = br && (br.staffMembers || []).find((x) => x.id === btn.dataset.id);
    if (target) await disableStaffLogin(target);
    run(btn.dataset.branch, (list) => removeStaffFromList(list, btn.dataset.id), "Çalışan silindi (merkez)", btn.dataset.name, "staffRemoved");
  });
}
