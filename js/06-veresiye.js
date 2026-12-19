import { state } from './00-state.js';
import { locale, save } from './01-firebase-core.js';
import { escapeHtml, formatTL, genId } from './02-utils.js';

export function mkCustomer(name, phone) {
    return { id: genId(), name, phone: phone || "" };
  }

export function addCustomer() {
    const nameInput = document.getElementById("newCustomerName");
    const phoneInput = document.getElementById("newCustomerPhone");
    const name = nameInput.value.trim();
    if (!name) {
      nameInput.focus();
      return;
    }
    state.customers.push(mkCustomer(name, phoneInput.value.trim()));
    nameInput.value = "";
    phoneInput.value = "";
    save();
    renderCustomers();
  }

export function deleteCustomer(id) {
    const debt = getCustomerDebt(id);
    if (debt > 0 && !confirm(`${state.t("confirmDeleteCustomerWithDebt")} ${formatTL(debt)} ${state.t("confirmDeleteCustomerWithDebtSuffix")}`)) {
      return;
    }
    state.customers = state.customers.filter((c) => c.id !== id);
    closeCustomerModal();
    save();
    renderCustomers();
  }

export function saveCustomerEdit() {
    const c = state.customers.find((x) => x.id === state.activeCustomerId);
    if (!c) return;
    const name = document.getElementById("editCustomerName").value.trim();
    if (!name) return;
    c.name = name;
    c.phone = document.getElementById("editCustomerPhone").value.trim();
    save();
    renderCustomers();
    openCustomerModal(c.id);
  }

/**
 * Bir satış tamamlandığında, sadakat programı açıksa müşteriye puan
 * kazandırır. Ayarlarda belirlenen "X TL'ye 1 puan" oranına göre hesaplar.
 */
export function earnLoyaltyPoints(customerId, saleTotal) {
    if (!state.loyaltyEnabled || !customerId) return;
    const c = state.customers.find((x) => x.id === customerId);
    if (!c) return;
    const earnRate = state.loyaltyEarnRate || 10;
    const earned = Math.floor(saleTotal / earnRate);
    if (earned > 0) {
      c.loyaltyPoints = (c.loyaltyPoints || 0) + earned;
    }
  }

/**
 * Müşterinin puanlarını indirime çevirir. Ayarlarda belirlenen "X puan =
 * 1 TL" oranına göre, kullanılan puan kadarını düşer ve karşılık gelen
 * TL indirimini döndürür.
 */
export function redeemLoyaltyPoints(customerId, pointsToRedeem) {
    const c = state.customers.find((x) => x.id === customerId);
    if (!c || !pointsToRedeem || pointsToRedeem <= 0) return 0;
    const available = c.loyaltyPoints || 0;
    const actualPoints = Math.min(pointsToRedeem, available);
    if (actualPoints <= 0) return 0;
    const redeemRate = state.loyaltyRedeemRate || 10;
    c.loyaltyPoints = available - actualPoints;
    return actualPoints / redeemRate;
  }

export function getCustomerDebt(customerId) {
    const debtFromSales = state.sales
      .filter((s) => s.paymentType === "veresiye" && s.customerId === customerId)
      .reduce((sum, s) => sum + s.total, 0);
    const paid = state.payments.filter((p) => p.customerId === customerId).reduce((sum, p) => sum + p.amount, 0);
    return Math.max(0, debtFromSales - paid);
  }

export function recordPayment() {
    const c = state.customers.find((x) => x.id === state.activeCustomerId);
    if (!c) return;
    const input = document.getElementById("paymentAmountInput");
    const amount = Number(input.value);
    if (!amount || amount <= 0) {
      input.focus();
      return;
    }
    state.payments.push({
      id: genId(),
      customerId: c.id,
      customerName: c.name,
      amount,
      timestamp: new Date().toISOString()
    });
    input.value = "";
    save();
    renderCustomers();
    openCustomerModal(c.id);
  }

