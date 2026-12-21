// Hazır roller ve özel roller. Bir rol = temel rol (manager|cashier) + yetki paketi (perms).
// Firestore kuralları yalnız manager/cashier + perms bilir; hazır/özel roller bunların üstüne kurulur,
// bu yüzden kural değişikliği gerekmez. Çalışana yazılan `preset` yalnız görüntüleme içindir.
import { PERMISSIONS, normalizePerms } from './47-staff-permissions.js';

// Bir hazır rolün DEĞİŞTİRDİĞİ yetkiler (yazılmayan = temel rolün varsayılanı)
export const PRESETS = {
  manager: { base: "manager", perms: {} },
  cashier: { base: "cashier", perms: {} }, // deneyimli kasiyer
  newcashier: { base: "cashier", perms: { discount: false, refund: false } },
  warehouse: { base: "cashier", perms: { sell: false, cashbox: false, discount: false, refund: false, products: true, scan: true, orders: true } }
};

export const PRESET_IDS = Object.keys(PRESETS);

// Hazır ya da özel rol kimliğinden { role, perms, preset } üretir; bilinmiyorsa null
export function resolveRole(id, customRoles) {
  if (PRESETS[id]) {
    const p = PRESETS[id];
    return { role: p.base, perms: normalizePerms(p.perms, p.base), preset: id };
  }
  const c = (customRoles || []).find((r) => r && r.id === id);
  if (!c) return null;
  return { role: c.base, perms: normalizePerms(c.perms, c.base), preset: c.id };
}

// Çalışana rol uygular: temel rol + perms + preset (önceki özel yetkiler SİLİNİR; rol paketi geçerli olur)
export function applyRoleToStaff(list, staffId, id, customRoles) {
  const r = resolveRole(id, customRoles);
  if (!r) return { ok: false, error: "role" };
  const s = (list || []).find((x) => x.id === staffId);
  if (!s) return { ok: false, error: "missing" };
  const next = { ...s, role: r.role, preset: r.preset };
  if (Object.keys(r.perms).length) next.perms = r.perms;
  else delete next.perms;
  return { ok: true, list: list.map((x) => (x.id === staffId ? next : x)) };
}

// ---- Özel roller ----
export function addCustomRole(roles, { id, name, base, perms }) {
  const nm = String(name || "").trim().slice(0, 30);
  if (!nm) return { ok: false, error: "name" };
  if (base !== "manager" && base !== "cashier") return { ok: false, error: "base" };
  const list = roles || [];
  if (list.length >= 20) return { ok: false, error: "limit" };
  // Türkçe büyük/küçük harf (I→ı, İ→i) ve genel küçük harf: ikisinden biri eşleşirse aynı ad sayılır
  const keys = (s) => [s.toLocaleLowerCase("tr"), s.toLowerCase()];
  const mine = keys(nm);
  if (list.some((r) => keys(String(r.name)).some((k) => mine.includes(k)))) return { ok: false, error: "duplicate" };
  // hazır rol adlarıyla karışmasın
  if (mine.some((k) => PRESET_IDS.includes(k))) return { ok: false, error: "duplicate" };
  const rid = id || "c_" + Math.random().toString(36).slice(2, 9);
  return { ok: true, roles: [...list, { id: rid, name: nm, base, perms: normalizePerms(perms, base) }] };
}

export function removeCustomRole(roles, id) {
  if (!(roles || []).some((r) => r.id === id)) return { ok: false, error: "missing" };
  return { ok: true, roles: roles.filter((r) => r.id !== id) };
}

// Özel rol silinince o rolle atanmış çalışanların yetkisi KALIR (perms kopyalanmıştı); yalnız etiket temizlenir
export function detachRole(list, id) {
  return (list || []).map((s) => {
    if (s.preset !== id) return s;
    const next = { ...s };
    delete next.preset;
    return next;
  });
}

// Rol adı etiketi için: hazır rolse çeviri anahtarı, özel rolse adı
export function roleLabelOf(staff, customRoles) {
  if (staff && staff.preset) {
    if (PRESETS[staff.preset]) return { key: "preset_" + staff.preset };
    const c = (customRoles || []).find((r) => r.id === staff.preset);
    if (c) return { name: c.name };
  }
  return { key: staff && staff.role === "manager" ? "staffRoleManager" : "staffRoleCashier" };
}

// Kısıtlı çalışanın ilk açılacak sekmesi: satış yapabiliyorsa Kasa, yoksa ürün yönetimi ya da Satışlar (vardiya/görev)
export function startTabFor(blocked) {
  const hidden = new Set((blocked && blocked.tabs) || []);
  return ["tab-kasa", "tab-products", "tab-sales"].find((t) => !hidden.has(t)) || "tab-sales";
}

export const PERMISSION_KEYS_FOR_ROLES = PERMISSIONS.map((p) => p.key);
