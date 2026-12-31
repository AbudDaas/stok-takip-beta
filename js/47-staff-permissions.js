/**
 * Çalışan yetkileri.
 *
 * Her çalışanın bir ROLÜ (müdür / kasiyer) vardır; rol varsayılan yetkileri belirler.
 * Çalışan kaydındaki isteğe bağlı `perms` nesnesi ({anahtar: true|false}) tek tek yetkiyi
 * rolün varsayılanının ÜSTÜNE yazar. `perms` yoksa davranış eskisiyle aynıdır.
 *
 * Kasa, Satışlar ve Veresiye sekmeleri her çalışana açıktır (satış yapabilmek için).
 *
 * DÜRÜST NOT: Bu kısıtlar arayüzdedir. Aynı işletme hesabıyla (aynı kullanıcı) giriş yapıldığı için
 * Firestore kuralları kasiyer ile müdürü ayıramaz; teknik bilgisi olan biri tarayıcı araçlarıyla
 * kısıtı aşabilir. Gerçek ayrım için çalışan başına ayrı oturum gerekir.
 */

export const PERMISSIONS = [
  { key: "products", tab: "tab-products", label: "permProducts", managerDefault: true, cashierDefault: false },
  { key: "scan", tab: "tab-scan", label: "permScan", managerDefault: true, cashierDefault: false },
  { key: "orders", tab: "tab-orders", label: "permOrders", managerDefault: true, cashierDefault: false },
  { key: "pricechanges", tab: "tab-pricechanges", label: "permPriceChanges", managerDefault: true, cashierDefault: false },
  { key: "suppliers", tab: "tab-suppliers", label: "permSuppliers", managerDefault: true, cashierDefault: false },
  { key: "expenses", tab: "tab-expenses", label: "permExpenses", managerDefault: true, cashierDefault: false },
  { key: "incoming", tab: "tab-incoming-orders", label: "permIncoming", managerDefault: true, cashierDefault: false },
  { key: "settings", tab: "tab-settings", label: "permSettings", managerDefault: true, cashierDefault: false },
  { key: "totals", tab: null, label: "permTotals", managerDefault: true, cashierDefault: false },
  { key: "staffReport", tab: null, label: "permStaffReport", managerDefault: true, cashierDefault: false },
  { key: "shifts", tab: null, label: "permShifts", managerDefault: true, cashierDefault: false },
  // Aşağıdakiler varsayılan olarak AÇIK: mevcut kasiyerlerin davranışı değişmez; "Yeni kasiyer" / "Depo çalışanı" hazır rolleri kapatır.
  { key: "sell", tab: null, tabs: ["tab-kasa", "tab-veresiye"], label: "permSell", managerDefault: true, cashierDefault: true },
  { key: "discount", tab: null, label: "permDiscount", managerDefault: true, cashierDefault: true },
  { key: "refund", tab: null, label: "permRefund", managerDefault: true, cashierDefault: true },
  { key: "cashbox", tab: null, label: "permCashbox", managerDefault: true, cashierDefault: true }
];

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

function roleOf(staff) {
  return staff && staff.role === "manager" ? "manager" : "cashier";
}

/** Saf: çalışanın etkin yetkileri → { anahtar: boolean } */
export function effectivePerms(staff) {
  const role = roleOf(staff);
  const custom = (staff && staff.perms) || {};
  const out = {};
  PERMISSIONS.forEach((p) => {
    const def = role === "manager" ? p.managerDefault : p.cashierDefault;
    out[p.key] = typeof custom[p.key] === "boolean" ? custom[p.key] : def;
  });
  return out;
}

export function hasPermission(staff, key) {
  return Boolean(effectivePerms(staff)[key]);
}

/** Saf: bu çalışan için gizlenecekler. Sahip (staff yok) hiçbir şey gizlemez. */
// Kör kasa: yönetici olmayan çalışan beklenen nakdi/vardiya ekranlarını görmez; yalnız açılış ve gün sonu sayımını tek sefer girer.
export function isBlindCash(staff) {
  return !!staff && staff.role !== "manager";
}

