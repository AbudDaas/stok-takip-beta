/**
 * Satış arşivi (Faz 1: tek büyük işletme belgesinin büyümesini durdurur).
 *
 * SORUN: Bütün satışlar `isletmeler/{id}` belgesinin içindeki `sales` dizisinde
 * duruyordu. Firestore belge sınırı 1 MiB; günde 100-150 satışta birkaç hafta
 * içinde dolar ve `save()` hata vermeye başlar. Ayrıca her satışta bütün belge
 * yeniden yazılıyordu.
 *
 * ÇÖZÜM: Belirli bir gün sayısından eski satışlar (aşağıdaki kurallarla)
 *   isletmeler/{id}/satislar/{satisId}
 * alt koleksiyonuna taşınır ve belgeden çıkarılır. Uygulamanın geri kalanı
 * `state.sales` ile eskisi gibi çalışmaya devam eder; yalnızca "Tümü" raporu
 * ve eski bir satışa dokunulduğunda (fiş, iade, iptal) arşivden okunur.
 *
 * GÜVENLİK KURALLARI (veri kaybını önlemek için):
 *  - Önce arşive YAZILIR; yalnızca yazımı doğrulanan satışlar belgeden silinir.
 *  - Veresiye satışları ASLA arşivlenmez (müşteri bakiyesi bunlardan hesaplanır).
 *  - Yalnız sahip cihazı arşivler (çalışan/şube görünümünde çalışmaz).
 *  - Satış kimliği belge kimliği olduğu için aynı satış iki kez yazılamaz.
 */

import { state } from './00-state.js';
import { save } from './01-firebase-core.js';

export const ARCHIVE_COLLECTION = "satislar";
export const KEEP_DAYS = 35;          // bu kadar günden yeni satışlar belgede kalır
const BATCH_SIZE = 400;               // Firestore batch sınırı 500
const MIN_ARCHIVE_COUNT = 20;         // çok az satış için boşuna işlem yapma
const DAY_MS = 86400000;

/** Saf: hangi satışlar belgede kalır, hangileri arşive gider. */
export function splitSalesForArchive(sales, now = Date.now(), keepDays = KEEP_DAYS) {
  const cutoff = now - keepDays * DAY_MS;
  const keep = [];
  const archive = [];
  for (const sale of Array.isArray(sales) ? sales : []) {
    const t = Date.parse(sale && sale.timestamp);
    const old = Number.isFinite(t) && t < cutoff;
    const mustStay = !sale || !sale.id || sale.paymentType === "veresiye" || sale.cancelled === true;
    if (old && !mustStay) archive.push(sale);
    else keep.push(sale);
  }
  return { keep, archive };
}