export function customerRowHtml(c) {
    const debt = getCustomerDebt(c.id);
    const debtClass = debt > 0 ? "has-debt" : "no-debt";
    const pointsHtml = state.loyaltyEnabled
      ? `<p class="customer-points">⭐ ${c.loyaltyPoints || 0} ${state.t("loyaltyPointsShort")}</p>`
      : "";
    return `
      <div class="customer-row" data-id="${c.id}">
        <div class="customer-info">
          <p class="customer-name">${escapeHtml(c.name)}</p>
          <p class="customer-phone">${escapeHtml(c.phone || "—")}</p>
          ${pointsHtml}
        </div>
        <span class="customer-debt ${debtClass}">${formatTL(debt)}</span>
      </div>`;
  }

export function renderCustomers() {
    const list = document.getElementById("customerList");
    const empty = document.getElementById("customerEmptyState");
    if (!list) return;

    if (!state.customers.length) {
      list.innerHTML = "";
      empty.style.display = "block";
    } else {
      empty.style.display = "none";
      list.innerHTML = state.customers.map(customerRowHtml).join("");
    }
    list.querySelectorAll(".customer-row").forEach((row) => {
      row.addEventListener("click", () => openCustomerModal(row.dataset.id));
    });

    const totalDebt = state.customers.reduce((sum, c) => sum + getCustomerDebt(c.id), 0);
    document.getElementById("statTotalDebt").textContent = formatTL(totalDebt);
    document.getElementById("statCustomerCount").textContent = state.customers.length;

    populateVeresiyeCustomerSelect();
  }

export function populateVeresiyeCustomerSelect() {
    // Aktif seçim varsa ama müşteri artık listede yoksa (silinmişse) sıfırla
    if (state.selectedVeresiyeCustomerId && !state.customers.some((c) => c.id === state.selectedVeresiyeCustomerId)) {
      clearVeresiyeCustomerSelection();
    }
  }

export function renderVeresiyeCustomerResults(query) {
    const resultsEl = document.getElementById("veresiyeCustomerResults");
    if (!resultsEl) return;
    const q = (query || "").toLowerCase().trim();
    const digits = q.replace(/\D/g, "");
    // Ada göre ya da telefonun herhangi bir kısmına (örn. son 4 hane) göre bul.
    const matches = q
      ? state.customers.filter((c) => c.name.toLowerCase().includes(q) || (digits.length >= 3 && String(c.phone || "").replace(/\D/g, "").includes(digits)))
      : state.customers;

    if (!matches.length) {
      resultsEl.innerHTML = `<p class="searchable-result-empty">${state.t("noMatchingCustomers")}</p>`;
    } else {
      resultsEl.innerHTML = matches
        .slice(0, 8)
        .map((c) => `<div class="searchable-result-row" data-id="${c.id}">${escapeHtml(c.name)}${c.phone ? ` <small style="color:var(--text-muted)">· ${escapeHtml(String(c.phone).replace(/\D/g, "").slice(-4))}</small>` : ""}</div>`)
        .join("");
      resultsEl.querySelectorAll(".searchable-result-row").forEach((row) => {
        row.addEventListener("click", () => selectVeresiyeCustomer(row.dataset.id));
      });
    }
    resultsEl.classList.add("show");
  }

export function selectVeresiyeCustomer(id) {
    const c = state.customers.find((x) => x.id === id);
    if (!c) return;
    state.selectedVeresiyeCustomerId = id;
    document.getElementById("veresiyeCustomerSelectedId").value = id;
    document.getElementById("veresiyeCustomerSearch").value = c.name;
    document.getElementById("veresiyeCustomerResults").classList.remove("show");

    refreshStampRow(c);
    const redeemRow = document.getElementById("loyaltyRedeemRow");
    if (redeemRow) {
      if (state.loyaltyEnabled && state.loyaltyMode === "points" && (c.loyaltyPoints || 0) > 0) {
        redeemRow.style.display = "flex";
        document.getElementById("loyaltyPointsAvailable").textContent = `⭐ ${c.loyaltyPoints} ${state.t("loyaltyPointsAvailableLabel")}`;
      } else {
        redeemRow.style.display = "none";
      }
    }
  }

