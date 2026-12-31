/**
 * Saf mantık fonksiyonları için otomatik testler.
 *
 * ÖNEMLİ: Bu testler artık GERÇEK ES modüllerini (js/ klasöründeki asıl
 * çalışan dosyaları) doğrudan import ediyor — kopya değil, ayrı bir "build"
 * çıktısı değil, tarayıcının çalıştıracağı BİREBİR AYNI dosyalar.
 *
 * Çalıştırmak için: node tests/logic.test.mjs
 */

import assert from "assert";
import "./setup-globals.mjs";
import { state } from "../js/00-state.js";
import { deletionBlockedReason, deletionPhrase, phraseMatches, chunk, SUBCOLLECTIONS } from "../js/58-account-deletion.js";
import { startCountDraft, setCounted, countProgress, planCountApply } from "../js/57-count-session.js";
import { captureBase, mergeSales, mergeProducts, hasConflict, serializeBase, deserializeBase, savePending, loadPending, clearPending } from "../js/56-sale-sync.js";
import { splitSalesForArchive, mergeSalesById, periodNeedsArchive } from "../js/55-sales-archive.js";
import { buildAuditEntry, buildErrorEntry, errorKey } from "../js/54-audit-store.js";
import { calcSellingPrice, formatMoney, formatQty, formatTL } from "../js/02-utils.js";
import { summarizeByStaff } from "../js/33-staff-sales-report.js";
import { dayKey, getOpeningFor, openingValueLocal, upsertOpening, addCashMove, cashMovesFor, netCashMoves } from "../js/34-cash-opening.js";
import { buildWasteRecord, summarizeWaste } from "../js/35-waste.js";
import { applyPlan, computeNewValue, planBulkUpdate, restoreSnapshot } from "../js/36-bulk-price.js";
import { checkLimit, listOverdueCustomers, normalizeCreditSettings, openDebtItems, overdueInfo } from "../js/37-credit-control.js";
import { buildReceipt, escposFromRaster, normalizeReceiptSettings, rasterFromRGBA } from "../js/38-receipt.js";
import { chainTotals, compareStock, criticalAlerts, moneyTotals, summarizeBranch } from "../js/39-chain-dashboard.js";
import { branchStatus, filterBranches, needOrderCount, outOfStockProducts, recentOperations, scaleBars, topLowProducts } from "../js/40-owner-console.js";
import { analyzeBranch, costImpact, fastMovers, overstock, runningOutSoon, supplierComparison, transferSuggestions } from "../js/41-smart-assistant.js";
import { clearPinFailures, hashPin, isHashedPin, lockDelayFor, lockRemainingMs, registerPinFailure, verifyPin } from "../js/42-pin-security.js";
import { DOC_LIMIT_BYTES, estimateDocBytes, sizeLevel, validateBackup } from "../js/43-data-guard.js";
import { applyTransfer, buildTransferRecord, checkTransfer, normalizeQty, productKey } from "../js/44-branch-transfer.js";
import { branchNeeds, combineOrders, groupBySupplier, orderText, ordersCsv, recentPurchases } from "../js/45-combined-orders.js";
import { buildHome, bizKey, roleKey } from "../js/51-home-dashboard.js";
import { cardPayload, claimsToday, decideClaim, findClaimSale, makeSaleCode, phoneKey, stampPlan, unstampPlan, visitStatus, visitSummary, waNumber } from "../js/53-loyalty-cards.js";
import { MEMBER_QR_PREFIX, handleMemberScan, parseMemberQr, planRedemption, pointsForSale, pointsToReverse, reverseSaleLoyalty } from "../js/52-customer-loyalty.js";
import { categoryFromBusiness, evaluateCandidate, rankCandidates, resolveCategory } from "../js/50-trend-system.js";
import { activityFeed, branchSalesReport, chainSalesReport, feedCsv, periodRange, salesCsv, staffActivity } from "../js/46-chain-reports.js";
import { addStaffToList, blockedFor, effectivePerms, lastActivity, normalizePerms, removeStaffFromList, setStaffPerm, setStaffRole } from "../js/47-staff-permissions.js";
import { buildAccessDoc, generatePassword, hasLogin, isStrongEnough, isValidEmail, suggestStaffEmail } from "../js/49-staff-accounts.js";
import worker from "../r2-worker/worker.js";
import { clearBrokenImages, isImageBroken, markImageBroken } from "../js/32-image-storage.js";
import { productRowHtml } from "../js/05-products.js";
import { buildImageUrl, isLegacyStorageUrl, normalizeWorkerUrl, migrateImagesToR2, uploadImage } from "../js/32-image-storage.js";
import { applyBackupExtras, buildFullBackup, convertHistory, previewConversion, tagUntaggedRecords, verifyConversion } from "../js/31-history-conversion.js";
import { buildStatementEntries, buildStatementText } from "../js/30-veresiye-statement.js";
import { cashByCurrency, computeCashReceipt, formatCashTotals } from "../js/29-mixed-payment.js";
import { ORDER_DEFAULTS, buildSalesIndex, findSlowMovers, planOrder, roundOrderQty, soldQuantities, velocityFrom } from "../js/28-order-planning.js";
import { calcOrderSuggestions } from "../js/17-ai-panel.js";
import { saveCurrencySetting } from "../js/27-currency.js";
import { addRateEntry, convertAmount, convertProductPrices, conversionFactor, latestRate, localToUsd, sanitizeRate, usdToLocal, usdEquivalentText } from "../js/27-currency.js";
import { getBulkDiscountForItem, calcLineTotal } from "../js/07-kasa-checkout.js";
import { getCustomerDebt } from "../js/06-veresiye.js";
import { getSupplierBalance } from "../js/09-suppliers.js";
import { isInPeriod } from "../js/08-sales-returns.js";
import { caseCostToUnitCost, casesToUnits, getCaseSize } from "../js/26-case-units.js";
import { buildMovement, recordStockMovement, loadStockMovements, renderMovementRows } from "../js/25-stock-movements.js";
import nodeFs from "node:fs";
import { PLANS, normalizePlan, limitFor, checkLimit as planCheckLimit } from "../js/59-plans.js";
import { parseNumber, parseCsvText, detectColumns, mapRows, splitExisting, templateRows } from "../js/60-import-mapper.js";
import { setupSteps, setupProgress } from "../js/61-setup-checklist.js";
import { daysLeft, expirySummary, parseDateCell } from "../js/62-expiry.js";
import { openShift, openShiftFor, shiftExpected, closeShift, closedShifts, buildShiftReport, resolveShiftReview, openReviews, belongsToShift, shiftCashRefunds } from "../js/63-shifts.js";
import { addTemplate, removeTemplate, assign, unassign, findConflicts, plannedShiftNow, lateMinutes, buildHandoverAuto, createHandover, latestPendingHandover, ackHandover, resolveHandoverIssue, openIssues, toMinutes } from "../js/64-shift-plan.js";
import { addTask, completeTask, cancelTask, isOverdue, openTasks, doneTasks, shiftAlerts, summarizeShifts } from "../js/65-shift-tasks.js";
import { trimLog } from "../js/64-shift-plan.js";
import { PRESETS, resolveRole, applyRoleToStaff, addCustomRole, removeCustomRole, detachRole, roleLabelOf, startTabFor } from "../js/67-role-presets.js";
import { addAnnouncement, removeAnnouncement, activeAnnouncements } from "../js/65-shift-tasks.js";
import { isBlindCash } from "../js/47-staff-permissions.js";
import { shiftsEnabled, normalizeSettings, setSettings, needsApproval, addHelp, resolveHelp, openHelp } from "../js/64-shift-plan.js";
import { stockBucket, bumpStock } from "../js/63-shifts.js";
import { approverCandidates, actorNeedsApproval } from "../js/69-approvals.js";
import { createPO, receivePO, cancelPO, openPOs, applyReceipt, receiptTotal, poTotal } from "../js/70-purchase-orders.js";
import { PERMISSION_KEYS, hasPermission } from "../js/47-staff-permissions.js";
import { measurePerf, logPerfEntry, getPerfLog, summarizePerfLog, clearPerfLog } from "../js/22-perf-logger.js";

let passed = 0;
let failed = 0;

const asyncQueue = [];
function test(name, fn) {
  // async testler sırayla (birbirinin document/fetch taklitlerini bozmadan) en sonda çalıştırılır
  if (fn.constructor && fn.constructor.name === "AsyncFunction") {
    asyncQueue.push({ name, fn });
    return;
  }
  try {
    fn();
    console.log("  ✅", name);
    passed++;
  } catch (e) {
    console.log("  ❌", name, "-", e.message);
    failed++;
  }
}

console.log("\n📦 02-utils.js — calcSellingPrice");
test("varsayılan %20 kâr oranıyla doğru fiyat hesaplar", () => {
  assert.strictEqual(calcSellingPrice(100, null), 120);
});
test("özel kâr oranıyla doğru fiyat hesaplar", () => {
  assert.strictEqual(calcSellingPrice(100, 50), 150);
});
test("küsuratlı sonucu 5'in katına yukarı yuvarlar", () => {
  assert.strictEqual(calcSellingPrice(33.33, 15), 40);
});
test("%0 kâr oranında maliyeti aynen döndürür", () => {
  assert.strictEqual(calcSellingPrice(50, 0), 50);
});

console.log("\n📦 02-utils.js — formatQty / formatTL");
test("adet birimli ürünü doğru formatlar", () => {
  assert.strictEqual(formatQty({ unit: "adet", qty: 5 }), "5 adet");
});
test("kg birimli ürünü doğru formatlar", () => {
  assert.strictEqual(formatQty({ unit: "kg", qty: 2.5 }), "2,5 kg");
});
test("formatTL, TL sembolüyle iki ondalık basar", () => {
  assert.strictEqual(formatTL(1234.5), "1.234,50 ₺");
});
test("formatTL, geçersiz girdide 0 olarak davranır", () => {
  assert.strictEqual(formatTL(null), "0,00 ₺");
});

console.log("\n📦 07-kasa-checkout.js — getBulkDiscountForItem / calcLineTotal");
test("eşik altındaki miktarda indirim uygulanmaz", () => {
  state.products = [{ id: "p1", bulkDiscountQty: 24, bulkDiscountType: "percent", bulkDiscountValue: 10 }];
  assert.strictEqual(getBulkDiscountForItem({ productId: "p1", qty: 10, price: 20 }), null);
});
test("eşiğe ulaşan miktarda yüzde indirimi doğru hesaplar", () => {
  state.products = [{ id: "p1", bulkDiscountQty: 24, bulkDiscountType: "percent", bulkDiscountValue: 10 }];
  const discount = getBulkDiscountForItem({ productId: "p1", qty: 24, price: 20 });
  assert.strictEqual(discount.perUnitDiscount, 2);
  assert.strictEqual(discount.totalDiscount, 48);
});
test("sabit tutar indirimi satır toplamından düşülür (adet başına değil)", () => {
  state.products = [{ id: "p2", bulkDiscountQty: 12, bulkDiscountType: "amount", bulkDiscountValue: 24 }];
  const discount = getBulkDiscountForItem({ productId: "p2", qty: 12, price: 15 });
  assert.strictEqual(discount.totalDiscount, 24);
  assert.strictEqual(discount.perUnitDiscount, 2);
});
test("sabit tutar indirimi satır toplamını aşamaz", () => {
  state.products = [{ id: "p3", bulkDiscountQty: 2, bulkDiscountType: "amount", bulkDiscountValue: 999 }];
  const discount = getBulkDiscountForItem({ productId: "p3", qty: 2, price: 10 });
  assert.strictEqual(discount.totalDiscount, 20);
});
test("toplu indirimi olmayan üründe null döner", () => {
  state.products = [{ id: "p3" }];
  assert.strictEqual(getBulkDiscountForItem({ productId: "p3", qty: 100, price: 20 }), null);
});
test("calcLineTotal, indirim yokken adet × fiyat döner", () => {
  state.products = [{ id: "p3" }];
  assert.strictEqual(calcLineTotal({ productId: "p3", qty: 3, price: 20 }), 60);
});
test("calcLineTotal, indirim varken doğru düşülmüş toplamı döner", () => {
  state.products = [{ id: "p1", bulkDiscountQty: 24, bulkDiscountType: "percent", bulkDiscountValue: 10 }];
  assert.strictEqual(calcLineTotal({ productId: "p1", qty: 24, price: 20 }), 432);
});
test("indirim, ürünün kendi fiyatını aşamaz (adet başı)", () => {
  state.products = [{ id: "p4", bulkDiscountQty: 1, bulkDiscountType: "amount", bulkDiscountValue: 999 }];
  const discount = getBulkDiscountForItem({ productId: "p4", qty: 1, price: 10 });
  assert.strictEqual(discount.perUnitDiscount, 10);
});

console.log("\n📦 06-veresiye.js — getCustomerDebt");
test("sadece veresiye satışlarını borca sayar, nakit satışları saymaz", () => {
  state.sales = [
    { paymentType: "veresiye", customerId: "c1", total: 100 },
    { paymentType: "veresiye", customerId: "c1", total: 50 },
    { paymentType: "nakit", customerId: "c1", total: 999 }
  ];
  state.payments = [{ customerId: "c1", amount: 40 }];
  assert.strictEqual(getCustomerDebt("c1"), 110);
});
test("başka müşterinin borcunu karıştırmaz", () => {
  state.sales = [{ paymentType: "veresiye", customerId: "c2", total: 30 }];
  state.payments = [];
  assert.strictEqual(getCustomerDebt("c2"), 30);
});
test("hiç kaydı olmayan müşteri için 0 döner", () => {
  assert.strictEqual(getCustomerDebt("c999"), 0);
});
test("ödeme borçtan fazlaysa negatif değil 0 döner", () => {
  state.sales = [{ paymentType: "veresiye", customerId: "c1", total: 20 }];
  state.payments = [{ customerId: "c1", amount: 100 }];
  assert.strictEqual(getCustomerDebt("c1"), 0);
});

console.log("\n📦 09-suppliers.js — getSupplierBalance");
test("borç ve ödemeleri doğru netleştirir", () => {
  state.supplierTransactions = [
    { supplierId: "s1", type: "debt", amount: 500 },
    { supplierId: "s1", type: "payment", amount: 200 }
  ];
  assert.strictEqual(getSupplierBalance("s1"), 300);
});
test("başka tedarikçinin işlemini karıştırmaz", () => {
  state.supplierTransactions = [{ supplierId: "s2", type: "debt", amount: 80 }];
  assert.strictEqual(getSupplierBalance("s2"), 80);
});
test("hiç işlemi olmayan tedarikçi için 0 döner", () => {
  assert.strictEqual(getSupplierBalance("s999"), 0);
});

console.log("\n📦 08-sales-returns.js — isInPeriod");
test("bugünün tarihi 'today' periyoduna dahildir", () => {
  assert.strictEqual(isInPeriod(new Date().toISOString(), "today"), true);
});
test("30 gün önceki tarih 'today' periyoduna dahil değildir", () => {
  assert.strictEqual(isInPeriod(new Date(Date.now() - 30 * 86400000).toISOString(), "today"), false);
});
test("1 yıl önceki tarih 'week' periyoduna dahil değildir", () => {
  assert.strictEqual(isInPeriod(new Date(Date.now() - 365 * 86400000).toISOString(), "week"), false);
});

console.log("\n📦 22-perf-logger.js — measurePerf / logPerfEntry / summarizePerfLog");
test("measurePerf başarılı fonksiyonun sonucunu döner ve hatasız kayıt yazar", () => {
  clearPerfLog();
  const result = measurePerf("testOp", () => 1 + 1);
  assert.strictEqual(result, 2);
  const log = getPerfLog();
  assert.strictEqual(log.length, 1);
  assert.strictEqual(log[0].label, "testOp");
  assert.strictEqual(log[0].errorOccurred, false);
});
test("measurePerf, fonksiyon hata fırlatırsa hatayı loglar ve tekrar fırlatır", () => {
  clearPerfLog();
  assert.throws(() => {
    measurePerf("failingOp", () => {
      throw new Error("boom");
    });
  }, /boom/);
  const log = getPerfLog();
  assert.strictEqual(log[0].errorOccurred, true);
});
test("summarizePerfLog aynı etiket için çağrı sayısını, ortalamayı ve en yavaşı doğru hesaplar", () => {
  clearPerfLog();
  logPerfEntry("repeatedOp", 10);
  logPerfEntry("repeatedOp", 30);
  const summary = summarizePerfLog();
  assert.strictEqual(summary.length, 1);
  assert.strictEqual(summary[0].count, 2);
  assert.strictEqual(summary[0].avgMs, 20);
  assert.strictEqual(summary[0].maxMs, 30);
});
test("logPerfEntry en fazla 200 kayıt tutar (en eskiler düşer)", () => {
  clearPerfLog();
  for (let i = 0; i < 210; i++) logPerfEntry("op" + i, 1);
  const log = getPerfLog();
  assert.strictEqual(log.length, 200);
  assert.strictEqual(log[0].label, "op10");
});

console.log("\n📦 25-stock-movements.js — stok hareketleri");
const mvProduct = { id: "p1", name: "süt" };
test("buildMovement önce/sonra ve farkı doğru hesaplar", () => {
  const m = buildMovement({ product: mvProduct, type: "sale", before: 10, after: 3, actor: "Ali", now: "2026-01-01T10:00:00.000Z" });
  assert.strictEqual(m.delta, -7);
  assert.strictEqual(m.before, 10);
  assert.strictEqual(m.after, 3);
  assert.strictEqual(m.productId, "p1");
  assert.strictEqual(m.location, "raf");
  assert.strictEqual(m.actor, "Ali");
  assert.strictEqual(m.requested, undefined);
});
test("buildMovement, stokta olandan fazla satışta istenen miktarı ayrıca saklar", () => {
  const m = buildMovement({ product: mvProduct, type: "sale", before: 10, after: 0, requested: -12 });
  assert.strictEqual(m.delta, -10);
  assert.strictEqual(m.requested, -12);
});
test("buildMovement küsuratı 3 ondalığa yuvarlar ve undefined alan bırakmaz", () => {
  const m = buildMovement({ product: mvProduct, type: "manual_add", before: 0.1, after: 0.3 });
  assert.strictEqual(m.delta, 0.2);
  assert.ok(Object.values(m).every((v) => v !== undefined));
});
test("buildMovement depo konumunu saklar", () => {
  const m = buildMovement({ product: mvProduct, type: "warehouse_in", location: "depo", before: 0, after: 5 });
  assert.strictEqual(m.location, "depo");
});
test("recordStockMovement değişim yoksa kayıt oluşturmaz", () => {
  localStorage.clear();
  assert.strictEqual(recordStockMovement({ product: mvProduct, type: "count", before: 4, after: 4 }), null);
});
test("recordStockMovement buluta bağlı değilken yerel olarak saklar, loadStockMovements ürüne göre okur", async () => {
  localStorage.clear();
  state.cloudEnabled = false;
  recordStockMovement({ product: mvProduct, type: "sale", before: 10, after: 7, ref: "s1" });
  recordStockMovement({ product: { id: "p2", name: "ekmek" }, type: "sale", before: 5, after: 4 });
  const { movements, error } = await loadStockMovements("p1");
  assert.strictEqual(error, null);
  assert.strictEqual(movements.length, 1);
  assert.strictEqual(movements[0].ref, "s1");
  const all = await loadStockMovements(null);
  assert.strictEqual(all.movements.length, 2);
});
test("renderMovementRows özel karakterleri kaçırır (XSS) ve eksik stok uyarısı gösterir", () => {
  const m = buildMovement({ product: mvProduct, type: "sale", before: 2, after: 0, requested: -5, actor: "<img src=x onerror=alert(1)>" });
  const html = renderMovementRows([m]);
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("stock-move-warn"));
});


console.log("\n📦 26-case-units.js — koli / adet dönüşümü");
test("getCaseSize önce elle girilen koli içi adedi kullanır", () => {
  assert.strictEqual(getCaseSize({ caseSize: 24, caseBarcodes: [{ barcode: "1", qty: 12 }] }), 24);
});
test("getCaseSize tanım yoksa ilk koli barkodunun adedini kullanır", () => {
  assert.strictEqual(getCaseSize({ caseBarcodes: [{ barcode: "1", qty: 12 }] }), 12);
  assert.strictEqual(getCaseSize({ caseQty: 6 }), 6);
});
test("getCaseSize tanım yoksa veya geçersizse 0 döner", () => {
  assert.strictEqual(getCaseSize({}), 0);
  assert.strictEqual(getCaseSize(null), 0);
  assert.strictEqual(getCaseSize({ caseSize: -3 }), 0);
  assert.strictEqual(getCaseSize({ caseSize: "abc" }), 0);
});
test("casesToUnits koliyi adede çevirir", () => {
  assert.strictEqual(casesToUnits(3, 12), 36);
  assert.strictEqual(casesToUnits(-1, 12), -12);
  assert.strictEqual(casesToUnits(2, 0), 0);
});
test("caseCostToUnitCost koli fiyatından adet maliyetini hesaplar", () => {
  assert.strictEqual(caseCostToUnitCost(120, 12), 10);
  assert.strictEqual(caseCostToUnitCost(100, 12), 8.33);
  assert.strictEqual(caseCostToUnitCost(0, 12), 0);
  assert.strictEqual(caseCostToUnitCost(120, 0), 0);
});

