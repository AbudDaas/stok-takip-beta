// Vardiya görevleri, uyarı satırı ve vardiya raporu ekranları (mantık: 65-shift-tasks.js).
import { state } from './00-state.js';
import { save } from './01-firebase-core.js';
import { escapeHtml, formatMoney, showToast } from './02-utils.js';
import { logAudit } from './03-staff-roles.js';
import { currentStaffInfo, OWNER_ID } from './33-staff-sales-report.js';
import { canManage, shiftUiOn } from './63-shifts.js';
import { addTask, completeTask, cancelTask, openTasks, doneTasks, isOverdue, shiftAlerts, summarizeShifts, addAnnouncement, removeAnnouncement, activeAnnouncements } from './65-shift-tasks.js';
import { normalizePlan, plannedShiftNow, latestPendingHandover } from './64-shift-plan.js';
import { roleText } from './68-role-ui.js';

const TXT = {
  tr: {
    tasksTitle: "✅ Vardiya görevleri", noTasks: "Açık görev yok", done: "Tamamla", doneBy: "tamamlayan", overdue: "gecikti", due: "son tarih", cancel: "İptal et", addTitle: "Görev ver",
    taskTitle: "Görev adı (örn. Raf düzenle)", taskDesc: "Açıklama (isteğe bağlı)", assignee: "Sorumlu", priority: "Öncelik", prLow: "Düşük", prNormal: "Normal", prHigh: "Yüksek", add: "Görevi ekle",
    errTitle: "Görev adı yaz", errDue: "Tarih geçersiz", added: "Görev eklendi", completed: "Görev tamamlandı", recentDone: "Son tamamlananlar", owner: "İşletme sahibi",
    reportTitle: "📊 Vardiya raporu", today: "Bugün", d7: "Son 7 gün", d30: "Son 30 gün", noRows: "Bu dönemde kapanan vardiya yok", shifts: "vardiya", worked: "çalışılan", planned: "planlanan", late: "geç kalma", sales: "satış", returns: "iade", diff: "kasa farkı",
    h: "sa", m: "dk",
    panelHello: "Merhaba", panelBranch: "İşletme", panelShift: "Bugünkü vardiyan", panelNoShift: "Bugün için planlı vardiyan yok", panelOpenShift: "Vardiyan açık", panelTasks: "Açık görevin", panelHandover: "Önceki vardiyadan devir teslim notu var",
    annTitle: "📣 Duyurular", annPlaceholder: "Duyuru yaz (herkes görür)", annUntil: "Son gün (isteğe bağlı)", annAdd: "Duyuru ekle", annErr: "Duyuru metni yaz", annAdded: "Duyuru eklendi", annRemove: "Kaldır",
    upcoming: "Vardiyan {time}'de başlıyor", notOpened: "Planlı vardiyan {time}'de başladı, henüz açmadın", notClosed: "Vardiyanı kapatmayı unuttun", tasksMine: "{n} açık görevin var", handoverPending: "Önceki vardiyadan devir teslim notu var",
    staffNotOpened: "{name} vardiyasını açmadı ({time})", staffNotClosed: "{name} vardiyasını kapatmadı", reviews: "{n} kasa farkı inceleme bekliyor", issues: "{n} devir teslim sorunu bekliyor", tasksOverdue: "{n} görev gecikti", help: "{n} yardım talebi var"
  },
  en: {
    tasksTitle: "✅ Shift tasks", noTasks: "No open tasks", done: "Done", doneBy: "completed by", overdue: "overdue", due: "due", cancel: "Cancel", addTitle: "Assign a task",
    taskTitle: "Task name (e.g. Tidy shelves)", taskDesc: "Description (optional)", assignee: "Assignee", priority: "Priority", prLow: "Low", prNormal: "Normal", prHigh: "High", add: "Add task",
    errTitle: "Enter a task name", errDue: "Invalid date", added: "Task added", completed: "Task completed", recentDone: "Recently completed", owner: "Business owner",
    reportTitle: "📊 Shift report", today: "Today", d7: "Last 7 days", d30: "Last 30 days", noRows: "No closed shifts in this period", shifts: "shifts", worked: "worked", planned: "planned", late: "late", sales: "sales", returns: "returns", diff: "cash diff",
    h: "h", m: "m",
    panelHello: "Hello", panelBranch: "Business", panelShift: "Your shift today", panelNoShift: "No planned shift for you today", panelOpenShift: "Your shift is open", panelTasks: "Your open tasks", panelHandover: "There is a handover note from the previous shift",
    annTitle: "📣 Announcements", annPlaceholder: "Write an announcement (everyone sees it)", annUntil: "Last day (optional)", annAdd: "Add announcement", annErr: "Enter the announcement text", annAdded: "Announcement added", annRemove: "Remove",
    upcoming: "Your shift starts at {time}", notOpened: "Your shift started at {time} and is not open yet", notClosed: "You forgot to close your shift", tasksMine: "You have {n} open tasks", handoverPending: "There is a handover note from the previous shift",
    staffNotOpened: "{name} has not opened their shift ({time})", staffNotClosed: "{name} has not closed their shift", reviews: "{n} cash differences await review", issues: "{n} handover problems pending", tasksOverdue: "{n} tasks overdue", help: "{n} help requests"
  },
  ar: {
    tasksTitle: "✅ مهام الوردية", noTasks: "لا توجد مهام مفتوحة", done: "تم", doneBy: "أنجزها", overdue: "متأخرة", due: "الموعد", cancel: "إلغاء", addTitle: "إسناد مهمة",
    taskTitle: "اسم المهمة (مثال: ترتيب الرفوف)", taskDesc: "الوصف (اختياري)", assignee: "المسؤول", priority: "الأولوية", prLow: "منخفضة", prNormal: "عادية", prHigh: "عالية", add: "إضافة المهمة",
    errTitle: "اكتب اسم المهمة", errDue: "تاريخ غير صالح", added: "تمت إضافة المهمة", completed: "تم إنجاز المهمة", recentDone: "أُنجزت مؤخراً", owner: "صاحب العمل",
    reportTitle: "📊 تقرير الورديات", today: "اليوم", d7: "آخر 7 أيام", d30: "آخر 30 يوماً", noRows: "لا توجد ورديات مغلقة في هذه الفترة", shifts: "ورديات", worked: "ساعات العمل", planned: "المخطط", late: "تأخير", sales: "مبيعات", returns: "مرتجعات", diff: "فرق الصندوق",
    h: "س", m: "د",
    panelHello: "مرحباً", panelBranch: "المنشأة", panelShift: "ورديتك اليوم", panelNoShift: "لا توجد وردية مخططة لك اليوم", panelOpenShift: "ورديتك مفتوحة", panelTasks: "مهامك المفتوحة", panelHandover: "هناك ملاحظة تسليم من الوردية السابقة",
    annTitle: "📣 الإعلانات", annPlaceholder: "اكتب إعلاناً (يراه الجميع)", annUntil: "آخر يوم (اختياري)", annAdd: "إضافة إعلان", annErr: "اكتب نص الإعلان", annAdded: "تمت إضافة الإعلان", annRemove: "إزالة",
    upcoming: "تبدأ ورديتك الساعة {time}", notOpened: "بدأت ورديتك الساعة {time} ولم تفتحها بعد", notClosed: "نسيت إغلاق ورديتك", tasksMine: "لديك {n} مهام مفتوحة", handoverPending: "هناك ملاحظة تسليم من الوردية السابقة",
    staffNotOpened: "{name} لم يفتح ورديته ({time})", staffNotClosed: "{name} لم يغلق ورديته", reviews: "{n} فروقات صندوق بانتظار المراجعة", issues: "{n} مشاكل تسليم معلقة", tasksOverdue: "{n} مهام متأخرة", help: "{n} طلبات مساعدة"
  }
};
const T = () => TXT[document.documentElement.lang || "tr"] || TXT.tr;
const dur = (min, t) => `${Math.floor(min / 60)}${t.h} ${min % 60}${t.m}`;