/** Damga kartı modu: seçili müşterinin ilerlemesini ve (varsa) hediye hakkını gösterir. */
export function refreshStampRow(c) {
    const row = document.getElementById("loyaltyStampRow");
    if (!row) return;
    const on = Boolean(c) && state.loyaltyEnabled && state.loyaltyMode === "stamps";
    row.style.display = on ? "block" : "none";
    const useBox = document.getElementById("loyaltyRewardUse");
    if (useBox) useBox.checked = false;
    const rewardRow = document.getElementById("loyaltyRewardLabelRow");
    const codeRow = document.getElementById("loyaltyRewardCodeRow");
    if (!on) {
      if (rewardRow) rewardRow.style.display = "none";
      if (codeRow) codeRow.style.display = "none";
      return;
    }
    const goal = state.loyaltyStampGoal || 5;
    document.getElementById("loyaltyStampInfo").textContent = `⭐ ${c.stamps || 0}/${goal} ${state.t("loyaltyStampShort")}`;
    const rewards = Number(c.rewards) || 0;
    if (rewardRow) rewardRow.style.display = rewards > 0 ? "flex" : "none";
    if (codeRow) codeRow.style.display = rewards > 0 ? "flex" : "none";
    const txt = document.getElementById("loyaltyRewardUseText");
    if (txt) txt.textContent = `🎁 ${state.t("loyaltyRewardUse")}${state.loyaltyReward ? ": " + state.loyaltyReward : ""} (${rewards})`;
  }

export function clearVeresiyeCustomerSelection() {
    refreshStampRow(null);
    state.selectedVeresiyeCustomerId = null;
    const idInput = document.getElementById("veresiyeCustomerSelectedId");
    const searchInput = document.getElementById("veresiyeCustomerSearch");
    const redeemRow = document.getElementById("loyaltyRedeemRow");
    const redeemInput = document.getElementById("loyaltyRedeemInput");
    const rewardCodeInput = document.getElementById("loyaltyRewardCodeInput");
    const rewardCodeStatus = document.getElementById("loyaltyRewardCodeStatus");
    if (idInput) idInput.value = "";
    if (searchInput) searchInput.value = "";
    if (redeemRow) redeemRow.style.display = "none";
    if (redeemInput) redeemInput.value = "";
    if (rewardCodeInput) rewardCodeInput.value = "";
    if (rewardCodeStatus) {
      rewardCodeStatus.textContent = "";
      rewardCodeStatus.dataset.validated = "false";
    }
  }

export function openCustomerModal(id) {
    const c = state.customers.find((x) => x.id === id);
    if (!c) return;
    state.activeCustomerId = id;
    document.getElementById("customerModalName").textContent = c.name;
    document.getElementById("customerModalDebt").textContent = formatTL(getCustomerDebt(id));
    document.getElementById("editCustomerName").value = c.name;
    document.getElementById("editCustomerPhone").value = c.phone || "";
    document.getElementById("paymentAmountInput").value = "";
    renderCustomerHistory(id);
    document.getElementById("customerModal").style.display = "flex";
  }

export function closeCustomerModal() {
    document.getElementById("customerModal").style.display = "none";
    state.activeCustomerId = null;
  }

export function renderCustomerHistory(customerId) {
    const list = document.getElementById("customerHistoryList");
    if (!list) return;
    const debtEntries = state.sales
      .filter((s) => s.paymentType === "veresiye" && s.customerId === customerId)
      .map((s) => ({ type: "debt", timestamp: s.timestamp, amount: s.total, label: s.items.map((i) => `${i.name} x${i.qty}`).join(", ") }));
    const paymentEntries = state.payments
      .filter((p) => p.customerId === customerId)
      .map((p) => ({ type: "payment", timestamp: p.timestamp, amount: p.amount, label: state.t("paymentReceivedLabel") }));
    const combined = [...debtEntries, ...paymentEntries].sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    if (!combined.length) {
      list.innerHTML = `<p class="empty-state" style="display:block;">${state.t("noTransactionsYet")}</p>`;
      return;
    }

    list.innerHTML = combined
      .map((e) => {
        const d = new Date(e.timestamp);
        const timeStr = d.toLocaleString(locale(), { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
        const amountClass = e.type === "debt" ? "history-amount-debt" : "history-amount-payment";
        const sign = e.type === "debt" ? "+" : "-";
        return `
          <div class="history-row">
            <span>${timeStr} · ${escapeHtml(e.label)}</span>
            <span class="${amountClass}">${sign}${formatTL(e.amount)}</span>
          </div>`;
      })
      .join("");
  }