console.log("\n📦 27-currency.js — para birimi ve kur");
test("formatMoney TRY iki ondalık, SYP sıfır ondalık, USD $ simgesiyle basar", () => {
  assert.strictEqual(formatMoney(1234.5, "TRY"), "1.234,50 ₺");
  assert.strictEqual(formatMoney(1234567.4, "SYP"), "1.234.567 ل.س");
  assert.strictEqual(formatMoney(12.5, "USD"), "12,50 $");
  assert.strictEqual(formatMoney(5, "XXX"), "5,00 ₺");
});
test("formatTL işletmenin seçtiği para birimini kullanır", () => {
  state.currency = "SYP";
  assert.strictEqual(formatTL(1500), "1.500 ل.س");
  state.currency = "TRY";
  assert.strictEqual(formatTL(1500), "1.500,00 ₺");
});
test("sanitizeRate virgülü kabul eder, geçersizi 0 yapar", () => {
  assert.strictEqual(sanitizeRate("13500,5"), 13500.5);
  assert.strictEqual(sanitizeRate("abc"), 0);
  assert.strictEqual(sanitizeRate(-5), 0);
  assert.strictEqual(sanitizeRate(0), 0);
});
test("latestRate tarihe göre en yeni kuru seçer (sıra önemli değil)", () => {
  const rates = [
    { id: "a", date: "2026-01-02T00:00:00.000Z", rate: 14000 },
    { id: "b", date: "2026-01-03T00:00:00.000Z", rate: 14500 },
    { id: "c", date: "2026-01-01T00:00:00.000Z", rate: 13000 }
  ];
  assert.strictEqual(latestRate(rates), 14500);
  assert.strictEqual(latestRate([]), 0);
  assert.strictEqual(latestRate(undefined), 0);
});
test("localToUsd ve usdToLocal kurla doğru dönüştürür, kur yoksa 0 döner", () => {
  assert.strictEqual(localToUsd(140000, 14000), 10);
  assert.strictEqual(usdToLocal(10, 14000), 140000);
  assert.strictEqual(localToUsd(100, 0), 0);
});
test("addRateEntry geçersiz kuru eklemez ve geçmişi 200 kayıtla sınırlar", () => {
  assert.strictEqual(addRateEntry([], "abc").length, 0);
  let rates = [];
  for (let i = 1; i <= 210; i++) rates = addRateEntry(rates, 10000 + i, "2026-01-01T00:00:" + String(i % 60).padStart(2, "0") + "Z");
  assert.strictEqual(rates.length, 200);
  assert.strictEqual(rates[199].rate, 10210);
});
test("usdEquivalentText yalnızca USD dışı para biriminde ve kur varken metin döner", () => {
  state.currency = "SYP";
  state.exchangeRates = [{ id: "x", date: "2026-01-01T00:00:00.000Z", rate: 14000 }];
  assert.strictEqual(usdEquivalentText(140000), "≈ 10,00 $");
  assert.strictEqual(usdEquivalentText(0), "");
  state.currency = "USD";
  assert.strictEqual(usdEquivalentText(140000), "");
  state.currency = "SYP";
  state.exchangeRates = [];
  assert.strictEqual(usdEquivalentText(140000), "");
  state.currency = "TRY";
});

test("conversionFactor: TRY → USD, kur 1 USD = 50 ₺ ise çarpan 0,02", () => {
  assert.strictEqual(conversionFactor("TRY", "USD", 50), 0.02);
  assert.strictEqual(conversionFactor("USD", "SYP", 14000), 14000);
  assert.strictEqual(conversionFactor("TRY", "SYP", 300), 300);
  assert.strictEqual(conversionFactor("TRY", "TRY", 50), 0);
  assert.strictEqual(conversionFactor("TRY", "USD", 0), 0);
});
test("convertAmount: 35 ₺ → 0,70 $ (kur 50), USD → SYP tam sayıya yuvarlanır", () => {
  assert.strictEqual(convertAmount(35, conversionFactor("TRY", "USD", 50), "USD"), 0.7);
  assert.strictEqual(convertAmount(0.7, conversionFactor("USD", "SYP", 14000), "SYP"), 9800);
  assert.strictEqual(convertAmount(12.5, 0.02, "USD"), 0.25);
});
test("convertAmount: pozitif tutar hedef birimin en küçük değerinin altına düşmez, 0 ve geçersiz korunur", () => {
  assert.strictEqual(convertAmount(0.1, 0.02, "USD"), 0.01);
  assert.strictEqual(convertAmount(0, 0.02, "USD"), 0);
  assert.strictEqual(convertAmount("abc", 0.02, "USD"), 0);
});
test("convertProductPrices fiyat, maliyet, koli maliyeti ve indirimli fiyatı çevirir; yüzde indirime dokunmaz", () => {
  const p = { price: 35, costPrice: 25, caseCostPrice: 300, discountedPrice: 30, bulkDiscountType: "percent", bulkDiscountValue: 10, qty: 7, min: 3 };
  const changed = convertProductPrices(p, 0.02, "USD");
  assert.strictEqual(changed, 4);
  assert.strictEqual(p.price, 0.7);
  assert.strictEqual(p.costPrice, 0.5);
  assert.strictEqual(p.caseCostPrice, 6);
  assert.strictEqual(p.discountedPrice, 0.6);
  assert.strictEqual(p.bulkDiscountValue, 10);
  assert.strictEqual(p.qty, 7);
});
test("convertProductPrices sabit tutarlı toplu indirimi de çevirir", () => {
  const p = { price: 100, bulkDiscountType: "amount", bulkDiscountValue: 50 };
  convertProductPrices(p, 0.02, "USD");
  assert.strictEqual(p.bulkDiscountValue, 1);
});
test("latestRate para birimine göre süzer; kaydı olmayan eski girdiler her birime uyar", () => {
  const rates = [
    { id: "a", date: "2026-01-01T00:00:00.000Z", rate: 50, currency: "TRY" },
    { id: "b", date: "2026-01-02T00:00:00.000Z", rate: 14000, currency: "SYP" },
    { id: "c", date: "2025-12-01T00:00:00.000Z", rate: 45 }
  ];
  assert.strictEqual(latestRate(rates, "TRY"), 50);
  assert.strictEqual(latestRate(rates, "SYP"), 14000);
  assert.strictEqual(latestRate([{ id: "x", date: "2026-01-01T00:00:00.000Z", rate: 45, currency: "SYP" }], "TRY"), 0);
});
test("addRateEntry para birimini kaydeder", () => {
  const rates = addRateEntry([], 50, "2026-01-01T00:00:00.000Z", "TRY");
  assert.strictEqual(rates[0].currency, "TRY");
});

test("saveCurrencySetting: 35 ₺ ürün, kur 1 USD = 50 ₺ → 0,70 $ olur (uçtan uca)", () => {
  const els = {};
  const mk = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: "", innerHTML: "", value: "", checked: true, addEventListener() {}, appendChild() {}, remove() {}, setAttribute() {}, querySelector: () => mk(), querySelectorAll: () => [] });
  els.currencyConvertHistoryCheck = Object.assign(mk(), { checked: false });
  const el = (id) => (els[id] = els[id] || mk());
  const prevDoc = globalThis.document;
  const prevConfirm = globalThis.confirm;
  globalThis.document = { getElementById: el, createElement: () => mk(), body: { appendChild() {} }, querySelector: () => null };
  globalThis.confirm = () => true;
  try {
    state.currency = "TRY";
    state.exchangeRates = [];
    state.perKmDeliveryFee = 10;
    state.products = [
      { id: "a", name: "Ekmek", price: 35, costPrice: 25, qty: 4, min: 2 },
      { id: "b", name: "Süt", price: 0, qty: 1, min: 1 }
    ];
    el("currencySelect").value = "USD";
    el("currencyConvertCheck").checked = true;
    el("currencyConvertRate").value = "50";
    saveCurrencySetting();
    assert.strictEqual(state.currency, "USD");
    assert.strictEqual(state.products[0].price, 0.7);
    assert.strictEqual(state.products[0].costPrice, 0.5);
    assert.strictEqual(state.products[0].qty, 4);
    assert.strictEqual(state.products[1].price, 0);
    assert.strictEqual(state.perKmDeliveryFee, 0.2);
    assert.strictEqual(latestRate(state.exchangeRates, "TRY"), 50);
    assert.strictEqual(formatTL(state.products[0].price), "0,70 $");
    // geri dönüş: USD → TRY, aynı kurla
    el("currencySelect").value = "TRY";
    el("currencyConvertRate").value = "50";
    saveCurrencySetting();
    assert.strictEqual(state.currency, "TRY");
    assert.strictEqual(state.products[0].price, 35);
  } finally {
    globalThis.document = prevDoc;
    globalThis.confirm = prevConfirm;
    state.currency = "TRY";
    state.exchangeRates = [];
    state.perKmDeliveryFee = 0;
    state.products = [];
  }
});
test("saveCurrencySetting: dönüştür işareti kapalıysa fiyatlar değişmez (eski davranış)", () => {
  const els = {};
  const mk = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: "", innerHTML: "", value: "", checked: true, addEventListener() {}, appendChild() {}, remove() {}, setAttribute() {}, querySelector: () => mk(), querySelectorAll: () => [] });
  els.currencyConvertHistoryCheck = Object.assign(mk(), { checked: false });
  const el = (id) => (els[id] = els[id] || mk());
  const prevDoc = globalThis.document;
  const prevConfirm = globalThis.confirm;
  globalThis.document = { getElementById: el, createElement: () => mk(), body: { appendChild() {} }, querySelector: () => null };
  globalThis.confirm = () => true;
  try {
    state.currency = "TRY";
    state.products = [{ id: "a", name: "Ekmek", price: 35, qty: 1, min: 1 }];
    el("currencySelect").value = "SYP";
    el("currencyConvertCheck").checked = false;
    saveCurrencySetting();
    assert.strictEqual(state.currency, "SYP");
    assert.strictEqual(state.products[0].price, 35);
  } finally {
    globalThis.document = prevDoc;
    globalThis.confirm = prevConfirm;
    state.currency = "TRY";
    state.products = [];
  }
});
test("saveCurrencySetting: kur geçersizse ya da kullanıcı onaylamazsa hiçbir şey değişmez", () => {
  const els = {};
  const mk = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: "", innerHTML: "", value: "", checked: true, addEventListener() {}, appendChild() {}, remove() {}, setAttribute() {}, querySelector: () => mk(), querySelectorAll: () => [] });
  els.currencyConvertHistoryCheck = Object.assign(mk(), { checked: false });
  const el = (id) => (els[id] = els[id] || mk());
  const prevDoc = globalThis.document;
  const prevConfirm = globalThis.confirm;
  globalThis.document = { getElementById: el, createElement: () => mk(), body: { appendChild() {} }, querySelector: () => null };
  try {
    state.currency = "TRY";
    state.products = [{ id: "a", name: "Ekmek", price: 35, qty: 1, min: 1 }];
    el("currencySelect").value = "USD";
    el("currencyConvertCheck").checked = true;
    el("currencyConvertRate").value = "abc";
    globalThis.confirm = () => true;
    saveCurrencySetting();
    assert.strictEqual(state.currency, "TRY");
    assert.strictEqual(state.products[0].price, 35);
    el("currencyConvertRate").value = "50";
    globalThis.confirm = () => false;
    saveCurrencySetting();
    assert.strictEqual(state.currency, "TRY");
    assert.strictEqual(state.products[0].price, 35);
  } finally {
    globalThis.document = prevDoc;
    globalThis.confirm = prevConfirm;
    state.currency = "TRY";
    state.products = [];
  }
});

console.log("\n📦 28-order-planning.js — akıllı sipariş planlaması");
const NOW = new Date("2026-06-30T12:00:00.000Z").getTime();
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();
test("planOrder: günde 5 adet, teslimat 3 gün → sipariş noktası ve miktar doğru", () => {
  const plan = planOrder({ stock: 20, avgDaily: 5, leadDays: 3, safetyDays: 2, coverDays: 7, unit: "adet", caseSize: 0 });
  assert.strictEqual(plan.reorderPoint, 25);
  assert.strictEqual(plan.targetStock, 60);
  assert.strictEqual(plan.needsOrder, true);
  assert.strictEqual(plan.orderQty, 40);
  assert.strictEqual(plan.daysLeft, 4);
});
test("planOrder: stok sipariş noktasının üstündeyse sipariş önermez", () => {
  const plan = planOrder({ stock: 26, avgDaily: 5, leadDays: 3, safetyDays: 2, coverDays: 7, unit: "adet" });
  assert.strictEqual(plan.needsOrder, false);
  assert.strictEqual(plan.orderQty, 0);
});
test("planOrder: koli bilgisi varsa miktar koli katına yukarı yuvarlanır", () => {
  const plan = planOrder({ stock: 20, avgDaily: 5, leadDays: 3, safetyDays: 2, coverDays: 7, unit: "adet", caseSize: 12 });
  assert.strictEqual(plan.orderQty, 48);
  assert.strictEqual(plan.cases, 4);
});
test("planOrder: satış yoksa sipariş önermez", () => {
  const plan = planOrder({ stock: 0, avgDaily: 0, leadDays: 3, safetyDays: 2, coverDays: 7, unit: "adet" });
  assert.strictEqual(plan.needsOrder, false);
});
test("roundOrderQty: kg 0.1'e, adet tam sayıya yukarı yuvarlanır", () => {
  assert.strictEqual(roundOrderQty(2.31, "kg", 0).qty, 2.4);
  assert.strictEqual(roundOrderQty(2.1, "adet", 0).qty, 3);
  assert.strictEqual(roundOrderQty(0, "adet", 12).qty, 0);
});
test("velocityFrom 7 ve 30 günlük hızı karıştırır, eğilimi hesaplar", () => {
  const v = velocityFrom(70, 150); // 10/gün son hafta, 5/gün ay → 7,5
  assert.strictEqual(v.avgDaily, 7.5);
  assert.strictEqual(v.trend, 2);
  assert.deepStrictEqual(velocityFrom(0, 0), { avgDaily: 0, trend: null });
});
test("buildSalesIndex: 30 günden eski satışı saymaz; ürün kimliği ve ad eşleşir", () => {
  const sales = [
    { timestamp: daysAgo(2), items: [{ productId: "p1", name: "süt", qty: 3 }] },
    { timestamp: daysAgo(10), items: [{ name: "süt", qty: 4 }] },
    { timestamp: daysAgo(40), items: [{ name: "süt", qty: 99 }] }
  ];
  const q = soldQuantities(buildSalesIndex(sales, NOW), { id: "p1", name: "süt" });
  assert.strictEqual(q.d7, 3);
  assert.strictEqual(q.d30, 7);
});
test("findSlowMovers: stokta olup 30 günde satılmayanları, stok değeri yüksek olan önce döner", () => {
  const products = [
    { id: "a", name: "A", qty: 5, costPrice: 10 },
    { id: "b", name: "B", qty: 2, warehouseQty: 10, costPrice: 20 },
    { id: "c", name: "C", qty: 0, costPrice: 5 },
    { id: "d", name: "D", qty: 9, costPrice: 1 }
  ];
  const sales = [{ timestamp: daysAgo(1), items: [{ productId: "d", name: "D", qty: 1 }] }];
  const slow = findSlowMovers(products, buildSalesIndex(sales, NOW));
  assert.deepStrictEqual(slow.map((x) => x.product.id), ["b", "a"]);
});
test("calcOrderSuggestions: depodaki stok sayılır ve tedarikçinin teslimat süresi kullanılır", () => {
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    state.suppliers = [{ id: "s1", name: "Toptancı", leadTimeDays: 5 }];
    state.products = [{ id: "p1", name: "süt", qty: 10, warehouseQty: 30, min: 5, price: 20, unit: "adet", supplierId: "s1", caseBarcodes: [{ barcode: "1", qty: 12 }] }];
    // son 30 günde 300 adet → ~10/gün; stok 40; sipariş noktası = 10 × (5+2) = 70 → sipariş gerekir
    state.sales = [{ timestamp: daysAgo(3), items: [{ productId: "p1", name: "süt", qty: 100 }] }, { timestamp: daysAgo(20), items: [{ productId: "p1", name: "süt", qty: 200 }] }];
    const list = calcOrderSuggestions(() => true);
    assert.strictEqual(list.length, 1);
    assert.strictEqual(list[0].leadDays, 5);
    assert.strictEqual(list[0].suggestedOrder % 12, 0);
    assert.ok(list[0].cases > 0);
    // depo stoğu sayılmasaydı (10) daysLeft çok daha az olurdu
    assert.ok(list[0].daysLeft > 3);
  } finally {
    Date.now = realNow;
    state.suppliers = [];
    state.products = [];
    state.sales = [];
  }
});
test("ORDER_DEFAULTS makul varsayılanlar içerir", () => {
  assert.deepStrictEqual(ORDER_DEFAULTS, { leadDays: 3, safetyDays: 2, coverDays: 7 });
});

test("karışık ödeme: boş girişte tam tutar nakit sayılır", () => {
  const r = computeCashReceipt({ total: 5000, usdGiven: "", localGiven: "", rate: "", currency: "SYP" });
  assert.ok(r.ok && r.empty && r.change === 0 && r.payments.length === 0);
});
test("karışık ödeme: 20$ + 5000 ل.س, kur 12000, toplam 200000 → para üstü 45000", () => {
  const r = computeCashReceipt({ total: 200000, usdGiven: "20", localGiven: "5000", rate: "12000", currency: "SYP" });
  assert.ok(r.ok);
  assert.strictEqual(r.received, 245000);
  assert.strictEqual(r.change, 45000);
  assert.strictEqual(r.payments.length, 2);
  assert.strictEqual(r.payments[0].currency, "USD");
});
test("karışık ödeme: yetersiz tutar eksik olarak döner", () => {
  const r = computeCashReceipt({ total: 300000, usdGiven: "10", localGiven: "", rate: "12000", currency: "SYP" });
  assert.ok(!r.ok);
  assert.strictEqual(r.error, "short");
  assert.strictEqual(r.short, 180000);
});
test("karışık ödeme: dolar girilip kur yoksa hata", () => {
  const r = computeCashReceipt({ total: 100, usdGiven: "5", localGiven: "", rate: "", currency: "SYP" });
  assert.ok(!r.ok);
  assert.strictEqual(r.error, "rate");
});
test("karışık ödeme: yalnızca yerel para, kur gerekmez; virgüllü sayı kabul edilir", () => {
  const r = computeCashReceipt({ total: 85.5, usdGiven: "", localGiven: "100,5", rate: "", currency: "TRY" });
  assert.ok(r.ok);
  assert.strictEqual(r.change, 15);
});
test("cashByCurrency: para birimi bazında toplar, para üstünü yerel birimden düşer", () => {
  const sales = [
    { paymentType: "nakit", currency: "SYP", total: 200000, payments: [
      { currency: "USD", amount: 20 }, { currency: "SYP", amount: 5000 }], changeGiven: 45000 },
    { paymentType: "nakit", currency: "SYP", total: 10000 },
    { paymentType: "kart", currency: "SYP", total: 99999 }
  ];
  const t = cashByCurrency(sales, "SYP");
  assert.strictEqual(t.USD, 20);
  assert.strictEqual(t.SYP, -30000); // 5000 - 45000 + 10000
});

test("veresiye ekstresi: yürüyen bakiye ve metin", () => {
  const sales = [{ paymentType: "veresiye", customerId: "c1", timestamp: "2026-11-01T10:00:00Z", total: 100, currency: "TRY" },
    { paymentType: "veresiye", customerId: "c2", timestamp: "2026-11-02T10:00:00Z", total: 999, currency: "TRY" }];
  const payments = [{ customerId: "c1", timestamp: "2026-11-03T10:00:00Z", amount: 40 }];
  const e = buildStatementEntries(sales, payments, "c1", "TRY");
  assert.strictEqual(e.length, 2);
  assert.strictEqual(e[1].balance, 60);
  const text = buildStatementText({ name: "Ali", entries: e, debt: 60, currency: "TRY",
    labels: { title: "T", debt: "D", payment: "P", balance: "B" }, dateFmt: () => "x" });
  assert.ok(text.includes("B: ") && text.startsWith("T - Ali"));
});
test("veresiye ekstresi: karışık para biriminde yürüyen bakiye yazılmaz", () => {
  const e = buildStatementEntries([{ paymentType: "veresiye", customerId: "c1", timestamp: "2026-11-01T10:00:00Z", total: 5, currency: "USD" }],
    [{ customerId: "c1", timestamp: "2026-11-02T10:00:00Z", amount: 100 }], "c1", "SYP");
  assert.strictEqual(e[0].balance, null);
});

console.log("\n📦 31-history-conversion.js — geçmiş dönüşümü ve yedek");
function sampleData() {
  return {
    sales: [
      { id: "s1", paymentType: "veresiye", customerId: "c1", total: 100, subtotal: 100, discount: 0, cost: 60, profit: 40, items: [{ name: "A", qty: 2, price: 50, costPrice: 30 }], usdRate: 50 },
      { id: "s2", paymentType: "nakit", total: 85, subtotal: 85, discount: 0, cost: 50, profit: 35, items: [], payments: [{ method: "nakit", currency: "USD", amount: 2, rate: 50, valueLocal: 100 }, { method: "nakit", currency: "TRY", amount: 0, valueLocal: 0 }], cashReceived: 100, changeGiven: 15 },
      { id: "s3", paymentType: "nakit", total: 10, currency: "USD", items: [] }
    ],
    payments: [{ id: "p1", customerId: "c1", amount: 40 }],
    supplierTransactions: [{ id: "t1", type: "debt", amount: 500 }, { id: "t2", type: "payment", amount: 200 }],
    expenses: [{ id: "e1", amount: 75 }],
    returns: [{ id: "r1", totalRefund: 50, items: [{ name: "A", qty: 1, price: 50 }] }],
    zReports: [{ id: "z1", expected: 185, actual: 180, difference: -5 }],
    giftCards: [{ id: "g1", initialAmount: 100, remainingBalance: 60 }]
  };
}
test("convertHistory: ₺→ل.س (kur 1 ₺ = 300): tutarlar çarpılır, USD tutarı değişmez, etiketlenir", () => {
  const d = sampleData();
  const r = convertHistory(d, 300, "TRY", "SYP");
  assert.strictEqual(d.sales[0].total, 30000);
  assert.strictEqual(d.sales[0].items[0].price, 15000);
  assert.strictEqual(d.sales[0].currency, "SYP");
  assert.strictEqual(d.sales[0].convertedFrom.currency, "TRY");
  assert.strictEqual(d.sales[0].convertedFrom.usdRate, 50);
  assert.strictEqual(d.sales[1].payments[0].amount, 2); // USD aynen
  assert.strictEqual(d.sales[1].payments[0].valueLocal, 30000);
  assert.strictEqual(d.sales[1].changeGiven, 4500);
  assert.strictEqual(d.payments[0].amount, 12000);
  assert.strictEqual(d.supplierTransactions[0].amount, 150000);
  assert.strictEqual(d.expenses[0].amount, 22500);
  assert.strictEqual(d.returns[0].totalRefund, 15000);
  assert.strictEqual(d.zReports[0].difference, -1500);
  assert.strictEqual(d.giftCards[0].remainingBalance, 18000);
  assert.strictEqual(r.counts.sales, 2);
  assert.strictEqual(r.skipped, 1); // USD satışı atlandı
  assert.strictEqual(d.sales[2].total, 10);
  assert.ok(verifyConversion(r, 300, "SYP").ok);
});
test("convertHistory: kur 1 USD = 50 ₺ ile ₺→$: 100 ₺ = 2 $ ve doğrulama geçer", () => {
  const d = sampleData();
  const r = convertHistory(d, 1 / 50, "TRY", "USD");
  assert.strictEqual(d.sales[0].total, 2);
  assert.strictEqual(d.supplierTransactions[0].amount, 10);
  assert.ok(verifyConversion(r, 1 / 50, "USD").ok);
});
test("verifyConversion: bozuk dönüşümü yakalar", () => {
  const d = sampleData();
  const r = convertHistory(d, 300, "TRY", "SYP");
  r.sums.supplierDebt.after += 5000;
  const v = verifyConversion(r, 300, "SYP");
  assert.ok(!v.ok);
  assert.strictEqual(v.problems[0].key, "supplierDebt");
});
test("previewConversion gerçek veriye dokunmaz", () => {
  const prevSales = state.sales;
  state.sales = sampleData().sales;
  const p = previewConversion(state, 300, "TRY", "SYP");
  assert.strictEqual(state.sales[0].total, 100);
  assert.strictEqual(p.counts.sales, 2);
  assert.ok(p.verification.ok);
  state.sales = prevSales;
});
test("aynı kayıt iki kez çevrilmez (etiketli kayıt hedef birimdeyse atlanır)", () => {
  const d = sampleData();
  convertHistory(d, 300, "TRY", "SYP");
  const again = convertHistory(d, 300, "TRY", "SYP");
  assert.strictEqual(again.counts.sales, 0);
  assert.strictEqual(d.sales[0].total, 30000);
});
test("tagUntaggedRecords: birimi olmayan kayıtlara birim yazar", () => {
  const d = sampleData();
  const n = tagUntaggedRecords(d, "TRY");
  assert.ok(n >= 8);
  assert.strictEqual(d.sales[0].currency, "TRY");
  assert.strictEqual(d.sales[2].currency, "USD");
});
test("buildFullBackup: borç, tedarikçi, gider, iade, hediye kartı ve kur geçmişini içerir", () => {
  const keys = ["supplierTransactions", "suppliers", "payments", "expenses", "returns", "giftCards", "zReports", "exchangeRates", "currency"];
  const b = buildFullBackup({ ...sampleData(), suppliers: [{ id: "x" }], exchangeRates: [{ rate: 1 }], currency: "TRY", products: [] });
  keys.forEach((k) => assert.ok(k in b, k));
  assert.ok(b.savedAt);
});
test("applyBackupExtras: para birimi ve kur geçmişi geri yüklenir", () => {
  const target = { currency: "SYP", exchangeRates: [], giftCards: [] };
  applyBackupExtras({ currency: "TRY", exchangeRates: [{ rate: 50 }], giftCards: [{ id: "g" }], perKmDeliveryFee: 3 }, target);
  assert.strictEqual(target.currency, "TRY");
  assert.strictEqual(target.exchangeRates.length, 1);
  assert.strictEqual(target.perKmDeliveryFee, 3);
});