export function renderShiftAlerts() {
  renderMyPanel();
  const el = document.getElementById("shiftAlerts");
  if (!el) return;
  if (!shiftUiOn()) { el.style.display = "none"; return; }
  if (!state.currentUser) { el.style.display = "none"; return; }
  const t = T();
  const me = currentStaffInfo();
  const alerts = shiftAlerts({ plan: normalizePlan(state.shiftPlan), sessions: state.cashSessions, log: state.shiftLog, now: new Date(), me: me.staffId, manage: canManage() });
  if (!alerts.length) { el.style.display = "none"; return; }
  el.style.display = "block";
  el.innerHTML = alerts.slice(0, 5).map((a) => {
    const text = (t[a.key] || a.key).replace("{time}", a.time || "").replace("{n}", a.n || "").replace("{name}", escapeHtml(a.name || ""));
    return `<button type="button" class="setup-step shift-alert-row">${a.level === "warn" ? "⚠️" : "🔔"} ${text}</button>`;
  }).join("");
  el.querySelectorAll(".shift-alert-row").forEach((b) => b.addEventListener("click", () => {
    const nav = document.querySelector('.nav-btn[data-tab="tab-sales"]');
    if (nav) nav.click();
  }));
}

export function renderShiftTasks() {
  const el = document.getElementById("shiftTaskCard");
  if (!el) return;
  if (!shiftUiOn()) { el.innerHTML = ""; el.style.display = "none"; return; }
  el.style.display = "";
  const t = T();
  const me = currentStaffInfo();
  const manage = canManage();
  const now = new Date();
  const list = openTasks(state.shiftLog, manage ? { now } : { staffId: me.staffId, now });
  const prLabel = { low: t.prLow, normal: t.prNormal, high: t.prHigh };
  let html = `<p class="card-title">${t.tasksTitle}</p>`;
  html += list.length ? "" : `<p class="card-subtitle">${t.noTasks}</p>`;
  list.forEach((k) => {
    const od = isOverdue(k, now);
    const mineOrManage = manage || k.staffId === me.staffId;
    html += `<div class="shift-task-row" data-id="${escapeHtml(k.id)}">
      <p class="card-subtitle" style="margin:4px 0;">${od ? "⚠️ " : ""}<b>${escapeHtml(k.title)}</b> · ${escapeHtml(k.staffName)} · ${prLabel[k.priority]}${k.due ? ` · ${t.due} ${k.due}` : ""}${od ? ` · ${t.overdue}` : ""}</p>
      ${k.desc ? `<p class="card-subtitle" style="margin:0 0 2px;">${escapeHtml(k.desc)}</p>` : ""}
      ${mineOrManage ? `<button type="button" class="btn task-done-btn">${t.done}</button>` : ""}
      ${manage ? `<button type="button" class="btn task-cancel-btn">${t.cancel}</button>` : ""}
    </div>`;
  });
  const recent = doneTasks(state.shiftLog).filter((k) => manage || k.staffId === me.staffId);
  if (recent.length) {
    html += `<p class="card-subtitle" style="margin-top:8px;">${t.recentDone}</p>`;
    recent.forEach((k) => { html += `<p class="card-subtitle" style="margin:2px 0;">✔ ${escapeHtml(k.title)} · ${t.doneBy} ${escapeHtml(k.doneBy)}</p>`; });
  }
  if (manage) {
    const staff = [{ id: OWNER_ID, name: t.owner }, ...(state.staffMembers || []).map((s) => ({ id: s.id, name: s.name }))];
    html += `<p class="card-subtitle" style="margin-top:12px;"><b>${t.addTitle}</b></p>
      <input type="text" id="taskTitle" maxlength="80" placeholder="${t.taskTitle}" />
      <input type="text" id="taskDesc" maxlength="300" placeholder="${t.taskDesc}" />
      <div class="form-row two-col"><select id="taskStaff" aria-label="${t.assignee}">${staff.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join("")}</select>
      <select id="taskPriority" aria-label="${t.priority}"><option value="normal">${t.prNormal}</option><option value="high">${t.prHigh}</option><option value="low">${t.prLow}</option></select></div>
      <label class="card-subtitle">${t.due} <input type="date" id="taskDue" /></label>
      <button type="button" class="btn" id="taskAddBtn">${t.add}</button>`;
  }
  if (manage) {
    html += `<p class="card-subtitle" style="margin-top:12px;"><b>${t.annTitle}</b></p>`;
    activeAnnouncements(state.shiftLog, now, 10).forEach((a) => {
      html += `<p class="card-subtitle" style="margin:2px 0;">• ${escapeHtml(a.text)}${a.until ? ` (${a.until})` : ""} <button type="button" class="btn ann-del-btn" data-id="${escapeHtml(a.id)}">${t.annRemove}</button></p>`;
    });
    html += `<input type="text" id="annText" maxlength="200" placeholder="${t.annPlaceholder}" />
      <label class="card-subtitle">${t.annUntil} <input type="date" id="annUntil" /></label>
      <button type="button" class="btn" id="annAddBtn">${t.annAdd}</button>`;
  }
  el.innerHTML = html;
  bindAnnouncements(el, t, me, manage);

  const commit = (log, msg) => { state.shiftLog = log; save(); showToast(msg, "success"); renderShiftTasks(); renderShiftAlerts(); };
  el.querySelectorAll(".task-done-btn").forEach((b) => b.addEventListener("click", () => {
    const id = b.closest(".shift-task-row").dataset.id;
    const r = completeTask(state.shiftLog, id, { by: me.staffName });
    if (r.error) return;
    logAudit("Görev tamamlandı", (state.shiftLog.find((e) => e.id === id) || {}).title || "");
    commit(r.log, t.completed);
  }));
  el.querySelectorAll(".task-cancel-btn").forEach((b) => b.addEventListener("click", () => {
    const id = b.closest(".shift-task-row").dataset.id;
    const r = cancelTask(state.shiftLog, id, { by: me.staffName });
    if (r.error) return;
    logAudit("Görev iptal edildi", (state.shiftLog.find((e) => e.id === id) || {}).title || "");
    commit(r.log, t.completed);
  }));
  const addBtn = document.getElementById("taskAddBtn");
  if (addBtn) {
    addBtn.addEventListener("click", () => {
      const staffId = document.getElementById("taskStaff").value;
      const r = addTask(state.shiftLog, {
        title: document.getElementById("taskTitle").value,
        desc: document.getElementById("taskDesc").value,
        staffId,
        staffName: (staff().find((s) => s.id === staffId) || {}).name,
        priority: document.getElementById("taskPriority").value,
        due: document.getElementById("taskDue").value || "",
        by: me.staffName
      });
      if (r.error) return showToast(r.error === "title" ? t.errTitle : t.errDue, "error");
      logAudit("Görev verildi", `${r.entry.title} → ${r.entry.staffName}`);
      commit(r.log, t.added);
    });
  }
  function staff() {
    return [{ id: OWNER_ID, name: t.owner }, ...(state.staffMembers || []).map((s) => ({ id: s.id, name: s.name }))];
  }
}

