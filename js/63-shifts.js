// Kasiyer vardiyası: plan → aç → işlemler vardiyaya bağlanır → kapat (rapor) → devir teslim → fark incelemesi.
// Kapalı/açık vardiya kayıtları state.cashSessions içinde { kind:"shift", ... } olarak durur.
// Beklenen nakit = açılış + vardiyadaki nakit satışlar + net kasa hareketi − nakit satışların iadeleri.
import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, formatMoney, genId, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { currentStaffInfo, OWNER_ID } from './33-staff-sales-report.js';
import { hasPermission, isBlindCash } from './47-staff-permissions.js';
import { openTasks } from './65-shift-tasks.js';
import {
  normalizePlan, addTemplate, removeTemplate, assign, unassign, plannedShiftNow, lateMinutes,
  buildHandoverAuto, createHandover, latestPendingHandover, ackHandover, resolveHandoverIssue, openIssues,
  normalizeSettings, setSettings, shiftsEnabled, addHelp, resolveHelp, openHelp
} from './64-shift-plan.js';

const r2 = (n) => Math.round(n * 100) / 100;

function amount(v) {
  if (v === "" || v === null || v === undefined) return Number.NaN;
  const n = Number(String(v).replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? r2(n) : Number.NaN;
}

export function isShift(s) {
  return !!s && s.kind === "shift";
}

export function openShiftFor(sessions, staffId) {
  return (sessions || []).find((s) => isShift(s) && s.staffId === staffId && !s.closedAt) || null;
}

export function openShifts(sessions) {
  return (sessions || []).filter((s) => isShift(s) && !s.closedAt);
}

// Yeni işlemlere vardiya kimliği eklemek için (yoksa null)
export function currentShiftId() {
  const me = currentStaffInfo();
  const s = openShiftFor(state.cashSessions, me.staffId);
  return s ? s.id : null;
}

// Stok hareketi hangi vardiya sayacına yazılır? (satış/iade zaten satış raporunda)
export function stockBucket(type, delta) {
  if (["sale", "sale_cancel", "return"].includes(type)) return null;
  if (type === "waste") return "waste";
  if (["count", "manual_set", "reset"].includes(type)) return "adjust";
  if (delta > 0) return "in";
  if (delta < 0) return "out";
  return null;
}

export function bumpStock(sessions, shiftId, bucket) {
  if (!bucket) return sessions;
  return (sessions || []).map((s) => (isShift(s) && s.id === shiftId && !s.closedAt ? { ...s, stock: { ...(s.stock || {}), [bucket]: ((s.stock || {})[bucket] || 0) + 1 } } : s));
}

state.shiftIdProvider = currentShiftId;
state.shiftStockTick = (movement, shiftId) => {
  state.cashSessions = bumpStock(state.cashSessions, shiftId, stockBucket(movement.type, movement.delta));
};

// Hata: { error: "amount" } geçersiz tutar, { error: "open" } zaten açık vardiya var
// planned: { name, plannedStart (ISO), lateMin } isteğe bağlı
export function openShift(sessions, { staffId, staffName, openingCash, now, id, planned }) {
  const a = amount(openingCash);
  if (Number.isNaN(a)) return { error: "amount" };
  if (openShiftFor(sessions, staffId)) return { error: "open" };
  const entry = { id: id || genId(), kind: "shift", staffId, staffName: staffName || "", openingCash: a, openedAt: now || new Date().toISOString() };
  if (planned) {
    entry.plannedName = planned.name;
    entry.plannedStart = planned.plannedStart;
    if (planned.plannedEnd) entry.plannedEnd = planned.plannedEnd;
    entry.lateMin = planned.lateMin || 0;
  }
  return { sessions: [...(sessions || []), entry].slice(-800), entry };
}

function windowOf(shift, to) {
  return [new Date(shift.openedAt).getTime(), new Date(to || shift.closedAt || Date.now()).getTime()];
}

// İşlem bu vardiyaya mı ait? shiftId varsa yalnız ona bakılır; yoksa (eski kayıt) kasiyer + zaman penceresi
export function belongsToShift(item, shift, tsValue, to) {
  if (item.shiftId) return item.shiftId === shift.id;
  if (item.staffId !== shift.staffId) return false;
  const [from, end] = windowOf(shift, to);
  const t = new Date(tsValue).getTime();
  return t >= from && t <= end;
}

export function shiftSalesList(shift, sales, to) {
  return (sales || []).filter((s) => belongsToShift(s, shift, s.timestamp, to));
}

export function shiftCashSales(shift, sales, to) {
  return r2(shiftSalesList(shift, sales, to).filter((s) => s.paymentType === "nakit").reduce((sum, s) => sum + (Number(s.total) || 0), 0));
}

export function shiftMoves(shift, sessions, to) {
  const [from, end] = windowOf(shift, to);
  let sum = 0;
  for (const m of sessions || []) {
    if (!m || m.kind !== "move") continue;
    const mine = m.shiftId ? m.shiftId === shift.id : new Date(m.at).getTime() >= from && new Date(m.at).getTime() <= end;
    if (mine) sum += (m.dir === "in" ? 1 : -1) * (Number(m.amount) || 0);
  }
  return r2(sum);
}

// Bu vardiyada yapılan iadelerden nakit satışlara ait olanlar (kasadan çıkan para)
export function shiftReturnsList(shift, returns, to) {
  return (returns || []).filter((r) => belongsToShift(r, shift, r.timestamp, to));
}

export function shiftCashRefunds(shift, returns, sales, to) {
  const byId = new Map((sales || []).map((s) => [s.id, s]));
  return r2(shiftReturnsList(shift, returns, to).reduce((sum, r) => {
    const sale = byId.get(r.saleId);
    return sale && sale.paymentType === "nakit" ? sum + (Number(r.totalRefund) || 0) : sum;
  }, 0));
}

export function shiftExpected(shift, sales, sessions, to, returns) {
  return r2((Number(shift.openingCash) || 0) + shiftCashSales(shift, sales, to) + shiftMoves(shift, sessions, to) - shiftCashRefunds(shift, returns, sales, to));
}

// Kapanış raporu: satış sayısı/toplamı, ödeme dağılımı, iade, kasa hareketleri
export function buildShiftReport(shift, { sales, returns, sessions, to }) {
  const list = shiftSalesList(shift, sales, to);
  const byPayment = { nakit: 0, kart: 0, veresiye: 0 };
  let total = 0;
  list.forEach((s) => {
    const t = Number(s.total) || 0;
    total += t;
    if (byPayment[s.paymentType] !== undefined) byPayment[s.paymentType] = r2(byPayment[s.paymentType] + t);
  });
  const rets = shiftReturnsList(shift, returns, to);
  const [from, end] = windowOf(shift, to);
  let moveIn = 0;
  let moveOut = 0;
  for (const m of sessions || []) {
    if (!m || m.kind !== "move") continue;
    const mine = m.shiftId ? m.shiftId === shift.id : new Date(m.at).getTime() >= from && new Date(m.at).getTime() <= end;
    if (!mine) continue;
    if (m.dir === "in") moveIn += Number(m.amount) || 0;
    else moveOut += Number(m.amount) || 0;
  }
  return {
    salesCount: list.length,
    salesTotal: r2(total),
    byPayment,
    returnsCount: rets.length,
    returnsTotal: r2(rets.reduce((sum, r) => sum + (Number(r.totalRefund) || 0), 0)),
    moveIn: r2(moveIn),
    moveOut: r2(moveOut),
    stock: { ...(shift.stock || {}) }
  };
}

export function closeShift(sessions, id, { counted, sales, returns, now }) {
  const c = amount(counted);
  if (Number.isNaN(c)) return { error: "amount" };
  const shift = (sessions || []).find((s) => isShift(s) && s.id === id && !s.closedAt);
  if (!shift) return { error: "missing" };
  const closedAt = now || new Date().toISOString();
  const expected = shiftExpected(shift, sales, sessions, closedAt, returns);
  const difference = r2(c - expected);
  const report = buildShiftReport(shift, { sales, returns, sessions, to: closedAt });
  const closed = { ...shift, closedAt, counted: c, expected, difference, report };
  if (difference !== 0) closed.review = { status: "open" };
  return { sessions: sessions.map((s) => (s === shift ? closed : s)), entry: closed };
}

// Kasa farkı inceleme sonucu (yalnız yönetici/sahip; arayüzde kontrol edilir). Çalışanı suçlamaz: not + sonuç.
export function resolveShiftReview(sessions, id, { note, by, now }) {
  const shift = (sessions || []).find((s) => isShift(s) && s.id === id && s.review && s.review.status === "open");
  if (!shift) return { error: "missing" };
  const review = { status: "resolved", note: String(note || "").trim().slice(0, 300), by: by || "", at: now || new Date().toISOString() };
  return { sessions: sessions.map((s) => (s === shift ? { ...shift, review } : s)) };
}

export function closedShifts(sessions, limit = 10) {
  return (sessions || []).filter((s) => isShift(s) && s.closedAt).sort((a, b) => new Date(b.closedAt) - new Date(a.closedAt)).slice(0, limit);
}

export function openReviews(sessions) {
  return (sessions || []).filter((s) => isShift(s) && s.review && s.review.status === "open");
}

// ---------------------------------------------------------------------------
// Arayüz
// ---------------------------------------------------------------------------
const TXT = {
  tr: {
    title: "👤 Kasiyer vardiyası", none: "Açık vardiya yok", open: "Vardiyayı aç", close: "Vardiyayı kapat", opening: "Açılış nakdi", counted: "Sayılan nakit",
    amount: "Geçerli bir tutar gir", already: "Bu kasiyerin zaten açık vardiyası var", expected: "Beklenen", diff: "Fark", opened: "Vardiya açıldı", closed: "Vardiya kapatıldı",
    history: "Son vardiyalar", since: "açılış", planned: "Planlı vardiyan", noPlan: "Bugün için planlı vardiyan yok", late: "dk geç", handoverNote: "Devir teslim notu (isteğe bağlı)",
    handoverFrom: "Önceki vardiyadan devir", ack: "Teslim aldım", issue: "Sorun bildir", comment: "Açıklama (isteğe bağlı)", acked: "Devir teslim onaylandı", issueSent: "Sorun yöneticiye iletildi",
    pendingOrders: "bekleyen sipariş", outOfStock: "stokta yok", lowStock: "azalan ürün", confirmClose: "Vardiya kapatılsın mı?", sales: "satış", returns: "iade",
    review: "İnceleme bekliyor", reviewed: "Sonuçlandı", resolve: "Sonuçlandır", reviewNote: "Kasa farkı için açıklama / sonuç", reviewsTitle: "İnceleme bekleyen kasa farkları", issuesTitle: "Sorun bildirilen devir teslimler",
    resolved: "Kaydedildi", planTitle: "🗓️ Vardiya planı", tplName: "Vardiya adı (örn. Sabah)", tplStart: "Başlangıç", tplEnd: "Bitiş", addTpl: "Vardiya ekle", days: ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"],
    tplErrName: "Vardiya adı yaz", tplErrTime: "Saatleri doğru gir (başlangıç ve bitiş farklı olmalı)", tplErrDays: "En az bir gün seç", assignTitle: "Çalışan ata", pickStaff: "Çalışan", pickTpl: "Vardiya", oneOff: "Tek seferlik tarih (boşsa her hafta)",
    assignBtn: "Ata", conflict: "Uyarı: çakışan vardiya", dup: "Bu atama zaten var", planEmpty: "Henüz vardiya şablonu yok", remove: "Sil", owner: "İşletme sahibi", weekly: "her hafta", setEnabled: "Vardiya sistemini kullan", helpBtn: "🆘 Yardım iste", helpPrompt: "Ne yardımı lazım?", helpSent: "Yardım talebi gönderildi", helpTitle: "Yardım talepleri", offlineClose: "Çevrimdışıyken vardiya kapatılamaz; internete bağlanınca dene", needNote: "Devir teslim notu zorunlu", openTasks: "açık görev", stockSum: "Stok işlemleri", setTitle: "⚙️ Vardiya ayarları", setOpenShift: "Satış için açık vardiya şart", setNote: "Kapanışta devir teslim notu zorunlu", setRefund: "İadede yönetici PIN onayı", setCancel: "Satış iptalinde yönetici PIN onayı", setDisc: "Şu orandan (%) büyük indirimde onay (0 = kapalı)", setSaved: "Ayarlar kaydedildi", stWaste: "zayiat", stAdjust: "düzeltme", stIn: "giriş", stOut: "çıkış"
  },
  en: {
    title: "👤 Cashier shift", none: "No open shift", open: "Open shift", close: "Close shift", opening: "Opening cash", counted: "Counted cash",
    amount: "Enter a valid amount", already: "This cashier already has an open shift", expected: "Expected", diff: "Difference", opened: "Shift opened", closed: "Shift closed",
    history: "Recent shifts", since: "opened", planned: "Your planned shift", noPlan: "No planned shift for today", late: "min late", handoverNote: "Handover note (optional)",
    handoverFrom: "Handover from previous shift", ack: "I received it", issue: "Report a problem", comment: "Comment (optional)", acked: "Handover acknowledged", issueSent: "Problem sent to manager",
    pendingOrders: "pending orders", outOfStock: "out of stock", lowStock: "low stock", confirmClose: "Close the shift?", sales: "sales", returns: "returns",
    review: "Awaiting review", reviewed: "Resolved", resolve: "Resolve", reviewNote: "Explanation / outcome for the cash difference", reviewsTitle: "Cash differences awaiting review", issuesTitle: "Handover problems reported",
    resolved: "Saved", planTitle: "🗓️ Shift plan", tplName: "Shift name (e.g. Morning)", tplStart: "Start", tplEnd: "End", addTpl: "Add shift", days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
    tplErrName: "Enter a shift name", tplErrTime: "Enter valid times (start and end must differ)", tplErrDays: "Pick at least one day", assignTitle: "Assign staff", pickStaff: "Staff", pickTpl: "Shift", oneOff: "One-off date (empty = every week)",
    assignBtn: "Assign", conflict: "Warning: overlapping shift", dup: "This assignment already exists", planEmpty: "No shift templates yet", remove: "Delete", owner: "Business owner", weekly: "weekly", setEnabled: "Use the shift system", helpBtn: "🆘 Ask for help", helpPrompt: "What help do you need?", helpSent: "Help request sent", helpTitle: "Help requests", offlineClose: "Cannot close a shift while offline; try again when connected", needNote: "Handover note is required", openTasks: "open tasks", stockSum: "Stock actions", setTitle: "⚙️ Shift settings", setOpenShift: "Require an open shift to sell", setNote: "Require handover note on close", setRefund: "Manager PIN approval for refunds", setCancel: "Manager PIN approval for sale cancellation", setDisc: "Approval for discounts above (%) (0 = off)", setSaved: "Settings saved", stWaste: "waste", stAdjust: "adjustments", stIn: "in", stOut: "out"
  },
  ar: {
    title: "👤 وردية الكاشير", none: "لا توجد وردية مفتوحة", open: "فتح الوردية", close: "إغلاق الوردية", opening: "النقد الافتتاحي", counted: "النقد المعدود",
    amount: "أدخل مبلغاً صحيحاً", already: "لدى هذا الكاشير وردية مفتوحة", expected: "المتوقع", diff: "الفرق", opened: "تم فتح الوردية", closed: "تم إغلاق الوردية",
    history: "آخر الورديات", since: "فُتحت", planned: "ورديتك المخططة", noPlan: "لا توجد وردية مخططة اليوم", late: "دقيقة تأخير", handoverNote: "ملاحظة التسليم (اختياري)",
    handoverFrom: "التسليم من الوردية السابقة", ack: "استلمت", issue: "الإبلاغ عن مشكلة", comment: "تعليق (اختياري)", acked: "تم تأكيد التسليم", issueSent: "تم إرسال المشكلة للمدير",
    pendingOrders: "طلبات معلقة", outOfStock: "نفد من المخزون", lowStock: "مخزون منخفض", confirmClose: "هل تريد إغلاق الوردية؟", sales: "مبيعات", returns: "مرتجعات",
    review: "بانتظار المراجعة", reviewed: "تمت المعالجة", resolve: "إنهاء", reviewNote: "شرح / نتيجة فرق الصندوق", reviewsTitle: "فروقات صندوق بانتظار المراجعة", issuesTitle: "مشاكل تسليم تم الإبلاغ عنها",
    resolved: "تم الحفظ", planTitle: "🗓️ خطة الورديات", tplName: "اسم الوردية (مثال: صباحية)", tplStart: "البداية", tplEnd: "النهاية", addTpl: "إضافة وردية", days: ["أحد", "اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت"],
    tplErrName: "اكتب اسم الوردية", tplErrTime: "أدخل أوقاتاً صحيحة (البداية والنهاية مختلفتان)", tplErrDays: "اختر يوماً واحداً على الأقل", assignTitle: "تعيين موظف", pickStaff: "الموظف", pickTpl: "الوردية", oneOff: "تاريخ لمرة واحدة (فارغ = كل أسبوع)",
    assignBtn: "تعيين", conflict: "تحذير: وردية متداخلة", dup: "هذا التعيين موجود", planEmpty: "لا توجد ورديات بعد", remove: "حذف", owner: "صاحب العمل", weekly: "أسبوعياً", setEnabled: "استخدام نظام الورديات", helpBtn: "🆘 اطلب مساعدة", helpPrompt: "ما المساعدة المطلوبة؟", helpSent: "تم إرسال طلب المساعدة", helpTitle: "طلبات المساعدة", offlineClose: "لا يمكن إغلاق الوردية بدون اتصال؛ حاول عند الاتصال", needNote: "ملاحظة التسليم مطلوبة", openTasks: "مهام مفتوحة", stockSum: "عمليات المخزون", setTitle: "⚙️ إعدادات الورديات", setOpenShift: "اشتراط وردية مفتوحة للبيع", setNote: "اشتراط ملاحظة تسليم عند الإغلاق", setRefund: "موافقة PIN المدير للإرجاع", setCancel: "موافقة PIN المدير لإلغاء البيع", setDisc: "موافقة للخصم الأكبر من (%) (0 = معطل)", setSaved: "تم حفظ الإعدادات", stWaste: "هدر", stAdjust: "تعديلات", stIn: "دخول", stOut: "خروج"
  }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;

export function canManage() {
  const me = currentStaffInfo();
  return me.staffId === OWNER_ID || hasPermission(state.currentStaff, "shifts");
}

function canClose(shift) {
  const me = currentStaffInfo();
  return me.staffId === OWNER_ID || me.staffId === shift.staffId || canManage();
}

function afterChange() {
  save();
  renderShifts();
  renderShiftPlan();
}

const timeStr = (iso) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const money = (n) => formatMoney(n, state.currency);

function handoverAutoText(auto, t) {
  return `${auto.pendingOrders || 0} ${t.pendingOrders} · ${auto.outOfStock || 0} ${t.outOfStock} · ${auto.lowStock || 0} ${t.lowStock}`;
}

export function shiftsOn() {
  return shiftsEnabled(state.shiftPlan, (state.staffMembers || []).length);
}

// Ekranda vardiya kartları görünsün mü? (kasiyerde hiç görünmez)
// Karar: vardiya kartları (vardiya aç/kapat, plan, görev, rapor, uyarı, panel) kimseye gösterilmez.
// Yalnız kasa açılışı + gün sonu sayımı (kasa kartı) ve onay ayarları kalır. Kod ileride açılabilsin diye duruyor.
export const SHIFT_UI = false;
export function shiftUiOn() {
  return SHIFT_UI && shiftsOn() && !isBlindCash(state.currentStaff);
}

function hideCard(el) {
  el.innerHTML = "";
  el.style.display = "none";
}

export function renderShifts() {
  const el = document.getElementById("shiftCard");
  if (!el) return;
  if (!shiftUiOn()) return hideCard(el);
  el.style.display = "";
  const t = T();
  const me = currentStaffInfo();
  const mine = openShiftFor(state.cashSessions, me.staffId);
  const open = openShifts(state.cashSessions);
  const manage = canManage();

  let html = `<p class="card-title">${t.title}</p>`;

  // Devir teslim: açık vardiyam yokken önceki vardiyadan bırakılan not
  const pending = !mine ? latestPendingHandover(state.shiftLog, me.staffId) : null;
  if (pending) {
    html += `<div class="shift-handover" data-id="${escapeHtml(pending.id)}">
      <p class="card-subtitle" style="margin:4px 0;"><b>${t.handoverFrom}</b> (${escapeHtml(pending.fromStaffName)}, ${timeStr(pending.createdAt)})</p>
      <p class="card-subtitle" style="margin:2px 0;">${handoverAutoText(pending.auto || {}, t)}</p>
      ${pending.note ? `<p class="card-subtitle" style="margin:2px 0;">“${escapeHtml(pending.note)}”</p>` : ""}
      <input type="text" class="handover-comment" placeholder="${t.comment}" />
      <div class="form-row two-col"><button type="button" class="btn handover-ack-btn">${t.ack}</button><button type="button" class="btn handover-issue-btn">${t.issue}</button></div>
    </div>`;
  }

  html += `<button type="button" class="btn" id="shiftHelpBtn">${t.helpBtn}</button>`;
  if (manage) {
    const helps = openHelp(state.shiftLog);
    if (helps.length) {
      html += `<p class="card-subtitle" style="margin-top:8px;"><b>${t.helpTitle}</b></p>`;
      helps.forEach((h) => {
        html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(h.staffName)} · ${timeStr(h.createdAt)}: ${escapeHtml(h.text)} <button type="button" class="btn help-resolve-btn" data-id="${escapeHtml(h.id)}">${t.resolve}</button></p>`;
      });
    }
  }
  if (!open.length) html += `<p class="card-subtitle">${t.none}</p>`;
  open.forEach((s) => {
    const exp = shiftExpected(s, state.sales, state.cashSessions, undefined, state.returns);
    const lateTxt = s.lateMin ? ` · ${s.lateMin} ${t.late}` : "";
    html += `<div class="shift-open-row" data-id="${escapeHtml(s.id)}">
      <p class="card-subtitle" style="margin:4px 0;"><b>${escapeHtml(s.staffName)}</b>${s.plannedName ? " (" + escapeHtml(s.plannedName) + ")" : ""} · ${t.since} ${timeStr(s.openedAt)}${lateTxt} · ${t.expected}: ${money(exp)}</p>
      ${canClose(s) ? `<div class="form-row two-col"><input type="text" inputmode="decimal" class="shift-counted" placeholder="${t.counted}" /><button type="button" class="btn shift-close-btn">${t.close}</button></div>
      <input type="text" class="shift-handover-note" placeholder="${t.handoverNote}" />` : ""}
    </div>`;
  });

  if (!mine) {
    const plan = plannedShiftNow(state.shiftPlan, me.staffId, new Date());
    html += `<p class="card-subtitle" style="margin:6px 0;">${plan ? `${t.planned}: <b>${escapeHtml(plan.template.name)}</b> ${plan.template.start}–${plan.template.end}` : t.noPlan}</p>`;
    html += `<div class="form-row two-col"><input type="text" inputmode="decimal" id="shiftOpeningInput" placeholder="${t.opening}" /><button type="button" class="btn btn-primary" id="shiftOpenBtn">${t.open}</button></div>`;
  }

  // İnceleme bekleyenler (yalnız yönetici/sahip)
  if (manage) {
    const reviews = openReviews(state.cashSessions);
    if (reviews.length) {
      html += `<p class="card-subtitle" style="margin-top:10px;"><b>${t.reviewsTitle}</b></p>`;
      reviews.forEach((s) => {
        html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(s.staffName)} · ${timeStr(s.openedAt)}–${timeStr(s.closedAt)} · ${t.diff} ${s.difference > 0 ? "+" : ""}${money(s.difference)} <button type="button" class="btn shift-review-btn" data-id="${escapeHtml(s.id)}">${t.resolve}</button></p>`;
      });
    }
    const issues = openIssues(state.shiftLog);
    if (issues.length) {
      html += `<p class="card-subtitle" style="margin-top:10px;"><b>${t.issuesTitle}</b></p>`;
      issues.forEach((h) => {
        html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(h.fromStaffName)} → ${escapeHtml(h.ack.byName)}: ${escapeHtml(h.ack.comment || "—")} <button type="button" class="btn handover-resolve-btn" data-id="${escapeHtml(h.id)}">${t.resolve}</button></p>`;
      });
    }
  }

  const hist = closedShifts(state.cashSessions);
  if (hist.length) {
    html += `<p class="card-subtitle" style="margin-top:10px;">${t.history}</p>`;
    hist.forEach((s) => {
      const d = s.difference;
      const rep = s.report ? ` · ${s.report.salesCount} ${t.sales}${s.report.returnsCount ? ", " + s.report.returnsCount + " " + t.returns : ""}` : "";
      const rv = s.review ? ` · ${s.review.status === "open" ? "⚠️ " + t.review : "✔ " + t.reviewed + (s.review.note ? ": " + escapeHtml(s.review.note) : "")}` : "";
      html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(s.staffName)} · ${timeStr(s.openedAt)}–${timeStr(s.closedAt)}${rep} · ${t.expected} ${money(s.expected)} · ${t.counted} ${money(s.counted)} · ${t.diff} ${d > 0 ? "+" : ""}${money(d)}${rv}</p>`;
    });
  }
  el.innerHTML = html;
  bindShiftEvents(el, me, t);
}

function bindShiftEvents(el, me, t) {
  const openBtn = document.getElementById("shiftOpenBtn");
  if (openBtn) {
    openBtn.addEventListener("click", () => {
      const now = new Date();
      const plan = plannedShiftNow(state.shiftPlan, me.staffId, now);
      const planned = plan ? { name: plan.template.name, plannedStart: plan.plannedStart.toISOString(), plannedEnd: plan.plannedEnd.toISOString(), lateMin: lateMinutes(plan.plannedStart, now) } : null;
      const res = openShift(state.cashSessions, { staffId: me.staffId, staffName: me.staffName, openingCash: document.getElementById("shiftOpeningInput").value, planned });
      if (res.error) return showToast(res.error === "open" ? t.already : t.amount, "error");
      state.cashSessions = res.sessions;
      logAudit("Vardiya açıldı", `${me.staffName} — ${money(res.entry.openingCash)}${planned && planned.lateMin ? ` — ${planned.lateMin} dk geç` : ""}`);
      showToast(t.opened, "success");
      afterChange();
    });
  }

  el.querySelectorAll(".shift-close-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const row = btn.closest(".shift-open-row");
      const counted = row.querySelector(".shift-counted").value;
      const shift = state.cashSessions.find((s) => s.id === row.dataset.id);
      if (typeof navigator !== "undefined" && navigator.onLine === false) return showToast(t.offlineClose, "error");
      const cfg = normalizeSettings(state.shiftPlan);
      const noteVal = (row.querySelector(".shift-handover-note") || { value: "" }).value;
      if (cfg.requireHandoverNote && !String(noteVal).trim()) return showToast(t.needNote, "error");
      const res = closeShift(state.cashSessions, row.dataset.id, { counted, sales: state.sales, returns: state.returns });
      if (res.error) return showToast(t.amount, "error");
      const e = res.entry;
      const st = e.report.stock || {};
      const stockLine = Object.keys(st).length ? `\n${t.stockSum}: ${[["waste", t.stWaste], ["adjust", t.stAdjust], ["in", t.stIn], ["out", t.stOut]].filter(([k]) => st[k]).map(([k, l]) => `${st[k]} ${l}`).join(", ")}` : "";
      const myOpen = openTasks(state.shiftLog, { staffId: shift.staffId }).length;
      const pendOrders = (state.incomingOrders || []).filter((o) => o.status !== "tamamlandi").length;
      const todo = myOpen || pendOrders ? `\n⚠ ${myOpen} ${t.openTasks} · ${pendOrders} ${t.pendingOrders}` : "";
      const summary = `${e.report.salesCount} ${t.sales} (${money(e.report.salesTotal)}) · ${e.report.returnsCount} ${t.returns}\n${t.expected}: ${money(e.expected)}\n${t.counted}: ${money(e.counted)}\n${t.diff}: ${e.difference > 0 ? "+" : ""}${money(e.difference)}${stockLine}${todo}\n\n${t.confirmClose}`;
      if (!window.confirm(summary)) return;
      state.cashSessions = res.sessions;
      const noteEl = row.querySelector(".shift-handover-note");
      const h = createHandover(state.shiftLog, {
        shiftId: shift.id,
        fromStaffId: shift.staffId,
        fromStaffName: shift.staffName,
        note: noteEl ? noteEl.value : "",
        auto: buildHandoverAuto({ incomingOrders: state.incomingOrders, products: state.products })
      });
      state.shiftLog = h.log;
      logAudit("Vardiya kapatıldı", `${e.staffName} — beklenen ${money(e.expected)}, sayılan ${money(e.counted)}, fark ${money(e.difference)}`);
      showToast(t.closed, "success");
      afterChange();
    });
  });

  const helpBtn = document.getElementById("shiftHelpBtn");
  if (helpBtn) {
    helpBtn.addEventListener("click", () => {
      const text = window.prompt(t.helpPrompt, "");
      if (text === null) return;
      const r = addHelp(state.shiftLog, { staffId: me.staffId, staffName: me.staffName, text });
      if (r.error) return;
      state.shiftLog = r.log;
      logAudit("Yardım talebi", `${me.staffName}: ${r.entry.text}`);
      showToast(t.helpSent, "success");
      afterChange();
    });
  }
  el.querySelectorAll(".help-resolve-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const r = resolveHelp(state.shiftLog, btn.dataset.id, { by: me.staffName });
      if (r.error) return;
      state.shiftLog = r.log;
      afterChange();
    });
  });

  const hv = el.querySelector(".shift-handover");
  if (hv) {
    const act = (issue) => {
      const r = ackHandover(state.shiftLog, hv.dataset.id, { byId: me.staffId, byName: me.staffName, issue, comment: hv.querySelector(".handover-comment").value });
      if (r.error) return;
      state.shiftLog = r.log;
      logAudit(issue ? "Devir teslimde sorun bildirildi" : "Devir teslim onaylandı", me.staffName);
      showToast(issue ? t.issueSent : t.acked, "success");
      afterChange();
    };
    hv.querySelector(".handover-ack-btn").addEventListener("click", () => act(false));
    hv.querySelector(".handover-issue-btn").addEventListener("click", () => act(true));
  }

  el.querySelectorAll(".shift-review-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const note = window.prompt(t.reviewNote, "");
      if (note === null) return;
      const r = resolveShiftReview(state.cashSessions, btn.dataset.id, { note, by: me.staffName });
      if (r.error) return;
      state.cashSessions = r.sessions;
      logAudit("Kasa farkı incelendi", `${me.staffName}${note ? " — " + note : ""}`);
      showToast(t.resolved, "success");
      afterChange();
    });
  });

  el.querySelectorAll(".handover-resolve-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const note = window.prompt(t.reviewNote, "");
      if (note === null) return;
      const r = resolveHandoverIssue(state.shiftLog, btn.dataset.id, { by: me.staffName, note });
      if (r.error) return;
      state.shiftLog = r.log;
      logAudit("Devir teslim sorunu sonuçlandırıldı", me.staffName);
      showToast(t.resolved, "success");
      afterChange();
    });
  });
}

