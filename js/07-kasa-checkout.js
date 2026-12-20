import { state } from './00-state.js';
import { locale, save } from './01-firebase-core.js';
import { escapeHtml, formatQty, formatTL, genId, showPrompt, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { recordStockMovement } from './25-stock-movements.js';
import { latestRate, usdEquivalentText } from './27-currency.js';
import { autoPrintIfEnabled } from './38-receipt.js';
import { creditCheckPassed } from './37-credit-control.js';
import { currentStaffInfo } from './33-staff-sales-report.js';
import { clearCashInputs, computeCashReceipt, readCashInputs, renderCashPanel, updateCashPreview } from './29-mixed-payment.js';
import { attemptSendToFiscalProvider } from './04-fiscal.js';
import { adjustQty, findProductByCaseScan, findProductByScan, getDisplayName, parseScaleBarcode, updateOutOfStockTracking } from './05-products.js';
import { measurePerf } from './22-perf-logger.js';
import { clearVeresiyeCustomerSelection, selectVeresiyeCustomer } from './06-veresiye.js';
import { handleMemberScan, planRedemption, pointsForSale } from './52-customer-loyalty.js';
import { awardStamp, makeSaleCode, publishCard } from './53-loyalty-cards.js';
import { findGiftCardByCode, redeemGiftCard } from './23-giftcards.js';
import { renderAll } from './20-navigation.js';

export function showKgOrPricePrompt(productName, pricePerKg) {
    return new Promise((resolve) => {
      const modal = document.getElementById("kgPricePromptModal");
      const titleEl = document.getElementById("kgPricePromptTitle");
      const input = document.getElementById("kgPricePromptInput");
      const preview = document.getElementById("kgPricePromptPreview");
      const kgBtn = document.getElementById("kgPriceModeKgBtn");
      const priceBtn = document.getElementById("kgPriceModePriceBtn");
      const okBtn = document.getElementById("kgPricePromptOkBtn");
      const cancelBtn = document.getElementById("kgPricePromptCancelBtn");

      let mode = "kg";
      titleEl.textContent = `${productName} — ${state.t("promptKgAmount")}`;
      input.value = "";
      setMode("kg");

      function setMode(newMode) {
        mode = newMode;
        kgBtn.classList.toggle("active", mode === "kg");
        priceBtn.classList.toggle("active", mode === "price");
        updatePreview();
      }

      function updatePreview() {
        const value = parseFloat((input.value || "").replace(",", "."));
        if (!value || value <= 0 || !pricePerKg) {
          preview.textContent = "";
          return;
        }
        if (mode === "kg") {
          preview.textContent = state.t("kgPricePreviewKg").replace("{value}", formatTL(value * pricePerKg));
        } else {
          preview.textContent = state.t("kgPricePreviewPrice").replace(
            "{value}",
            (Math.round((value / pricePerKg) * 1000) / 1000).toLocaleString(locale(), { maximumFractionDigits: 3 })
          );
        }
      }

      modal.style.display = "flex";
      setTimeout(() => input.focus(), 50);

      function cleanup(result) {
        modal.style.display = "none";
        okBtn.removeEventListener("click", onOk);
        cancelBtn.removeEventListener("click", onCancel);
        input.removeEventListener("input", updatePreview);
        input.removeEventListener("keydown", onKeydown);
        kgBtn.removeEventListener("click", onKgBtnClick);
        priceBtn.removeEventListener("click", onPriceBtnClick);
        modal.removeEventListener("click", onOverlayClick);
        resolve(result);
      }

      function onOk() {
        const value = parseFloat((input.value || "").replace(",", "."));
        if (!value || value <= 0) {
          cleanup(null);
          return;
        }
        if (mode === "kg") {
          cleanup({ weightKg: Math.round(value * 1000) / 1000, exactTotal: null });
        } else {
          const weightInKg = value / pricePerKg;
          // Ağırlığı yuvarlıyoruz (envanter/görüntüleme için) ama girilen
          // TAM tutarı da ayrıca döndürüyoruz — sepete o tam tutar
          // yazılacak, yuvarlanmış ağırlıktan yeniden hesaplanmayacak.
          cleanup({ weightKg: Math.round(weightInKg * 1000) / 1000, exactTotal: value });
        }
      }
      function onCancel() {
        cleanup(null);
      }
      function onKeydown(e) {
        if (e.key === "Enter") {
          e.preventDefault();
          onOk();
        } else if (e.key === "Escape") {
          onCancel();
        }
      }
      function onOverlayClick(e) {
        if (e.target === modal) onCancel();
      }
      function onKgBtnClick() {
        setMode("kg");
      }
      function onPriceBtnClick() {
        setMode("price");
      }

      okBtn.addEventListener("click", onOk);
      cancelBtn.addEventListener("click", onCancel);
      input.addEventListener("input", updatePreview);
      input.addEventListener("keydown", onKeydown);
      kgBtn.addEventListener("click", onKgBtnClick);
      priceBtn.addEventListener("click", onPriceBtnClick);
      modal.addEventListener("click", onOverlayClick);
    });
  }

export function startScan() {
    const readerEl = document.getElementById("qrReader");
    document.getElementById("startScanBtn").style.display = "none";
    document.getElementById("stopScanBtn").style.display = "flex";
    readerEl.innerHTML = "";
    state.html5QrCode = new Html5Qrcode("qrReader");
    state.scanning = true;

    state.html5QrCode
      .start(
        { facingMode: "environment" },
        { fps: state.scanFps || 10, qrbox: 220 },
        (decodedText) => {
          onScanSuccess(decodedText);
        },
        () => {}
      )
      .catch((err) => {
        showToast(state.t("cameraError"), "error");
        stopScan();
      });
  }

export function stopScan() {
    document.getElementById("startScanBtn").style.display = "flex";
    document.getElementById("stopScanBtn").style.display = "none";
    if (state.html5QrCode && state.scanning) {
      state.html5QrCode
        .stop()
        .then(() => state.html5QrCode.clear())
        .catch(() => {});
    }
    state.scanning = false;
  }

export function setScanMode(mode) {
    state.scanMode = mode;
    const stockBtn = document.getElementById("scanModeStockBtn");
    const shelfBtn = document.getElementById("scanModeShelfBtn");
    if (stockBtn) stockBtn.classList.toggle("active", mode === "stok");
    if (shelfBtn) shelfBtn.classList.toggle("active", mode === "rafaAktar");
  }

function handleShelfTransferScan(decodedText) {
    const caseMatch = findProductByCaseScan(decodedText);
    const p = caseMatch ? caseMatch.product : findProductByScan(decodedText);
    if (!p) {
      showToast(state.t("alertNotRegistered"), "error");
      return;
    }
    stopScan();

    const available = p.warehouseQty || 0;
    if (available <= 0) {
      showToast(`${p.name}: ${state.t("warehouseEmpty")}`, "error");
      return;
    }

    showPrompt(`${p.name} — ${state.t("warehouseAvailable")}: ${available}\n${state.t("transferToShelfPrompt")}`, String(available)).then((value) => {
      if (value === null) return;
      const amount = Number(value);
      if (!amount || amount <= 0) {
        showToast(state.t("alertInvalidAmount"), "error");
        return;
      }
      if (amount > available) {
        showToast(state.t("warehouseNotEnough"), "error");
        return;
      }
      const shelfBefore = Number(p.qty);
      p.warehouseQty = available - amount;
      p.qty = shelfBefore + amount;
      recordStockMovement({ product: p, type: "transfer_to_shelf", location: "depo", before: available, after: p.warehouseQty });
      recordStockMovement({ product: p, type: "transfer_to_shelf", location: "raf", before: shelfBefore, after: p.qty });
      updateOutOfStockTracking(p);
      logAudit("Rafa aktarıldı (QR ile)", `${p.name}: ${amount}`);
      save();
      renderAll();
      showToast(`${p.name}: ${amount} ${state.t("transferredToShelfSuccess")}`, "success");
    });
  }

export function onScanSuccess(decodedText) {
    if (state.stokScanCooldown) return;

    // "Depodan Rafa Aktar" modundaysak, normal stok ekleme/çıkarma akışına
    // hiç girmeden, direkt depo → raf transferi soruyoruz.
    if (state.scanMode === "rafaAktar") {
      handleShelfTransferScan(decodedText);
      return;
    }

    // Önce KOLİ barkodu mu diye bak — eşleşirse, kaç adet olduğunu sormadan
    // direkt koli içindeki adet kadarını ekle/çıkar (sadece yön sorulur).
    const caseMatch = findProductByCaseScan(decodedText);
    if (caseMatch) {
      stopScan();
      const action = confirm(
        `${caseMatch.product.name}\n${state.t("caseBarcodeDetected")}: ${caseMatch.caseQty} ${state.t("unitAdetShort")}\n\n${state.t("confirmStockDirection")}`
      );
      adjustQty(caseMatch.product.id, action ? caseMatch.caseQty : -caseMatch.caseQty);
      return;
    }

    const p = findProductByScan(decodedText);
    if (!p) {
      showToast(state.t("alertNotRegistered"), "error");
      return;
    }
    stopScan();
    if (p.unit === "kg") {
      const action = confirm(`${p.name}\n${state.t("currentStockLabel")}: ${formatQty(p)}\n\n${state.t("confirmStockDirection")}`);
      showPrompt(state.t("promptKgAmount"), "").then((input) => {
        if (input === null) return;
        const weight = parseFloat(input.replace(",", "."));
        if (!weight || weight <= 0) {
          showToast(state.t("alertInvalidWeight"), "error");
          return;
        }
        adjustQty(p.id, action ? weight : -weight);
      });
    } else {
      const action = confirm(`${p.name}\n${state.t("currentStockLabel")}: ${p.qty}\n\n${state.t("confirmStockDirection")}`);
      showPrompt(state.t("promptAdetAmount"), "1").then((input) => {
        if (input === null) return;
        const amount = parseFloat(input.replace(",", "."));
        if (!amount || amount <= 0) {
          showToast(state.t("alertInvalidAmount"), "error");
          return;
        }
        adjustQty(p.id, action ? amount : -amount);
      });
    }
  }

export function startScanKasa() {
    const readerEl = document.getElementById("qrReaderKasa");
    document.getElementById("startKasaScanBtn").style.display = "none";
    document.getElementById("stopKasaScanBtn").style.display = "flex";
    readerEl.innerHTML = "";
    state.html5QrCodeKasa = new Html5Qrcode("qrReaderKasa");
    state.scanningKasa = true;

    state.html5QrCodeKasa
      .start(
        { facingMode: "environment" },
        { fps: state.scanFps || 10, qrbox: 220 },
        (decodedText) => {
          onScanSuccessKasa(decodedText);
        },
        () => {}
      )
      .catch((err) => {
        showToast(state.t("cameraError"), "error");
        stopScanKasa();
      });
  }

export function stopScanKasa() {
    document.getElementById("startKasaScanBtn").style.display = "flex";
    document.getElementById("stopKasaScanBtn").style.display = "none";
    if (state.html5QrCodeKasa && state.scanningKasa) {
      state.html5QrCodeKasa
        .stop()
        .then(() => state.html5QrCodeKasa.clear())
        .catch(() => {});
    }
    state.scanningKasa = false;
  }

export function playBeepSound() {
    try {
      if (!state.beepAudioCtx) {
        state.beepAudioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      const ctx = state.beepAudioCtx;
      const oscillator = ctx.createOscillator();
      const gainNode = ctx.createGain();
      oscillator.connect(gainNode);
      gainNode.connect(ctx.destination);
      oscillator.type = "square";
      oscillator.frequency.value = 1500;
      gainNode.gain.setValueAtTime(0.15, ctx.currentTime);
      gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
      oscillator.start(ctx.currentTime);
      oscillator.stop(ctx.currentTime + 0.12);
    } catch (e) {
      // ses çalınamazsa sessizce devam et
    }
  }

export function onScanSuccessKasa(decodedText) {
    if (state.kasaScanCooldown) return;

    // Müşteri üyelik QR'ı mı? Öyleyse ürün aramadan müşteriyi seç.
    const member = handleMemberScan(decodedText, selectVeresiyeCustomer);
    if (member) {
      if (member === "unknown") {
        showToast(state.t("alertSelectCustomer"), "error");
        return;
      }
      playBeepSound();
      state.kasaScanCooldown = true;
      showKasaScanFeedback(`⭐ ${member.name}`);
      setTimeout(() => {
        state.kasaScanCooldown = false;
      }, state.scanCooldownMs || 3000);
      return;
    }

    // Terazi barkodu mu diye bak — kasap/manav/şarküteri terazisinden çıkan
    // barkod, ürünü VE ağırlığını (kg) kendi içinde taşıyor.
    const scaleMatch = parseScaleBarcode(decodedText);
    if (scaleMatch) {
      playBeepSound();
      addToCart(scaleMatch.product, scaleMatch.weightKg);
      state.kasaScanCooldown = true;
      showKasaScanFeedback(`${scaleMatch.product.name} (${scaleMatch.weightKg} ${state.t("unitKgShort")})`);
      setTimeout(() => {
        state.kasaScanCooldown = false;
      }, state.scanCooldownMs || 3000);
      return;
    }

    const caseMatch = findProductByCaseScan(decodedText);
    if (caseMatch) {
      playBeepSound();
      addToCart(caseMatch.product, caseMatch.caseQty);
      state.kasaScanCooldown = true;
      showKasaScanFeedback(`${caseMatch.product.name} (${caseMatch.caseQty} ${state.t("unitAdetShort")})`);
      setTimeout(() => {
        state.kasaScanCooldown = false;
      }, state.scanCooldownMs || 3000);
      return;
    }

    const p = findProductByScan(decodedText);
    if (!p) {
      showToast(state.t("alertNotRegistered"), "error");
      return;
    }

    if (p.unit === "kg") {
      showKgOrPricePrompt(p.name, p.price).then((result) => {
        if (result === null) return;
        const { weightKg, exactTotal } = result;
        if (!weightKg || weightKg <= 0) {
          showToast(state.t("alertInvalidWeight"), "error");
          return;
        }
        playBeepSound();
        addToCart(p, weightKg, exactTotal);
        state.kasaScanCooldown = true;
        showKasaScanFeedback(`${p.name} (${weightKg} ${state.t("unitKgShort")})`);
        setTimeout(() => {
          state.kasaScanCooldown = false;
        }, state.scanCooldownMs || 3000);
      });
    } else {
      playBeepSound();
      addToCart(p, 1);
      state.kasaScanCooldown = true;
      showKasaScanFeedback(p.name);
      setTimeout(() => {
        state.kasaScanCooldown = false;
      }, state.scanCooldownMs || 3000);
    }
  }

export function showKasaScanFeedback(name) {
    const readerEl = document.getElementById("qrReaderKasa");
    if (!readerEl) return;
    let badge = document.getElementById("kasaScanFeedback");
    if (!badge) {
      badge = document.createElement("div");
      badge.id = "kasaScanFeedback";
      badge.className = "scan-feedback";
      readerEl.parentElement.insertBefore(badge, readerEl.nextSibling);
    }
    badge.innerHTML = `<i class="fa-solid fa-check" aria-hidden="true"></i> ${escapeHtml(name)} ${state.t("addedToCartSuffix")}`;
    badge.classList.add("show");
    clearTimeout(badge._hideTimer);
    badge._hideTimer = setTimeout(() => {
      badge.classList.remove("show");
    }, 3000);
  }

export function manualAddToCart(productId) {
    const p = state.products.find((x) => x.id === productId);
    if (!p) return;

    if (p.unit === "kg") {
      showKgOrPricePrompt(p.name, p.price).then((result) => {
        if (result === null) return;
        const { weightKg, exactTotal } = result;
        if (!weightKg || weightKg <= 0) {
          showToast(state.t("alertInvalidAmount"), "error");
          return;
        }
        addToCart(p, weightKg, exactTotal);
        document.getElementById("manualAddSearch").value = "";
        renderManualAddResults();
      });
      return;
    }

    showPrompt(`${p.name} — ${state.t("promptAdetAmount")}`, "1").then((input) => {
      if (input === null) return;
      const amount = parseFloat(input.replace(",", "."));
      if (!amount || amount <= 0) {
        showToast(state.t("alertInvalidAmount"), "error");
        return;
      }
      addToCart(p, amount);
      document.getElementById("manualAddSearch").value = "";
      renderManualAddResults();
    });
  }

export function renderManualAddResults() {
    const searchEl = document.getElementById("manualAddSearch");
    const resultsEl = document.getElementById("manualAddResults");
    if (!searchEl || !resultsEl) return;
    const q = (searchEl.value || "").toLowerCase().trim();
    if (!q) {
      resultsEl.innerHTML = "";
      return;
    }
    const matches = state.products
      .filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
      .slice(0, 8);

    if (!matches.length) {
      resultsEl.innerHTML = `<p class="empty-state" style="display:block;">${state.t("noMatchingProducts")}</p>`;
      return;
    }

    resultsEl.innerHTML = matches
      .map((p) => {
        const priceLabel = p.unit === "kg" ? formatTL(p.price) + state.t("perKgSuffix") : formatTL(p.price);
        return `
          <div class="product-row manual-add-row" data-id="${p.id}">
            <div class="product-info">
              <p class="product-name">${escapeHtml(getDisplayName(p))}</p>
              <p class="product-meta">${escapeHtml(p.category)} · ${state.t("stockShortLabel")}: ${formatQty(p)} · ${priceLabel}</p>
            </div>
            <button class="btn btn-sm manual-add-btn" data-id="${p.id}">${state.t("addBtnShort")}</button>
          </div>`;
      })
      .join("");

    resultsEl.querySelectorAll(".manual-add-btn").forEach((btn) => {
      btn.addEventListener("click", () => manualAddToCart(btn.dataset.id));
    });
  }

export function getBulkDiscountForItem(item) {
    const p = state.products.find((x) => x.id === item.productId);
    if (!p || !p.bulkDiscountQty || !p.bulkDiscountValue) return null;
    if (item.qty < p.bulkDiscountQty) return null;

    const lineTotal = item.price * item.qty;
    let totalDiscount;
    if (p.bulkDiscountType === "amount") {
      // "Tutar" tipi artık ADET BAŞINA değil — girilen değer, bu ürün
      // satırının TOPLAMINDAN düşülen sabit bir indirim (örn. "24 adet
      // alana toplamdan 50 TL indirim" gibi).
      totalDiscount = p.bulkDiscountValue;
    } else {
      totalDiscount = lineTotal * (p.bulkDiscountValue / 100);
    }
    totalDiscount = Math.min(totalDiscount, lineTotal);
    const perUnitDiscount = totalDiscount / item.qty;
    return { perUnitDiscount, totalDiscount };
  }

export function calcLineTotal(item) {
    if (item.fixedTotal != null) return item.fixedTotal;
    const base = item.price * item.qty;
    const bulkDiscount = getBulkDiscountForItem(item);
    return bulkDiscount ? base - bulkDiscount.totalDiscount : base;
  }

export function addToCart(p, amount, exactTotal) {
    amount = amount || 1;
    const existing = state.cart.find((c) => c.productId === p.id);
    if (existing) {
      const previousTotal = calcLineTotal(existing);
      existing.qty = Math.round((existing.qty + amount) * 1000) / 1000;
      if (exactTotal != null) {
        // Önceki satırın toplamına, bu eklemenin TAM OLARAK girilen
        // tutarını ekliyoruz — yuvarlanmış ağırlıktan yeniden hesaplamıyoruz.
        existing.fixedTotal = previousTotal + exactTotal;
      } else if (existing.fixedTotal != null) {
        // Yeni ekleme normal (ağırlıkla) yapıldıysa ama önceki satırda sabit
        // bir toplam varsa, o sabit toplamın üzerine normal hesaplanan
        // kısmı ekliyoruz.
        existing.fixedTotal = previousTotal + existing.price * amount;
      }
    } else {
      const newItem = { productId: p.id, name: p.name, price: p.price, qty: amount, unit: p.unit || "adet" };
      if (exactTotal != null) newItem.fixedTotal = exactTotal;
      state.cart.push(newItem);
    }
    renderCart();
  }

export function adjustCartQty(productId, delta) {
    const item = state.cart.find((c) => c.productId === productId);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) {
      state.cart = state.cart.filter((c) => c.productId !== productId);
    }
    renderCart();
  }

export function editCartWeight(productId) {
    const item = state.cart.find((c) => c.productId === productId);
    if (!item) return;
    showKgOrPricePrompt(item.name, item.price).then((result) => {
      if (result === null) return;
      const { weightKg, exactTotal } = result;
      if (!weightKg || weightKg <= 0) {
        removeCartItem(productId);
        return;
      }
      item.qty = Math.round(weightKg * 1000) / 1000;
      if (exactTotal != null) {
        item.fixedTotal = exactTotal;
      } else {
        delete item.fixedTotal;
      }
      renderCart();
    });
  }

export function removeCartItem(productId) {
    state.cart = state.cart.filter((c) => c.productId !== productId);
    renderCart();
  }

export function clearCart() {
    state.cart = [];
    renderCart();
  }

export function cartRowHtml(item) {
    const lineTotal = calcLineTotal(item);
    const bulkDiscount = getBulkDiscountForItem(item);
    const isKg = item.unit === "kg";
    const qtyDisplay = isKg
      ? (Math.round(item.qty * 1000) / 1000).toLocaleString(locale(), { maximumFractionDigits: 3 }) + " " + state.t("unitKgShort")
      : item.qty;
    const controlsHtml = isKg
      ? `
          <button class="cart-edit-weight-btn" data-id="${item.productId}" aria-label="${state.t('editWeightAria')}"><i class="fa-solid fa-pen" aria-hidden="true"></i></button>
          <span class="cart-qty-value">${qtyDisplay}</span>`
      : `
          <button class="cart-qty-btn cart-minus" data-id="${item.productId}" aria-label="${state.t('decreaseAria')}"><i class="fa-solid fa-minus" aria-hidden="true"></i></button>
          <span class="cart-qty-value">${item.qty}</span>
          <button class="cart-qty-btn cart-plus" data-id="${item.productId}" aria-label="${state.t('increaseAria')}"><i class="fa-solid fa-plus" aria-hidden="true"></i></button>`;
    const p = state.products.find((x) => x.id === item.productId);
    const displayName = p ? getDisplayName(p) : item.name;
    const bulkBadgeHtml = bulkDiscount
      ? `<p class="cart-bulk-badge">🎉 ${state.t("bulkDiscountApplied")}: -${formatTL(bulkDiscount.totalDiscount)}</p>`
      : "";
    return `
      <div class="cart-row" data-id="${item.productId}">
        <div class="cart-info">
          <p class="cart-name">${escapeHtml(displayName)}</p>
          <p class="cart-meta">${formatTL(item.price)} / ${isKg ? state.t("unitKgShort") : state.t("unitAdetShort")}</p>
          ${bulkBadgeHtml}
        </div>
        <div class="cart-controls">
          ${controlsHtml}
          <span class="cart-line-total">${formatTL(lineTotal)}</span>
          <button class="cart-remove-btn" data-id="${item.productId}" aria-label="${state.t('removeAria')}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
      </div>`;
  }

export function renderCart() {
    const list = document.getElementById("cartList");
    const empty = document.getElementById("cartEmptyState");
    if (!list) return;

    if (!state.cart.length) {
      list.innerHTML = "";
      empty.style.display = "block";
    } else {
      empty.style.display = "none";
      list.innerHTML = state.cart.map(cartRowHtml).join("");
    }

    list.querySelectorAll(".cart-plus").forEach((btn) => {
      btn.addEventListener("click", () => adjustCartQty(btn.dataset.id, 1));
    });
    list.querySelectorAll(".cart-minus").forEach((btn) => {
      btn.addEventListener("click", () => adjustCartQty(btn.dataset.id, -1));
    });
    list.querySelectorAll(".cart-edit-weight-btn").forEach((btn) => {
      btn.addEventListener("click", () => editCartWeight(btn.dataset.id));
    });
    list.querySelectorAll(".cart-remove-btn").forEach((btn) => {
      btn.addEventListener("click", () => removeCartItem(btn.dataset.id));
    });

    const subtotal = state.cart.reduce((sum, c) => sum + calcLineTotal(c), 0);
    const discountInput = document.getElementById("cartDiscount");
    const discount = Math.min(Number(discountInput.value) || 0, subtotal);
    const total = Math.max(0, subtotal - discount);

    document.getElementById("cartSubtotal").textContent = formatTL(subtotal);
    document.getElementById("cartTotal").textContent = formatTL(total);
    const usdEl = document.getElementById("cartTotalUsd");
    if (usdEl) usdEl.textContent = usdEquivalentText(total);
    renderCashPanel();
    updateCashPreview(total);
  }

/** Kasada, son satışın damga kodunu (varsa) büyük gösterir; sonraki satışa kadar durur. */
export function showLastSaleCode(code) {
    const box = document.getElementById("lastSaleCode");
    if (!box) return;
    if (!code) {
      box.style.display = "none";
      return;
    }
    document.getElementById("lastSaleCodeValue").textContent = `${code.slice(0, 3)} ${code.slice(3)}`;
    box.style.display = "flex";
  }

export function setPaymentType(type) {
    state.selectedPaymentType = type;
    document.getElementById("payNakitBtn").classList.toggle("active", type === "nakit");
    document.getElementById("payKartBtn").classList.toggle("active", type === "kart");
    document.getElementById("payVeresiyeBtn").classList.toggle("active", type === "veresiye");
    document.getElementById("payGiftCardBtn").classList.toggle("active", type === "hediye");
    // Müşteri seçimi her ödeme türünde açık: nakit/kart alışverişinde de puan işlesin (veresiyede zorunlu).
    document.getElementById("veresiyeCustomerRow").style.display = type === "veresiye" || (state.loyaltyEnabled && type !== "hediye") ? "block" : "none";
    document.getElementById("veresiyeCustomerSearch").placeholder = state.t(type === "veresiye" ? "searchCustomerPh" : "loyaltyCustomerPh");
    document.getElementById("giftCardPaymentRow").style.display = type === "hediye" ? "block" : "none";
    renderCashPanel();
    if (type !== "hediye") {
      document.getElementById("giftCardBalanceInfo").style.display = "none";
      document.getElementById("giftCardCodeInput").value = "";
    }
  }

export function checkGiftCardBalance() {
    const input = document.getElementById("giftCardCodeInput");
    const infoEl = document.getElementById("giftCardBalanceInfo");
    const code = input.value.trim().toUpperCase();
    if (!code) {
      infoEl.style.display = "none";
      return;
    }
    const card = findGiftCardByCode(code);
    if (!card) {
      infoEl.textContent = state.t("giftCardNotFound");
      infoEl.style.display = "block";
      return;
    }
    infoEl.textContent = `${state.t("giftCardBalanceLabel")}: ${formatTL(card.remainingBalance)}`;
    infoEl.style.display = "block";
  }

function fiscalOkIfResultOk(result) {
    if (!result) return true; // fiscal etkin değilse atlandı, engel değil
    return result.ok === true;
  }

async function cancelRewardReservation({ businessId, rewardCode, customerId, reservationId }) {
    if (!state.loyaltyWorkerUrl || !rewardCode || !customerId || !reservationId) return;
    try {
      const res = await fetch(`${state.loyaltyWorkerUrl}/api/loyalty/cancel-reservation`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${state.auth?.currentUser?.accessToken || ""}`, "X-Idempotency-Key": `${businessId}_cancel_${rewardCode}_${reservationId}` },
        body: JSON.stringify({ businessId, rewardCode, customerId, reservationId })
      });
      const data = await res.json();
      if (data.ok) {
        console.log("Reward reservation cancelled", { rewardCode, reservationId });
      } else {
        console.warn("Reward reservation cancel returned not-ok", data);
      }
    } catch (e) {
      console.error("Reward reservation cancel failed:", e);
    }
  }

async function completeSaleImpl() {
    if (!state.cart.length) {
      showToast(state.t("alertEmptyCart"), "error");
      return;
    }

    let customerId = null;
    let customerName = null;
    const pickedId = document.getElementById("veresiyeCustomerSelectedId").value;
    const pickedCustomer = pickedId ? state.customers.find((x) => x.id === pickedId) : null;
    if (state.selectedPaymentType === "veresiye") {
      if (!state.customers.length) {
        showToast(state.t("alertNeedCustomer"), "error");
        return;
      }
      if (!pickedCustomer) {
        showToast(state.t("alertSelectCustomer"), "error");
        return;
      }
    }
    // Müşteri seçildiyse (her ödeme türünde) satış ona bağlanır; borç yalnızca veresiyede doğar.
    if (pickedCustomer) {
      customerId = pickedCustomer.id;
      customerName = pickedCustomer.name;
    }

    const subtotal = state.cart.reduce((sum, c) => sum + calcLineTotal(c), 0);
    const discountInput = document.getElementById("cartDiscount");
    let discount = Math.min(Number(discountInput.value) || 0, subtotal);

    // Sadakat puanı: indirim şimdi hesaplanır ama puan, satış GERÇEKTEN kaydedilince düşülür
    // (hediye kartı/limit/kur kontrolü satışı durdurursa puan kaybolmasın).
    let loyaltyUsed = 0;
    const loyaltyRedeemInput = document.getElementById("loyaltyRedeemInput");
    const pointsToRedeem = loyaltyRedeemInput ? Number(loyaltyRedeemInput.value) || 0 : 0;
    if (state.loyaltyEnabled && state.loyaltyMode === "points" && pointsToRedeem > 0 && pickedCustomer) {
      const plan = planRedemption(pickedCustomer.loyaltyPoints, pointsToRedeem, state.loyaltyRedeemRate, subtotal - discount);
      loyaltyUsed = plan.points;
      discount = Math.min(discount + plan.discount, subtotal);
    }

    // Damga kartı: "hediyeyi kullan" işaretliyse hediye indirimi uygulanır (hak satış kaydedilince düşer).
    let rewardUsed = false;
    let rewardCode = null;
    const rewardBox = document.getElementById("loyaltyRewardUse");
    const rewardCodeInput = document.getElementById("loyaltyRewardCodeInput");

    // Geçici bir doğrulama durumu tutmak için dataset veya state kullanabiliriz,
    // ancak `rewardCodeValidated` elementinin varlığına güveniyorduk.
    // Index.html'de öyle bir id yok. rewardCodeStatus elementinin içeriğine bakalım.
    const rewardCodeStatus = document.getElementById("loyaltyRewardCodeStatus");
    const isCodeValidated = rewardCodeStatus && rewardCodeStatus.dataset.validated === "true";

    if (state.loyaltyEnabled && state.loyaltyMode === "stamps" && pickedCustomer && (pickedCustomer.rewards || 0) > 0 && rewardBox && rewardBox.checked) {
      rewardUsed = true;
      discount = Math.min(discount + (Number(state.loyaltyRewardValue) || 0), subtotal);
    }
    // Ödül kodu doğrulaması (müşteriye özel kod ile hediye kullanımı)
    if (state.loyaltyEnabled && state.loyaltyMode === "stamps" && pickedCustomer && rewardCodeInput && isCodeValidated) {
      rewardCode = rewardCodeInput.value.trim().toUpperCase();
      if (!rewardCode) {
        showToast(state.t("loyaltyRewardCodePh"), "error");
        return;
      }
    }

    const total = Math.max(0, subtotal - discount);

    // Hediye kartı ile ödeniyorsa, kartın GERÇEKTEN bu tutarı karşılayacak
    // bakiyesi olduğunu doğrula — yetersizse satışı tamamlamadan durdur.
    let giftCardCode = null;
    if (state.selectedPaymentType === "hediye") {
      giftCardCode = document.getElementById("giftCardCodeInput").value.trim().toUpperCase();
      const card = findGiftCardByCode(giftCardCode);
      if (!card) {
        showToast(state.t("giftCardNotFound"), "error");
        return;
      }
      if (card.remainingBalance < total) {
        showToast(`${state.t("giftCardInsufficientBalance")} (${formatTL(card.remainingBalance)})`, "error");
        return;
      }
    }

    let totalCost = 0;
    // Veresiye borç limiti (Ayarlar'da açıksa): limit aşılırsa satış engellenir ya da uyarılır.
    if (state.selectedPaymentType === "veresiye") {
      const debtor = state.customers.find((x) => x.id === customerId);
      if (debtor && !creditCheckPassed(debtor, total)) return;
    }

    // Karışık nakit ödeme: müşterinin verdiği USD/yerel tutarları doğrula (boşsa tam tutar nakit sayılır).
    let cashReceipt = null;
    const cashInput = state.selectedPaymentType === "nakit" ? readCashInputs() : null;
    if (cashInput) {
      const receipt = computeCashReceipt({ total, ...cashInput, currency: state.currency });
      if (!receipt.ok) {
        showToast(receipt.error === "rate" ? state.t("cashRateRequired") : `${state.t("cashShort")}: ${formatTL(receipt.short)}`, "error");
        return;
      }
      if (!receipt.empty) cashReceipt = receipt;
    }

    const saleItems = state.cart.map((c) => {
      const p = state.products.find((x) => x.id === c.productId);
      const costPrice = p ? p.costPrice || 0 : 0;
      totalCost += costPrice * c.qty;
      const effectivePrice = c.qty > 0 ? calcLineTotal(c) / c.qty : c.price;
      return { productId: c.productId, name: c.name, qty: c.qty, price: effectivePrice, unit: c.unit || "adet", costPrice };
    });
    const profit = total - totalCost;

    const saleId = genId();
    state.cart.forEach((item) => {
      const p = state.products.find((x) => x.id === item.productId);
      if (p) {
        const qtyBefore = p.qty;
        p.qty = Math.max(0, p.qty - item.qty);
        recordStockMovement({ product: p, type: "sale", before: qtyBefore, after: p.qty, requested: -item.qty, ref: saleId });
        updateOutOfStockTracking(p);
      }
    });

    const newSale = {
      id: saleId,
      timestamp: new Date().toISOString(),
      items: saleItems,
      subtotal,
      discount,
      total,
      cost: totalCost,
      profit,
      paymentType: state.selectedPaymentType,
      ...currentStaffInfo(),
      customerId,
      customerName,
      loyaltyUsed,
      loyaltyEarned: 0,
      loyaltyRewardUsed: rewardUsed,
      loyaltyRewardCode: rewardCode,
      currency: state.currency,
      usdRate: latestRate(state.exchangeRates, state.currency) || null
    };
    if (cashReceipt) {
      newSale.payments = cashReceipt.payments;
      newSale.cashReceived = cashReceipt.received;
      newSale.changeGiven = cashReceipt.change;
    }
    state.sales.push(newSale);
    if (customerId && pickedCustomer) {
      if (loyaltyUsed > 0) pickedCustomer.loyaltyPoints = Math.max(0, (pickedCustomer.loyaltyPoints || 0) - loyaltyUsed);
      // Puan yalnızca ÖDENMİŞ alışverişte kazanılır; veresiye (henüz tahsil edilmemiş borç) puan vermez.
      if (state.loyaltyEnabled && state.loyaltyMode === "points" && state.selectedPaymentType !== "veresiye") {
        const earned = pointsForSale(total, state.loyaltyEarnRate);
        if (earned > 0) {
          pickedCustomer.loyaltyPoints = (pickedCustomer.loyaltyPoints || 0) + earned;
          newSale.loyaltyEarned = earned;
        }
      }
      if (rewardUsed) pickedCustomer.rewards = Math.max(0, (pickedCustomer.rewards || 0) - 1);
      // Damga: yalnızca ödenmiş alışverişte ve asgari tutar sağlanıyorsa.
      if (state.loyaltyEnabled && state.loyaltyMode === "stamps" && state.selectedPaymentType !== "veresiye" && total >= (Number(state.loyaltyStampMin) || 0) && total > 0) {
        newSale.loyaltyStamp = true;
        newSale.loyaltyRewardGranted = awardStamp(pickedCustomer);
        if (newSale.loyaltyRewardGranted) showToast(state.t("loyaltyRewardEarned"), "success");
      }
      publishCard(pickedCustomer);
    }
    // Müşteri kasada seçilmediyse: fişe/ekrana 6 haneli damga kodu (müşteri katalogdaki karttan girer).
    if (state.loyaltyEnabled && state.loyaltyMode === "stamps" && state.selectedPaymentType !== "veresiye" && !newSale.loyaltyStamp && total >= (Number(state.loyaltyStampMin) || 0) && total > 0) {
      newSale.loyaltyCode = makeSaleCode(state.sales.filter((x) => x !== newSale));
    }
    showLastSaleCode(newSale.loyaltyCode || "");
    if (giftCardCode) redeemGiftCard(giftCardCode, total);

    // Reward kodu varsa: satış belge olarak Firestore'a yazılmalı (worker
    // redeem-reward sale'i tekil Firestore belgesinde arıyor), sonra mali kayıt
    // gönderilir ve kayıt onaylandığında ödül onaylanır (redeem). Mali kayıt
    // başarısızsa veya iptal edildiyse rezerve edilen ödül serbest bırakılır.
    let fiscalOk = false;
    let rewardReservationId = null;
    const rewardEl = document.getElementById("loyaltyRewardCodeStatus");
    const isRewardCodeValidated = rewardEl && rewardEl.dataset.validated === "true";

    try {
      // 1. Satış belge olarak yaz (tekil satış belgesi — worker bunu arar).
      if (state.docRef && state.db) {
        await state.db.collection("isletmeler").doc(state.businessId).collection("sales").doc(saleId).set({
          ...newSale,
          loyaltyRewardUsed: false,
          loyaltyRewardRedeemedAt: null
        }, { merge: true });
      }

      // 2. Ödül kodu doğrulanmışsa reservationId'yi yakala.
      if (isRewardCodeValidated && rewardEl) {
        rewardReservationId = rewardEl.dataset.reservationId || null;
      }

      // 3. Mali kayıt gönder — başarılı olursa ödülü onayla (redeem), başarısızsa rezerve'i serbest bırak.
      const fiscalResult = await attemptSendToFiscalProvider(newSale);
      fiscalOk = fiscalOkIfResultOk(fiscalResult);

      if (fiscalOk && rewardCode && state.loyaltyWorkerUrl) {
        const redeemRes = await fetch(`${state.loyaltyWorkerUrl}/api/loyalty/redeem-reward`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Authorization": `Bearer ${state.auth?.currentUser?.accessToken || ""}`, "X-Idempotency-Key": `${state.businessId}_redeem_${rewardCode}_${saleId}` },
          body: JSON.stringify({ businessId: state.businessId, rewardCode, saleId, customerId, reservationId: rewardReservationId })
        });
        const redeemData = await redeemRes.json();
        if (!redeemData.ok) {
          console.error("Reward redeem failed:", redeemData.error);
          showToast(redeemData.error || state.t("loyaltyRewardCodeError"), "error");
          // Satış zaten kaydedildi; ödül geri verilir (rezerve serbest bırakılır).
          await cancelRewardReservation({ businessId: state.businessId, rewardCode, customerId, reservationId: rewardReservationId });
        } else {
          newSale.loyaltyRewardRedeemed = true;
          newSale.loyaltyRewardRedeemedAt = redeemData.redeemedAt;
        }
      } else if (rewardCode && rewardReservationId && !fiscalOk) {
        // Mali kayıt başarısız → rezerve'i serbest bırak (müşteri ödülü geri kazanır).
        await cancelRewardReservation({ businessId: state.businessId, rewardCode, customerId, reservationId: rewardReservationId });
        if (!fiscalResult || fiscalResult.skipped) {
          // Fiscal etkin değilse hata gösterme — satış normal tamamlandı.
        } else {
          showToast(state.t("loyaltyRewardCodeReservationReleased"), "warning");
        }
      }
    } catch (e) {
      console.error("Reward/fiscal flow error:", e);
      if (rewardCode && rewardReservationId) {
        await cancelRewardReservation({ businessId: state.businessId, rewardCode, customerId, reservationId: rewardReservationId });
      }
      showToast(state.t("loyaltyRewardCodeError"), "error");
    }

    logAudit("Satış tamamlandı", `${formatTL(total)} (${saleItems.length} ürün)`);

    state.cart = [];
    discountInput.value = "0";
    clearVeresiyeCustomerSelection();
    clearCashInputs();
    setPaymentType("nakit");
    save();
    renderAll();
    autoPrintIfEnabled(newSale);
    showToast(`${state.t("alertSaleComplete")} ${formatTL(total)}${customerName ? " (" + state.t("veresiyeLabel") + ": " + customerName + ")" : ""}`, "success");
  }

export function completeSale() {
    measurePerf("completeSale", completeSaleImpl);
  }

export function openQuickBarcodeScan(targetInputId) {
    state.quickScanTargetInputId = targetInputId;
    document.getElementById("barcodeScanModal").style.display = "flex";
    const readerEl = document.getElementById("quickScanReader");
    readerEl.innerHTML = "";
    state.quickScanCode = new Html5Qrcode("quickScanReader");
    state.quickScanCode
      .start(
        { facingMode: "environment" },
        { fps: state.scanFps || 10, qrbox: 220 },
        (decodedText) => {
          const input = document.getElementById(state.quickScanTargetInputId);
          if (input) input.value = decodedText;
          closeQuickBarcodeScan();
          lookupBarcodeAndFill(decodedText, state.quickScanTargetInputId);
        },
        () => {}
      )
      .catch((err) => {
        showToast(state.t("cameraError"), "error");
        closeQuickBarcodeScan();
      });
  }

export function closeQuickBarcodeScan() {
    document.getElementById("barcodeScanModal").style.display = "none";
    if (state.quickScanCode) {
      state.quickScanCode
        .stop()
        .then(() => state.quickScanCode.clear())
        .catch(() => {});
      state.quickScanCode = null;
    }
  }

export function lookupBarcodeAndFill(barcode, targetInputId) {
    const isNewForm = targetInputId === "newBarcode";
    const nameInput = document.getElementById(isNewForm ? "newName" : "editName");
    const categoryInput = document.getElementById(isNewForm ? "newCategory" : "editCategory");

    fetch(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=product_name,brands,categories_tags`)
      .then((r) => r.json())
      .then((data) => {
        if (!data || data.status !== 1 || !data.product) return;
        const p = data.product;
        const brand = (p.brands || "").split(",")[0].trim();
        const productName = p.product_name || "";
        const fullName = [brand, productName].filter(Boolean).join(" ").trim();
        if (fullName && !nameInput.value.trim()) {
          nameInput.value = fullName;
        }
        if (p.categories_tags && p.categories_tags.length && !categoryInput.value.trim()) {
          const rawCat = p.categories_tags[p.categories_tags.length - 1] || "";
          categoryInput.value = rawCat.replace(/^\w\w:/, "").replace(/-/g, " ");
        }
      })
      .catch(() => {});
  }

export function searchBarcodeByName(productName) {
    if (!productName || !productName.trim()) return Promise.resolve(null);
    const query = encodeURIComponent(productName.trim());
    return fetch(`https://world.openfoodfacts.org/cgi/search.pl?search_terms=${query}&json=true&page_size=5`)
      .then((r) => r.json())
      .then((data) => {
        if (!data || !data.products || !data.products.length) return null;
        const normalized = productName.trim().toLowerCase();
        // İsmi en yakın eşleşen sonucu bul (tam ya da kısmi eşleşme)
        const match =
          data.products.find((p) => (p.product_name || "").toLowerCase().trim() === normalized) ||
          data.products.find((p) => (p.product_name || "").toLowerCase().includes(normalized) || normalized.includes((p.product_name || "").toLowerCase()));
        return match && match.code ? match.code : null;
      })
      .catch(() => null);
  }

export function findBarcodesOnlineForCandidates(candidates, onUpdate) {
    // Dakikada 10 istek sınırı olduğu için sırayla, aralıklarla deniyoruz.
    let index = 0;
    function next() {
      if (index >= candidates.length) return;
      const candidate = candidates[index];
      index++;
      if (candidate.barcode) {
        setTimeout(next, 300);
        return;
      }
      searchBarcodeByName(candidate.name).then((code) => {
        if (code) {
          candidate.barcode = code;
          candidate.barcodeFromWeb = true;
          onUpdate();
        }
        setTimeout(next, 700);
      });
    }
    next();
  }