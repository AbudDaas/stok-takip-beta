/**
 * YZTTS: Yapay Zeka Destekli Trend Ürün Tahmin Sistemi (patron paneli sekmesi).
 *
 * Yönetici bir kategori seçer (ya da "Otomatik": hesap açılırken seçilen iş kolundan gelir).
 * Aday ürünler elle girilir (Trendyol'dan bakılan maliyet, fiyat, yorum sayısı, büyüme %);
 * sistem yöneticinin filtrelerini uygular ve şeffaf bir formülle 0-100 skor verir.
 *
 * Otomatik tarama: trend-worker (Gemini + Google Arama) aday ürün bulur; sekme açılınca
 * kategori için tarama 7 günden eskiyse kendisi tarar. Bulunanlar TAHMİNDİR; yorum sayısı
 * çoğu zaman bilinmez ve "Doğrula" etiketiyle gelir. Skor satış garantisi değildir.
 *
 * Skor (0-100): Marj (40) + Talep (30) + Rekabet (30).
 *  - Marj: satış / toplam maliyet; 3x = 28, 4x ve üstü = 40, 3x altı orantılı küçülür.
 *  - Talep: girilen büyüme %'si ÷ 3, en çok 30 (girilmediyse 0).
 *  - Rekabet: yorum sayısı alt sınırda 30, üst sınırda 15 (az yorum = az rakip, ama az kanıt).
 */

import { state } from './00-state.js';
import { escapeHtml, genId, showToast } from './02-utils.js';
import { save } from './01-firebase-core.js';

const SCAN_INTERVAL_MS = 7 * 86400000;

export const TREND_CATEGORIES = [
  { key: "evyasam", label: "trendCatEvyasam" },
  { key: "gida", label: "trendCatGida" },
  { key: "bakim", label: "trendCatBakim" },
  { key: "kirtasiye", label: "trendCatKirtasiye" },
  { key: "giyim", label: "trendCatGiyim" },
  { key: "elektronik", label: "trendCatElektronik" }
];

export const DEFAULT_TREND_FILTERS = { maxCost: 500, minReviews: 20, maxReviews: 500, shipping: 110, minMult: 3 };

/** Kaynağı açılmış, doğrulanmış sinyaller (kategori bazında). Tarih: açıldığı gün. */
export const TREND_SIGNALS = {
  evyasam: [
    { text: "Hava nemlendirici ve temizleyici: satış yaklaşık 4 kat, tıklanma 7 kat (kış 2026).", source: "Trendyol verisi, iscihaber.net", url: "https://www.iscihaber.net/yasam/kis-geldi-alisveris-aliskanliklari-degisti-satislari-4-kat-artan-o-urunler-hangileri/202272" },
    { text: "Cam silme robotu +%91, hava temizleyici/nemlendirici +%42 (geçen yıla göre, Efsane Kasım 2026).", source: "Hepsiburada, donanimhaber.com", url: "https://www.donanimhaber.com/hepsiburada-efsane-kasim-2026-verilerini-acikladi--213605" }
  ]
};