// Çalışanın sade ana paneli (Satışlar sekmesinin üstü): ad, rol, vardiya, görev, devir teslim, duyurular
export function renderMyPanel() {
  const el = document.getElementById("myPanelCard");
  if (!el) return;
  if (!shiftUiOn()) { el.innerHTML = ""; el.style.display = "none"; return; }
  const t = T();
  const me = currentStaffInfo();
  const isStaff = !!(state.currentStaff || state.staffAccess);
  const now = new Date();
  const ann = activeAnnouncements(state.shiftLog, now);
  if (!isStaff && !ann.length) { el.style.display = "none"; return; }
  el.style.display = "";
  const myOpen = (state.cashSessions || []).find((s) => s && s.kind === "shift" && s.staffId === me.staffId && !s.closedAt);
  const planned = plannedShiftNow(normalizePlan(state.shiftPlan), me.staffId, now);
  const tasks = openTasks(state.shiftLog, { staffId: me.staffId, now }).length;
  const handover = !myOpen && latestPendingHandover(state.shiftLog, me.staffId);
  let html = "";
  if (isStaff) {
    html += `<p class="card-title">${t.panelHello}, ${escapeHtml(me.staffName)} <small>· ${escapeHtml(roleText(state.currentStaff || { role: state.staffAccess && state.staffAccess.role }))}</small></p>
      <p class="card-subtitle" style="margin:2px 0;">${t.panelBranch}: ${escapeHtml(state.businessName || "—")}</p>
      <p class="card-subtitle" style="margin:2px 0;">${myOpen ? "🟢 " + t.panelOpenShift : planned ? `${t.panelShift}: <b>${escapeHtml(planned.template.name)}</b> ${planned.template.start}–${planned.template.end}` : t.panelNoShift}</p>
      ${tasks ? `<p class="card-subtitle" style="margin:2px 0;">${t.panelTasks}: <b>${tasks}</b></p>` : ""}
      ${handover ? `<p class="card-subtitle" style="margin:2px 0;">🔔 ${t.panelHandover}</p>` : ""}`;
  }
  if (ann.length) {
    html += `<p class="card-subtitle" style="margin-top:8px;"><b>${t.annTitle}</b></p>`;
    ann.forEach((a) => { html += `<p class="card-subtitle" style="margin:2px 0;">• ${escapeHtml(a.text)}</p>`; });
  }
  el.innerHTML = html;
}