function currencyEnv(historyChecked) {
  const els = {};
  const mk = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, textContent: "", innerHTML: "", value: "", checked: true, click() {}, addEventListener() {}, appendChild() {}, remove() {}, setAttribute() {}, querySelector: () => mk(), querySelectorAll: () => [] });
  els.currencyConvertHistoryCheck = Object.assign(mk(), { checked: historyChecked });
  const el = (id) => (els[id] = els[id] || mk());
  globalThis.document = { getElementById: el, createElement: () => mk(), body: { appendChild() {}, removeChild() {} }, querySelector: () => null };
  globalThis.confirm = () => true;
  return el;
}
test("saveCurrencySetting + geçmiş: yedek alınır, borçlar kurla çevrilir (uçtan uca)", async () => {
  const prev = { doc: globalThis.document, confirm: globalThis.confirm, docRef: state.docRef };
  const el = currencyEnv(true);
  let cloudBackup = null;
  state.docRef = { collection: () => ({ doc: (id) => ({ set: async (data) => { cloudBackup = { id, data }; } }) }), set: () => Promise.resolve() };
  try {
    const d = sampleData();
    state.currency = "TRY";
    state.exchangeRates = [];
    state.products = [{ id: "a", name: "A", price: 50, qty: 1, min: 1 }];
    Object.assign(state, { sales: d.sales, payments: d.payments, supplierTransactions: d.supplierTransactions, expenses: d.expenses, returns: d.returns, zReports: d.zReports, giftCards: d.giftCards });
    el("currencySelect").value = "SYP";
    el("currencyConvertCheck").checked = true;
    el("currencyConvertRate").value = "300";
    saveCurrencySetting();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(cloudBackup && cloudBackup.id.startsWith("pre-convert-"));
    assert.strictEqual(cloudBackup.data.supplierTransactions[0].amount, 500); // yedek ESKİ değerleri tutar
    assert.strictEqual(cloudBackup.data.sales[0].total, 100);
    assert.strictEqual(state.currency, "SYP");
    assert.strictEqual(state.sales[0].total, 30000);
    assert.strictEqual(state.supplierTransactions[0].amount, 150000);
    assert.strictEqual(state.payments[0].amount, 12000);
    assert.strictEqual(state.products[0].price, 15000);
  } finally {
    Object.assign(state, { currency: "TRY", exchangeRates: [], products: [], sales: [], payments: [], supplierTransactions: [], expenses: [], returns: [], zReports: [], giftCards: [], docRef: prev.docRef });
    globalThis.document = prev.doc;
    globalThis.confirm = prev.confirm;
  }
});
test("saveCurrencySetting + geçmiş: yedek alınamazsa HİÇBİR ŞEY değişmez", async () => {
  const prev = { doc: globalThis.document, confirm: globalThis.confirm, docRef: state.docRef };
  const el = currencyEnv(true);
  const origCreate = globalThis.document.createElement;
  globalThis.document.createElement = (tag) => { if (tag === "a") throw new Error("indirme yok"); return origCreate(tag); };
  state.docRef = { collection: () => ({ doc: () => ({ set: async () => { throw new Error("boyut"); } }) }), set: () => Promise.resolve() };
  try {
    state.currency = "TRY";
    state.supplierTransactions = [{ id: "t1", type: "debt", amount: 500 }];
    state.products = [{ id: "a", name: "A", price: 50, qty: 1, min: 1 }];
    el("currencySelect").value = "SYP";
    el("currencyConvertCheck").checked = true;
    el("currencyConvertRate").value = "300";
    saveCurrencySetting();
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(state.currency, "TRY");
    assert.strictEqual(state.supplierTransactions[0].amount, 500);
    assert.strictEqual(state.products[0].price, 50);
  } finally {
    Object.assign(state, { currency: "TRY", products: [], supplierTransactions: [], docRef: prev.docRef });
    globalThis.document = prev.doc;
    globalThis.confirm = prev.confirm;
  }
});
test("saveCurrencySetting: geçmiş dönüştürülmezse eski kayıtlar etiketlenir (karışmaz)", () => {
  const prev = { doc: globalThis.document, confirm: globalThis.confirm };
  const el = currencyEnv(false);
  try {
    state.currency = "TRY";
    state.sales = [{ id: "s", total: 100, items: [], paymentType: "nakit" }];
    el("currencySelect").value = "SYP";
    el("currencyConvertCheck").checked = false;
    saveCurrencySetting();
    assert.strictEqual(state.currency, "SYP");
    assert.strictEqual(state.sales[0].total, 100);
    assert.strictEqual(state.sales[0].currency, "TRY");
  } finally {
    Object.assign(state, { currency: "TRY", sales: [] });
    globalThis.document = prev.doc;
    globalThis.confirm = prev.confirm;
  }
});

console.log("\n📦 32-image-storage.js + r2-worker — görsel depolama");
function withImageEnv(workerUrl, fn) {
  return async () => {
    const prev = { cfg: globalThis.imageConfig, fetch: globalThis.fetch, user: state.currentUser, docRef: state.docRef, orig: state.originalDocRef };
    globalThis.imageConfig = { workerUrl };
    state.currentUser = { getIdToken: async () => "TOKEN" };
    state.docRef = { id: "biz123456789", set: async () => {} };
    state.originalDocRef = null;
    try {
      await fn();
    } finally {
      globalThis.imageConfig = prev.cfg;
      globalThis.fetch = prev.fetch;
      state.currentUser = prev.user;
      state.docRef = prev.docRef;
      state.originalDocRef = prev.orig;
    }
  };
}
test("normalizeWorkerUrl: https:// yoksa ekler, sondaki / ve boşluğu atar", () => {
  assert.strictEqual(normalizeWorkerUrl("bakkal-images.abc.workers.dev"), "https://bakkal-images.abc.workers.dev");
  assert.strictEqual(normalizeWorkerUrl("  https://x.workers.dev/ "), "https://x.workers.dev");
  assert.strictEqual(normalizeWorkerUrl(""), "");
});
test("bozuk resim adresi hatırlanır: ürün satırında <img> yerine yer tutucu çizilir", () => {
  const p = { id: "p1", name: "A", category: "c", price: 5, qty: 3, min: 1, unit: "adet", image: "https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media" };
  clearBrokenImages();
  assert.ok(productRowHtml(p).includes("<img"));
  markImageBroken(p.image);
  assert.ok(isImageBroken(p.image));
  const html = productRowHtml(p);
  assert.ok(!html.includes("<img") && html.includes("product-thumb-placeholder"));
  clearBrokenImages();
});
test("summarizeByStaff: personele ve ödeme türüne göre toplar, eski satışlar belirtilmemiş", () => {
  const sales = [
    { staffId: "a", staffName: "Ali", total: 100, paymentType: "nakit", currency: "SYP" },
    { staffId: "a", staffName: "Ali", total: 50, paymentType: "veresiye", currency: "SYP" },
    { staffId: "owner", staffName: "Sahip", total: 500, paymentType: "kart", currency: "SYP" },
    { total: 20, paymentType: "nakit" }
  ];
  const r = summarizeByStaff(sales, "SYP", "?");
  assert.strictEqual(r[0].staffId, "owner");
  const ali = r.find((x) => x.staffId === "a");
  assert.strictEqual(ali.count, 2);
  assert.strictEqual(ali.byCurrency.SYP.total, 150);
  assert.strictEqual(ali.byCurrency.SYP.veresiye, 50);
  assert.strictEqual(r.find((x) => x.staffId === "unknown").name, "?");
});
test("kasa açılışı: dolar kurla çevrilir, aynı gün tekrar girilince güncellenir, kur yoksa hata", () => {
  const key = dayKey(new Date(2026, 10, 22));
  assert.strictEqual(key, "2026-11-22");
  const a = upsertOpening([], { key, local: "50000", usd: "10", rate: "12000", by: "Ali" });
  assert.strictEqual(openingValueLocal(a.entry), 170000);
  const b = upsertOpening(a.sessions, { key, local: "1000", usd: "", rate: "", by: "Ali" });
  assert.strictEqual(b.sessions.length, 1);
  assert.strictEqual(openingValueLocal(getOpeningFor(b.sessions, key)), 1000);
  assert.strictEqual(upsertOpening([], { key, local: "", usd: "5", rate: "" }).error, "rate");
  assert.strictEqual(openingValueLocal(null), 0);
});
test("fire kaydı: değer alış fiyatından, stoktan fazlası ve geçersiz neden reddedilir", () => {
  const p = { id: "p1", name: "Süt", qty: 10, unit: "adet", costPrice: 12.5 };
  const ok = buildWasteRecord({ product: p, qty: "3", reason: "broken", currency: "TRY", by: "Ali" });
  assert.strictEqual(ok.record.value, 37.5);
  assert.strictEqual(buildWasteRecord({ product: p, qty: 11, reason: "broken" }).error, "stock");
  assert.strictEqual(buildWasteRecord({ product: p, qty: 0, reason: "broken" }).error, "qty");
  assert.strictEqual(buildWasteRecord({ product: p, qty: 1, reason: "x" }).error, "reason");
  const s = summarizeWaste([ok.record, { reason: "broken", qty: 1, value: 10, currency: "TRY" }, { reason: "lost", qty: 2, value: 5, currency: "USD" }]);
  assert.strictEqual(s.count, 3);
  assert.strictEqual(s.byReason.broken.qty, 4);
  assert.strictEqual(s.byReason.broken.value.TRY, 47.5);
  assert.strictEqual(s.byCurrency.USD, 5);
});
test("toplu fiyat: yüzde, sabit tutar, yuvarlama, alt sınır", () => {
  assert.strictEqual(computeNewValue(10000, { mode: "percent", change: 10, rounding: 0, currency: "SYP" }), 11000);
  assert.strictEqual(computeNewValue(10000, { mode: "percent", change: 12.34, rounding: 100, currency: "SYP" }), 11200);
  assert.strictEqual(computeNewValue(55, { mode: "percent", change: 10, rounding: 0, currency: "TRY" }), 60.5);
  assert.strictEqual(computeNewValue(100, { mode: "amount", change: -30, rounding: 0, currency: "SYP" }), 70);
  assert.strictEqual(computeNewValue(100, { mode: "percent", change: -100, rounding: 0, currency: "SYP" }), 1); // 0'a düşmez
  assert.strictEqual(computeNewValue(0, { mode: "percent", change: 10, rounding: 0, currency: "SYP" }), 0);
});
test("toplu fiyat: kategori, hedef, uygula ve geri al", () => {
  const products = [
    { id: "a", name: "A", category: "İçecek", price: 100, costPrice: 60, discountedPrice: 90 },
    { id: "b", name: "B", category: "Süt", price: 200, costPrice: 120, bulkDiscountType: "amount", bulkDiscountValue: 20 },
    { id: "c", name: "C", category: "İçecek", price: 0, costPrice: 0 }
  ];
  const opts = { mode: "percent", change: 10, target: "price", category: "", rounding: 0, currency: "SYP" };
  const all = planBulkUpdate(products, opts);
  assert.strictEqual(all.length, 2); // fiyatı 0 olan atlanır
  assert.strictEqual(planBulkUpdate(products, { ...opts, category: "Süt" }).length, 1);
  assert.strictEqual(planBulkUpdate(products, { ...opts, target: "cost" })[0].changes[0].field, "costPrice");
  const snap = applyPlan(products, all);
  assert.strictEqual(products[0].price, 110);
  assert.strictEqual(products[0].discountedPrice, 99);
  assert.strictEqual(products[1].bulkDiscountValue, 22);
  assert.strictEqual(products[0].costPrice, 60); // alış fiyatına dokunulmadı
  assert.strictEqual(restoreSnapshot(products, snap), 2);
  assert.strictEqual(products[0].price, 100);
  assert.strictEqual(products[1].bulkDiscountValue, 20);
});
test("veresiye limiti: sınır, 0 = sınırsız, kalan limit", () => {
  assert.ok(!checkLimit({ debt: 0, add: 500, limit: 0 }).exceeds);
  assert.ok(!checkLimit({ debt: 400, add: 100, limit: 500 }).exceeds);
  const r = checkLimit({ debt: 400, add: 101, limit: 500 });
  assert.ok(r.exceeds);
  assert.strictEqual(r.available, 100);
  assert.deepStrictEqual(normalizeCreditSettings({ enabled: 1, limit: "-5", dueDays: "7.8", mode: "x" }), { enabled: true, limit: 0, dueDays: 7, mode: "block" });
});
test("veresiye vadesi: ödemeler en eski borçtan düşer, gecikme ve liste", () => {
  const day = 86400000;
  const now = new Date("2026-11-23T12:00:00Z").getTime();
  const sales = [
    { id: "s1", paymentType: "veresiye", customerId: "c1", total: 100, timestamp: new Date(now - 40 * day).toISOString() },
    { id: "s2", paymentType: "veresiye", customerId: "c1", total: 50, timestamp: new Date(now - 5 * day).toISOString() },
    { id: "s3", paymentType: "veresiye", customerId: "c2", total: 30, timestamp: new Date(now - 2 * day).toISOString() }
  ];
  const payments = [{ customerId: "c1", amount: 60 }];
  const items = openDebtItems(sales, payments, "c1", "SYP");
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].remaining, 40); // ödeme eski borçtan düştü
  const info = overdueInfo(items, 30, now);
  assert.strictEqual(info.overdueAmount, 40);
  assert.strictEqual(info.oldestDays, 10);
  assert.strictEqual(overdueInfo(items, 0, now).overdueAmount, 0);
  const list = listOverdueCustomers([{ id: "c1", name: "A" }, { id: "c2", name: "B" }], sales, payments, 30, "SYP", now);
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].customer.id, "c1");
  assert.strictEqual(list[0].debt, 90);
});
test("fiş: ayar normalleştirme ve belge içeriği", () => {
  assert.deepStrictEqual(normalizeReceiptSettings({ enabled: 1, connection: "x", paper: "80", baud: 5, lang: "ar" }).connection, "system");
  const n = normalizeReceiptSettings({ paper: "80", baud: "115200", lang: "zz" });
  assert.strictEqual(n.paper, 80);
  assert.strictEqual(n.baud, 115200);
  assert.strictEqual(n.lang, "auto");
  const sale = { id: "abc123xyz", timestamp: "2026-11-23T10:00:00Z", currency: "TRY", paymentType: "veresiye", customerName: "Ali", staffName: "Sara", subtotal: 100, discount: 10, total: 90, items: [{ name: "Ekmek", qty: 2, price: 50, unit: "adet" }] };
  const doc = buildReceipt(sale, { lang: "ar", shopName: "Bakkal", footer: "" });
  assert.strictEqual(doc[0].text, "Bakkal");
  assert.ok(doc.some((e) => e.t === "item" && e.name === "Ekmek"));
  assert.ok(doc.some((e) => e.k === "الخصم"));
  assert.ok(doc.some((e) => e.k === "دين"));
  assert.strictEqual(doc[doc.length - 1].text, "شكراً لزيارتكم");
});
test("fiş: raster ve ESC/POS komutları", () => {
  // 10x2 piksel: ilk satır tamamen siyah, ikinci beyaz
  const w = 10, h = 2, px = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let x = 0; x < w; x++) { px[x * 4] = 0; px[x * 4 + 1] = 0; px[x * 4 + 2] = 0; }
  const r = rasterFromRGBA(px, w, h);
  assert.strictEqual(r.bytesPerRow, 2);
  assert.deepStrictEqual(Array.from(r.data), [0xff, 0xc0, 0, 0]);
  const out = escposFromRaster(r, h, { band: 96, cut: true });
  assert.deepStrictEqual(Array.from(out.slice(0, 2)), [0x1b, 0x40]);
  assert.deepStrictEqual(Array.from(out.slice(2, 10)), [0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]);
  assert.deepStrictEqual(Array.from(out.slice(-4)), [0x1d, 0x56, 0x42, 0]);
  // bantlama: 200 satır → 3 GS v 0 bloğu
  const big = escposFromRaster({ data: new Uint8Array(2 * 200), bytesPerRow: 2 }, 200, { band: 96 });
  let n = 0;
  for (let i = 0; i < big.length - 2; i++) if (big[i] === 0x1d && big[i + 1] === 0x76 && big[i + 2] === 0x30) n++;
  assert.strictEqual(n, 3);
});
test("merkez paneli: şube özeti, toplamlar, uyarılar, karşılaştırma", () => {
  const now = new Date("2026-11-26T16:00:00").getTime();
  const A = { uid: "a", branchName: "A", currency: "TRY", products: [
    { name: "Süt", barcode: "1", qty: 0, min: 5, price: 10, costPrice: 6 },
    { name: "Ekmek", qty: 3, min: 5, price: 5, costPrice: 3 },
    { name: "Su", qty: 50, min: 5, price: 2, costPrice: 1 }],
    sales: [{ timestamp: "2026-11-26T10:00:00", total: 100, profit: 30 }, { timestamp: "2026-11-02T10:00:00", total: 50, profit: 10 }],
    expenses: [{ timestamp: "2026-11-05T10:00:00", amount: 20 }], supplierTransactions: [{ type: "debt", timestamp: "2026-11-06T10:00:00", amount: 70 }, { type: "payment", timestamp: "2026-11-06T10:00:00", amount: 40 }] };
  const B = { uid: "b", branchName: "B", currency: "USD", products: [{ name: "Süt", barcode: "1", qty: 8, min: 5, price: 1, costPrice: 0.5 }], sales: [] };
  const sa = summarizeBranch(A, "TRY", now);
  assert.strictEqual(sa.outCount, 1);
  assert.strictEqual(sa.lowCount, 1);
  assert.strictEqual(sa.totalQty, 53);
  assert.strictEqual(sa.stockCost, 3 * 3 + 50 * 1);
  assert.strictEqual(sa.todaySales, 100);
  assert.strictEqual(sa.monthProfit, 40);
  assert.strictEqual(sa.monthExpenses, 20);
  assert.strictEqual(sa.monthPurchases, 70);
  const sb = summarizeBranch(B, "TRY", now);
  assert.deepStrictEqual(moneyTotals([sa, sb], "todaySales"), { TRY: 100, USD: 0 });
  assert.strictEqual(chainTotals([sa, sb]).productCount, 4);
  const alerts = criticalAlerts([sa, sb], now);
  assert.ok(alerts.some((a) => a.type === "out" && a.severity === "high" && a.branch === "A"));
  assert.ok(alerts.some((a) => a.type === "nosales" && a.branch === "B"));
  const rows = compareStock([A, B], {});
  const sut = rows.find((r) => r.name === "Süt");
  assert.strictEqual(sut.perBranch.a.qty, 0);
  assert.strictEqual(sut.perBranch.b.qty, 8);
  assert.strictEqual(sut.total, 8);
  assert.strictEqual(compareStock([A, B], { onlyProblem: true }).length, 2);
  assert.strictEqual(compareStock([A, B], { query: "su" }).length, 1);
});
test("yönetim paneli: durum, listeler, çubuk ölçeği, filtre", () => {
  const A = { uid: "a", branchName: "A", products: [{ name: "Süt", qty: 0, min: 5 }, { name: "Ekmek", qty: 1, min: 5 }, { name: "Su", qty: 9, min: 5 }], auditLog: [{ timestamp: "2026-11-01T10:00:00Z", action: "x", actor: "Ali" }, { timestamp: "2026-11-03T10:00:00Z", action: "y", actor: "Sara" }] };
  const B = { uid: "b", branchName: "B", products: [{ name: "süt", qty: 0, min: 5 }, { name: "Çay", qty: 4, min: 8 }], auditLog: [{ timestamp: "2026-11-02T10:00:00Z", action: "z", actor: "Can" }] };
  assert.strictEqual(filterBranches([A, B], "b").length, 1);
  assert.strictEqual(filterBranches([A, B], "all").length, 2);
  assert.strictEqual(branchStatus({ productCount: 10, outCount: 2, lowCount: 0 }), "critical");
  assert.strictEqual(branchStatus({ productCount: 10, outCount: 1, lowCount: 0 }), "attention");
  assert.strictEqual(branchStatus({ productCount: 10, outCount: 0, lowCount: 0 }), "ok");
  const low = topLowProducts([A, B]);
  assert.deepStrictEqual(low.map((r) => r.name), ["Ekmek", "Çay"]);
  const out = outOfStockProducts([A, B]);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].branches.length, 2);
  assert.strictEqual(needOrderCount([A, B]), 3);
  assert.deepStrictEqual(recentOperations([A, B]).map((o) => o.action), ["y", "z", "x"]);
  const bars = scaleBars([{ uid: "a", currency: "TRY", monthSales: 50 }, { uid: "b", currency: "TRY", monthSales: 100 }, { uid: "c", currency: "SYP", monthSales: 10 }], "monthSales");
  assert.strictEqual(bars.get("a"), 50);
  assert.strictEqual(bars.get("b"), 100);
  assert.strictEqual(bars.get("c"), 100);
});
test("akıllı asistan: hız, bitiş tahmini, fazla stok, transfer, tedarikçi, maliyet etkisi", () => {
  const now = new Date("2026-11-26T12:00:00Z").getTime();
  const ago = (d) => new Date(now - d * 86400000).toISOString();
  // A: Su (id a1) günde 1 adet satıyor, 1000 adet stok → fazla. Çay (a2) hiç satmıyor → ölü.
  const saleA = (d, qty, cost, price, id = "a1", name = "Su") => ({ timestamp: ago(d), items: [{ productId: id, name, qty, price, costPrice: cost }] });
  const A = { uid: "A", branchName: "Kadıköy", currency: "TRY", suppliers: [{ id: "s1", name: "Toptan1" }],
    products: [{ id: "a1", name: "Su", barcode: "111", qty: 1000, min: 10, costPrice: 4, price: 6, supplierId: "s1" }, { id: "a2", name: "Çay", qty: 50, min: 5, costPrice: 20, price: 30 }],
    sales: [] };
  for (let d = 1; d <= 30; d++) A.sales.push(saleA(d, 1, d <= 30 && d > 30 ? 3 : 4, 6));
  const B = { uid: "B", branchName: "Antep", currency: "TRY", suppliers: [{ id: "s9", name: "Toptan2" }],
    products: [{ id: "b1", name: "Su", barcode: "111", qty: 2, min: 10, costPrice: 5, price: 6, supplierId: "s9" }], sales: [] };
  for (let d = 1; d <= 30; d++) B.sales.push(saleA(d, 2, 5, 6, "b1"));
  const rows = [...analyzeBranch(A, now), ...analyzeBranch(B, now)];
  const a1 = rows.find((r) => r.productId === "a1");
  assert.strictEqual(a1.avgDaily, 1);
  assert.strictEqual(a1.daysLeft, 1000);
  const b1 = rows.find((r) => r.productId === "b1");
  assert.strictEqual(b1.avgDaily, 2);
  assert.strictEqual(b1.daysLeft, 1);
  assert.strictEqual(fastMovers(rows, 1).find((r) => r.branchUid === "B").name, "Su");
  const soon = runningOutSoon(rows, 7, now);
  assert.strictEqual(soon.length, 1);
  assert.strictEqual(soon[0].branchUid, "B");
  const over = overstock(rows, 60);
  assert.strictEqual(over.find((r) => r.productId === "a1").excess, 940);
  assert.ok(over.find((r) => r.productId === "a2").dead);
  const tr = transferSuggestions(rows, { horizonDays: 7, coverDays: 60 });
  assert.strictEqual(tr.length, 1);
  assert.strictEqual(tr[0].qty, 26); // 2/gün × 14 gün − 2 stok
  assert.strictEqual(tr[0].from.branchUid, "A");
  assert.strictEqual(tr[0].to.branchUid, "B");
  const cmp = supplierComparison(rows);
  assert.strictEqual(cmp.length, 1);
  assert.strictEqual(cmp[0].best.branchName, "Kadıköy");
  assert.strictEqual(cmp[0].others[0].extraPct, 25);
  assert.strictEqual(cmp[0].others[0].saving, 60); // (5−4) × 60 adet (son 30 gün)
  // maliyet etkisi: önceki 30 gün maliyet 4, son 30 gün maliyet 5, satış fiyatı 6 sabit
  const C = { uid: "C", branchName: "C", currency: "TRY", products: [], sales: [] };
  for (let d = 1; d <= 30; d++) C.sales.push(saleA(d, 1, 5, 6, "c1", "Süt"));
  for (let d = 31; d <= 59; d++) C.sales.push(saleA(d, 1, 4, 6, "c1", "Süt"));
  const imp = costImpact(C, now);
  assert.strictEqual(imp.length, 1);
  assert.strictEqual(imp[0].changePct, 25);
  assert.strictEqual(imp[0].profitEffect, -30);
  assert.strictEqual(imp[0].priceStale, true);
  assert.strictEqual(imp[0].marginBefore, 33.3);
  assert.strictEqual(imp[0].marginAfter, 16.7);
});
test("buildImageUrl / isLegacyStorageUrl", () => {
  assert.strictEqual(buildImageUrl("https://w.dev", "product-images/b/p.jpg", 5), "https://w.dev/img/product-images/b/p.jpg?v=5");
  assert.ok(isLegacyStorageUrl("https://firebasestorage.googleapis.com/v0/b/x/o/y?alt=media"));
  assert.ok(!isLegacyStorageUrl("https://w.workers.dev/img/a/b/c.jpg?v=1"));
  assert.ok(!isLegacyStorageUrl(""));
});
test("uploadImage: R2 ayarlıysa Worker'a PUT eder, belirteç ve adres doğru", withImageEnv("https://w.workers.dev/", async () => {
  let call = null;
  globalThis.fetch = async (url, init) => { call = { url, init }; return { ok: true, status: 200 }; };
  const url = await uploadImage("product-images/biz123456789/p1.jpg", new Blob(["x"], { type: "image/jpeg" }));
  assert.strictEqual(call.url, "https://w.workers.dev/img/product-images/biz123456789/p1.jpg");
  assert.strictEqual(call.init.method, "PUT");
  assert.strictEqual(call.init.headers.Authorization, "Bearer TOKEN");
  assert.ok(url.startsWith("https://w.workers.dev/img/product-images/biz123456789/p1.jpg?v="));
}));
test("uploadImage: R2 ayarı boşsa eski Firebase Storage yolu kullanılır", withImageEnv("", async () => {
  const prevStorage = state.storage;
  const calls = [];
  state.storage = { ref: (path) => ({ put: async () => calls.push(path), getDownloadURL: async () => "https://firebasestorage.googleapis.com/x" }) };
  const url = await uploadImage("product-images/b/p.jpg", new Blob(["x"]));
  state.storage = prevStorage;
  assert.deepStrictEqual(calls, ["product-images/b/p.jpg"]);
  assert.ok(url.includes("firebasestorage"));
}));
test("uploadImage: sunucu hata dönerse fırlatır", withImageEnv("https://w.workers.dev", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 403 });
  await assert.rejects(() => uploadImage("product-images/b/p.jpg", new Blob(["x"])));
}));
test("migrateImagesToR2: eski adresleri taşır, yenileri atlar", withImageEnv("https://w.workers.dev", async () => {
  const prevProducts = state.products;
  state.products = [
    { id: "pa1", name: "A", image: "https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media" },
    { id: "pb1", name: "B", image: "https://w.workers.dev/img/product-images/biz123456789/pb1.jpg?v=1" },
    { id: "pc1", name: "C" }
  ];
  globalThis.fetch = async (url, init) => (init && init.method === "PUT" ? { ok: true, status: 200 } : { ok: true, status: 200, blob: async () => new Blob(["img"], { type: "image/jpeg" }) });
  const r = await migrateImagesToR2();
  const moved = state.products[0].image;
  state.products = prevProducts;
  assert.strictEqual(r.migrated, 1);
  assert.strictEqual(r.skipped, 1);
  assert.ok(moved.startsWith("https://w.workers.dev/img/product-images/biz123456789/pa1.jpg?v="));
}));
test("migrateImagesToR2: eski depo 402 veriyorsa durur ve hiçbir adresi bozmaz", withImageEnv("https://w.workers.dev", async () => {
  const prevProducts = state.products;
  const old = "https://firebasestorage.googleapis.com/v0/b/x/o/a?alt=media";
  state.products = Array.from({ length: 12 }, (_, i) => ({ id: "p" + i + "xxxx", name: "P" + i, image: old }));
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return { ok: false, status: 402 }; };
  const r = await migrateImagesToR2();
  const intact = state.products.every((p) => p.image === old);
  state.products = prevProducts;
  assert.ok(r.aborted);
  assert.strictEqual(r.migrated, 0);
  assert.ok(intact);
  assert.ok(fetches < 12);
}));

