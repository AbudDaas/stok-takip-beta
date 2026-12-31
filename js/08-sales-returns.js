import { printSale, receiptButtonHtml } from './38-receipt.js';
import { state } from './00-state.js';
import { locale, save, saveWithMerge } from './01-firebase-core.js';
import { escapeHtml, formatMoney, formatTL, genId, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { recordStockMovement } from './25-stock-movements.js';
import { renderAll } from './20-navigation.js';
import { cashByCurrency, formatCashTotals } from './29-mixed-payment.js';
import { latestRate, sanitizeRate } from './27-currency.js';
import { setBlindNote, getOpeningFor, dayKey, openingValueLocal, renderCashOpening, cashMovesFor, netCashMoves } from './34-cash-opening.js';
import { renderWasteReport } from './35-waste.js';
import { renderShifts, renderShiftPlan, currentShiftId } from './63-shifts.js';
import { currentStaffInfo } from './33-staff-sales-report.js';
import { blockedFor, isBlindCash } from './47-staff-permissions.js';
import { requireApproval, renderApprovalSettings } from './69-approvals.js';
import { renderShiftTasks, renderShiftReport } from './66-shift-extras.js';
import { renderStaffReport } from './33-staff-sales-report.js';
import { pointsToReverse, reverseSaleLoyalty } from './52-customer-loyalty.js';
import { ensureArchiveLoaded, salesWithArchive, findSaleAnywhere, restoreSaleForEdit, deleteArchivedSale } from './55-sales-archive.js';

export function getReturnedQtyForItem(saleId, itemName) {
    return state.returns
      .filter((r) => r.saleId === saleId)
      .reduce((sum, r) => {
        const item = r.items.find((i) => i.name === itemName);
        return sum + (item ? item.qty : 0);
      }, 0);
  }

export async function openReturnModal(saleId) {
    if (blockedFor(state.currentStaff).noRefund) return showToast(state.t("permDenied"), "error");
    if (!(await requireApproval("refund"))) return;
    // 35 günden eski satış arşivdeyse belgeye geri alınır (iade onu değiştirecek)
    const sale = await restoreSaleForEdit(saleId);
    if (!sale) return;
    state.activeReturnSaleId = saleId;

    const listEl = document.getElementById("returnItemsList");
    listEl.innerHTML = sale.items
      .map((item, i) => {
        const alreadyReturned = getReturnedQtyForItem(saleId, item.name);
        const maxQty = Math.max(0, item.qty - alreadyReturned);
        return `
          <div class="return-item-row">
            <div class="return-item-info">
              <p class="return-item-name">${escapeHtml(item.name)}</p>
              <p class="return-item-meta">${state.t("returnMaxLabel")}: ${maxQty} ${item.unit === "kg" ? state.t("unitKgShort") : state.t("unitAdetShort")}</p>
            </div>
            <input type="number" class="return-qty-input" data-index="${i}" min="0" max="${maxQty}" step="${item.unit === "kg" ? "0.001" : "1"}" value="0" ${maxQty <= 0 ? "disabled" : ""} />
          </div>`;
      })
      .join("");

    document.getElementById("returnModal").style.display = "flex";
  }

export function closeReturnModal() {
    document.getElementById("returnModal").style.display = "none";
    state.activeReturnSaleId = null;
  }

export function confirmReturn() {
    const sale = state.sales.find((s) => s.id === state.activeReturnSaleId);
    if (!sale) return;

    const inputs = document.querySelectorAll(".return-qty-input");
    const returnItems = [];
    let totalRefund = 0;

    inputs.forEach((input) => {
      const qty = Number(input.value) || 0;
      if (qty <= 0) return;
      const item = sale.items[Number(input.dataset.index)];
      if (!item) return;
      returnItems.push({ name: item.name, qty, price: item.price });
      totalRefund += qty * item.price;

      const p = state.products.find((x) => x.name === item.name);
      if (p) {
        const qtyBefore = p.qty;
        p.qty = Math.round((p.qty + qty) * 1000) / 1000;
        recordStockMovement({ product: p, type: "return", before: qtyBefore, after: p.qty, ref: sale.id });
      }
    });

    if (!returnItems.length) {
      showToast(state.t("returnNoneSelected"), "error");
      return;
    }

    state.returns.push({
      id: genId(),
      saleId: sale.id,
      timestamp: new Date().toISOString(),
      items: returnItems,
      totalRefund,
      ...currentStaffInfo(),
      ...(currentShiftId() ? { shiftId: currentShiftId() } : {})
    });

    // İade edilen tutarın kazandırdığı puanı geri al (satış puan kazandırmışsa).
    if (sale.customerId && (Number(sale.loyaltyEarned) || 0) > 0) {
      const cust = state.customers.find((x) => x.id === sale.customerId);
      if (cust) {
        const back = Math.min(pointsToReverse(totalRefund, state.loyaltyEarnRate, cust.loyaltyPoints), Number(sale.loyaltyEarned) || 0);
        cust.loyaltyPoints = (cust.loyaltyPoints || 0) - back;
      }
    }
    logAudit("İade alındı", `${formatTL(totalRefund)} (${returnItems.length} ürün)`);
    saveWithMerge();
    renderAll();
    closeReturnModal();
    showToast(state.t("returnSuccess"), "success");
  }

export async function cancelSale(saleId) {
    if (blockedFor(state.currentStaff).noRefund) return showToast(state.t("permDenied"), "error");
    if (!(await requireApproval("cancel"))) return;
    const sale = await restoreSaleForEdit(saleId);
    if (!sale) return;
    if (!confirm(`${state.t("confirmCancelSale")}\n${formatTL(sale.total)} ${state.t("confirmCancelSaleDetail")}`)) {
      return;
    }
    sale.items.forEach((item) => {
      const p = state.products.find((x) => x.name === item.name);
      if (p) {
        const qtyBefore = p.qty;
        p.qty += item.qty;
        recordStockMovement({ product: p, type: "sale_cancel", before: qtyBefore, after: p.qty, ref: sale.id });
      }
    });
    reverseSaleLoyalty(sale);
    state.sales = state.sales.filter((s) => s.id !== saleId);
    deleteArchivedSale(saleId); // arşivde kopyası kalmışsa hayalet satış olmasın
    logAudit("Satış iptal edildi", formatTL(sale.total));
    saveWithMerge();
    renderAll();
  }

export function isInPeriod(isoString, period) {
    const d = new Date(isoString);
    const now = new Date();
    if (period === "today") {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    }
    if (period === "week") {
      const dayOfWeek = (now.getDay() + 6) % 7; // Pazartesi=0
      const monday = new Date(now);
      monday.setHours(0, 0, 0, 0);
      monday.setDate(now.getDate() - dayOfWeek);
      return d >= monday;
    }
    if (period === "month") {
      return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }
    return true; // 'all'
  }

export function saleRowHtml(sale) {
    const noRefund = blockedFor(state.currentStaff).noRefund;
    const d = new Date(sale.timestamp);
    const timeStr = d.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const itemsSummary = sale.items
      .map((i) => `${escapeHtml(i.name)} x${i.unit === "kg" ? i.qty + state.t("unitKgShort") : i.qty}`)
      .join(", ");
    const saleReturns = state.returns.filter((r) => r.saleId === sale.id);
    const totalReturned = saleReturns.reduce((sum, r) => sum + r.totalRefund, 0);
    const returnedNote = totalReturned > 0 ? `<p class="sale-returned-note">${state.t("returnedLabel")}: -${formatTL(totalReturned)}</p>` : "";
    const paymentBadge =
      sale.paymentType === "veresiye"
        ? `<span class="sale-payment-badge sale-payment-veresiye">${state.t("veresiyeLabel")}${sale.customerName ? ": " + escapeHtml(sale.customerName) : ""}</span>`
        : sale.paymentType === "kart"
        ? `<span class="sale-payment-badge sale-payment-kart">${state.t("payKart")}</span>`
        : "";
    const profitValue = sale.profit != null ? sale.profit : sale.total;
    return `
      <div class="sale-row">
        <div class="sale-row-top">
          <span class="sale-time">${timeStr}</span>
          <span class="sale-amount">${formatTL(sale.total)}</span>
        </div>
        <p class="sale-items">${itemsSummary}</p>
        <p class="sale-profit">${state.t("profitLabel")}: ${formatTL(profitValue)}</p>
        ${returnedNote}
        <div class="sale-row-bottom">
          ${paymentBadge}
          ${receiptButtonHtml(sale.id)}
          ${noRefund ? "" : `<button class="sale-return-btn" data-id="${sale.id}">
            <i class="fa-solid fa-rotate-left" aria-hidden="true"></i> ${state.t("returnBtn")}
          </button>
          <button class="sale-cancel-btn" data-id="${sale.id}">
            <i class="fa-solid fa-xmark" aria-hidden="true"></i> ${state.t("cancelSaleBtn")}
          </button>`}
        </div>
      </div>`;
  }

export function topProductRowHtml(item, rank) {
    return `
      <div class="product-row">
        <div class="product-info">
          <p class="product-name">${rank}. ${escapeHtml(item.name)}</p>
          <p class="product-meta">${item.qty} ${state.t("soldQtyLabel")}</p>
        </div>
        <span class="sale-amount">${formatTL(item.revenue)}</span>
      </div>`;
  }

/**
 * Gün Sonu Kasa Sayımı (Z-Raporu).
 * Bugünkü NAKİT satışların toplamını (kasada olması gereken tutarı)
 * hesaplayıp, kullanıcının gerçekte saydığı tutarla karşılaştırır.
 */
function getExpectedCashToday() {
  const sales = state.sales
    .filter((s) => isInPeriod(s.timestamp, "today") && s.paymentType === "nakit")
    .reduce((sum, s) => sum + s.total, 0);
  // Açılış bakiyesi (varsa) çekmecede zaten vardı: olması gereken tutara eklenir.
  const moves = netCashMoves(cashMovesFor(state.cashSessions, dayKey()));
  return Math.round((sales + moves + openingValueLocal(getOpeningFor(state.cashSessions, dayKey()))) * 100) / 100;
}

// Bu çalışan bugün sayım girdi mi? (kör kasada tek sefer)
function myZReportToday() {
  const me = currentStaffInfo();
  const key = dayKey();
  return (state.zReports || []).find((z) => z.staffId === me.staffId && dayKey(new Date(z.createdAt)) === key);
}

export function submitZReport() {
  const blind = isBlindCash(state.currentStaff);
  if (blind && myZReportToday()) return;
  const actualInput = document.getElementById("zReportActual");
  const usdInput = document.getElementById("zReportActualUsd");
  const usdCounted = state.currency !== "USD" && usdInput && usdInput.value !== "" ? Number(String(usdInput.value).replace(",", ".")) : 0;
  const localCounted = Number(actualInput.value);
  if ((!localCounted && localCounted !== 0) || !Number.isFinite(usdCounted) || usdCounted < 0) {
    showToast(state.t("alertInvalidAmount"), "error");
    return;
  }
  // Sayılan dolar, güncel kurla işletme birimine çevrilip toplanır.
  const rate = usdCounted > 0 ? sanitizeRate(latestRate(state.exchangeRates, state.currency)) : 0;
  if (usdCounted > 0 && !rate) {
    showToast(state.t("cashRateRequired"), "error");
    return;
  }
  const actual = Math.round((localCounted + usdCounted * rate) * 100) / 100;
  const expected = getExpectedCashToday();
  const difference = Math.round((actual - expected) * 100) / 100;

  state.zReports.push({
    id: genId(),
    expected,
    actual,
    difference,
    staffId: currentStaffInfo().staffId,
    staffName: currentStaffInfo().staffName,
    ...(usdCounted > 0 ? { usdCounted, localCounted, rate } : {}),
    ...(cashMovesFor(state.cashSessions, dayKey()).length ? { cashMoves: netCashMoves(cashMovesFor(state.cashSessions, dayKey())) } : {}),
    ...(getOpeningFor(state.cashSessions, dayKey()) ? { opening: openingValueLocal(getOpeningFor(state.cashSessions, dayKey())) } : {}),
    createdAt: new Date().toISOString()
  });

  logAudit("Gün sonu kasa sayımı yapıldı", blind ? `Sayılan: ${formatTL(actual)}` : `Beklenen: ${formatTL(expected)}, Sayılan: ${formatTL(actual)}, Fark: ${formatTL(difference)}`);
  save();
  actualInput.value = "";
  if (usdInput) usdInput.value = "";
  renderZReport();
  showToast(state.t("zReportSaved"), "success");
}

export function deleteZReport(id) {
  state.zReports = state.zReports.filter((z) => z.id !== id);
  save();
  renderZReport();
}

export function renderZReport() {
  const expectedEl = document.getElementById("zReportExpected");
  const historyEl = document.getElementById("zReportHistoryList");
  if (!expectedEl) return;
  const blind = isBlindCash(state.currentStaff);
  [expectedEl, document.getElementById("zReportCashByCurrency")].forEach((e) => { if (e && e.parentElement) e.parentElement.style.display = blind ? "none" : ""; });
  const pb = document.getElementById("paymentBreakdownCard");
  if (pb && blind) pb.style.display = "none";
  const done = blind && myZReportToday();
  ["zReportActualUsd", "zReportActual", "submitZReportBtn"].forEach((id) => {
    const e = document.getElementById(id);
    if (e) e.style.display = done ? "none" : id === "zReportActualUsd" && state.currency === "USD" ? "none" : "";
  });
  setBlindNote("blindCountNote", "zReportActual", done ? "✔ " + state.t("zReportSaved") : "");
  const sub = document.querySelector('[data-i18n="zReportSubtitle"]');
  if (sub) sub.style.display = blind ? "none" : "";
  renderShifts();
  renderShiftPlan();
  renderShiftTasks();
  renderShiftReport();
  renderApprovalSettings();

  expectedEl.textContent = formatTL(getExpectedCashToday());
  const usdRow = document.getElementById("zReportActualUsd");
  if (usdRow) usdRow.style.display = state.currency === "USD" ? "none" : "";
  const byCurrencyEl = document.getElementById("zReportCashByCurrency");
  if (byCurrencyEl) {
    const totals = cashByCurrency(state.sales, state.currency, (s) => isInPeriod(s.timestamp, "today"));
    const opening = getOpeningFor(state.cashSessions, dayKey());
    if (opening) {
      totals[state.currency] = (totals[state.currency] || 0) + (Number(opening.local) || 0);
      if (opening.usd) totals.USD = (totals.USD || 0) + Number(opening.usd);
    }
    byCurrencyEl.textContent = formatCashTotals(totals);
    renderCashOpening();
  }

  if (blind) {
    historyEl.innerHTML = "";
    return;
  }
  const sorted = [...(state.zReports || [])].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 10);
  if (!sorted.length) {
    historyEl.innerHTML = "";
    return;
  }
  historyEl.innerHTML = sorted
    .map((z) => {
      const dateStr = new Date(z.createdAt).toLocaleString(locale());
      const diffColor = Math.abs(z.difference) < 0.01 ? "var(--green-text)" : "var(--red-text)";
      const diffLabel = z.difference > 0 ? "+" + formatTL(z.difference) : formatTL(z.difference);
      return `
        <div class="reminder-row">
          <div>
            <p class="reminder-name">${dateStr}${z.staffName ? " · " + escapeHtml(z.staffName) : ""}</p>
            <p class="reminder-meta">${state.t("zReportExpectedShort")}: ${formatTL(z.expected)} · ${state.t("zReportActualShort")}: ${formatTL(z.actual)}${z.usdCounted ? ` (${formatMoney(z.usdCounted, "USD")} × ${z.rate})` : ""}</p>
          </div>
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-weight:700;color:${diffColor};">${diffLabel}</span>
            <button class="z-report-delete-btn" data-id="${z.id}" aria-label="Sil"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>
          </div>
        </div>`;
    })
    .join("");

  historyEl.querySelectorAll(".z-report-delete-btn").forEach((btn) => {
    btn.addEventListener("click", () => deleteZReport(btn.dataset.id));
  });
}

