/**
 * Sayım oturumu (taslak + onaylı uygulama).
 *
 * ESKİ DAVRANIŞ: Kutular sistem sayısıyla dolu geliyordu; "uygula" denince girilen
 * sayı doğrudan stoğa yazılıyordu. Sayım sürerken yapılan satışlar siliniyor,
 * telefon kapanırsa yapılan sayım kayboluyordu, kimin neyi saydığı belli değildi.
 *
 * YENİ DAVRANIŞ:
 *  1. Sayım başlayınca o anki stok "başlangıç" olarak dondurulur (oturum).
 *  2. Yalnız GİRİLEN ürünler sayılmış kabul edilir; taslak cihazda otomatik saklanır,
 *     uygulama kapansa da devam edilir.
 *  3. Uygulamadan önce özet gösterilir ve onay istenir (eksik/fazla adet ve maliyet).
 *  4. Uygulama FARK mantığıyla yapılır: yeni stok = sayılan + (şimdiki − başlangıç).
 *     Sayım sırasındaki satışlar/mal kabulleri korunur.
 *  5. Sonuç değiştirilemez denetim kaydına yazılır (kim, kaç ürün, net tutar).
 * Bu dosya SAF mantığı ve taslak saklamayı içerir; ekran 05-products.js'te.
 */

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/** Saf: yeni sayım taslağı; o anki stok dondurulur. */
export function startCountDraft(products, now = new Date().toISOString(), by = "") {
  const startQty = {};
  for (const p of Array.isArray(products) ? products : []) {
    if (p && p.id) startQty[p.id] = Number(p.qty) || 0;
  }
  return { startedAt: now, by, startQty, counted: {} };
}

/** Saf: bir ürünün sayılan miktarını yazar; boş değer sayımı siler. Yeni taslak döner. */
export function setCounted(draft, productId, rawValue) {
  const counted = { ...draft.counted };
  const text = String(rawValue == null ? "" : rawValue).trim().replace(",", ".");
  if (text === "") {
    delete counted[productId];
  } else {
    const n = Number(text);
    if (!Number.isFinite(n) || n < 0) return draft;
    counted[productId] = round3(n);
  }
  return { ...draft, counted };
}

/** Saf: kaç ürün sayıldı / toplam. */
export function countProgress(draft, products) {
  const total = Array.isArray(products) ? products.length : 0;
  return { counted: Object.keys(draft.counted || {}).length, total };
}

/**
 * Saf: taslağı uygulama planına çevirir. Yalnız sayılmış VE farkı olan ürünler.
 * newQty = sayılan + (şimdiki stok − başlangıç stoğu)  → sayım sırasındaki hareketler korunur.
 */
export function planCountApply(draft, products) {
  const byId = new Map((Array.isArray(products) ? products : []).filter((p) => p && p.id).map((p) => [p.id, p]));
  const changes = [];
  let shortageQty = 0;
  let surplusQty = 0;
  let netValue = 0;
  for (const [id, counted] of Object.entries(draft.counted || {})) {
    const p = byId.get(id);
    if (!p || !(id in (draft.startQty || {}))) continue; // oturumdan sonra eklenen ürün
    const start = draft.startQty[id];
    const current = Number(p.qty) || 0;
    const variance = round3(counted - start);
    if (variance === 0) continue;
    const newQty = Math.max(0, round3(counted + (current - start)));
    const costValue = round3(variance * (Number(p.costPrice) || 0));
    if (variance < 0) shortageQty += -variance;
    else surplusQty += variance;
    netValue += costValue;
    changes.push({ id, name: p.name, start, counted, current, newQty, variance, costValue });
  }
  changes.sort((a, b) => Math.abs(b.costValue) - Math.abs(a.costValue));
  return { changes, shortageQty: round3(shortageQty), surplusQty: round3(surplusQty), netValue: round3(netValue) };
}

const KEY_PREFIX = "bakkal_sayim_taslagi_";

function storageKey(scope) {
  return KEY_PREFIX + String(scope || "yerel");
}

/** Taslağı cihazda saklar (sessizce başarısız olabilir). */
export function saveDraft(scope, draft) {
  try {
    localStorage.setItem(storageKey(scope), JSON.stringify(draft));
  } catch (e) {
    // dolu/erişilemez: sayım bellekte devam eder
  }
}

export function loadDraft(scope) {
  try {
    const d = JSON.parse(localStorage.getItem(storageKey(scope)) || "null");
    return d && typeof d === "object" && d.startQty && d.counted ? d : null;
  } catch (e) {
    return null;
  }
}

export function clearDraft(scope) {
  try {
    localStorage.removeItem(storageKey(scope));
  } catch (e) {
    // sessiz
  }
}