/** Saf: iki satış listesini kimliğe göre birleştirir (ilk listedeki kazanır). */
export function mergeSalesById(primary, extra) {
  const seen = new Set();
  const out = [];
  for (const list of [primary, extra]) {
    for (const s of Array.isArray(list) ? list : []) {
      if (!s || !s.id || seen.has(s.id)) continue;
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/** Saf: bu dönem için arşivden okumak gerekir mi? (belgede 'KEEP_DAYS' gün var) */
export function periodNeedsArchive(period) {
  return period === "all";
}

/** Arşivden okunan satışlar (yalnız görüntü için; state.sales'e karışmaz). */
const archiveCache = { loaded: false, loading: false, sales: [] };

export function getArchivedSales() {
  return archiveCache.sales;
}

function canUseArchive() {
  return !!(state.cloudEnabled && state.docRef && !state.viewingBranchUid && !state._accountDeleting);
}

function isOwnerDevice() {
  return !state.currentStaff && canUseArchive();
}

/** "Tümü" raporu için arşivi bir kez okur; bitince callback çağrılır. */
export async function ensureArchiveLoaded(period, onDone) {
  if (!periodNeedsArchive(period) || archiveCache.loaded || archiveCache.loading || !canUseArchive()) return;
  archiveCache.loading = true;
  try {
    const snap = await state.docRef.collection(ARCHIVE_COLLECTION).orderBy("timestamp", "desc").limit(5000).get();
    archiveCache.sales = snap.docs.map((d) => d.data());
    archiveCache.loaded = true;
  } catch (e) {
    console.warn("Satış arşivi okunamadı", e && e.code);
  } finally {
    archiveCache.loading = false;
  }
  if (typeof onDone === "function") onDone();
}

/** Dönem filtresi için: belgedeki satışlar + (varsa) arşivdekiler. */
export function salesWithArchive(period) {
  return periodNeedsArchive(period) ? mergeSalesById(state.sales, archiveCache.sales) : state.sales;
}

/** Fiş vb. salt-okunur işlemler için satışı bulur (arşivdeyse de). */
export function findSaleAnywhere(saleId) {
  return state.sales.find((s) => s.id === saleId) || archiveCache.sales.find((s) => s.id === saleId) || null;
}

/**
 * İade/iptal gibi DEĞİŞTİREN işlemler için satışı bulur. Arşivdeyse
 * belgeye geri alır (ve arşiv kopyasını siler); sonradan yeniden arşivlenir.
 */
export async function restoreSaleForEdit(saleId) {
  const inDoc = state.sales.find((s) => s.id === saleId);
  if (inDoc) return inDoc;
  let sale = archiveCache.sales.find((s) => s.id === saleId);
  if (!sale && canUseArchive()) {
    try {
      const snap = await state.docRef.collection(ARCHIVE_COLLECTION).doc(saleId).get();
      if (snap.exists) sale = snap.data();
    } catch (e) {
      return null;
    }
  }
  if (!sale) return null;
  state.sales.push(sale);
  archiveCache.sales = archiveCache.sales.filter((s) => s.id !== saleId);
  try {
    await state.docRef.collection(ARCHIVE_COLLECTION).doc(saleId).delete();
  } catch (e) {
    // silinemese bile sorun yok: sonraki arşivleme aynı kimlikle üzerine yazar
  }
  return sale;
}

/** Bir satışı arşivden kalıcı siler (iptal edilen eski satış için). */
export async function deleteArchivedSale(saleId) {
  archiveCache.sales = archiveCache.sales.filter((s) => s.id !== saleId);
  if (!canUseArchive()) return;
  try {
    await state.docRef.collection(ARCHIVE_COLLECTION).doc(saleId).delete();
  } catch (e) {
    // sessiz
  }
}

let running = false;

/** Eski satışları arşive yazar, doğrulananları belgeden çıkarır. Asla hata fırlatmaz. */
export async function runSalesArchive() {
  if (running || !isOwnerDevice() || !state.dataReady) return { archived: 0 };
  const { archive } = splitSalesForArchive(state.sales);
  if (archive.length < MIN_ARCHIVE_COUNT) return { archived: 0 };
  running = true;
  const written = new Set();
  try {
    for (let i = 0; i < archive.length; i += BATCH_SIZE) {
      const chunk = archive.slice(i, i + BATCH_SIZE);
      const batch = state.db.batch();
      chunk.forEach((s) => batch.set(state.docRef.collection(ARCHIVE_COLLECTION).doc(s.id), s));
      await batch.commit(); // başarısız olursa buradan çıkar; hiçbir satış silinmez
      chunk.forEach((s) => written.add(s.id));
    }
  } catch (e) {
    console.warn("Satış arşivi yazılamadı", e && e.code);
  } finally {
    running = false;
  }
  if (!written.size) return { archived: 0 };
  // Yazım sırasında yeni satış gelmiş olabilir: yalnız doğrulananlar çıkarılır.
  state.sales = state.sales.filter((s) => !written.has(s.id));
  archiveCache.sales = mergeSalesById(archiveCache.sales, archive.filter((s) => written.has(s.id)));
  save();
  return { archived: written.size };
}