function r2Env() {
  const store = new Map();
  return {
    store,
    IMAGES: {
      get: async (k) => (store.has(k) ? { body: store.get(k).data, httpMetadata: { contentType: store.get(k).type }, httpEtag: '"e"' } : null),
      put: async (k, data, opt) => store.set(k, { data, type: opt.httpMetadata.contentType }),
      delete: async (k) => store.delete(k)
    },
    FIREBASE_PROJECT_ID: "bakkal-stok"
  };
}
const imgReq = (method, path, opts = {}) => new Request("https://w.dev" + path, { method, ...opts });
test("worker: yetkisiz PUT 403, yetkili PUT kaydeder, GET herkese açık", async () => {
  const env = r2Env();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => ({ status: init && init.headers && init.headers.Authorization === "Bearer GOOD" ? 200 : 403 });
  try {
    const path = "/img/product-images/biz123456789/p1.jpg";
    let res = await worker.fetch(imgReq("PUT", path, { body: "abc", headers: { "Content-Type": "image/jpeg" } }), env);
    assert.strictEqual(res.status, 403);
    res = await worker.fetch(imgReq("PUT", path, { body: "abc", headers: { "Content-Type": "image/jpeg", Authorization: "Bearer BAD" } }), env);
    assert.strictEqual(res.status, 403);
    assert.ok((await res.json()).reason.includes("Firestore 403"));
    const noVar = await worker.fetch(imgReq("PUT", path, { body: "abc", headers: { "Content-Type": "image/jpeg", Authorization: "Bearer GOOD" } }), { ...env, FIREBASE_PROJECT_ID: "" });
    assert.ok((await noVar.json()).reason.includes("FIREBASE_PROJECT_ID"));
    res = await worker.fetch(imgReq("PUT", path, { body: "abc", headers: { "Content-Type": "image/jpeg", Authorization: "Bearer GOOD" } }), env);
    assert.strictEqual(res.status, 200);
    res = await worker.fetch(imgReq("GET", path), env);
    assert.strictEqual(res.status, 200);
    assert.ok(res.headers.get("Cache-Control").includes("immutable"));
    assert.strictEqual(await res.text(), "abc");
  } finally {
    globalThis.fetch = prevFetch;
  }
});
test("worker: geçersiz yol, tür ve boyut reddedilir; CORS ön kontrolü çalışır", async () => {
  const env = r2Env();
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ status: 200 });
  try {
    const auth = { Authorization: "Bearer GOOD" };
    assert.strictEqual((await worker.fetch(imgReq("GET", "/img/../../etc/passwd"), env)).status, 404);
    assert.strictEqual((await worker.fetch(imgReq("GET", "/img/other/biz123456789/p.jpg"), env)).status, 404);
    assert.strictEqual((await worker.fetch(imgReq("PUT", "/img/product-images/biz123456789/p.jpg", { body: "x", headers: { ...auth, "Content-Type": "text/html" } }), env)).status, 415);
    assert.strictEqual((await worker.fetch(imgReq("PUT", "/img/product-images/biz123456789/p.jpg", { body: new Uint8Array(1024 * 1024 + 1), headers: { ...auth, "Content-Type": "image/jpeg" } }), env)).status, 413);
    const pre = await worker.fetch(imgReq("OPTIONS", "/img/product-images/biz123456789/p.jpg"), env);
    assert.strictEqual(pre.status, 204);
    assert.ok(pre.headers.get("Access-Control-Allow-Methods").includes("PUT"));
    assert.strictEqual((await worker.fetch(imgReq("GET", "/img/product-images/biz123456789/yok.jpg"), env)).status, 404);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test("PIN: özetlenir, doğrulanır, düz metin saklanmaz", async () => {
  const h = await hashPin("1234");
  assert.ok(isHashedPin(h));
  assert.ok(!h.includes("1234"));
  assert.strictEqual(await verifyPin("1234", h), true);
  assert.strictEqual(await verifyPin("1235", h), false);
  assert.notStrictEqual(await hashPin("1234"), h); // tuz farklı
});

test("PIN: eski düz metin PIN hâlâ doğrulanır; boş PIN reddedilir", async () => {
  assert.strictEqual(await verifyPin("4321", "4321"), true);
  assert.strictEqual(await verifyPin("0000", "4321"), false);
  assert.strictEqual(await verifyPin("", ""), false);
});

test("PIN: deneme sınırı kalıcı ve artan", () => {
  assert.strictEqual(lockDelayFor(4), 0);
  assert.strictEqual(lockDelayFor(5), 30000);
  assert.strictEqual(lockDelayFor(10), 60000);
  assert.ok(lockDelayFor(500) <= 15 * 60000);
  clearPinFailures("u1");
  const t0 = 1000000;
  for (let i = 0; i < 4; i++) assert.strictEqual(registerPinFailure("u1", t0), 0);
  assert.strictEqual(registerPinFailure("u1", t0), 30000);
  assert.strictEqual(lockRemainingMs("u1", t0 + 1000), 29000);
  assert.strictEqual(lockRemainingMs("u1", t0 + 31000), 0);
  assert.strictEqual(lockRemainingMs("u2", t0), 0);
  clearPinFailures("u1");
  assert.strictEqual(lockRemainingMs("u1", t0), 0);
});

test("Yedek doğrulama: geçerli yedek geçer, bozuk yedek reddedilir", () => {
  assert.strictEqual(validateBackup({ products: [{ name: "Süt", qty: 3, price: 10 }], sales: [{ items: [], total: 5 }] }).ok, true);
  assert.strictEqual(validateBackup({}).ok, true);
  assert.strictEqual(validateBackup(null).ok, false);
  assert.strictEqual(validateBackup([]).ok, false);
  assert.strictEqual(validateBackup({ products: "x" }).ok, false);
  assert.strictEqual(validateBackup({ products: [{ qty: 1 }] }).ok, false);
  assert.strictEqual(validateBackup({ products: [{ name: "a", price: "10" }] }).ok, false);
  assert.strictEqual(validateBackup({ sales: [{ total: 1 }] }).ok, false);
  assert.strictEqual(validateBackup({ customers: [5] }).ok, false);
});

test("Belge boyutu: seviyeler ve tahmin", () => {
  assert.strictEqual(sizeLevel(0), "ok");
  assert.strictEqual(sizeLevel(DOC_LIMIT_BYTES * 0.79), "ok");
  assert.strictEqual(sizeLevel(DOC_LIMIT_BYTES * 0.8), "warn");
  assert.strictEqual(sizeLevel(DOC_LIMIT_BYTES * 0.92), "danger");
  assert.ok(estimateDocBytes({ products: [{ name: "a" }] }) > 10);
});

test("Transfer: depodan sonra raftan düşer, alan şubede artar, girdi değişmez", () => {
  const src = [{ id: "a", name: "Süt", barcode: "111", qty: 5, warehouseQty: 3, unit: "adet", price: 10, costPrice: 7, min: 2 }];
  const dst = [{ id: "x", name: "Süt", barcode: "111", qty: 1, unit: "adet" }];
  const snapshot = JSON.stringify([src, dst]);
  const r = applyTransfer(src, dst, "b:111", 5);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.src[0].warehouseQty, 0);
  assert.strictEqual(r.src[0].qty, 3); // 3 depodan, 2 raftan
  assert.strictEqual(r.dst[0].qty, 6);
  assert.strictEqual(r.out.before, 8);
  assert.strictEqual(r.out.after, 3);
  assert.strictEqual(JSON.stringify([src, dst]), snapshot);
});

test("Transfer: alan şubede ürün yoksa yeni ürün açılır", () => {
  const src = [{ id: "a", name: "Un", qty: 10, unit: "kg", price: 20, costPrice: 15, min: 3, category: "Gıda" }];
  const r = applyTransfer(src, [], "n:un", 2.5);
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.dst.length, 1);
  assert.strictEqual(r.dst[0].qty, 2.5);
  assert.strictEqual(r.dst[0].costPrice, 15);
  assert.strictEqual(r.dst[0].category, "Gıda");
  assert.notStrictEqual(r.dst[0].id, "a");
  assert.strictEqual(r.in.created, true);
});

test("Transfer: fazla stok, geçersiz miktar, olmayan ürün reddedilir", () => {
  const src = [{ id: "a", name: "Süt", barcode: "1", qty: 2, unit: "adet" }];
  assert.strictEqual(applyTransfer(src, [], "b:1", 3).error, "stock");
  assert.strictEqual(applyTransfer(src, [], "b:1", 0).error, "qty");
  assert.strictEqual(applyTransfer(src, [], "b:1", 1.5).error, "qty"); // adet tam sayı olmalı
  assert.strictEqual(applyTransfer(src, [], "b:1", -1).error, "qty");
  assert.strictEqual(applyTransfer(src, [], "b:9", 1).error, "missing");
  assert.strictEqual(normalizeQty(1.2345, "kg"), 1.235);
  assert.strictEqual(normalizeQty("abc", "kg"), null);
});

test("Transfer: aynı şube ve farklı para birimi engellenir", () => {
  const A = { uid: "A", branchName: "A", currency: "TRY", products: [{ name: "Süt", qty: 5, unit: "adet" }] };
  const B = { uid: "B", branchName: "B", currency: "TRY", products: [] };
  const C = { uid: "C", branchName: "C", currency: "SYP", products: [] };
  assert.strictEqual(checkTransfer(A, A, "n:süt", 1).error, "same");
  assert.strictEqual(checkTransfer(A, C, "n:süt", 1).error, "currency");
  assert.strictEqual(checkTransfer(A, B, "n:süt", 1).ok, true);
  const rec = buildTransferRecord({ from: A, to: B, product: A.products[0], qty: 1, actor: "Patron" });
  assert.strictEqual(rec.status, "completed");
  assert.strictEqual(rec.key, productKey(A.products[0]));
});

test("Birleşik sipariş: ihtiyaç hız ve minimuma göre, koli yuvarlama", () => {
  const now = Date.parse("2026-12-01T12:00:00Z");
  const day = (d) => new Date(now - d * 86400000).toISOString();
  const branch = {
    uid: "A", branchName: "Merkez", currency: "TRY",
    suppliers: [{ id: "s1", name: "Toptan A" }],
    products: [
      { id: "p1", name: "Süt", barcode: "1", qty: 5, unit: "adet", min: 2, costPrice: 10, supplierId: "s1", caseSize: 12 },
      { id: "p2", name: "Tuz", qty: 1, min: 4, unit: "adet", costPrice: 3 },
      { id: "p3", name: "Bol", qty: 500, min: 2, unit: "adet" }
    ],
    sales: [{ id: "x", timestamp: day(1), items: [{ id: "p1", name: "Süt", qty: 30 }], total: 1 }]
  };
  const rows = branchNeeds(branch, {}, now);
  const sut = rows.find((r) => r.name === "Süt");
  assert.ok(sut && sut.orderQty > 0 && sut.orderQty % 12 === 0, "koli katı");
  assert.strictEqual(sut.supplier, "Toptan A");
  const tuz = rows.find((r) => r.name === "Tuz");
  assert.strictEqual(tuz.reason, "min");
  assert.strictEqual(tuz.orderQty, 7); // min*2 - stok
  assert.ok(!rows.find((r) => r.name === "Bol"));
});

test("Birleşik sipariş: şubeler toplanır, para birimi karışmaz, tedarikçiye göre gruplanır", () => {
  const row = (uid, name, qty, cost, sup, cur = "TRY") => ({ branchUid: uid, branchName: uid, currency: cur, key: "b:1", name, unit: "adet", stock: 0, orderQty: qty, cases: 0, reason: "min", costPrice: cost, supplier: sup });
  const combined = combineOrders([row("A", "Süt", 5, 10, "Pahalı"), row("B", "Süt", 3, 8, "Ucuz"), row("C", "Süt", 2, 1, "", "SYP")]);
  assert.strictEqual(combined.length, 2); // TRY ve SYP ayrı
  const t = combined.find((c) => c.currency === "TRY");
  assert.strictEqual(t.totalQty, 8);
  assert.strictEqual(t.supplier, "Ucuz"); // en düşük maliyet
  assert.strictEqual(t.estCost, 74);
  assert.strictEqual(t.sources.length, 2);
  const groups = groupBySupplier(combined);
  assert.strictEqual(groups[groups.length - 1].supplier, ""); // atanmamış sonda
  assert.ok(orderText(groups[0]).includes("Süt: 8"));
  assert.ok(orderText(groups[0]).includes("A: 5"));
});

test("Birleşik sipariş: CSV kaçışı ve son alımlar", () => {
  const csv = ordersCsv([{ name: 'Süt "Tam"; yağlı', unit: "adet", totalQty: 3, supplier: "X", sources: [{ branchName: "A", orderQty: 3 }], estCost: 30, currency: "TRY" }]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes('"Süt ""Tam""; yağlı"'));
  const now = Date.parse("2026-12-01T00:00:00Z");
  const b = { uid: "A", branchName: "A", suppliers: [{ id: "s", name: "Toptan" }], supplierTransactions: [
    { type: "debt", supplierId: "s", amount: 100, timestamp: "2026-11-25T00:00:00Z" },
    { type: "payment", supplierId: "s", amount: 50, timestamp: "2026-11-26T00:00:00Z" },
    { type: "debt", supplierId: "s", amount: 70, timestamp: "2026-09-01T00:00:00Z" }] };
  const p = recentPurchases([b], 30, now);
  assert.strictEqual(p.length, 1);
  assert.strictEqual(p[0].supplier, "Toptan");
});

test("Raporlar: dönem aralığı ve şube satış raporu", () => {
  const now = new Date(2026, 11, 10, 15, 0, 0).getTime(); // 10 Aralık 2026 15:00 (yerel)
  const at = (d, h) => new Date(2026, 11, d, h, 0, 0).toISOString();
  assert.ok(periodRange("today", now).from === new Date(2026, 11, 10).getTime());
  assert.ok(periodRange("7d", now).from === new Date(2026, 11, 4).getTime());
  assert.ok(periodRange("month", now).from === new Date(2026, 11, 1).getTime());
  const b = {
    uid: "A", branchName: "Merkez", currency: "TRY",
    sales: [
      { timestamp: at(10, 9), total: 100, profit: 30, staffName: "Ali", items: [{ name: "Süt", qty: 2, price: 50 }] },
      { timestamp: at(8, 9), total: 50, profit: 10, staffName: "Ali", items: [{ name: "Süt", qty: 1, price: 50 }] },
      { timestamp: at(1, 9), total: 999, staffName: "Ali", items: [] } // 7 gün dışı
    ],
    expenses: [{ timestamp: at(9, 9), amount: 20 }, { timestamp: at(2, 9), amount: 500 }],
    supplierTransactions: [{ type: "debt", timestamp: at(9, 9), amount: 40 }, { type: "payment", timestamp: at(9, 9), amount: 15 }],
    auditLog: [{ timestamp: at(10, 10), actor: "Ali (Kasiyer)", action: "Ürün eklendi", details: "Un" }, { timestamp: at(2, 10), actor: "Veli", action: "Eski", details: "" }]
  };
  const r = branchSalesReport(b, periodRange("7d", now));
  assert.strictEqual(r.count, 2);
  assert.strictEqual(r.total, 150);
  assert.strictEqual(r.profit, 40);
  assert.strictEqual(r.avgBasket, 75);
  assert.strictEqual(r.expenses, 20);
  assert.strictEqual(r.purchases, 40);
  assert.strictEqual(r.topProducts[0].name, "Süt");
  assert.strictEqual(r.topProducts[0].qty, 3);
  const staff = staffActivity([b], periodRange("7d", now));
  assert.strictEqual(staff.find((x) => x.staff === "Ali").salesCount, 2);
  assert.strictEqual(staff.find((x) => x.staff === "Ali (Kasiyer)").actions, 1);
  assert.ok(!staff.find((x) => x.staff === "Veli"));
});