export function blockedFor(staff) {
  if (!staff) return { tabs: [], hideTotals: false, hideStaffReport: false, noDiscount: false, noRefund: false, noCashbox: false, restricted: false };
  const eff = effectivePerms(staff);
  const tabs = PERMISSIONS.filter((p) => !eff[p.key]).flatMap((p) => p.tabs || (p.tab ? [p.tab] : []));
  if (roleOf(staff) === "cashier") tabs.push("tab-branches");
  const hideTotals = !eff.totals;
  const hideStaffReport = !eff.staffReport;
  const noDiscount = !eff.discount;
  const noRefund = !eff.refund;
  const noCashbox = !eff.cashbox;
  return { tabs, hideTotals, hideStaffReport, noDiscount, noRefund, noCashbox, restricted: tabs.length > 0 || hideTotals || hideStaffReport || noDiscount || noRefund || noCashbox };
}

/** Saf: `perms` temizler (bilinmeyen anahtar / boolean olmayan değer atılır, rol varsayılanına eşit olanlar silinir). */
export function normalizePerms(perms, role) {
  const out = {};
  PERMISSIONS.forEach((p) => {
    const v = perms && perms[p.key];
    if (typeof v !== "boolean") return;
    const def = role === "manager" ? p.managerDefault : p.cashierDefault;
    if (v !== def) out[p.key] = v;
  });
  return out;
}

// ---- Saf liste işlemleri (girdiyi DEĞİŞTİRMEZ) ----

const ROLES = ["manager", "cashier"];

export function addStaffToList(list, { id, name, pinHash, role, perms, preset }) {
  const n = String(name || "").trim();
  if (!n) return { ok: false, error: "name" };
  if (!pinHash) return { ok: false, error: "pin" };
  if (!ROLES.includes(role)) return { ok: false, error: "role" };
  // Türkçe I/ı ve İ/i farkı yüzünden "IŞIK" ile "Işık" aynı kişi sayılsın
  const keys = (x) => [String(x).trim().toLocaleLowerCase("tr"), String(x).trim().toLowerCase()];
  const mine = keys(n);
  if (list.some((s) => keys(s.name).some((k) => mine.includes(k)))) return { ok: false, error: "duplicate" };
  const member = { id, name: n, pinHash, role };
  const cleaned = normalizePerms(perms, role);
  if (Object.keys(cleaned).length) member.perms = cleaned;
  if (preset) member.preset = String(preset).slice(0, 40);
  return { ok: true, list: [...list, member] };
}

export function removeStaffFromList(list, id) {
  if (!list.some((s) => s.id === id)) return { ok: false, error: "missing" };
  return { ok: true, list: list.filter((s) => s.id !== id) };
}

export function setStaffRole(list, id, role) {
  if (!ROLES.includes(role)) return { ok: false, error: "role" };
  const s = list.find((x) => x.id === id);
  if (!s) return { ok: false, error: "missing" };
  const perms = normalizePerms(s.perms, role);
  const next = { ...s, role };
  if (Object.keys(perms).length) next.perms = perms;
  else delete next.perms;
  return { ok: true, list: list.map((x) => (x.id === id ? next : x)) };
}

/** value: true/false = özel yetki, null = rol varsayılanına dön. */
export function setStaffPerm(list, id, key, value) {
  if (!PERMISSION_KEYS.includes(key)) return { ok: false, error: "key" };
  const s = list.find((x) => x.id === id);
  if (!s) return { ok: false, error: "missing" };
  const merged = { ...(s.perms || {}) };
  if (value === null) delete merged[key];
  else merged[key] = Boolean(value);
  const perms = normalizePerms(merged, s.role === "manager" ? "manager" : "cashier");
  const next = { ...s };
  if (Object.keys(perms).length) next.perms = perms;
  else delete next.perms;
  return { ok: true, list: list.map((x) => (x.id === id ? next : x)) };
}

/** Saf: çalışanın son etkinliği (günlükte adı geçen eylem ya da son satış). */
export function lastActivity(branch, staff) {
  const name = String(staff.name || "").trim().toLowerCase();
  if (!name) return null;
  let best = null;
  const consider = (ts, what) => {
    const t = new Date(ts).getTime();
    if (Number.isFinite(t) && (!best || t > best.t)) best = { t, timestamp: ts, what };
  };
  (branch.auditLog || []).forEach((e) => {
    if (String(e.actor || "").trim().toLowerCase().startsWith(name)) consider(e.timestamp, e.action || "");
  });
  (branch.sales || []).forEach((s) => {
    if (s.staffId === staff.id || String(s.staffName || "").trim().toLowerCase() === name) consider(s.timestamp, "sale");
  });
  return best;
}