function num(v) {
  const n = parseFloat(String(v == null ? "" : v).replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/** Saf: hesap iş kolu → trend kategorisi. */
export function categoryFromBusiness(bc) {
  const map = { bakkal: "gida", market: "gida", kasap: "gida", manav: "gida", firin: "gida", eczane: "bakim", kirtasiye: "kirtasiye" };
  return map[bc] || "evyasam";
}

/** Saf: seçili kategori ("auto" ise iş kolundan). */
export function resolveCategory(selected, businessCategory) {
  const valid = TREND_CATEGORIES.some((c) => c.key === selected);
  return valid ? selected : categoryFromBusiness(businessCategory);
}

/** Saf: filtre değerlerini temizler (geçersizse varsayılan). */
export function normalizeFilters(f) {
  const out = { ...DEFAULT_TREND_FILTERS };
  Object.keys(out).forEach((k) => {
    const n = num(f && f[k]);
    if (f && f[k] !== undefined && f[k] !== "" && n >= 0) out[k] = n;
  });
  return out;
}

/** Saf: bir adayı filtrelere göre değerlendirir → {totalCost, minPrice, multiple, reasons[], pass, score}. */
export function evaluateCandidate(c, filters) {
  const f = normalizeFilters(filters);
  const cost = num(c.cost);
  const price = num(c.price);
  const reviewsKnown = c.reviews !== null && c.reviews !== undefined && c.reviews !== "";
  const reviews = Math.round(num(c.reviews));
  const growth = num(c.growth);
  const totalCost = cost + f.shipping;
  const minPrice = totalCost * f.minMult;
  const multiple = totalCost > 0 ? price / totalCost : 0;
  const reasons = [];
  if (cost > f.maxCost) reasons.push("cost");
  if (reviewsKnown && (reviews < f.minReviews || reviews > f.maxReviews)) reasons.push("reviews");
  if (price < minPrice) reasons.push("margin");

  let marginPts = 0;
  if (multiple >= 4) marginPts = 40;
  else if (multiple >= 3) marginPts = 28 + (multiple - 3) * 12;
  else marginPts = Math.max(0, (multiple / 3) * 28);
  const demandPts = Math.min(30, Math.max(0, growth) / 3);
  let compPts = 0;
  if (!reviewsKnown) compPts = 15;
  else if (reviews >= f.minReviews && reviews <= f.maxReviews) {
    const span = f.maxReviews - f.minReviews;
    compPts = span > 0 ? 30 - ((reviews - f.minReviews) / span) * 15 : 30;
  }
  const score = Math.round(marginPts + demandPts + compPts);
  return { totalCost, minPrice, multiple, reasons, pass: reasons.length === 0, score, needsVerify: !reviewsKnown };
}

/** Saf: adayları değerlendirir; geçenler önce, skora göre azalan. */
export function rankCandidates(list, filters) {
  return (list || [])
    .map((c) => ({ c, e: evaluateCandidate(c, filters) }))
    .sort((a, b) => Number(b.e.pass) - Number(a.e.pass) || b.e.score - a.e.score || String(a.c.name).localeCompare(String(b.c.name)));
}

// ---------------- Arayüz ----------------

function el(id) {
  return document.getElementById(id);
}
function t(k) {
  return state.t(k);
}

export function renderTrend() {
  const box = el("trendResults");
  if (!box) return;
  const sel = el("trendCategory");
  const selected = state.trendCategory || "auto";
  const resolved = resolveCategory(selected, state.businessCategory);
  const resolvedLabel = t(TREND_CATEGORIES.find((c) => c.key === resolved).label);
  sel.innerHTML =
    `<option value="auto">${escapeHtml(t("trendCategoryAuto"))} (${escapeHtml(resolvedLabel)})</option>` +
    TREND_CATEGORIES.map((c) => `<option value="${c.key}">${escapeHtml(t(c.label))}</option>`).join("");
  sel.value = TREND_CATEGORIES.some((c) => c.key === selected) ? selected : "auto";

  const f = normalizeFilters(state.trendFilters);
  el("trendMaxCost").value = f.maxCost;
  el("trendMinReviews").value = f.minReviews;
  el("trendMaxReviews").value = f.maxReviews;
  el("trendShipping").value = f.shipping;
  el("trendMinMult").value = f.minMult;

  const signals = TREND_SIGNALS[resolved] || [];
  el("trendSignals").innerHTML = signals.length
    ? signals.map((s) => `<div class="owner-line"><span>${escapeHtml(s.text)}<small> · <a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.source)}</a></small></span></div>`).join("")
    : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("trendSignalsNone"))}</p>`;

  const mine = (state.trendCandidates || []).filter((c) => c.category === resolved);
  const ranked = rankCandidates(mine, f);
  const last = (state.trendLastScan || {})[resolved];
  el("trendLastScan").textContent = last ? t("trendLastScanLabel") + ": " + new Date(last).toLocaleString() : t("trendNeverScanned");
  const srcs = (state.trendSources || {})[resolved] || [];
  el("trendSourceList").innerHTML = srcs.length ? srcs.map((s) => `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(s.title || s.url)}</a>`).join(" · ") : "";
  box.innerHTML = ranked.length
    ? ranked
        .map(({ c, e }) => {
          const why = e.reasons.map((r) => t("trendReason_" + r)).join(", ");
          return `<div class="owner-staff-row">
            <div class="owner-line"><span><strong>${escapeHtml(c.name)}</strong><small> · ${escapeHtml(t("trendScore"))}: ${e.score}/100 · ${e.multiple.toFixed(1)}x · ${escapeHtml(t("trendMinPrice"))}: ${Math.ceil(e.minPrice)}</small></span>
              <span><span class="trend-badge">${escapeHtml(e.pass ? t("trendPass") : t("trendFail"))}</span>
              <button type="button" class="staff-remove-btn trend-remove" data-id="${escapeHtml(c.id)}" aria-label="${escapeHtml(t("ownerStaffRemove"))}"><i class="fa-solid fa-trash" aria-hidden="true"></i></button></span></div>
            ${c.auto && c.signal ? `<small>${escapeHtml(t("trendSignalLabel"))}: ${escapeHtml(c.signal)}</small>` : ""}
            ${c.auto && c.risk ? `<small>${escapeHtml(t("trendRiskLabel"))}: ${escapeHtml(c.risk)}</small>` : ""}
            ${c.auto ? `<small>${escapeHtml(t("trendEstimate"))} · ${escapeHtml(t("trendAiScore"))}: ${Number(c.aiScore) || 0}</small>` : ""}
            ${e.needsVerify ? `<div class="form-row two-col"><input type="number" min="0" class="trend-reviews-input" data-id="${escapeHtml(c.id)}" placeholder="${escapeHtml(t("trendEnterReviews"))}" /><button type="button" class="btn trend-reviews-btn" data-id="${escapeHtml(c.id)}">${escapeHtml(t("trendVerify"))}</button></div>` : ""}
            ${why ? `<small>${escapeHtml(why)}</small>` : ""}
          </div>`;
        })
        .join("")
    : `<p class="empty-state" style="display:block;margin:6px 0;">${escapeHtml(t("trendEmpty"))}</p>`;
}

function saveFilters() {
  state.trendFilters = normalizeFilters({
    maxCost: el("trendMaxCost").value,
    minReviews: el("trendMinReviews").value,
    maxReviews: el("trendMaxReviews").value,
    shipping: el("trendShipping").value,
    minMult: el("trendMinMult").value
  });
  save();
  renderTrend();
  showToast(t("trendSaved"), "success");
}

function addCandidate() {
  const name = el("trendName").value.trim();
  const cost = num(el("trendCost").value);
  const price = num(el("trendPrice").value);
  if (!name || cost <= 0 || price <= 0) return showToast(t("trendNeedFields"), "error");
  const resolved = resolveCategory(state.trendCategory || "auto", state.businessCategory);
  state.trendCandidates = [
    ...(state.trendCandidates || []),
    { id: genId(), category: resolved, name, cost, price, reviews: Math.round(num(el("trendReviews").value)), growth: num(el("trendGrowth").value) }
  ];
  ["trendName", "trendCost", "trendPrice", "trendReviews", "trendGrowth"].forEach((id) => (el(id).value = ""));
  save();
  renderTrend();
}

let scanning = false;

/** Worker'dan aday tarar, listeye ekler. auto=true ise sessiz (kurulum yoksa uyarı vermez). */
export async function runScan(auto) {
  let base = typeof trendConfig !== "undefined" ? String(trendConfig.workerUrl || "").trim() : "";
  if (base && !/^https?:\/\//i.test(base)) base = "https://" + base;
  if (!base) {
    if (!auto) showToast(t("trendScanNeedSetup"), "error");
    return;
  }
  if (scanning || !state.currentUser) return;
  scanning = true;
  const btn = el("trendScanBtn");
  btn.disabled = true;
  btn.textContent = t("trendScanning");
  const resolved = resolveCategory(state.trendCategory || "auto", state.businessCategory);
  const label = t(TREND_CATEGORIES.find((c) => c.key === resolved).label);
  try {
    const token = await state.currentUser.getIdToken();
    const known = (state.trendCandidates || []).filter((c) => c.category === resolved).map((c) => c.name);
    const r = await fetch(base.replace(/\/$/, "") + "/scan", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ businessId: state.currentUser.uid, categoryLabel: label, filters: normalizeFilters(state.trendFilters), known })
    });
    if (!r.ok) {
      let body = "";
      try {
        body = JSON.stringify(await r.json());
      } catch {
        body = "";
      }
      throw new Error("scan_" + r.status + " " + body);
    }
    const data = await r.json();
    const have = new Set((state.trendCandidates || []).filter((c) => c.category === resolved).map((c) => String(c.name).trim().toLowerCase()));
    const fresh = (data.candidates || [])
      .filter((c) => !have.has(String(c.name).trim().toLowerCase()))
      .map((c) => ({ id: genId(), category: resolved, auto: true, name: c.name, cost: c.cost, price: c.price, reviews: c.reviews, growth: c.growth, signal: c.signal, risk: c.risk, aiScore: c.aiScore }));
    state.trendCandidates = [...(state.trendCandidates || []), ...fresh];
    state.trendLastScan = { ...(state.trendLastScan || {}), [resolved]: new Date().toISOString() };
    state.trendSources = { ...(state.trendSources || {}), [resolved]: data.sources || [] };
    save();
    showToast(t("trendScanDone") + ": " + fresh.length, "success");
  } catch (e) {
    console.error("YZTTS tarama hatası", e);
    showToast(t("trendScanFail"), "error");
  } finally {
    scanning = false;
    btn.disabled = false;
    btn.textContent = t("trendScanBtn");
    renderTrend();
  }
}

function maybeAutoScan() {
  const resolved = resolveCategory(state.trendCategory || "auto", state.businessCategory);
  const last = (state.trendLastScan || {})[resolved];
  if (!last || Date.now() - new Date(last).getTime() > SCAN_INTERVAL_MS) runScan(true);
}

export function initTrend() {
  if (!el("trendCategory")) return;
  el("trendCategory").addEventListener("change", () => {
    state.trendCategory = el("trendCategory").value;
    save();
    renderTrend();
  });
  el("trendSaveFiltersBtn").addEventListener("click", saveFilters);
  el("trendAddBtn").addEventListener("click", addCandidate);
  el("trendScanBtn").addEventListener("click", () => runScan(false));
  el("trendResults").addEventListener("click", (e) => {
    const vbtn = e.target.closest(".trend-reviews-btn");
    if (vbtn) {
      const input = el("trendResults").querySelector(`.trend-reviews-input[data-id="${vbtn.dataset.id}"]`);
      if (!input || input.value === "") return;
      const reviews = Math.round(num(input.value));
      state.trendCandidates = (state.trendCandidates || []).map((c) => (c.id === vbtn.dataset.id ? { ...c, reviews } : c));
      save();
      renderTrend();
      return;
    }
    const btn = e.target.closest(".trend-remove");
    if (!btn) return;
    state.trendCandidates = (state.trendCandidates || []).filter((c) => c.id !== btn.dataset.id);
    save();
    renderTrend();
  });
  el("ownerNav").addEventListener("click", (e) => {
    if (e.target.closest('[data-tab="tab-owner-trend"]')) {
      renderTrend();
      maybeAutoScan();
    }
  });
}