export function renderSales() {
    const list = document.getElementById("salesList");
    const empty = document.getElementById("salesEmptyState");
    const topList = document.getElementById("topProductsList");
    const topEmpty = document.getElementById("topProductsEmptyState");
    if (!list) return;
    renderZReport();

    // "Tümü" için 35 günden eski arşiv satışları da gösterilir (yüklenince yeniden çizilir)
    ensureArchiveLoaded(state.currentSalesPeriod, () => renderSales());
    const periodSales = salesWithArchive(state.currentSalesPeriod).filter((s) => isInPeriod(s.timestamp, state.currentSalesPeriod));
    const sorted = [...periodSales].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    if (!sorted.length) {
      list.innerHTML = "";
      empty.style.display = "block";
    } else {
      empty.style.display = "none";
      list.innerHTML = sorted.map(saleRowHtml).join("");
      list.querySelectorAll(".sale-cancel-btn").forEach((btn) => {
        btn.addEventListener("click", () => cancelSale(btn.dataset.id));
      });
      list.querySelectorAll(".sale-receipt-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const sale = findSaleAnywhere(btn.dataset.id);
          if (sale) printSale(sale);
        });
      });
      list.querySelectorAll(".sale-return-btn").forEach((btn) => {
        btn.addEventListener("click", () => openReturnModal(btn.dataset.id));
      });
    }

    // En çok satan ürünler
    const productTotals = {};
    periodSales.forEach((s) => {
      s.items.forEach((i) => {
        if (!productTotals[i.name]) productTotals[i.name] = { name: i.name, qty: 0, revenue: 0 };
        productTotals[i.name].qty += i.qty;
        productTotals[i.name].revenue += i.qty * i.price;
      });
    });
    const topProducts = Object.values(productTotals)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    if (!topProducts.length) {
      topList.innerHTML = "";
      topEmpty.style.display = "block";
    } else {
      topEmpty.style.display = "none";
      topList.innerHTML = topProducts.map((item, i) => topProductRowHtml(item, i + 1)).join("");
    }

    const periodTotal = periodSales.reduce((sum, s) => sum + s.total, 0);
    const periodProfit = periodSales.reduce((sum, s) => sum + (s.profit != null ? s.profit : s.total), 0);
    document.getElementById("statPeriodTotal").textContent = formatTL(periodTotal);
    document.getElementById("statPeriodCount").textContent = periodSales.length;
    const profitEl = document.getElementById("statNetProfit");
    if (profitEl) {
      profitEl.textContent = formatTL(periodProfit);
      const profitCard = profitEl.closest(".profit-highlight-card");
      if (profitCard) profitCard.classList.toggle("negative", periodProfit < 0);
    }

    renderStaffReport(periodSales);
    renderWasteReport((ts) => isInPeriod(ts, state.currentSalesPeriod));

    const nakitTotal = periodSales.filter((s) => s.paymentType === "nakit" || !s.paymentType).reduce((sum, s) => sum + s.total, 0);
    const kartTotal = periodSales.filter((s) => s.paymentType === "kart").reduce((sum, s) => sum + s.total, 0);
    const veresiyeTotal = periodSales.filter((s) => s.paymentType === "veresiye").reduce((sum, s) => sum + s.total, 0);
    const breakdownNakitEl = document.getElementById("breakdownNakit");
    const breakdownKartEl = document.getElementById("breakdownKart");
    const breakdownVeresiyeEl = document.getElementById("breakdownVeresiye");
    if (breakdownNakitEl) breakdownNakitEl.textContent = formatTL(nakitTotal);
    if (breakdownKartEl) breakdownKartEl.textContent = formatTL(kartTotal);
    if (breakdownVeresiyeEl) breakdownVeresiyeEl.textContent = formatTL(veresiyeTotal);
  }