test("Raporlar: para birimi karışmaz, akış filtreleri ve CSV", () => {
  const now = new Date(2026, 11, 10, 15, 0, 0).getTime();
  const at = (d) => new Date(2026, 11, d, 9, 0, 0).toISOString();
  const A = { uid: "A", branchName: "A", currency: "TRY", sales: [{ timestamp: at(10), total: 100, items: [] }], auditLog: [{ timestamp: at(10), actor: "Ali", action: "Transfer", details: "Süt" }] };
  const B = { uid: "B", branchName: "B", currency: "SYP", sales: [{ timestamp: at(10), total: 5000, items: [] }], auditLog: [{ timestamp: at(9), actor: "Veli", action: "Satış iptal", details: "" }] };
  const range = periodRange("7d", now);
  const rep = chainSalesReport([A, B], range);
  assert.strictEqual(rep.totals.total.TRY, 100);
  assert.strictEqual(rep.totals.total.SYP, 5000);
  const all = activityFeed([A, B], { range });
  assert.strictEqual(all.length, 2);
  assert.strictEqual(all[0].branch, "A"); // en yeni önce
  assert.strictEqual(activityFeed([A, B], { range, actor: "vel" }).length, 1);
  assert.strictEqual(activityFeed([A, B], { range, text: "süt" }).length, 1);
  assert.ok(feedCsv(all).startsWith("\uFEFF"));
  const csv = salesCsv(rep.rows, false);
  assert.ok(csv.includes("Merkez") === false && csv.split("\r\n").length === 3);
});

test("Yetki: rol varsayılanları (eski davranış korunur)", () => {
  assert.strictEqual(blockedFor(null).restricted, false); // sahip
  assert.strictEqual(blockedFor({ role: "manager" }).restricted, false); // kısıtsız müdür
  const c = blockedFor({ role: "cashier" });
  assert.strictEqual(c.restricted, true);
  assert.ok(c.hideTotals && c.hideStaffReport);
  ["tab-products", "tab-scan", "tab-orders", "tab-pricechanges", "tab-settings", "tab-branches", "tab-suppliers", "tab-expenses", "tab-incoming-orders"].forEach((tab) => assert.ok(c.tabs.includes(tab), tab));
  assert.ok(!c.tabs.includes("tab-kasa") && !c.tabs.includes("tab-sales") && !c.tabs.includes("tab-veresiye"));
});

test("Yetki: özel yetki rolün üstüne yazar; rol değişince varsayılana döner", () => {
  const cashier = { id: "1", name: "Ali", role: "cashier", perms: { products: true, totals: true } };
  const eff = effectivePerms(cashier);
  assert.strictEqual(eff.products, true);
  assert.strictEqual(eff.settings, false);
  assert.ok(!blockedFor(cashier).tabs.includes("tab-products"));
  assert.strictEqual(blockedFor(cashier).hideTotals, false);
  const mgr = { role: "manager", perms: { settings: false } };
  assert.ok(blockedFor(mgr).tabs.includes("tab-settings"));
  assert.deepStrictEqual(normalizePerms({ products: false, bogus: true, scan: "x" }, "manager"), { products: false });
  assert.deepStrictEqual(normalizePerms({ products: false }, "cashier"), {}); // varsayılanla aynı → silinir
});

test("Yetki: liste işlemleri girdiyi değiştirmez, doğrular", () => {
  const list = [{ id: "1", name: "Ali", pinHash: "h", role: "cashier" }];
  const snap = JSON.stringify(list);
  assert.strictEqual(addStaffToList(list, { id: "2", name: " ali ", pinHash: "h", role: "cashier" }).error, "duplicate");
  assert.strictEqual(addStaffToList(list, { id: "2", name: "", pinHash: "h", role: "cashier" }).error, "name");
  assert.strictEqual(addStaffToList(list, { id: "2", name: "Veli", pinHash: "", role: "cashier" }).error, "pin");
  assert.strictEqual(addStaffToList(list, { id: "2", name: "Veli", pinHash: "h", role: "admin" }).error, "role");
  const added = addStaffToList(list, { id: "2", name: "Veli", pinHash: "h", role: "manager" });
  assert.strictEqual(added.list.length, 2);
  const withPerm = setStaffPerm(list, "1", "products", true);
  assert.deepStrictEqual(withPerm.list[0].perms, { products: true });
  assert.strictEqual(setStaffPerm(withPerm.list, "1", "products", null).list[0].perms, undefined);
  assert.strictEqual(setStaffPerm(list, "1", "hack", true).error, "key");
  const promoted = setStaffRole(withPerm.list, "1", "manager");
  assert.strictEqual(promoted.list[0].role, "manager");
  assert.strictEqual(promoted.list[0].perms, undefined); // manager varsayılanı zaten true
  assert.strictEqual(removeStaffFromList(list, "9").error, "missing");
  assert.strictEqual(removeStaffFromList(list, "1").list.length, 0);
  assert.strictEqual(JSON.stringify(list), snap);
});

test("Yetki: son etkinlik günlük ve satışlardan bulunur", () => {
  const b = {
    auditLog: [{ timestamp: "2026-12-01T10:00:00Z", actor: "Ali (Kasiyer)", action: "Ürün eklendi" }, { timestamp: "2026-12-03T10:00:00Z", actor: "Veli (Müdür)", action: "x" }],
    sales: [{ timestamp: "2026-12-02T10:00:00Z", staffId: "1", staffName: "Ali", total: 1 }]
  };
  const a = lastActivity(b, { id: "1", name: "Ali" });
  assert.strictEqual(a.timestamp, "2026-12-02T10:00:00Z");
  assert.strictEqual(lastActivity(b, { id: "9", name: "Yok" }), null);
});

test("Çalışan hesabı: e-posta önerisi, şifre kuralı, rastgele şifre", () => {
  assert.strictEqual(suggestStaffEmail("Çağrı Şen", "ab12"), "cagrisen.ab12@calisan.bakkal.app");
  assert.ok(isValidEmail(suggestStaffEmail("Ali")));
  assert.ok(!isValidEmail("a@b") && !isValidEmail("a b@c.com") && !isValidEmail(""));
  assert.ok(isStrongEnough("abcd1234") && !isStrongEnough("abcdefgh") && !isStrongEnough("12345678") && !isStrongEnough("ab1"));
  for (let i = 0; i < 50; i++) assert.ok(isStrongEnough(generatePassword()), "üretilen şifre uygun");
  const weak = generatePassword(10, (n) => new Uint32Array(n).fill(0)); // hep aynı karakter → düzeltilir
  assert.ok(isStrongEnough(weak));
});

test("Çalışan hesabı: staffAccess belgesi kurallardaki alanlarla birebir", () => {
  const allowed = ["businessId", "staffId", "name", "role", "perms", "disabled", "createdAt"];
  const d = buildAccessDoc({ businessId: "B1", staff: { id: "s1", name: "Ali", role: "cashier", perms: { expenses: true }, pinHash: "SECRET", authUid: "u" }, now: "2026-12-05T00:00:00Z" });
  Object.keys(d).forEach((k) => assert.ok(allowed.includes(k), k));
  assert.strictEqual(d.role, "cashier");
  assert.strictEqual(d.disabled, false);
  assert.deepStrictEqual(d.perms, { expenses: true });
  assert.ok(!JSON.stringify(d).includes("SECRET"));
  assert.strictEqual(buildAccessDoc({ businessId: "B", staff: { id: "x", name: "M", role: "bogus" } }).role, "cashier");
  assert.strictEqual("perms" in buildAccessDoc({ businessId: "B", staff: { id: "x", name: "M", role: "manager" } }), false);
  assert.strictEqual(hasLogin({ authUid: "u" }), true);
  assert.strictEqual(hasLogin({}), false);
});

test("Kurallar: save() her alanı çalışan kurallarında tanımlı (kasiyer kaydı reddedilmesin)", async () => {
  const fs = await import("fs");
  const rules = fs.readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  const core = fs.readFileSync(new URL("../js/01-firebase-core.js", import.meta.url), "utf8");
  const m = core.match(/export function cloudPayload\(\) \{\s*return \{([^}]*)\};/);
  assert.ok(m, "save() alan listesi bulunamadı");
  const keys = m[1].split(",").map((x) => x.split(":")[0].trim()).filter(Boolean);
  assert.ok(keys.length > 15);
  keys.filter((k) => k !== "staffMembers" && k !== "staffRoles").forEach((k) => assert.ok(rules.includes(`'${k}'`), `firestore.rules çalışan listesinde yok: ${k}`));
  // sahip-yalnız alanlar çalışana KAPALI kalmalı
  const sf = rules.match(/function staffFieldsOk\(\)[\s\S]*?\n    }/)[0];
  assert.ok(!sf.includes("'staffRoles'") && !sf.includes("'staffMembers'"), "staffRoles/staffMembers çalışan listesinde olmamalı");
  ["ownerPin", "staffMembers", "accountDisabled", "chainOwnerUid"].forEach((k) => {
    const staffBlock = rules.slice(rules.indexOf("function staffFieldsOk"), rules.indexOf("function bizOwner"));
    assert.ok(!staffBlock.includes(`'${k}'`), `çalışan listesinde OLMAMALI: ${k}`);
  });
});

console.log("\n⏱️ async testler");
for (const { name, fn } of asyncQueue) {
  try {
    await fn();
    console.log("  ✅", name);
    passed++;
  } catch (e) {
    console.log("  ❌", name, "-", e.message);
    failed++;
  }
}
test("YZTTS: iş kolundan kategori", () => {
  assert.equal(categoryFromBusiness("bakkal"), "gida");
  assert.equal(categoryFromBusiness("eczane"), "bakim");
  assert.equal(categoryFromBusiness("diger"), "evyasam");
  assert.equal(resolveCategory("auto", "kirtasiye"), "kirtasiye");
  assert.equal(resolveCategory("giyim", "kirtasiye"), "giyim");
});
test("YZTTS: filtre ve skor", () => {
  const ok = evaluateCandidate({ cost: 250, price: 1500, reviews: 100, growth: 90 }, {});
  assert.equal(ok.pass, true);
  assert.equal(ok.totalCost, 360);
  const bad = evaluateCandidate({ cost: 600, price: 1000, reviews: 5 }, {});
  assert.deepEqual(bad.reasons, ["cost", "reviews", "margin"]);
  const r = rankCandidates([{ name: "b", cost: 600, price: 9999, reviews: 100 }, { name: "a", cost: 100, price: 800, reviews: 50 }], {});
  assert.equal(r[0].c.name, "a");
});

test("YZTTS: bilinmeyen yorum sayısı elemez, doğrulama ister", () => {
  const e = evaluateCandidate({ cost: 200, price: 1200, reviews: null }, {});
  assert.equal(e.pass, true);
  assert.equal(e.needsVerify, true);
  assert.equal(evaluateCandidate({ cost: 200, price: 1200, reviews: 100 }, {}).needsVerify, false);
});
test("YZTTS Worker: model çıktısı güvenle ayıklanır", async () => {
  const { parseCandidates } = await import("../trend-worker/worker.js");
  const txt = 'önce metin {"candidates":[{"name":"Mini Nemlendirici","costEstimateTL":"250","priceEstimateTL":1200,"reviewsEstimate":null,"ruleScore0to100":140,"ruleFlags":["k1"]},{"name":""}]} son';
  const r = parseCandidates(txt);
  assert.equal(r.length, 1);
  assert.equal(r[0].cost, 250);
  assert.equal(r[0].reviews, null);
  assert.equal(r[0].aiScore, 100);
  assert.deepEqual(parseCandidates("json yok"), []);
});

test("Özet: iş kolu ve rol anahtarları", () => {
  assert.equal(bizKey("kasap"), "kasap");
  assert.equal(bizKey("bilinmeyen"), "bakkal");
  assert.equal(roleKey({ isAdmin: true, isPatronShell: false, staff: null }), "admin");
  assert.equal(roleKey({ isAdmin: false, isPatronShell: true, staff: null }), "patron");
  assert.equal(roleKey({ isAdmin: false, isPatronShell: false, staff: { role: "manager" } }), "manager");
  assert.equal(roleKey({ isAdmin: false, isPatronShell: false, staff: { role: "cashier" } }), "cashier");
  assert.equal(roleKey({ isAdmin: false, isPatronShell: false, staff: null }), "owner");
});
test("Özet: kasa, alacak, borç, öneri ve son hareketler", () => {
  const now = new Date().toISOString();
  const old = "2020-01-01T10:00:00.000Z";
  const h = buildHome(
    {
      currency: "TRY",
      sales: [
        { timestamp: now, total: 100, paymentType: "nakit", items: [{}, {}] },
        { timestamp: now, total: 50, paymentType: "veresiye", customerName: "Ali", items: [{}] },
        { timestamp: old, total: 999, paymentType: "nakit", items: [] }
      ],
      payments: [{ timestamp: now, amount: 20, customerName: "Ali" }],
      products: [{ id: "a" }, { id: "b" }, { id: "c" }],
      customers: [{ id: "c1" }, { id: "c2" }],
      suppliers: [{ id: "s1" }]
    },
    {
      debtOf: (id) => (id === "c1" ? 30 : 0),
      balanceOf: () => 75,
      statusOf: (p) => (p.id === "a" ? "tukendi" : p.id === "b" ? "kritik" : "yeterli"),
      isToday: (iso) => iso === now
    }
  );
  assert.equal(h.cash.TRY, 100);
  assert.equal(h.todayCount, 2);
  assert.equal(h.receivable, 30);
  assert.equal(h.receivableCount, 1);
  assert.equal(h.payable, 75);
  assert.deepEqual(h.tip, { kind: "out", n: 1 });
  assert.equal(h.recent.length, 4);
  assert.equal(h.recent[h.recent.length - 1].amount, 999);
});


// ---------- Müşteri sadakat sistemi ----------
test("Sadakat: üye QR ayrıştırma", () => {
  assert.strictEqual(parseMemberQr(MEMBER_QR_PREFIX + "abc123"), "abc123");
  assert.strictEqual(parseMemberQr("8690504012345"), null);
  assert.strictEqual(parseMemberQr(MEMBER_QR_PREFIX), null);
});
test("Sadakat: kazanılan puan", () => {
  assert.strictEqual(pointsForSale(99, 10), 9);
  assert.strictEqual(pointsForSale(0, 10), 0);
  assert.strictEqual(pointsForSale(55, 0), 5); // geçersiz oran → 10
});
test("Sadakat: puan kullanımı eldeki puanı ve sepet tutarını aşmaz", () => {
  assert.deepStrictEqual(planRedemption(50, 30, 10, 100), { points: 30, discount: 3 });
  assert.deepStrictEqual(planRedemption(20, 30, 10, 100), { points: 20, discount: 2 });
  assert.deepStrictEqual(planRedemption(500, 500, 10, 4), { points: 40, discount: 4 });
  assert.deepStrictEqual(planRedemption(50, -5, 10, 100), { points: 0, discount: 0 });
});
test("Sadakat: iade ve iptal puanı geri alır", () => {
  assert.strictEqual(pointsToReverse(50, 10, 3), 3);
  state.customers = [{ id: "c9", name: "A", loyaltyPoints: 12 }];
  reverseSaleLoyalty({ customerId: "c9", loyaltyEarned: 5, loyaltyUsed: 20 });
  assert.strictEqual(state.customers[0].loyaltyPoints, 27);
  reverseSaleLoyalty({ customerId: "c9", loyaltyEarned: 100, loyaltyUsed: 0 });
  assert.strictEqual(state.customers[0].loyaltyPoints, 0);
});
test("Sadakat: kasada üye QR müşteriyi seçer", () => {
  state.customers = [{ id: "c1", name: "Ayşe" }];
  let picked = null;
  assert.strictEqual(handleMemberScan("8690000000001", (id) => (picked = id)), false);
  assert.strictEqual(handleMemberScan(MEMBER_QR_PREFIX + "yok", (id) => (picked = id)), "unknown");
  assert.strictEqual(picked, null);
  assert.strictEqual(handleMemberScan(MEMBER_QR_PREFIX + "c1", (id) => (picked = id)).name, "Ayşe");
  assert.strictEqual(picked, "c1");
});


test("Damga: hedefe ulaşınca hediye hakkı doğar ve damga sıfırlanır", () => {
  assert.deepStrictEqual(stampPlan(0, 0, 5), { stamps: 1, rewards: 0, granted: false });
  assert.deepStrictEqual(stampPlan(4, 0, 5), { stamps: 0, rewards: 1, granted: true });
  assert.deepStrictEqual(stampPlan(4, 2, 5), { stamps: 0, rewards: 3, granted: true });
  assert.deepStrictEqual(stampPlan(undefined, undefined, 0), { stamps: 1, rewards: 0, granted: false }); // geçersiz hedef → 5
  assert.deepStrictEqual(stampPlan(0, 0, 1), { stamps: 0, rewards: 1, granted: true }); // hedef 1: her alışveriş hediye
});
test("Damga: iptal damgayı ve hediyeyi geri alır", () => {
  assert.deepStrictEqual(unstampPlan(3, 0, 5, { loyaltyStamp: true }), { stamps: 2, rewards: 0 });
  assert.deepStrictEqual(unstampPlan(0, 1, 5, { loyaltyStamp: true, loyaltyRewardGranted: true }), { stamps: 4, rewards: 0 });
  assert.deepStrictEqual(unstampPlan(2, 0, 5, { loyaltyStamp: true, loyaltyRewardUsed: true }), { stamps: 1, rewards: 1 });
  assert.deepStrictEqual(unstampPlan(0, 0, 5, { loyaltyStamp: true }), { stamps: 0, rewards: 0 });
});
test("Ziyaret durumu: aktif / uyuyan / kayıp", () => {
  const now = new Date("2026-12-13T12:00:00Z").getTime();
  const ago = (d) => new Date(now - d * 86400000).toISOString();
  assert.strictEqual(visitStatus(null, now).key, "never");
  assert.strictEqual(visitStatus(ago(3), now).key, "active");
  assert.strictEqual(visitStatus(ago(20), now).key, "sleeping");
  assert.strictEqual(visitStatus(ago(45), now).key, "lost");
  assert.strictEqual(visitStatus(ago(0), now).days, 0);
});
test("Ziyaret özeti ve kart belgesi telefon içermez", () => {
  const sales = [
    { customerId: "c1", timestamp: "2026-12-01T10:00:00Z" },
    { customerId: "c1", timestamp: "2026-12-10T10:00:00Z" },
    { customerId: "c2", timestamp: "2026-12-11T10:00:00Z" }
  ];
  assert.deepStrictEqual(visitSummary("c1", sales), { count: 2, last: "2026-12-10T10:00:00Z" });
  const p = cardPayload({ id: "c1", name: "Ayşe", phone: "0555", stamps: 3, rewards: 1 }, { sales, businessId: "b1", shopName: "Bakkal", goal: 5, rewardText: "Çay" });
  assert.strictEqual(p.visits, 2);
  assert.strictEqual(p.stamps, 3);
  assert.strictEqual(p.goal, 5);
  assert.ok(!("phone" in p));
  assert.deepStrictEqual(Object.keys(p).sort(), ["brandColor","businessId","customerId","goal","lastVisit","name","rewardText","rewards","shopName","stamps","updatedAt","visits"]);
});
test("WhatsApp numarası normalleşir", () => {
  assert.strictEqual(waNumber("0555 111 22 33"), "905551112233");
  assert.strictEqual(waNumber("555 111 22 33"), "905551112233");
  assert.strictEqual(waNumber("+90 555 111 22 33"), "905551112233");
  assert.strictEqual(waNumber(""), "");
});


test("Fiş kodu: 6 hane, çakışmaz", () => {
  const now = Date.now();
  const code = makeSaleCode([], now, () => 0.5);
  assert.match(code, /^[0-9]{6}$/);
  const sales = [{ loyaltyCode: code, timestamp: new Date(now).toISOString() }];
  const next = makeSaleCode(sales, now, (() => { let i = 0; return () => (i++ === 0 ? 0.5 : 0.1); })());
  assert.notStrictEqual(next, code);
});
test("Fiş kodu: yalnız geçerli, kullanılmamış, 7 günden yeni satışla eşleşir", () => {
  const now = new Date("2026-12-13T12:00:00Z").getTime();
  const ago = (d) => new Date(now - d * 86400000).toISOString();
  const sales = [
    { id: "a", loyaltyCode: "111111", timestamp: ago(1) },
    { id: "b", loyaltyCode: "222222", timestamp: ago(1), loyaltyClaimedBy: "c1" },
    { id: "c", loyaltyCode: "333333", timestamp: ago(9) },
    { id: "d", loyaltyCode: "444444", timestamp: ago(1), cancelled: true }
  ];
  assert.strictEqual(findClaimSale(sales, "111 111", now).id, "a");
  assert.strictEqual(findClaimSale(sales, "222222", now), null);
  assert.strictEqual(findClaimSale(sales, "333333", now), null);
  assert.strictEqual(findClaimSale(sales, "444444", now), null);
  assert.strictEqual(findClaimSale(sales, "12345", now), null);
});
test("İstek kararı: kod, onay ve günlük sınır", () => {
  const sale = { id: "a" };
  assert.deepStrictEqual(decideClaim({ sale: null, customer: null, approveNew: true, todayCount: 0 }), { action: "reject", reason: "code" });
  assert.deepStrictEqual(decideClaim({ sale, customer: null, approveNew: true, todayCount: 0 }), { action: "pending" });
  assert.deepStrictEqual(decideClaim({ sale, customer: null, approveNew: false, todayCount: 0 }), { action: "apply", create: true });
  assert.deepStrictEqual(decideClaim({ sale, customer: { id: "c" }, approveNew: true, todayCount: 3 }), { action: "reject", reason: "limit" });
  assert.deepStrictEqual(decideClaim({ sale, customer: { id: "c" }, approveNew: true, todayCount: 2 }), { action: "apply" });
});
test("Günlük damga sayısı ve telefon eşleştirme", () => {
  const today = new Date("2026-12-13T10:00:00Z");
  const sales = [
    { loyaltyClaimedBy: "c1", loyaltyClaimedAt: "2026-12-13T08:00:00Z" },
    { loyaltyClaimedBy: "c1", loyaltyClaimedAt: "2026-12-12T08:00:00Z" },
    { loyaltyClaimedBy: "c2", loyaltyClaimedAt: "2026-12-13T08:00:00Z" }
  ];
  assert.strictEqual(claimsToday(sales, "c1", today), 1);
  assert.strictEqual(phoneKey("+90 555 111 22 33"), phoneKey("0555 111 22 33"));
});
test("Fiş damga kodunu basar", () => {
  const doc = buildReceipt({ id: "x1", timestamp: new Date().toISOString(), items: [], total: 10, paymentType: "nakit", loyaltyCode: "482913" }, { lang: "tr" });
  assert.ok(doc.some((l) => l.t === "text" && l.text === "482 913"));
  const doc2 = buildReceipt({ id: "x2", timestamp: new Date().toISOString(), items: [], total: 10, paymentType: "nakit" }, { lang: "tr" });
  assert.ok(!doc2.some((l) => l.t === "text" && /DAMGA/.test(l.text)));
});


