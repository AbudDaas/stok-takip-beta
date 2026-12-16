/**
 * Çok cihazlı güvenli kayıt (Faz 1/2): "son yazan kazanır" kaybını önler.
 *
 * SORUN: Kasada iki cihaz (ör. iki kasiyer, ya da sahibin telefonu + kasa)
 * aynı anda satış yaparsa, her biri BÜTÜN işletme belgesini kendi kopyasıyla
 * yazıyordu. İkincisi birincisinin satışını ve stok düşüşünü sessizce siliyordu.
 *
 * ÇÖZÜM: Kritik işlemlerde (satış, iade, iptal) kayıt bir Firestore
 * transaction'ı içinde yapılır. Sunucudaki belge, bizim son bildiğimiz
 * sürümden (taban) farklıysa 3 yönlü birleştirme uygulanır:
 *   - Satışlar: sunucudaki satışlar + bizim eklediklerimiz − bizim sildiklerimiz
 *   - Stok: sunucu miktarı + (bizim miktarımız − tabandaki miktar)  → fark uygulanır
 *   - Ürün ekleme/silme: aynı mantıkla kimliğe göre
 * Bu dosya yalnız SAF mantığı içerir (Firestore'a dokunmaz), test edilebilir.
 */

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

/** Sunucudan yüklenen/bizim yazdığımız durumun "taban" kopyasını çıkarır. */
export function captureBase(sales, products, rev) {
  const qty = {};
  const productIds = new Set();
  for (const p of Array.isArray(products) ? products : []) {
    if (p && p.id) {
      productIds.add(p.id);
      qty[p.id] = Number(p.qty) || 0;
    }
  }
  const saleIds = new Set();
  for (const s of Array.isArray(sales) ? sales : []) {
    if (s && s.id) saleIds.add(s.id);
  }
  return { saleIds, productIds, qty, rev: Number(rev) || 0 };
}

/** Saf: satış listelerini 3 yönlü birleştirir. */
export function mergeSales(base, localSales, serverSales) {
  const local = Array.isArray(localSales) ? localSales : [];
  const server = Array.isArray(serverSales) ? serverSales : [];
  const localIds = new Set(local.filter((s) => s && s.id).map((s) => s.id));
  // bizim sildiğimiz (tabanda var, bizde yok) satışlar sunucudan da çıkar
  const out = server.filter((s) => s && s.id && !(base.saleIds.has(s.id) && !localIds.has(s.id)));
  const have = new Set(out.map((s) => s.id));
  // bizim eklediğimiz (tabanda yok, bizde var) satışlar eklenir; aynı kimlik iki kez girmez
  for (const s of local) {
    if (!s || !s.id || have.has(s.id)) continue;
    if (!base.saleIds.has(s.id)) {
      out.push(s);
      have.add(s.id);
    }
  }
  return out;
}

/** Saf: ürün listelerini birleştirir; miktar için FARK uygulanır. */
export function mergeProducts(base, localProducts, serverProducts) {
  const local = Array.isArray(localProducts) ? localProducts : [];
  const server = Array.isArray(serverProducts) ? serverProducts : [];
  const localById = new Map(local.filter((p) => p && p.id).map((p) => [p.id, p]));
  const out = [];
  const seen = new Set();
  for (const sp of server) {
    if (!sp || !sp.id) continue;
    seen.add(sp.id);
    const lp = localById.get(sp.id);
    if (!lp) {
      // bizde yok: tabanda varsa biz sildik → çıkar; tabanda yoksa başka cihaz ekledi → kalsın
      if (!base.productIds.has(sp.id)) out.push(sp);
      continue;
    }
    const baseQty = base.productIds.has(sp.id) ? base.qty[sp.id] : Number(sp.qty) || 0;
    const delta = (Number(lp.qty) || 0) - baseQty;
    const merged = { ...lp };
    if (delta !== 0) merged.qty = Math.max(0, round3((Number(sp.qty) || 0) + delta));
    else merged.qty = Number(sp.qty) || 0;
    out.push(merged);
  }
  // bizim eklediğimiz yeni ürünler (sunucuda yok, tabanda da yok)
  for (const lp of local) {
    if (lp && lp.id && !seen.has(lp.id) && !base.productIds.has(lp.id)) out.push(lp);
  }
  return out;
}

/** Saf: sunucu belgesi tabandan farklı mı (başka cihaz yazmış mı)? */
export function hasConflict(base, serverRev) {
  return (Number(serverRev) || 0) !== (base ? base.rev : 0);
}
