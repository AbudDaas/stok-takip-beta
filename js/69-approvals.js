// Yönetici onayı: kasiyer indirim/iptal/iade gibi işlemlerde yönetici veya sahip PIN'iyle onay alır.
// Sahip ve yöneticiler kendi işlemlerinde onay istemez. Ayarlar: shiftPlan.settings (64-shift-plan.js).
import { state } from './00-state.js';
import { escapeHtml } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { verifyPin } from './42-pin-security.js';
import { normalizeSettings, needsApproval } from './64-shift-plan.js';
import { currentShiftId, shiftsOn, shiftUiOn } from './63-shifts.js';

const TXT = {
  tr: { title: "Yönetici onayı gerekli", hint: "Yönetici veya sahip PIN'i gir", ok: "Onayla", cancel: "Vazgeç", wrong: "PIN hatalı", locked: "Çok fazla hatalı deneme", noPin: "Onay verecek PIN tanımlı değil", needShift: "Önce vardiyanı aç", why: { refund: "İade", cancel: "Satış iptali", discount: "İndirim" } },
  en: { title: "Manager approval required", hint: "Enter a manager or owner PIN", ok: "Approve", cancel: "Cancel", wrong: "Wrong PIN", locked: "Too many wrong attempts", noPin: "No approver PIN is set", needShift: "Open your shift first", why: { refund: "Refund", cancel: "Sale cancellation", discount: "Discount" } },
  ar: { title: "مطلوب موافقة المدير", hint: "أدخل رقم PIN للمدير أو المالك", ok: "موافقة", cancel: "إلغاء", wrong: "PIN خاطئ", locked: "محاولات خاطئة كثيرة", noPin: "لا يوجد PIN للموافقة", needShift: "افتح ورديتك أولاً", why: { refund: "إرجاع", cancel: "إلغاء بيع", discount: "خصم" } }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;
const MAX_TRIES = 5;

// Saf: onay verebilecek PIN'ler (sahip + rolü yönetici olan çalışanlar)
export function approverCandidates({ ownerPin, staffMembers }, exceptStaffId) {
  const list = [];
  if (ownerPin) list.push({ id: "owner", name: "owner", stored: ownerPin });
  for (const s of staffMembers || []) {
    if (s && s.role === "manager" && s.pinHash && s.id !== exceptStaffId) list.push({ id: s.id, name: s.name, stored: s.pinHash });
  }
  return list;
}

// Saf: bu kişi için onay gerekir mi? (sahip ve yönetici muaf)
export function actorNeedsApproval(settings, kind, actor, ctx) {
  if (!actor || actor.role === "manager") return false;
  return needsApproval(settings, kind, ctx);
}

export async function findApprover(pin, source, exceptStaffId) {
  for (const c of approverCandidates(source, exceptStaffId)) {
    if (await verifyPin(pin, c.stored)) return c;
  }
  return null;
}

function askPin(t, label) {
  return new Promise((resolve) => {
    const wrap = document.createElement("div");
    wrap.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:9999;padding:16px;";
    wrap.innerHTML = `<div class="card" style="max-width:320px;width:100%;" role="dialog" aria-modal="true">
      <p class="card-title">${escapeHtml(t.title)}</p><p class="card-subtitle">${escapeHtml(label)} — ${escapeHtml(t.hint)}</p>
      <input type="password" inputmode="numeric" autocomplete="off" id="apprPin" aria-label="PIN" />
      <p class="card-subtitle" id="apprErr" style="color:var(--red-text);min-height:1.2em;"></p>
      <div class="form-row two-col"><button type="button" class="btn" id="apprNo">${escapeHtml(t.cancel)}</button><button type="button" class="btn btn-primary" id="apprYes">${escapeHtml(t.ok)}</button></div></div>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector("#apprPin");
    input.focus();
    const done = (v) => { wrap.remove(); resolve(v); };
    wrap.querySelector("#apprNo").addEventListener("click", () => done(null));
    wrap.querySelector("#apprYes").addEventListener("click", () => done({ pin: input.value, err: wrap.querySelector("#apprErr") }));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") wrap.querySelector("#apprYes").click(); });
  });
}

// true = devam edilebilir. Onay gerekmiyorsa hemen true.
export async function requireApproval(kind, ctx = {}) {
  const actor = state.currentStaff;
  const settings = normalizeSettings(state.shiftPlan);
  if (!shiftsOn()) return true;
  if (!actorNeedsApproval(settings, kind, actor, ctx)) return true;
  const t = T();
  const source = { ownerPin: state.ownerPin, staffMembers: state.staffMembers };
  if (!approverCandidates(source, actor && actor.id).length) {
    window.alert(t.noPin);
    return false;
  }
  const label = t.why[kind] || kind;
  for (let i = 0; i < MAX_TRIES; i++) {
    const r = await askPin(t, label + (ctx.pct ? ` (%${Math.round(ctx.pct)})` : ""));
    if (!r) return false;
    const who = await findApprover(r.pin, source, actor && actor.id);
    if (who) {
      logAudit("Yönetici onayı", `${label} — onaylayan: ${who.id === "owner" ? "sahip" : who.name}${actor ? " — işlem: " + actor.name : ""}`);
      return true;
    }
    window.alert(t.wrong);
  }
  window.alert(t.locked);
  return false;
}

// Satış öncesi kapı: vardiya şartı + indirim onayı. true = satışa devam.
export async function checkoutGate({ discount, subtotal }) {
  const actor = state.currentStaff;
  const settings = normalizeSettings(state.shiftPlan);
  if (actor && shiftUiOn() && settings.requireOpenShift && !currentShiftId()) {
    window.alert(T().needShift);
    return false;
  }
  const pct = subtotal > 0 ? (Number(discount) / subtotal) * 100 : 0;
  if (Number(discount) > 0) return requireApproval("discount", { pct });
  return true;
}