// ---- Plan ekranı (yalnız sahip / "shifts" yetkisi olan yönetici) ----
export function renderShiftPlan() {
  const el = document.getElementById("shiftPlanCard");
  if (!el) return;
  if (!shiftUiOn() || !canManage()) {
    el.style.display = "none";
    return;
  }
  el.style.display = "";
  const t = T();
  const plan = normalizePlan(state.shiftPlan);
  if (!shiftsOn()) {
    // Personel var ama sistem elle kapatılmış: yalnız aç düğmesi
    if (!(state.staffMembers || []).length) return hideCard(el);
    el.innerHTML = `<label class="card-subtitle"><input type="checkbox" id="setEnabled" /> ${t.setEnabled}</label>`;
    document.getElementById("setEnabled").addEventListener("change", () => { state.shiftPlan = setSettings(plan, { enabled: true }); save(); renderShiftPlan(); renderShifts(); });
    return;
  }
  const staff = [{ id: OWNER_ID, name: t.owner }, ...(state.staffMembers || []).map((s) => ({ id: s.id, name: s.name }))];
  const tplName = (id) => (plan.templates.find((x) => x.id === id) || {}).name || "?";

  let html = `<p class="card-title">${t.planTitle}</p>`;
  html += plan.templates.length ? "" : `<p class="card-subtitle">${t.planEmpty}</p>`;
  plan.templates.forEach((x) => {
    html += `<p class="card-subtitle" style="margin:2px 0;"><b>${escapeHtml(x.name)}</b> ${x.start}–${x.end} · ${x.days.map((d) => t.days[d]).join(" ")} <button type="button" class="btn shift-tpl-del" data-id="${escapeHtml(x.id)}">${t.remove}</button></p>`;
  });
  html += `<div class="form-row two-col"><input type="text" id="tplName" maxlength="40" placeholder="${t.tplName}" /><span></span></div>
    <div class="form-row two-col"><label>${t.tplStart} <input type="time" id="tplStart" value="08:00" /></label><label>${t.tplEnd} <input type="time" id="tplEnd" value="16:00" /></label></div>
    <p class="card-subtitle" style="margin:4px 0;">${t.days.map((d, i) => `<label style="margin-inline-end:8px;"><input type="checkbox" class="tpl-day" value="${i}" ${i >= 1 && i <= 5 ? "checked" : ""} /> ${d}</label>`).join("")}</p>
    <button type="button" class="btn" id="tplAddBtn">${t.addTpl}</button>`;

  if (plan.templates.length) {
    html += `<p class="card-subtitle" style="margin-top:12px;"><b>${t.assignTitle}</b></p>
      <div class="form-row two-col"><select id="asgStaff" aria-label="${t.pickStaff}">${staff.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("")}</select>
      <select id="asgTpl" aria-label="${t.pickTpl}">${plan.templates.map((x) => `<option value="${escapeHtml(x.id)}">${escapeHtml(x.name)}</option>`).join("")}</select></div>
      <label class="card-subtitle">${t.oneOff} <input type="date" id="asgDate" /></label>
      <button type="button" class="btn" id="asgAddBtn">${t.assignBtn}</button>`;
    plan.assignments.forEach((a) => {
      html += `<p class="card-subtitle" style="margin:2px 0;">${escapeHtml(a.staffName || a.staffId)} → ${escapeHtml(tplName(a.templateId))} (${a.date || t.weekly}) <button type="button" class="btn asg-del" data-id="${escapeHtml(a.id)}">${t.remove}</button></p>`;
    });
  }
  const cfg = normalizeSettings(plan);
  html += `<p class="card-subtitle" style="margin-top:14px;"><b>${t.setTitle}</b></p>
    <label class="card-subtitle" style="display:block;"><input type="checkbox" id="setEnabled" checked /> ${t.setEnabled}</label>
    <label class="card-subtitle" style="display:block;"><input type="checkbox" id="setOpenShift" ${cfg.requireOpenShift ? "checked" : ""} /> ${t.setOpenShift}</label>
    <label class="card-subtitle" style="display:block;"><input type="checkbox" id="setNote" ${cfg.requireHandoverNote ? "checked" : ""} /> ${t.setNote}</label>
    <label class="card-subtitle" style="display:block;"><input type="checkbox" id="setRefund" ${cfg.approvals.refund ? "checked" : ""} /> ${t.setRefund}</label>
    <label class="card-subtitle" style="display:block;"><input type="checkbox" id="setCancel" ${cfg.approvals.cancel ? "checked" : ""} /> ${t.setCancel}</label>
    <label class="card-subtitle" style="display:block;">${t.setDisc} <input type="number" id="setDisc" min="0" max="100" step="1" value="${cfg.approvals.discountPct}" style="width:80px;" /></label>
    <button type="button" class="btn" id="setSaveBtn">💾</button>`;
  el.innerHTML = html;

  const commit = (nextPlan) => {
    state.shiftPlan = nextPlan;
    save();
    renderShiftPlan();
    renderShifts();
  };
  document.getElementById("tplAddBtn").addEventListener("click", () => {
    const r = addTemplate(plan, {
      name: document.getElementById("tplName").value,
      start: document.getElementById("tplStart").value,
      end: document.getElementById("tplEnd").value,
      days: [...el.querySelectorAll(".tpl-day:checked")].map((c) => c.value)
    });
    if (r.error) return showToast({ name: t.tplErrName, time: t.tplErrTime, days: t.tplErrDays }[r.error], "error");
    logAudit("Vardiya şablonu eklendi", `${r.template.name} ${r.template.start}-${r.template.end}`);
    commit(r.plan);
  });
  el.querySelectorAll(".shift-tpl-del").forEach((b) => b.addEventListener("click", () => {
    logAudit("Vardiya şablonu silindi", tplName(b.dataset.id));
    commit(removeTemplate(plan, b.dataset.id));
  }));
  document.getElementById("setSaveBtn").addEventListener("click", () => {
    const next = setSettings(plan, {
      enabled: document.getElementById("setEnabled").checked,
      requireOpenShift: document.getElementById("setOpenShift").checked,
      requireHandoverNote: document.getElementById("setNote").checked,
      approvals: { refund: document.getElementById("setRefund").checked, cancel: document.getElementById("setCancel").checked, discountPct: Number(document.getElementById("setDisc").value) || 0 }
    });
    logAudit("Vardiya ayarları değişti", JSON.stringify(next.settings));
    showToast(t.setSaved, "success");
    commit(next);
  });
  const addAsg = document.getElementById("asgAddBtn");
  if (addAsg) {
    addAsg.addEventListener("click", () => {
      const staffId = document.getElementById("asgStaff").value;
      const r = assign(plan, {
        staffId,
        staffName: (staff.find((s) => s.id === staffId) || {}).name,
        templateId: document.getElementById("asgTpl").value,
        date: document.getElementById("asgDate").value || ""
      });
      if (r.error) return showToast(r.error === "duplicate" ? t.dup : t.tplErrTime, "error");
      if (r.conflicts.length) showToast(`${t.conflict}: ${r.conflicts.join(", ")}`, "info");
      logAudit("Vardiya ataması", `${r.entry.staffName} → ${tplName(r.entry.templateId)}`);
      commit(r.plan);
    });
  }
  el.querySelectorAll(".asg-del").forEach((b) => b.addEventListener("click", () => commit(unassign(plan, b.dataset.id))));
}