// ---- kalıcı denetim kaydı ----
console.log("\n📦 54-audit-store.js");
test("denetim: alanlar dolu, boş alan eklenmez", () => {
  const e = buildAuditEntry({ action: "Satış iptal edildi", details: "ok", actor: "Ali (Kasiyer)", uid: "u1", role: "cashier", id: "a1", now: "2026-12-16T10:00:00.000Z" });
  assert.strictEqual(e.id, "a1");
  assert.strictEqual(e.uid, "u1");
  assert.ok(!("branch" in e) && !("device" in e));
});
test("denetim: details 600, action 200 karakterle sınırlı", () => {
  assert.strictEqual(buildAuditEntry({ action: "a", details: "x".repeat(900) }).details.length, 600);
  assert.strictEqual(buildAuditEntry({ action: "a".repeat(500) }).action.length, 200);
});
test("hata kaydı: stack 800 ile sınırlı, aynı hata aynı anahtar", () => {
  const er = buildErrorEntry({ message: "boom", source: "app.js", line: 3, col: 9, stack: "s".repeat(2000), page: "/", id: "e1" });
  assert.strictEqual(er.stack.length, 800);
  assert.strictEqual(errorKey(er), errorKey(buildErrorEntry({ message: "boom", source: "app.js", line: 3 })));
});

// ---- satış arşivi ----
console.log("\n📦 55-sales-archive.js");
test("arşiv: 35 günden eski satış arşive gider, yenisi kalır", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const day = 86400000;
  const sales = [
    { id: "yeni", timestamp: new Date(now - 2 * day).toISOString(), paymentType: "nakit" },
    { id: "sinirda", timestamp: new Date(now - 34 * day).toISOString(), paymentType: "nakit" },
    { id: "eski", timestamp: new Date(now - 36 * day).toISOString(), paymentType: "kart" },
    { id: "cok-eski", timestamp: new Date(now - 400 * day).toISOString(), paymentType: "nakit" }
  ];
  const { keep, archive } = splitSalesForArchive(sales, now);
  assert.deepStrictEqual(keep.map((s) => s.id), ["yeni", "sinirda"]);
  assert.deepStrictEqual(archive.map((s) => s.id), ["eski", "cok-eski"]);
});
test("arşiv: veresiye satışı asla arşivlenmez (müşteri bakiyesi bozulmaz)", () => {
  const now = Date.parse("2026-12-17T12:00:00Z");
  const old = new Date(now - 200 * 86400000).toISOString();
  const { keep, archive } = splitSalesForArchive([{ id: "v1", timestamp: old, paymentType: "veresiye" }, { id: "n1", timestamp: old, paymentType: "nakit" }], now);
  assert.deepStrictEqual(keep.map((s) => s.id), ["v1"]);
  assert.deepStrictEqual(archive.map((s) => s.id), ["n1"]);
});
test("arşiv: kimliksiz veya bozuk tarihli satış belgede kalır", () => {
  const { keep, archive } = splitSalesForArchive([{ timestamp: "2020-01-01T00:00:00Z" }, { id: "x", timestamp: "bozuk" }, null]);
  assert.strictEqual(archive.length, 0);
  assert.strictEqual(keep.length, 3);
});
test("arşiv: birleştirmede aynı kimlik bir kez, belgedeki kazanır", () => {
  const merged = mergeSalesById([{ id: "a", total: 5 }], [{ id: "a", total: 99 }, { id: "b", total: 1 }]);
  assert.deepStrictEqual(merged.map((s) => s.id), ["a", "b"]);
  assert.strictEqual(merged[0].total, 5);
});
test("arşiv: yalnız 'Tümü' dönemi arşivden okur", () => {
  assert.strictEqual(periodNeedsArchive("all"), true);
  assert.strictEqual(periodNeedsArchive("month"), false);
  assert.strictEqual(periodNeedsArchive("today"), false);
});

// ---- çok cihazlı birleştirme ----
console.log("\n📦 56-sale-sync.js");
test("birleştirme: iki kasa aynı anda satınca ikisinin satışı ve stok düşüşü korunur", () => {
  const baseProducts = [{ id: "p1", name: "Süt", qty: 10 }];
  const base = captureBase([], baseProducts, 5);
  // Kasa A: 2 adet sattı (yerel)
  const localProducts = [{ id: "p1", name: "Süt", qty: 8 }];
  const localSales = [{ id: "sA", total: 20 }];
  // Sunucu: Kasa B zaten 3 adet satıp yazmış
  const serverProducts = [{ id: "p1", name: "Süt", qty: 7 }];
  const serverSales = [{ id: "sB", total: 30 }];
  assert.strictEqual(hasConflict(base, 6), true);
  const sales = mergeSales(base, localSales, serverSales);
  const products = mergeProducts(base, localProducts, serverProducts);
  assert.deepStrictEqual(sales.map((s) => s.id).sort(), ["sA", "sB"]);
  assert.strictEqual(products[0].qty, 5); // 10 − 2 − 3
});
test("birleştirme: çakışma yoksa rev eşit", () => {
  assert.strictEqual(hasConflict(captureBase([], [], 7), 7), false);
});
test("birleştirme: aynı satış kimliği iki kez eklenmez (çift kayıt koruması)", () => {
  const base = captureBase([], [], 1);
  const out = mergeSales(base, [{ id: "s1" }], [{ id: "s1" }]);
  assert.strictEqual(out.length, 1);
});
test("birleştirme: bizim iptal ettiğimiz satış sunucudan da kalkar, başkasının satışı kalır", () => {
  const base = captureBase([{ id: "s1" }, { id: "s2" }], [], 1);
  const out = mergeSales(base, [{ id: "s2" }], [{ id: "s1" }, { id: "s2" }, { id: "s3" }]);
  assert.deepStrictEqual(out.map((s) => s.id).sort(), ["s2", "s3"]);
});
test("birleştirme: stok negatife düşmez, yerel fiyat/ad değişikliği korunur", () => {
  const base = captureBase([], [{ id: "p1", qty: 3 }], 1);
  const out = mergeProducts(base, [{ id: "p1", name: "Yeni ad", qty: 0 }], [{ id: "p1", name: "Eski", qty: 1 }]);
  assert.strictEqual(out[0].qty, 0);
  assert.strictEqual(out[0].name, "Yeni ad");
});
test("birleştirme: yerelde eklenen ürün korunur, başka cihazın eklediği ürün kalır, bizim sildiğimiz gider", () => {
  const base = captureBase([], [{ id: "a", qty: 1 }, { id: "b", qty: 1 }], 1);
  const out = mergeProducts(base, [{ id: "a", qty: 1 }, { id: "yeni", qty: 4 }], [{ id: "a", qty: 1 }, { id: "b", qty: 1 }, { id: "baska", qty: 2 }]);
  assert.deepStrictEqual(out.map((p) => p.id).sort(), ["a", "baska", "yeni"]);
});

// ---- sayım oturumu ----
console.log("\n📦 57-count-session.js");
test("sayım: yalnız girilen ürünler değişir, boş bırakılan aynı kalır", () => {
  const products = [{ id: "a", name: "A", qty: 10, costPrice: 2 }, { id: "b", name: "B", qty: 5, costPrice: 1 }];
  let d = startCountDraft(products, "t");
  d = setCounted(d, "a", "8");
  const plan = planCountApply(d, products);
  assert.strictEqual(plan.changes.length, 1);
  assert.strictEqual(plan.changes[0].newQty, 8);
  assert.strictEqual(plan.shortageQty, 2);
  assert.strictEqual(plan.netValue, -4);
});
test("sayım: sayım sırasındaki satış korunur (fark mantığı)", () => {
  const products = [{ id: "a", name: "A", qty: 10, costPrice: 1 }];
  let d = startCountDraft(products, "t");
  d = setCounted(d, "a", "9");        // sayılan 9 (sistem 10 idi → 1 eksik)
  products[0].qty = 7;                 // sayım sürerken 3 adet satıldı
  const plan = planCountApply(d, products);
  assert.strictEqual(plan.changes[0].newQty, 6); // 9 + (7 − 10)
});
test("sayım: geçersiz/negatif değer yok sayılır, boş değer sayımı siler, fark yoksa plan boş", () => {
  const products = [{ id: "a", qty: 4 }];
  let d = startCountDraft(products, "t");
  assert.strictEqual(setCounted(d, "a", "-3"), d);
  assert.strictEqual(setCounted(d, "a", "abc"), d);
  d = setCounted(d, "a", "4,0");
  assert.strictEqual(planCountApply(d, products).changes.length, 0);
  d = setCounted(d, "a", "");
  assert.deepStrictEqual(countProgress(d, products), { counted: 0, total: 1 });
});
test("sayım: oturumdan sonra eklenen ürün plana girmez, sonuç negatif olmaz", () => {
  const products = [{ id: "a", qty: 2, costPrice: 0 }];
  let d = startCountDraft(products, "t");
  products.push({ id: "yeni", qty: 3 });
  d = setCounted(d, "yeni", "9");
  d = setCounted(d, "a", "0");
  products[0].qty = 0;                 // sayım sırasında hepsi satıldı
  const plan = planCountApply(d, products);
  assert.strictEqual(plan.changes.length, 1);
  assert.strictEqual(plan.changes[0].newQty, 0);
});

// ---- kasa hareketleri ----
console.log("\n📦 34-cash-opening.js — kasa hareketleri");
test("kasa hareketi: giriş/çıkış net hesaplanır, çıkışta sebep zorunlu, tutar geçerli olmalı", () => {
  let sessions = [];
  assert.strictEqual(addCashMove(sessions, { key: "2026-12-17", dir: "out", amount: "50" }).error, "reason");
  assert.strictEqual(addCashMove(sessions, { key: "2026-12-17", dir: "in", amount: "abc" }).error, "amount");
  sessions = addCashMove(sessions, { key: "2026-12-17", dir: "out", amount: "40,5", reason: "Ekmek" }).sessions;
  sessions = addCashMove(sessions, { key: "2026-12-17", dir: "in", amount: "100" }).sessions;
  sessions = addCashMove(sessions, { key: "2026-12-16", dir: "out", amount: "999", reason: "dün" }).sessions;
  assert.strictEqual(netCashMoves(cashMovesFor(sessions, "2026-12-17")), 59.5);
});
test("kasa hareketi: açılış kaydı hareketlerle karışmaz ve hareketleri silmez", () => {
  let sessions = addCashMove([], { key: "2026-12-17", dir: "in", amount: "10" }).sessions;
  assert.strictEqual(getOpeningFor(sessions, "2026-12-17"), null);
  const res = upsertOpening(sessions, { key: "2026-12-17", local: "200", usd: "", rate: 0, by: "x" });
  assert.strictEqual(getOpeningFor(res.sessions, "2026-12-17").local, 200);
  assert.strictEqual(cashMovesFor(res.sessions, "2026-12-17").length, 1);
});

// ---- çevrimdışı kuyruk ----
console.log("\n📦 56-sale-sync.js — çevrimdışı kuyruk");
test("çevrimdışı: taban JSON'a çevrilip geri alınır (Set korunur)", () => {
  const base = captureBase([{ id: "s1" }], [{ id: "p1", qty: 3 }], 9);
  const back = deserializeBase(JSON.parse(JSON.stringify(serializeBase(base))));
  assert.ok(back.saleIds.has("s1") && back.productIds.has("p1"));
  assert.strictEqual(back.qty.p1, 3);
  assert.strictEqual(back.rev, 9);
  assert.strictEqual(deserializeBase({ saleIds: "x" }), null);
});
test("çevrimdışı: bekleyen değişiklik saklanır, okunur, silinir; bozuk kayıt null döner", () => {
  const store = {};
  const prev = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } };
  try {
    const base = captureBase([], [{ id: "p1", qty: 5 }], 2);
    assert.strictEqual(savePending("isletmeler/x", { sales: [{ id: "a" }], products: [{ id: "p1", qty: 4 }] }, base), true);
    const got = loadPending("isletmeler/x");
    assert.strictEqual(got.payload.sales[0].id, "a");
    assert.strictEqual(got.base.qty.p1, 5);
    assert.strictEqual(loadPending("baska"), null);
    store["bakkal_cevrimdisi_bekleyen_bozuk"] = "{not json";
    assert.strictEqual(loadPending("bozuk"), null);
    clearPending("isletmeler/x");
    assert.strictEqual(loadPending("isletmeler/x"), null);
  } finally {
    globalThis.localStorage = prev;
  }
});

// ---- hesap silme ----
console.log("\n📦 58-account-deletion.js");
test("hesap silme: yalnız bağımsız işletme sahibi silebilir", () => {
  const ok = { accountType: "standalone", isStaff: false, hasChainOwner: false, viewingBranch: false, cloudEnabled: true };
  assert.strictEqual(deletionBlockedReason(ok), null);
  assert.strictEqual(deletionBlockedReason({ ...ok, isStaff: true }), "staff");
  assert.strictEqual(deletionBlockedReason({ ...ok, accountType: "patron" }), "chain");
  assert.strictEqual(deletionBlockedReason({ ...ok, hasChainOwner: true }), "chain");
  assert.strictEqual(deletionBlockedReason({ ...ok, viewingBranch: true }), "branch");
  assert.strictEqual(deletionBlockedReason({ ...ok, cloudEnabled: false }), "cloud");
});
test("hesap silme: onay kelimesi dile göre, büyük/küçük harf ve boşluk önemsiz", () => {
  assert.strictEqual(deletionPhrase("tr"), "SİL");
  assert.strictEqual(phraseMatches(" sil ", "tr"), true);
  assert.strictEqual(phraseMatches("delete", "en"), true);
  assert.strictEqual(phraseMatches("sil", "en"), false);
  assert.strictEqual(phraseMatches("", "tr"), false);
});
test("hesap silme: parçalama ve alt koleksiyon listesi arşiv/denetim/hata/yedek içerir", () => {
  assert.deepStrictEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  for (const c of ["satislar", "denetim", "hatalar", "backups", "stokHareketleri"]) assert.ok(SUBCOLLECTIONS.includes(c));
});


test("plan: eksik/geçersiz plan pro sayılır", () => {
  assert.equal(normalizePlan(undefined), "pro");
  assert.equal(normalizePlan("hack"), "pro");
  assert.equal(normalizePlan("baslangic"), "baslangic");
  assert.equal(normalizePlan("__proto__"), "pro");
});

test("plan: limitler öneriyle aynı", () => {
  assert.equal(limitFor("baslangic", "products"), 500);
  assert.equal(limitFor("baslangic", "staff"), 2);
  assert.equal(limitFor("baslangic", "branches"), 1);
  assert.equal(limitFor("pro", "staff"), 15);
  assert.equal(limitFor("pro", "branches"), 5);
  assert.equal(limitFor("pro", "products"), Infinity);
  assert.equal(limitFor("kurumsal", "branches"), Infinity);
  assert.ok(Object.keys(PLANS).length === 3);
});

test("plan: checkLimit sınırda ve kısmi ekleme", () => {
  assert.equal(planCheckLimit("baslangic", "products", 499, 1).ok, true);
  assert.equal(planCheckLimit("baslangic", "products", 500, 1).ok, false);
  const r = planCheckLimit("baslangic", "products", 495, 10);
  assert.equal(r.ok, false);
  assert.equal(r.room, 5);
  assert.equal(planCheckLimit("baslangic", "products", 600, 1).room, 0);
  assert.equal(planCheckLimit("kurumsal", "products", 99999, 100).ok, true);
});

test("plan: rules'ta plan alanı sahip/patron için korumalı", () => {
  const rules = nodeFs.readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.ok(/hasAny\(\['chainOwnerUid', 'accountDisabled', 'disabledAt', 'plan'\]\)/.test(rules), "touchesProtected plan içermiyor");
  assert.ok(rules.includes("!('plan' in request.resource.data)"), "create plan'sız olmalı");
  assert.ok(rules.includes("hasAny(['plan'])"), "patron plan değiştirememeli");
  const m = rules.match(/function staffFieldsOk\(\)[\s\S]*?\n    }/)[0];
  assert.ok(!m.includes("'plan'"), "çalışan plan yazamamalı");
});

test("plan: cloudPayload plan yazmıyor", () => {
  const src = nodeFs.readFileSync(new URL("../js/01-firebase-core.js", import.meta.url), "utf8");
  const fn = src.match(/export function cloudPayload\(\) \{[\s\S]*?\n\}/)[0];
  assert.ok(!/\bplan\b/.test(fn), "cloudPayload plan içermemeli");
});


test("aktarım: sayılar Türkçe ve İngilizce biçimde okunur", () => {
  assert.equal(parseNumber("12,50"), 12.5);
  assert.equal(parseNumber("1.250,75"), 1250.75);
  assert.equal(parseNumber("1,250.75"), 1250.75);
  assert.equal(parseNumber("₺ 32"), 32);
  assert.equal(parseNumber("1.250.000"), 1250000);
  assert.equal(parseNumber(""), 0);
  assert.equal(parseNumber(7), 7);
  assert.ok(Number.isNaN(parseNumber("abc")));
});

test("aktarım: CSV ayracı (; , tab) ve tırnaklı alan doğru okunur", () => {
  const a = parseCsvText('\uFEFFÜrün adı;Adet;Fiyat\n"Süt; 1L";5;"32,5"');
  assert.deepEqual(a[1], ["Süt; 1L", "5", "32,5"]);
  const b = parseCsvText("ad,adet\nEkmek,10");
  assert.deepEqual(b[1], ["Ekmek", "10"]);
  const c = parseCsvText("ad\tadet\nSu\t3");
  assert.deepEqual(c[1], ["Su", "3"]);
});

test("aktarım: başlıklar sıradan bağımsız eşlenir (Türkçe karakter ve büyük harf önemsiz)", () => {
  const m = detectColumns(["BARKOD", "Satış Fiyatı", "ÜRÜN ADI", "Alış Fiyatı", "Min Stok", "Birim", "Adet", "Kategori"]);
  assert.deepEqual(m, { barcode: 0, price: 1, name: 2, costPrice: 3, min: 4, unit: 5, qty: 6, category: 7 });
});

test("aktarım: mapRows ürünleri çıkarır, hatalı ve tekrar eden satırları ayırır", () => {
  const rows = [
    ["Ürün adı", "Kategori", "Adet", "Satış fiyatı", "Barkod", "Birim"],
    ["Süt", "Süt Ürünleri", "24", "32,5", 8690000000011, "adet"],
    ["Domates", "", "15,5", "45", "", "Kg"],
    ["süt", "x", "1", "1", "", ""],
    ["Bozuk", "x", "abc", "1", "", ""],
    ["Eksi", "x", "-3", "1", "", ""],
    ["", "", "", "", "", ""],
    ["", "x", "1", "1", "", ""]
  ];
  const r = mapRows(rows, "Diğer");
  assert.equal(r.hasHeader, true);
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].barcode, "8690000000011");
  assert.equal(r.items[0].price, 32.5);
  assert.equal(r.items[1].category, "Diğer");
  assert.equal(r.items[1].unit, "kg");
  assert.equal(r.items[1].qty, 15.5);
  assert.equal(r.issues.duplicateInFile, 1);
  assert.equal(r.issues.invalid, 2);
  assert.equal(r.issues.empty, 1);
});

test("aktarım: başlıksız dosya eski sıra (ad, kategori, adet, fiyat) ile okunur", () => {
  const r = mapRows([["Ekmek", "Fırın", "10", "8"]]);
  assert.equal(r.hasHeader, false);
  assert.equal(r.items[0].qty, 10);
  assert.equal(r.items[0].price, 8);
});

test("aktarım: eldeki ürünle aynı ad ya da barkod olanlar ayrılır; şablon kendi kendini okur", () => {
  const items = mapRows(templateRows()).items;
  assert.equal(items.length, 2);
  const s = splitExisting(items, [{ name: "SÜT 1 L", barcode: "" }, { name: "Başka", barcode: "" }]);
  assert.equal(s.existing, 1);
  assert.equal(s.fresh.length, 1);
  const s2 = splitExisting(items, [{ name: "x", barcode: "8690000000011" }]);
  assert.equal(s2.existing, 1);
});

test("kurulum listesi: adımlar ve ilerleme", () => {
  const empty = setupSteps({ products: [], businessName: "", sales: [], backedUp: false });
  assert.equal(setupProgress(empty).done, 0);
  const some = setupSteps({ products: [1, 2, 3], businessName: " Bakkal ", sales: [], backedUp: true });
  assert.deepEqual(some.map((x) => x.done), [true, true, false, true]);
  const all = setupSteps({ products: [1, 2, 3], businessName: "A", sales: [1], backedUp: true });
  assert.equal(setupProgress(all).complete, true);
  assert.equal(setupSteps({ products: [1, 2], businessName: "A", sales: [1], backedUp: true })[0].done, false);
});


test("SKT: kalan gün hesabı ve geçersiz tarih", () => {
  const now = new Date(2026, 11, 20, 15, 30);
  assert.equal(daysLeft("2026-12-20", now), 0);
  assert.equal(daysLeft("2026-12-27", now), 7);
  assert.equal(daysLeft("2026-12-19", now), -1);
  assert.equal(daysLeft("2026-02-31", now), null);
  assert.equal(daysLeft("", now), null);
  assert.equal(daysLeft("31.12.2026", now), null);
});

test("SKT: özet yalnız stokta olanları sayar; geçmiş ve yaklaşan ayrılır", () => {
  const now = new Date(2026, 11, 20);
  const ps = [
    { name: "a", qty: 3, expiryDate: "2026-12-10" },
    { name: "b", qty: 1, expiryDate: "2026-12-25" },
    { name: "c", qty: 0, expiryDate: "2026-12-10" },
    { name: "d", qty: 5, expiryDate: "2027-06-01" },
    { name: "e", qty: 5 },
    { name: "f", qty: 0, warehouseQty: 2, expiryDate: "2026-12-21" }
  ];
  const r = expirySummary(ps, now);
  assert.deepEqual(r.expired.map((p) => p.name), ["a"]);
  assert.deepEqual(r.soon.map((p) => p.name), ["b", "f"]);
});