function bindAnnouncements(el, t, me, manage) {
  if (!manage) return;
  const addBtn = el.querySelector("#annAddBtn");
  if (addBtn) addBtn.addEventListener("click", () => {
    const r = addAnnouncement(state.shiftLog, { text: el.querySelector("#annText").value, until: el.querySelector("#annUntil").value || "", by: me.staffName });
    if (r.error) return showToast(t.annErr, "error");
    state.shiftLog = r.log;
    logAudit("Duyuru eklendi", r.entry.text);
    save();
    showToast(t.annAdded, "success");
    renderShiftTasks();
    renderMyPanel();
  });
  el.querySelectorAll(".ann-del-btn").forEach((b) => b.addEventListener("click", () => {
    const r = removeAnnouncement(state.shiftLog, b.dataset.id);
    if (r.error) return;
    state.shiftLog = r.log;
    save();
    renderShiftTasks();
    renderMyPanel();
  }));
}

let reportDays = 7;

export function renderShiftReport() {
  const el = document.getElementById("shiftReportCard");
  if (!el) return;
  if (!shiftUiOn()) { el.innerHTML = ""; el.style.display = "none"; return; }
  el.style.display = "";
  const t = T();
  const me = currentStaffInfo();
  const manage = canManage();
  const toMs = Date.now();
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const fromMs = reportDays === 1 ? startOfToday.getTime() : toMs - reportDays * 86400000;
  const rows = summarizeShifts(state.cashSessions, { fromMs, toMs, staffId: manage ? undefined : me.staffId });
  const money = (n) => formatMoney(n, state.currency);
  let html = `<p class="card-title">${t.reportTitle}</p>
    <select id="shiftReportPeriod" aria-label="${t.reportTitle}"><option value="1">${t.today}</option><option value="7">${t.d7}</option><option value="30">${t.d30}</option></select>`;
  if (!rows.length) html += `<p class="card-subtitle">${t.noRows}</p>`;
  rows.forEach((r) => {
    html += `<p class="card-subtitle" style="margin:6px 0;"><b>${escapeHtml(r.name)}</b> · ${r.shifts} ${t.shifts} · ${t.worked} ${dur(r.workedMin, t)}${r.plannedMin ? ` / ${t.planned} ${dur(r.plannedMin, t)}` : ""}
      · ${t.late}: ${r.lateCount}${r.lateMin ? ` (${r.lateMin} ${t.m})` : ""} · ${r.salesCount} ${t.sales} ${money(r.salesTotal)} · ${r.returnsCount} ${t.returns} · ${t.diff}: ${r.diffTotal > 0 ? "+" : ""}${money(r.diffTotal)}</p>`;
  });
  el.innerHTML = html;
  const sel = document.getElementById("shiftReportPeriod");
  sel.value = String(reportDays);
  sel.addEventListener("change", () => { reportDays = Number(sel.value) || 7; renderShiftReport(); });
}
