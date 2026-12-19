// Abonelik planları ve limitler.
// Plan, işletme belgesindeki `plan` alanındadır; yalnız yönetici (admin) yazabilir (firestore.rules).
// Alan yoksa (eski/deneme hesapları) "pro" sayılır: kimse bir anda kilitlenmesin.
// Limitler YALNIZ yeni kayıt eklemeyi sınırlar; satış, düzenleme ve silme hiçbir zaman engellenmez.
import { state } from './00-state.js';
import { showToast } from './02-utils.js';

const INF = Number.POSITIVE_INFINITY;

export const PLANS = {
  baslangic: { name: "Başlangıç", limits: { products: 500, staff: 2, branches: 1 } },
  pro: { name: "Pro", limits: { products: INF, staff: 15, branches: 5 } },
  kurumsal: { name: "Kurumsal", limits: { products: INF, staff: INF, branches: INF } }
};
export const DEFAULT_PLAN = "pro";

export function normalizePlan(p) {
  return Object.prototype.hasOwnProperty.call(PLANS, p) ? p : DEFAULT_PLAN;
}

export function limitFor(plan, kind) {
  const v = PLANS[normalizePlan(plan)].limits[kind];
  return v === undefined ? INF : v;
}

// current: şu anki adet, adding: eklenmek istenen adet
export function checkLimit(plan, kind, current, adding = 1) {
  const limit = limitFor(plan, kind);
  const ok = current + adding <= limit;
  // kısmi ekleme için kalan hak
  const room = Math.max(0, Math.min(adding, limit - current));
  return { ok, limit, room, plan: normalizePlan(plan) };
}

const KIND_KEY = { products: "planLimitProducts", staff: "planLimitStaff", branches: "planLimitBranches" };

// UI: sınır aşılıyorsa uyarı gösterir. true = eklenebilir.
export function allowAdd(kind, current, adding = 1) {
  const r = checkLimit(state.plan, kind, current, adding);
  if (!r.ok) {
    showToast(`${state.t(KIND_KEY[kind])} (${PLANS[r.plan].name}: ${r.limit}). ${state.t("planUpgradeHint")}`, "error");
  }
  return r.ok;
}

// Toplu eklemede kaç tanesi sığar (CSV, toplu tarama)
export function roomFor(kind, current, adding) {
  return checkLimit(state.plan, kind, current, adding).room;
}

export function renderPlanInfo() {
  const el = document.getElementById("planInfo");
  if (!el) return;
  const plan = normalizePlan(state.plan);
  const fmt = (n) => (n === INF ? "∞" : String(n));
  const prod = limitFor(plan, "products");
  const staff = limitFor(plan, "staff");
  el.textContent = `${PLANS[plan].name} · ${state.t("planProducts")}: ${state.products.length}/${fmt(prod)} · ${state.t("planStaff")}: ${state.staffMembers.length}/${fmt(staff)}`;
}