test("SKT: Excel hücresi tarihleri (metin, noktalı, seri sayı) okunur", () => {
  assert.equal(parseDateCell("2027-03-31"), "2027-03-31");
  assert.equal(parseDateCell("31.03.2027"), "2027-03-31");
  assert.equal(parseDateCell("1/4/2027"), "2027-04-01");
  assert.equal(parseDateCell(46477), "2027-03-31");
  assert.equal(parseDateCell("31.02.2027"), null);
  assert.equal(parseDateCell("yarın"), null);
  assert.equal(parseDateCell(""), null);
  assert.equal(parseDateCell(12), null);
});

test("SKT: aktarımda SKT sütunu okunur, şablonda var", () => {
  const r = mapRows([["Ürün adı", "SKT"], ["Yoğurt", "15.01.2027"], ["Su", ""]]);
  assert.equal(r.items[0].expiryDate, "2027-01-15");
  assert.equal(r.items[1].expiryDate, null);
  assert.equal(mapRows(templateRows()).items[0].expiryDate, "2027-03-31");
});


test("manifest: Play/Lighthouse için ayrı any ve maskable ikonlar, dosyalar mevcut", () => {
  const m = JSON.parse(nodeFs.readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const purposes = m.icons.map((i) => i.purpose);
  assert.ok(purposes.includes("any") && purposes.includes("maskable"), "any ve maskable gerekli");
  assert.ok(!purposes.some((p) => p.includes(" ")), "any maskable birleşik purpose kullanma");
  [192, 512].forEach((sz) => {
    ["any", "maskable"].forEach((pu) => assert.ok(m.icons.some((i) => i.sizes === `${sz}x${sz}` && i.purpose === pu), `${sz} ${pu} yok`));
  });
  m.icons.forEach((i) => assert.ok(nodeFs.existsSync(new URL("../" + i.src, import.meta.url)), `ikon dosyası yok: ${i.src}`));
  assert.ok(m.id && m.start_url && m.scope && m.display === "standalone");
});


test("vardiya: aç, aynı kasiyer ikinci kez açamaz, geçersiz tutar reddedilir", () => {
  const a = openShift([], { staffId: "k1", staffName: "Ali", openingCash: "100,50", now: "2026-12-20T08:00:00.000Z", id: "s1" });
  assert.equal(a.entry.openingCash, 100.5);
  assert.equal(openShift(a.sessions, { staffId: "k1", staffName: "Ali", openingCash: 10 }).error, "open");
  assert.ok(openShift(a.sessions, { staffId: "k2", staffName: "Veli", openingCash: 0 }).entry);
  assert.equal(openShift([], { staffId: "k1", openingCash: "" }).error, "amount");
  assert.equal(openShift([], { staffId: "k1", openingCash: -5 }).error, "amount");
});

test("vardiya: beklenen nakit yalnız o kasiyerin nakit satışı + pencere içi kasa hareketi", () => {
  const sh = { id: "s1", kind: "shift", staffId: "k1", staffName: "Ali", openingCash: 100, openedAt: "2026-12-20T08:00:00.000Z" };
  const sales = [
    { staffId: "k1", paymentType: "nakit", total: 50, timestamp: "2026-12-20T09:00:00.000Z" },
    { staffId: "k1", paymentType: "kart", total: 999, timestamp: "2026-12-20T09:05:00.000Z" },
    { staffId: "k2", paymentType: "nakit", total: 70, timestamp: "2026-12-20T09:10:00.000Z" },
    { staffId: "k1", paymentType: "nakit", total: 25.5, timestamp: "2026-12-20T10:00:00.000Z" },
    { staffId: "k1", paymentType: "nakit", total: 11, timestamp: "2026-12-20T07:59:00.000Z" }
  ];
  const sessions = [sh,
    { kind: "move", dir: "out", amount: 20, at: "2026-12-20T09:30:00.000Z" },
    { kind: "move", dir: "in", amount: 5, at: "2026-12-20T09:31:00.000Z" },
    { kind: "move", dir: "out", amount: 300, at: "2026-12-19T09:30:00.000Z" }];
  assert.equal(shiftExpected(sh, sales, sessions, "2026-12-20T12:00:00.000Z"), 160.5);
  assert.equal(shiftExpected(sh, sales, sessions, "2026-12-20T09:20:00.000Z"), 150);
});

test("vardiya: kapatınca beklenen, sayılan ve fark yazılır; iki kez kapatılamaz", () => {
  const sh = { id: "s1", kind: "shift", staffId: "k1", staffName: "Ali", openingCash: 100, openedAt: "2026-12-20T08:00:00.000Z" };
  const sales = [{ staffId: "k1", paymentType: "nakit", total: 50, timestamp: "2026-12-20T09:00:00.000Z" }];
  const r = closeShift([sh], "s1", { counted: "145", sales, now: "2026-12-20T17:00:00.000Z" });
  assert.equal(r.entry.expected, 150);
  assert.equal(r.entry.difference, -5);
  assert.equal(openShiftFor(r.sessions, "k1"), null);
  assert.equal(closeShift(r.sessions, "s1", { counted: 1, sales }).error, "missing");
  assert.equal(closeShift([sh], "s1", { counted: "abc", sales }).error, "amount");
  assert.equal(closedShifts(r.sessions).length, 1);
});

test("vardiya: günlük açılış kaydı vardiya kaydıyla karışmaz", () => {
  const sh = { id: "s1", kind: "shift", staffId: "k1", date: "2026-12-20", openingCash: 5, openedAt: "2026-12-20T08:00:00.000Z" };
  assert.equal(getOpeningFor([sh], "2026-12-20"), null);
  const u = upsertOpening([sh], { key: "2026-12-20", local: 100, usd: 0, rate: 0, by: "x" });
  assert.equal(u.sessions.filter((s) => s.kind === "shift").length, 1);
});


test("vardiya planı: şablon doğrulama (ad, saat, gün) ve gece vardiyası", () => {
  assert.equal(addTemplate(null, { name: "", start: "08:00", end: "16:00", days: [1] }).error, "name");
  assert.equal(addTemplate(null, { name: "A", start: "08:00", end: "08:00", days: [1] }).error, "time");
  assert.equal(addTemplate(null, { name: "A", start: "25:00", end: "08:00", days: [1] }).error, "time");
  assert.equal(addTemplate(null, { name: "A", start: "08:00", end: "16:00", days: [] }).error, "days");
  assert.equal(addTemplate(null, { name: "A", start: "08:00", end: "16:00", days: [9, "x"] }).error, "days");
  const ok = addTemplate(null, { name: "Gece", start: "22:00", end: "06:00", days: [5, 5, 1], id: "g" });
  assert.deepEqual(ok.template.days, [1, 5]);
  assert.equal(toMinutes("7:05"), 425);
});

test("vardiya planı: aynı çalışanın çakışan vardiyası uyarılır, ayrık olanlar uyarılmaz", () => {
  let plan = addTemplate(null, { name: "Sabah", start: "08:00", end: "16:00", days: [1, 2], id: "sabah" }).plan;
  plan = addTemplate(plan, { name: "Öğle", start: "14:00", end: "20:00", days: [2, 3], id: "ogle" }).plan;
  plan = addTemplate(plan, { name: "Akşam", start: "16:00", end: "23:00", days: [1, 2], id: "aksam" }).plan;
  const a = assign(plan, { staffId: "k1", staffName: "Ali", templateId: "sabah", id: "a1" });
  assert.deepEqual(a.conflicts, []);
  const b = assign(a.plan, { staffId: "k1", staffName: "Ali", templateId: "ogle", id: "a2" });
  assert.deepEqual(b.conflicts, ["Sabah"]);
  const c = assign(a.plan, { staffId: "k1", staffName: "Ali", templateId: "aksam", id: "a3" });
  assert.deepEqual(c.conflicts, []); // 16:00'da biter, 16:00'da başlar: çakışma yok
  assert.deepEqual(assign(a.plan, { staffId: "k2", staffName: "Veli", templateId: "ogle" }).conflicts, []);
  assert.equal(assign(a.plan, { staffId: "k1", templateId: "sabah" }).error, "duplicate");
  assert.equal(assign(a.plan, { staffId: "k1", templateId: "yok" }).error, "template");
  assert.equal(assign(a.plan, { staffId: "k1", templateId: "ogle", date: "31.12.2026" }).error, "date");
  assert.equal(unassign(b.plan, "a2").assignments.length, 1);
  assert.equal(removeTemplate(b.plan, "sabah").assignments.length, 1);
});

test("vardiya planı: gece vardiyası ertesi sabaha taşar ve çakışma sayılır", () => {
  let plan = addTemplate(null, { name: "Gece", start: "22:00", end: "06:00", days: [1], id: "gece" }).plan; // Pazartesi gecesi
  plan = addTemplate(plan, { name: "Erken", start: "05:00", end: "09:00", days: [2], id: "erken" }).plan; // Salı sabahı
  const a = assign(plan, { staffId: "k1", templateId: "gece" });
  assert.deepEqual(findConflicts(a.plan, { staffId: "k1", templateId: "erken" }), ["Gece"]);
});

test("vardiya planı: planlı vardiya bulunur, geç kalma dakikası hesaplanır", () => {
  let plan = addTemplate(null, { name: "Sabah", start: "08:00", end: "16:00", days: [0, 1, 2, 3, 4, 5, 6], id: "sabah" }).plan;
  plan = assign(plan, { staffId: "k1", staffName: "Ali", templateId: "sabah" }).plan;
  const now = new Date(2026, 11, 21, 8, 20); // Pazartesi 08:20
  const p = plannedShiftNow(plan, "k1", now);
  assert.equal(p.template.name, "Sabah");
  assert.equal(lateMinutes(p.plannedStart, now), 20);
  assert.equal(lateMinutes(p.plannedStart, new Date(2026, 11, 21, 7, 50)), 0);
  assert.equal(plannedShiftNow(plan, "k2", now), null);
  // tek seferlik atama yalnız o tarihte
  let p2 = addTemplate(null, { name: "Özel", start: "10:00", end: "12:00", days: [1], id: "o" }).plan;
  p2 = assign(p2, { staffId: "k1", templateId: "o", date: "2026-12-25" }).plan;
  assert.equal(plannedShiftNow(p2, "k1", new Date(2026, 11, 21, 10, 0)), null);
  assert.ok(plannedShiftNow(p2, "k1", new Date(2026, 11, 25, 10, 0)));
});

test("devir teslim: otomatik özet, kendi notunu onaylayamaz, onay ve sorun bildirimi", () => {
  const auto = buildHandoverAuto({ incomingOrders: [{ status: "yeni" }, { status: "tamamlandi" }], products: [{ qty: 0, min: 3 }, { qty: 2, min: 3 }, { qty: 9, min: 3 }, { qty: 1, min: 0 }] });
  assert.deepEqual(auto, { pendingOrders: 1, outOfStock: 1, lowStock: 1 });
  const h = createHandover([], { shiftId: "s1", fromStaffId: "k1", fromStaffName: "Ali", note: " süt geldi ", auto, id: "h1" });
  assert.equal(h.entry.note, "süt geldi");
  assert.equal(latestPendingHandover(h.log, "k1"), null);
  assert.equal(latestPendingHandover(h.log, "k2").id, "h1");
  const ok = ackHandover(h.log, "h1", { byId: "k2", byName: "Veli", issue: false, comment: "" });
  assert.equal(latestPendingHandover(ok.log, "k2"), null);
  assert.equal(openIssues(ok.log).length, 0);
  assert.equal(ackHandover(ok.log, "h1", { byId: "k3" }).error, "missing");
  const bad = ackHandover(h.log, "h1", { byId: "k2", byName: "Veli", issue: true, comment: "süt eksik" });
  assert.equal(openIssues(bad.log).length, 1);
  const fixed = resolveHandoverIssue(bad.log, "h1", { by: "Sahip", note: "tamamlandı" });
  assert.equal(openIssues(fixed.log).length, 0);
  assert.equal(resolveHandoverIssue(fixed.log, "h1", { by: "x" }).error, "missing");
});

test("vardiya: shiftId varsa yalnız ona bakılır; iki kasiyer aynı anda çalışınca karışmaz", () => {
  const a = { id: "sa", kind: "shift", staffId: "k1", openingCash: 0, openedAt: "2026-12-20T08:00:00.000Z" };
  const b = { id: "sb", kind: "shift", staffId: "k2", openingCash: 0, openedAt: "2026-12-20T08:00:00.000Z" };
  const sales = [
    { id: "1", staffId: "k1", shiftId: "sa", paymentType: "nakit", total: 10, timestamp: "2026-12-20T09:00:00.000Z" },
    { id: "2", staffId: "k2", shiftId: "sb", paymentType: "nakit", total: 20, timestamp: "2026-12-20T09:01:00.000Z" }
  ];
  const sessions = [a, b,
    { kind: "move", dir: "out", amount: 5, at: "2026-12-20T09:30:00.000Z", shiftId: "sa" }];
  const to = "2026-12-20T12:00:00.000Z";
  assert.equal(shiftExpected(a, sales, sessions, to, []), 5);
  assert.equal(shiftExpected(b, sales, sessions, to, []), 20);
  assert.equal(belongsToShift({ staffId: "k2", shiftId: "sb" }, a, "2026-12-20T09:00:00.000Z", to), false);
});

test("vardiya: nakit satışın iadesi beklenen nakitten düşer, kart satışın iadesi düşmez", () => {
  const sh = { id: "s1", kind: "shift", staffId: "k1", openingCash: 100, openedAt: "2026-12-20T08:00:00.000Z" };
  const sales = [
    { id: "n", staffId: "k1", shiftId: "s1", paymentType: "nakit", total: 50, timestamp: "2026-12-20T09:00:00.000Z" },
    { id: "c", staffId: "k1", shiftId: "s1", paymentType: "kart", total: 80, timestamp: "2026-12-20T09:10:00.000Z" }
  ];
  const returns = [
    { saleId: "n", totalRefund: 15, shiftId: "s1", timestamp: "2026-12-20T10:00:00.000Z" },
    { saleId: "c", totalRefund: 30, shiftId: "s1", timestamp: "2026-12-20T10:05:00.000Z" }
  ];
  const to = "2026-12-20T12:00:00.000Z";
  assert.equal(shiftCashRefunds(sh, returns, sales, to), 15);
  assert.equal(shiftExpected(sh, sales, [sh], to, returns), 135);
});

test("vardiya: kapanış raporu ve fark varsa inceleme açılır; sonuçlandırılınca kapanır", () => {
  const sh = { id: "s1", kind: "shift", staffId: "k1", staffName: "Ali", openingCash: 100, openedAt: "2026-12-20T08:00:00.000Z" };
  const sales = [
    { id: "n", staffId: "k1", shiftId: "s1", paymentType: "nakit", total: 50, timestamp: "2026-12-20T09:00:00.000Z" },
    { id: "c", staffId: "k1", shiftId: "s1", paymentType: "kart", total: 80, timestamp: "2026-12-20T09:10:00.000Z" }
  ];
  const returns = [{ saleId: "n", totalRefund: 10, shiftId: "s1", timestamp: "2026-12-20T10:00:00.000Z" }];
  const r = closeShift([sh], "s1", { counted: "140", sales, returns, now: "2026-12-20T17:00:00.000Z" });
  assert.equal(r.entry.expected, 140);
  assert.equal(r.entry.difference, 0);
  assert.equal(r.entry.review, undefined);
  assert.deepEqual(r.entry.report, { salesCount: 2, salesTotal: 130, byPayment: { nakit: 50, kart: 80, veresiye: 0 }, returnsCount: 1, returnsTotal: 10, moveIn: 0, moveOut: 0, stock: {} });
  const d = closeShift([sh], "s1", { counted: "135", sales, returns, now: "2026-12-20T17:00:00.000Z" });
  assert.equal(d.entry.difference, -5);
  assert.deepEqual(d.entry.review, { status: "open" });
  assert.equal(openReviews(d.sessions).length, 1);
  const done = resolveShiftReview(d.sessions, "s1", { note: "para üstü hatası", by: "Sahip", now: "2026-12-21T08:00:00.000Z" });
  assert.equal(openReviews(done.sessions).length, 0);
  assert.equal(done.sessions[0].review.status, "resolved");
  assert.equal(resolveShiftReview(done.sessions, "s1", { note: "x" }).error, "missing");
  assert.equal(buildShiftReport(sh, { sales: [], returns: [], sessions: [sh], to: "2026-12-20T17:00:00.000Z" }).salesCount, 0);
});

test("vardiya: 'shifts' yetkisi müdürde açık, kasiyerde kapalı; rules ve backup alanları bağlı", () => {
  assert.ok(PERMISSION_KEYS.includes("shifts"));
  assert.equal(hasPermission({ role: "manager" }, "shifts"), true);
  assert.equal(hasPermission({ role: "cashier" }, "shifts"), false);
  assert.equal(hasPermission({ role: "cashier", perms: { shifts: true } }, "shifts"), true);
  const rules = nodeFs.readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
  assert.ok(rules.includes("'shiftLog'"), "çalışan shiftLog yazabilmeli");
  assert.ok(/staffPerm\('shifts'\) \? \['shiftPlan'\]/.test(rules), "shiftPlan yalnız yetkili çalışana");
  const core = nodeFs.readFileSync(new URL("../js/01-firebase-core.js", import.meta.url), "utf8");
  assert.ok(core.includes("shiftPlan: state.shiftPlan, shiftLog: state.shiftLog"), "cloudPayload alanları");
});


test("görev: ekleme doğrulaması, öncelik varsayılanı ve tamamlama", () => {
  assert.equal(addTask([], { title: " ", staffId: "k1" }).error, "title");
  assert.equal(addTask([], { title: "Raf", staffId: "" }).error, "staff");
  assert.equal(addTask([], { title: "Raf", staffId: "k1", due: "yarın" }).error, "due");
  const a = addTask([], { title: " Raf düzenle ", staffId: "k1", staffName: "Ali", priority: "acil", due: "2026-12-25", by: "Sahip", id: "t1" });
  assert.equal(a.entry.title, "Raf düzenle");
  assert.equal(a.entry.priority, "normal");
  const done = completeTask(a.log, "t1", { by: "Ali", now: "2026-12-21T10:00:00.000Z" });
  assert.equal(done.log[0].status, "done");
  assert.equal(done.log[0].doneBy, "Ali");
  assert.equal(completeTask(done.log, "t1", { by: "x" }).error, "missing");
  assert.equal(doneTasks(done.log).length, 1);
  const c = cancelTask(a.log, "t1", { by: "Sahip" });
  assert.equal(c.log[0].status, "cancelled");
  assert.equal(openTasks(c.log).length, 0);
});

test("görev: gecikme son tarihten sonra; sıralama gecikenler, öncelik, tarih", () => {
  const now = new Date(2026, 11, 20, 12, 0);
  let log = [];
  log = addTask(log, { title: "normal", staffId: "k1", priority: "normal", due: "2026-12-30", id: "a" }).log;
  log = addTask(log, { title: "yüksek", staffId: "k1", priority: "high", due: "2026-12-31", id: "b" }).log;
  log = addTask(log, { title: "geçmiş", staffId: "k1", priority: "low", due: "2026-12-19", id: "c" }).log;
  log = addTask(log, { title: "bugün", staffId: "k2", priority: "low", due: "2026-12-20", id: "d" }).log;
  assert.equal(isOverdue(log[2], now), true);
  assert.equal(isOverdue(log[3], now), false); // son tarih bugünse henüz gecikmedi
  assert.deepEqual(openTasks(log, { now }).map((x) => x.id), ["c", "b", "a", "d"]);
  assert.deepEqual(openTasks(log, { staffId: "k2", now }).map((x) => x.id), ["d"]);
});

test("görev: kayıt kırpılırken açık görev ve açık sorun asla atılmaz", () => {
  let log = [{ id: "g1", type: "task", status: "open", title: "eski açık" }, { id: "h1", type: "handover", ack: null }, { id: "h2", type: "handover", ack: { byId: "x" }, issue: { status: "open" } }];
  for (let i = 0; i < 10; i++) log.push({ id: "d" + i, type: "task", status: "done" });
  const out = trimLog(log, 5);
  assert.equal(out.length, 5);
  assert.ok(out.some((e) => e.id === "g1") && out.some((e) => e.id === "h1") && out.some((e) => e.id === "h2"));
  const allOpen = Array.from({ length: 8 }, (_, i) => ({ id: "o" + i, type: "task", status: "open" }));
  assert.equal(trimLog(allOpen, 3).length, 8);
});

test("uyarı: yaklaşan, açılmayan ve kapatılmayan vardiya; yönetici başkalarını görür", () => {
  let plan = { templates: [{ id: "s", name: "Sabah", start: "08:00", end: "16:00", days: [0, 1, 2, 3, 4, 5, 6] }], assignments: [{ id: "a1", staffId: "k1", staffName: "Ali", templateId: "s" }, { id: "a2", staffId: "k2", staffName: "Veli", templateId: "s" }] };
  const at = (h, m) => new Date(2026, 11, 21, h, m);
  const keys = (x) => x.map((a) => a.key).sort();
  assert.deepEqual(keys(shiftAlerts({ plan, sessions: [], log: [], now: at(7, 40), me: "k1", manage: false })), ["upcoming"]);
  assert.deepEqual(keys(shiftAlerts({ plan, sessions: [], log: [], now: at(7, 0), me: "k1", manage: false })), []);
  assert.deepEqual(keys(shiftAlerts({ plan, sessions: [], log: [], now: at(8, 20), me: "k1", manage: false })), ["notOpened"]);
  const mgr = shiftAlerts({ plan, sessions: [], log: [], now: at(8, 20), me: "owner", manage: true });
  assert.deepEqual(keys(mgr), ["staffNotOpened", "staffNotOpened"]);
  const opened = [{ kind: "shift", id: "x", staffId: "k1", openedAt: at(8, 5).toISOString(), plannedStart: at(8, 0).toISOString(), plannedEnd: at(16, 0).toISOString() }];
  assert.deepEqual(keys(shiftAlerts({ plan, sessions: opened, log: [], now: at(12, 0), me: "k1", manage: false })), []);
  assert.deepEqual(keys(shiftAlerts({ plan, sessions: opened, log: [], now: at(16, 45), me: "k1", manage: false })), ["notClosed"]);
  assert.ok(shiftAlerts({ plan, sessions: opened, log: [], now: at(17, 30), me: "owner", manage: true }).some((a) => a.key === "staffNotClosed" && a.name === "Ali"));
});

test("uyarı: görevler, bekleyen devir teslim, inceleme ve sorunlar", () => {
  const now = new Date(2026, 11, 20, 12, 0);
  let log = addTask([], { title: "A", staffId: "k1", due: "2026-12-10", id: "t1" }).log;
  log = [...log, { id: "h", type: "handover", fromStaffId: "k2", fromStaffName: "Veli", ack: null }, { id: "h2", type: "handover", fromStaffId: "k3", ack: { byId: "k1" }, issue: { status: "open" } }];
  const sessions = [{ kind: "shift", id: "r", staffId: "k2", closedAt: "2026-12-19T20:00:00.000Z", openedAt: "2026-12-19T10:00:00.000Z", review: { status: "open" } }];
  const mine = shiftAlerts({ plan: {}, sessions, log, now, me: "k1", manage: false });
  assert.deepEqual(mine.map((a) => a.key).sort(), ["handoverPending", "tasksMine"]);
  assert.equal(mine.find((a) => a.key === "tasksMine").level, "warn");
  const mgr = shiftAlerts({ plan: {}, sessions, log, now, me: "owner", manage: true });
  assert.deepEqual(mgr.map((a) => a.key).sort(), ["handoverPending", "issues", "reviews", "tasksOverdue"]);
});

test("vardiya raporu: çalışan bazında süre, geç kalma, satış ve fark toplanır; kendi raporuyla sınırlanır", () => {
  const mk = (id, staffId, name, open, close, extra) => ({ kind: "shift", id, staffId, staffName: name, openedAt: open, closedAt: close, ...extra });
  const sessions = [
    mk("1", "k1", "Ali", "2026-12-20T08:20:00.000Z", "2026-12-20T16:00:00.000Z", { plannedStart: "2026-12-20T08:00:00.000Z", plannedEnd: "2026-12-20T16:00:00.000Z", lateMin: 20, report: { salesCount: 10, salesTotal: 500, returnsCount: 1 }, difference: -5 }),
    mk("2", "k1", "Ali", "2026-12-21T08:00:00.000Z", "2026-12-21T12:00:00.000Z", { report: { salesCount: 4, salesTotal: 100.5, returnsCount: 0 }, difference: 0 }),
    mk("3", "k2", "Veli", "2026-12-20T09:00:00.000Z", "2026-12-20T10:00:00.000Z", { report: { salesCount: 1, salesTotal: 20, returnsCount: 0 }, difference: 2.5 }),
    { kind: "shift", id: "4", staffId: "k1", staffName: "Ali", openedAt: "2026-12-22T08:00:00.000Z" },
    mk("5", "k1", "Ali", "2026-11-01T08:00:00.000Z", "2026-11-01T16:00:00.000Z", { report: { salesCount: 99, salesTotal: 9999, returnsCount: 0 } })
  ];
  const range = { fromMs: Date.parse("2026-12-01T00:00:00Z"), toMs: Date.parse("2026-12-31T00:00:00Z") };
  const rows = summarizeShifts(sessions, range);
  assert.equal(rows.length, 2);
  const ali = rows[0];
  assert.equal(ali.name, "Ali");
  assert.equal(ali.shifts, 2);
  assert.equal(ali.workedMin, 460 + 240);
  assert.equal(ali.plannedMin, 480);
  assert.equal(ali.lateCount, 1);
  assert.equal(ali.lateMin, 20);
  assert.equal(ali.salesCount, 14);
  assert.equal(ali.salesTotal, 600.5);
  assert.equal(ali.diffCount, 1);
  assert.equal(ali.diffTotal, -5);
  assert.deepEqual(summarizeShifts(sessions, { ...range, staffId: "k2" }).map((r) => r.name), ["Veli"]);
});


test("roller: yeni yetkiler mevcut kasiyeri değiştirmez (varsayılan açık)", () => {
  const c = blockedFor({ role: "cashier" });
  assert.equal(c.noDiscount, false);
  assert.equal(c.noRefund, false);
  assert.equal(c.noCashbox, false);
  assert.ok(!c.tabs.includes("tab-kasa") && !c.tabs.includes("tab-veresiye"));
  const n = blockedFor(null);
  assert.equal(n.noDiscount, false);
  assert.equal(n.restricted, false);
});

test("roller: yeni kasiyer indirim ve iade yapamaz ama satış yapar", () => {
  const r = resolveRole("newcashier", []);
  assert.equal(r.role, "cashier");
  assert.deepEqual(r.perms, { discount: false, refund: false });
  const b = blockedFor({ role: r.role, perms: r.perms });
  assert.equal(b.noDiscount, true);
  assert.equal(b.noRefund, true);
  assert.equal(b.noCashbox, false);
  assert.ok(!b.tabs.includes("tab-kasa"));
  assert.equal(b.hideTotals, true);
  assert.equal(b.restricted, true);
  assert.equal(startTabFor(b), "tab-kasa");
});

test("roller: depo çalışanı satış ve kasayı göremez, ürün/tarama/sipariş açık, ilk sekme ürünler", () => {
  const r = resolveRole("warehouse", []);
  const b = blockedFor({ role: r.role, perms: r.perms });
  ["tab-kasa", "tab-veresiye", "tab-suppliers", "tab-expenses", "tab-settings"].forEach((t) => assert.ok(b.tabs.includes(t), t + " gizli olmalı"));
  ["tab-products", "tab-scan", "tab-orders"].forEach((t) => assert.ok(!b.tabs.includes(t), t + " açık olmalı"));
  assert.equal(b.noCashbox, true);
  assert.equal(b.hideTotals, true);
  assert.equal(startTabFor(b), "tab-products");
  assert.equal(startTabFor({ tabs: ["tab-kasa", "tab-products"] }), "tab-sales");
});

test("roller: rol uygulanınca önceki özel yetkiler silinir, bilinmeyen rol/çalışan reddedilir", () => {
  const list = [{ id: "a", name: "Ali", role: "cashier", perms: { products: true, discount: false } }];
  const r = applyRoleToStaff(list, "a", "warehouse", []);
  assert.equal(r.list[0].preset, "warehouse");
  assert.equal(r.list[0].perms.sell, false);
  const back = applyRoleToStaff(r.list, "a", "cashier", []);
  assert.equal(back.list[0].perms, undefined);
  assert.equal(back.list[0].preset, "cashier");
  assert.equal(applyRoleToStaff(list, "a", "yok", []).error, "role");
  assert.equal(applyRoleToStaff(list, "x", "cashier", []).error, "missing");
  assert.equal(list[0].preset, undefined); // girdi değişmez
});

test("roller: özel rol ekleme doğrulaması, tekrar ve hazır rol adı engeli", () => {
  assert.equal(addCustomRole([], { name: " ", base: "cashier" }).error, "name");
  assert.equal(addCustomRole([], { name: "A", base: "boss" }).error, "base");
  const a = addCustomRole([], { id: "c1", name: "Sadece satış", base: "cashier", perms: { sell: true, discount: false, products: false } });
  assert.deepEqual(a.roles[0].perms, { discount: false }); // varsayılana eşit olanlar atılır
  assert.equal(addCustomRole(a.roles, { name: "sadece SATIŞ", base: "cashier" }).error, "duplicate");
  assert.equal(addCustomRole(a.roles, { name: "SADECE SATIŞ", base: "cashier" }).error, "duplicate");
  assert.equal(addCustomRole([], { name: "Warehouse", base: "cashier" }).error, "duplicate");
  const many = Array.from({ length: 20 }, (_, i) => ({ id: "x" + i, name: "r" + i, base: "cashier", perms: {} }));
  assert.equal(addCustomRole(many, { name: "yeni", base: "cashier" }).error, "limit");
});

test("roller: özel rol atanır, silinince çalışanın yetkisi kalır ama etiket gider", () => {
  const roles = addCustomRole([], { id: "c1", name: "Stok bakan", base: "cashier", perms: { products: true } }).roles;
  const list = applyRoleToStaff([{ id: "a", name: "Ali", role: "manager" }], "a", "c1", roles).list;
  assert.equal(list[0].role, "cashier");
  assert.equal(list[0].perms.products, true);
  assert.deepEqual(roleLabelOf(list[0], roles), { name: "Stok bakan" });
  const det = detachRole(list, "c1");
  assert.equal(det[0].preset, undefined);
  assert.equal(det[0].perms.products, true);
  assert.deepEqual(roleLabelOf(det[0], []), { key: "staffRoleCashier" });
  assert.equal(removeCustomRole(roles, "c1").roles.length, 0);
  assert.equal(removeCustomRole(roles, "yok").error, "missing");
  assert.deepEqual(roleLabelOf({ role: "manager" }, []), { key: "staffRoleManager" });
  assert.deepEqual(roleLabelOf({ role: "cashier", preset: "newcashier" }, []), { key: "preset_newcashier" });
  assert.ok(PRESETS.warehouse && PRESETS.newcashier);
});

test("roller: personel eklerken rol paketi (perms, preset) çalışana yazılır", () => {
  const r = resolveRole("warehouse", []);
  const out = addStaffToList([], { id: "1", name: "Veli", pinHash: "h", role: r.role, perms: r.perms, preset: r.preset });
  assert.equal(out.list[0].preset, "warehouse");
  assert.equal(out.list[0].perms.sell, false);
  const plain = addStaffToList([], { id: "2", name: "Ayşe", pinHash: "h", role: "cashier" });
  assert.equal(plain.list[0].perms, undefined);
  assert.equal(plain.list[0].preset, undefined);
});

test("personel: Türkçe büyük/küçük harf farkıyla aynı ad iki kez eklenemez", () => {
  const a = addStaffToList([], { id: "1", name: "Işık", pinHash: "h", role: "cashier" });
  assert.equal(addStaffToList(a.list, { id: "2", name: "IŞIK", pinHash: "h", role: "cashier" }).error, "duplicate");
  assert.equal(addStaffToList(a.list, { id: "3", name: "ışık", pinHash: "h", role: "cashier" }).error, "duplicate");
  assert.equal(addStaffToList(a.list, { id: "4", name: "Ali", pinHash: "h", role: "cashier" }).ok, true);
});

test("duyuru: ekleme, süre, silme ve en yenisi önce", () => {
  assert.equal(addAnnouncement([], { text: " " }).error, "text");
  assert.equal(addAnnouncement([], { text: "x", until: "yarın" }).error, "until");
  let log = addAnnouncement([], { text: "Eski", id: "a", now: "2026-12-01T10:00:00.000Z" }).log;
  log = addAnnouncement(log, { text: "Yeni", id: "b", now: "2026-12-10T10:00:00.000Z" }).log;
  log = addAnnouncement(log, { text: "Süresi doldu", until: "2026-12-15", id: "c", now: "2026-12-12T10:00:00.000Z" }).log;
  const now = new Date(2026, 11, 20);
  assert.deepEqual(activeAnnouncements(log, now).map((a) => a.id), ["b", "a"]);
  assert.deepEqual(activeAnnouncements(log, new Date(2026, 11, 15)).map((a) => a.id), ["c", "b", "a"]);
  const rm = removeAnnouncement(log, "b");
  assert.deepEqual(activeAnnouncements(rm.log, now).map((a) => a.id), ["a"]);
  assert.equal(removeAnnouncement(rm.log, "b").error, "missing");
});

test("roller: enforcement noktaları kodda var (indirim, iade, kasa)", () => {
  const read = (f) => nodeFs.readFileSync(new URL("../js/" + f, import.meta.url), "utf8");
  assert.equal((read("07-kasa-checkout.js").match(/blockedFor\(state\.currentStaff\)\.noDiscount/g) || []).length, 3);
  const s = read("08-sales-returns.js");
  assert.ok(/openReturnModal[\s\S]{0,200}noRefund/.test(s) && /cancelSale[\s\S]{0,200}noRefund/.test(s), "iade/iptal koruması");
  assert.ok(s.includes("const noRefund = blockedFor(state.currentStaff).noRefund"), "iade düğmeleri gizlenmeli");
  assert.ok(read("03-staff-roles.js").includes("applyPermissionUI(blocked)"), "ekran yetkileri uygulanmalı");
});

test("Vardiya ayarları: varsayılan kapalı, setSettings korur, plan şablonlarını bozmaz", () => {
  const d = normalizeSettings({});
  assert.equal(d.requireOpenShift, false);
  assert.equal(d.approvals.discountPct, 0);
  let plan = addTemplate({ templates: [], assignments: [] }, { name: "Sabah", start: "08:00", end: "16:00", days: [1] }).plan;
  plan = setSettings(plan, { requireOpenShift: true, approvals: { refund: true, discountPct: 150 } });
  const n = normalizeSettings(plan);
  assert.equal(n.requireOpenShift, true);
  assert.equal(n.approvals.refund, true);
  assert.equal(n.approvals.discountPct, 100);
  assert.equal(plan.templates.length, 1);
  const removed = removeTemplate(plan, plan.templates[0].id);
  assert.equal(normalizeSettings(removed).requireOpenShift, true, "şablon silinince ayar kaybolmamalı");
});

test("Onay gerekliliği: iade/iptal/indirim eşiği; yönetici muaf", () => {
  const s = setSettings({}, { approvals: { refund: true, cancel: false, discountPct: 10 } }).settings;
  assert.equal(needsApproval(s, "refund"), true);
  assert.equal(needsApproval(s, "cancel"), false);
  assert.equal(needsApproval(s, "discount", { pct: 10 }), false);
  assert.equal(needsApproval(s, "discount", { pct: 10.5 }), true);
  assert.equal(needsApproval({}, "discount", { pct: 90 }), false);
  assert.equal(actorNeedsApproval(s, "refund", { role: "cashier" }), true);
  assert.equal(actorNeedsApproval(s, "refund", { role: "manager" }), false);
  assert.equal(actorNeedsApproval(s, "refund", null), false);
});

test("Onay verebilecekler: sahip + yönetici; kendi PIN'i ve kasiyer hariç", () => {
  const c = approverCandidates({ ownerPin: "h1", staffMembers: [{ id: "a", name: "A", role: "manager", pinHash: "h2" }, { id: "b", name: "B", role: "cashier", pinHash: "h3" }, { id: "c", name: "C", role: "manager", pinHash: "" }] }, "x");
  assert.deepEqual(c.map((x) => x.id), ["owner", "a"]);
  assert.deepEqual(approverCandidates({ ownerPin: "", staffMembers: [{ id: "a", role: "manager", pinHash: "h2" }] }, "a"), []);
});

test("Yardım talebi: ekle, çöz, kırpmada açık olan atılmaz", () => {
  assert.equal(addHelp([], { staffId: "s", text: "  " }).error, "text");
  let log = addHelp([], { staffId: "s", staffName: "Ali", text: "Kasa takıldı" }).log;
  assert.equal(openHelp(log).length, 1);
  const open = log[0];
  const many = Array.from({ length: 5 }, (_, i) => ({ id: "h" + i, type: "help", status: "resolved" }));
  const trimmed = trimLog([open, ...many], 2);
  assert.ok(trimmed.some((e) => e.id === open.id), "açık talep atılmamalı");
  log = resolveHelp(log, open.id, { by: "Yön" }).log;
  assert.equal(openHelp(log).length, 0);
  assert.equal(resolveHelp(log, open.id, {}).error, "missing");
});

test("Vardiya stok sayaçları: kovalar ve yalnız açık vardiyaya yazma", () => {
  assert.equal(stockBucket("sale", -1), null);
  assert.equal(stockBucket("waste", -2), "waste");
  assert.equal(stockBucket("count", 3), "adjust");
  assert.equal(stockBucket("purchase", 5), "in");
  assert.equal(stockBucket("transfer_to_shelf", -5), "out");
  const sessions = [{ kind: "shift", id: "s1" }, { kind: "shift", id: "s2", closedAt: "x" }];
  const a = bumpStock(sessions, "s1", "waste");
  assert.equal(a[0].stock.waste, 1);
  assert.equal(bumpStock(a, "s1", "waste")[0].stock.waste, 2);
  assert.equal(bumpStock(sessions, "s2", "waste")[1].stock, undefined);
});

test("Faz C: kapılar bağlı (satış, iade, iptal, çevrimdışı kapanış, SW)", () => {
  const read = (f) => nodeFs.readFileSync(new URL("../js/" + f, import.meta.url), "utf8");
  assert.ok(read("07-kasa-checkout.js").includes("checkoutGate"));
  assert.ok(read("08-sales-returns.js").includes('requireApproval("refund")'));
  assert.ok(read("08-sales-returns.js").includes('requireApproval("cancel")'));
  assert.ok(read("63-shifts.js").includes("navigator.onLine === false"));
  assert.ok(nodeFs.readFileSync(new URL("../service-worker.js", import.meta.url), "utf8").includes("69-approvals.js"));
});

test("satın alma: sipariş doğrulaması ve toplam", () => {
  assert.equal(createPO([], { supplierId: "", items: [{ name: "Süt", qty: 1 }] }).error, "supplier");
  assert.equal(createPO([], { supplierId: "s", items: [] }).error, "items");
  assert.equal(createPO([], { supplierId: "s", items: [{ name: "Süt", qty: 0 }] }).error, "qty");
  assert.equal(createPO([], { supplierId: "s", items: [{ name: "Süt", qty: 2, cost: "x" }] }).error, "qty");
  const r = createPO([], { supplierId: "s", supplierName: "Ali", items: [{ name: "Süt", qty: "10", cost: "12,5" }, { name: "Un", qty: 2, cost: "" }] });
  assert.equal(r.po.status, "open");
  assert.equal(poTotal(r.po), 125);
});

test("mal kabul: kısmi teslim, kalan kırpılır, tamamlanınca kapanır", () => {
  const { list } = createPO([], { supplierId: "s", id: "po1", items: [{ name: "Süt", qty: 10, cost: 10 }, { name: "Un", qty: 5, cost: 20 }] });
  let r = receivePO(list, "po1", { lines: [{ idx: 0, qty: 4 }] });
  assert.equal(r.list[0].status, "partial");
  assert.equal(receiptTotal(r.receipt), 40);
  r = receivePO(r.list, "po1", { lines: [{ idx: 0, qty: 99 }, { idx: 1, qty: 5 }] });
  assert.equal(r.receipt[0].qty, 6, "kalanın üstü kırpılır");
  assert.equal(r.list[0].status, "received");
  assert.ok(r.list[0].closedAt);
  assert.equal(receivePO(r.list, "po1", { lines: [{ idx: 0, qty: 1 }] }).error, "missing");
  assert.equal(receivePO(list, "po1", { lines: [{ idx: 0, qty: "abc" }, { idx: 9, qty: 1 }] }).error, "nothing");
});

test("sipariş iptali: yalnız açık/kısmi; gelen mal korunur", () => {
  const { list } = createPO([], { supplierId: "s", id: "po1", items: [{ name: "Süt", qty: 10 }] });
  const part = receivePO(list, "po1", { lines: [{ idx: 0, qty: 3 }] }).list;
  const c = cancelPO(part, "po1");
  assert.equal(c.list[0].status, "cancelled");
  assert.equal(c.list[0].items[0].received, 3);
  assert.equal(openPOs(c.list).length, 0);
  assert.equal(cancelPO(c.list, "po1").error, "missing");
});

test("mal kabul stoğa işler: depo/raf, maliyet güncellenir, bilinmeyen ürün sayılır", () => {
  const products = [{ id: "p1", name: "Süt", qty: 2, warehouseQty: 5, costPrice: 8 }];
  const receipt = [{ productId: "p1", name: "Süt", qty: 4, cost: 10 }, { productId: "zz", name: "Yok", qty: 1, cost: 1 }];
  const a = applyReceipt(products, receipt, "depo");
  assert.equal(products[0].warehouseQty, 9);
  assert.equal(products[0].qty, 2);
  assert.equal(products[0].costPrice, 10);
  assert.equal(a.missing, 1);
  assert.equal(a.changes[0].before, 5);
  applyReceipt(products, [{ productId: "p1", name: "Süt", qty: 1, cost: 0 }], "raf");
  assert.equal(products[0].qty, 3);
  assert.equal(products[0].costPrice, 10, "maliyet 0 ise değişmez");
});

test("satın alma: alan her yerde bağlı (kurallar, yedek, SW)", () => {
  const rd = (f) => nodeFs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
  assert.ok(rd("firestore.rules").includes("'purchaseOrders'"));
  assert.ok(rd("js/31-history-conversion.js").includes('"purchaseOrders"'));
  assert.ok(rd("js/43-data-guard.js").includes('"purchaseOrders"'));
  assert.ok(rd("service-worker.js").includes("70-purchase-orders.js"));
});

test("vardiya sistemi: tek kişide otomatik kapalı, personel eklenince açık, elle değiştirilebilir", () => {
  assert.equal(shiftsEnabled({}, 0), false);
  assert.equal(shiftsEnabled(undefined, 2), true);
  assert.equal(shiftsEnabled(setSettings({}, { enabled: false }), 3), false);
  assert.equal(shiftsEnabled(setSettings({}, { enabled: true }), 0), true);
  assert.equal(normalizeSettings({}).enabled, null);
});

test("kör kasa: yönetici dışındaki çalışan kördür, sahip ve yönetici değil", () => {
  assert.equal(isBlindCash(null), false);
  assert.equal(isBlindCash({ role: "manager" }), false);
  assert.equal(isBlindCash({ role: "cashier" }), true);
});

test("kör kasa: kasiyerde beklenen tutar ve vardiya ekranları gizlenir, sayım tek sefer", () => {
  const rd = (f) => nodeFs.readFileSync(new URL("../js/" + f, import.meta.url), "utf8");
  const z = rd("08-sales-returns.js");
  assert.ok(z.includes("myZReportToday()") && z.includes("if (blind && myZReportToday()) return;"), "sayım tek sefer");
  assert.ok(z.includes('paymentBreakdownCard'), "nakit toplamı gizlenir");
  assert.ok(z.includes("blind ? `Sayılan:"), "denetim kaydında beklenen yok");
  assert.ok(rd("34-cash-opening.js").includes("isBlindCash(state.currentStaff) && getOpeningFor"), "açılış tek sefer");
  assert.ok(rd("63-shifts.js").includes("shiftsOn() && !isBlindCash"), "vardiya arayüzü kasiyerde kapalı");
  assert.ok(rd("66-shift-extras.js").includes("shiftUiOn"), "görev/rapor/uyarı/panel kasiyerde kapalı");
});

test("vardiya arayüzü kapalı: kimseye vardiya kartı yok, onay ayarı kartı var", () => {
  const rd = (f) => nodeFs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
  assert.ok(rd("js/63-shifts.js").includes("export const SHIFT_UI = false"));
  assert.ok(rd("js/69-approvals.js").includes("renderApprovalSettings"));
  assert.ok(rd("index.html").includes('id="approvalCard"'));
});

test("vardiya planı: yalnız sahip/yönetici görür (kasiyer görmez), kart kapalı bayrağına bağlı değil", () => {
  const src = nodeFs.readFileSync(new URL("../js/63-shifts.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("export function renderShiftPlan"));
  assert.ok(fn.slice(0, 400).includes("!canManage() || isBlindCash(state.currentStaff)"));
  assert.ok(!fn.slice(0, 400).includes("shiftUiOn"));
});

console.log(`\n${passed} test geçti, ${failed} test başarısız.\n`);
process.exit(failed > 0 ? 1 : 0);
