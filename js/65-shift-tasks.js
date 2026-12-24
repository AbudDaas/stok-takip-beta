// Vardiya görevleri, uyarılar ve çalışan bazlı vardiya raporu. Saf mantık; arayüz 66-shift-extras.js'te.
// Görevler state.shiftLog içinde { type:"task", ... } olarak devir teslim kayıtlarıyla birlikte durur.
import { genId } from './02-utils.js';
import { plannedShiftNow, latestPendingHandover, openIssues, openHelp, trimLog } from './64-shift-plan.js';

const PRIORITIES = ["low", "normal", "high"];
const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };

function dayKey(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Hata: title | staff | due
export function addTask(log, { title, desc, staffId, staffName, priority, due, by, now, id }) {
  const ti = String(title || "").trim().slice(0, 80);
  if (!ti) return { error: "title" };
  if (!staffId) return { error: "staff" };
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return { error: "due" };
  const entry = {
    id: id || genId(),
    type: "task",
    title: ti,
    desc: String(desc || "").trim().slice(0, 300),
    staffId,
    staffName: staffName || "",
    priority: PRIORITIES.includes(priority) ? priority : "normal",
    due: due || "",
    status: "open",
    createdBy: by || "",
    createdAt: now || new Date().toISOString()
  };
  return { log: trimLog([...(log || []), entry]), entry };
}

export function completeTask(log, id, { by, now }) {
  let found = false;
  const next = (log || []).map((e) => {
    if (e.type !== "task" || e.id !== id || e.status !== "open") return e;
    found = true;
    return { ...e, status: "done", doneBy: by || "", doneAt: now || new Date().toISOString() };
  });
  return found ? { log: next } : { error: "missing" };
}

export function cancelTask(log, id, { by, now }) {
  let found = false;
  const next = (log || []).map((e) => {
    if (e.type !== "task" || e.id !== id || e.status !== "open") return e;
    found = true;
    return { ...e, status: "cancelled", cancelledBy: by || "", cancelledAt: now || new Date().toISOString() };
  });
  return found ? { log: next } : { error: "missing" };
}

export function isOverdue(task, now = new Date()) {
  return task.type === "task" && task.status === "open" && !!task.due && task.due < dayKey(now);
}

// Açık görevler: önce gecikenler, sonra öncelik, sonra son tarih, sonra oluşturma
export function openTasks(log, { staffId, now = new Date() } = {}) {
  return (log || [])
    .filter((e) => e && e.type === "task" && e.status === "open" && (!staffId || e.staffId === staffId))
    .sort((a, b) => {
      const oa = isOverdue(a, now) ? 0 : 1;
      const ob = isOverdue(b, now) ? 0 : 1;
      if (oa !== ob) return oa - ob;
      if (PRIORITY_RANK[a.priority] !== PRIORITY_RANK[b.priority]) return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (a.due !== b.due) return (a.due || "9999") < (b.due || "9999") ? -1 : 1;
      return new Date(a.createdAt) - new Date(b.createdAt);
    });
}

export function doneTasks(log, limit = 5) {
  return (log || []).filter((e) => e && e.type === "task" && e.status === "done").sort((a, b) => new Date(b.doneAt) - new Date(a.doneAt)).slice(0, limit);
}

// ---- Duyurular (yönetici yazar, herkes görür; shiftLog içinde type:"announcement") ----
export function addAnnouncement(log, { text, by, until, now, id }) {
  const t = String(text || "").trim().slice(0, 200);
  if (!t) return { error: "text" };
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) return { error: "until" };
  const entry = { id: id || genId(), type: "announcement", text: t, by: by || "", until: until || "", createdAt: now || new Date().toISOString(), status: "active" };
  return { log: trimLog([...(log || []), entry]), entry };
}

export function removeAnnouncement(log, id) {
  let found = false;
  const next = (log || []).map((e) => {
    if (e.type !== "announcement" || e.id !== id || e.status !== "active") return e;
    found = true;
    return { ...e, status: "removed" };
  });
  return found ? { log: next } : { error: "missing" };
}

// Süresi geçmemiş ve silinmemiş duyurular, en yenisi önce
export function activeAnnouncements(log, now = new Date(), limit = 3) {
  const today = dayKey(now);
  return (log || [])
    .filter((e) => e && e.type === "announcement" && e.status === "active" && (!e.until || e.until >= today))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
    .slice(0, limit);
}

// ---- Uyarılar (uygulama içi bildirim) ----
const MIN = 60000;

function openedForInstance(sessions, staffId, planned) {
  const from = planned.plannedStart.getTime() - 120 * MIN;
  const to = planned.plannedEnd.getTime();
  return (sessions || []).some((s) => s && s.kind === "shift" && s.staffId === staffId && new Date(s.openedAt).getTime() >= from && new Date(s.openedAt).getTime() <= to);
}

// Dönüş: [{ id, level:"info"|"warn", key, n?, name?, time? }]. Metni arayüz seçer.
export function shiftAlerts({ plan, sessions, log, now = new Date(), me, manage }) {
  const out = [];
  const push = (a) => { if (!out.some((x) => x.id === a.id)) out.push(a); };
  const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

  // Kendi vardiyam
  const mine = (sessions || []).find((s) => s && s.kind === "shift" && s.staffId === me && !s.closedAt);
  const myPlanned = plannedShiftNow(plan, me, now);
  if (!mine && myPlanned && !openedForInstance(sessions, me, myPlanned)) {
    const untilStart = myPlanned.plannedStart - now;
    if (untilStart > 0 && untilStart <= 30 * MIN) push({ id: "upcoming", level: "info", key: "upcoming", time: hhmm(myPlanned.plannedStart) });
    if (untilStart <= -15 * MIN && now < myPlanned.plannedEnd) push({ id: "notOpened", level: "warn", key: "notOpened", time: hhmm(myPlanned.plannedStart) });
  }
  if (mine) {
    const planEnd = mine.plannedStart && mine.plannedEnd ? new Date(mine.plannedEnd) : null;
    const tooLong = planEnd ? now - planEnd > 30 * MIN : now - new Date(mine.openedAt) > 14 * 60 * MIN;
    if (tooLong) push({ id: "notClosed", level: "warn", key: "notClosed" });
  }
  const myTasks = openTasks(log, { staffId: me, now });
  if (myTasks.length) push({ id: "tasksMine", level: myTasks.some((t) => isOverdue(t, now)) ? "warn" : "info", key: "tasksMine", n: myTasks.length });
  if (!mine && latestPendingHandover(log, me)) push({ id: "handoverPending", level: "info", key: "handoverPending" });

  // Yönetici: başkalarının durumu
  if (manage) {
    const staffIds = [...new Set(((plan && plan.assignments) || []).map((a) => a.staffId))].filter((id) => id !== me);
    for (const sid of staffIds) {
      const name = (((plan.assignments || []).find((a) => a.staffId === sid) || {}).staffName) || sid;
      const p = plannedShiftNow(plan, sid, now);
      if (p && !openedForInstance(sessions, sid, p) && now - p.plannedStart >= 15 * MIN && now < p.plannedEnd) push({ id: "staffNotOpened:" + sid, level: "warn", key: "staffNotOpened", name, time: hhmm(p.plannedStart) });
      const open = (sessions || []).find((s) => s && s.kind === "shift" && s.staffId === sid && !s.closedAt);
      if (open && open.plannedEnd && now - new Date(open.plannedEnd) > 60 * MIN) push({ id: "staffNotClosed:" + sid, level: "warn", key: "staffNotClosed", name });
    }
    const reviews = (sessions || []).filter((s) => s && s.kind === "shift" && s.review && s.review.status === "open").length;
    if (reviews) push({ id: "reviews", level: "warn", key: "reviews", n: reviews });
    const issues = openIssues(log).length;
    if (issues) push({ id: "issues", level: "warn", key: "issues", n: issues });
    const helps = openHelp(log).length;
    if (helps) push({ id: "help", level: "warn", key: "help", n: helps });
    const overdue = openTasks(log, { now }).filter((t) => isOverdue(t, now)).length;
    if (overdue) push({ id: "tasksOverdue", level: "warn", key: "tasksOverdue", n: overdue });
  }
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === "warn" ? -1 : 1));
}

// ---- Rapor ----
// Kapanmış vardiyaları çalışan bazında toplar. staffId verilirse yalnız o kişi (çalışan kendi raporunu görür).
export function summarizeShifts(sessions, { fromMs, toMs, staffId }) {
  const map = new Map();
  for (const s of sessions || []) {
    if (!s || s.kind !== "shift" || !s.closedAt) continue;
    const closed = new Date(s.closedAt).getTime();
    if (closed < fromMs || closed > toMs) continue;
    if (staffId && s.staffId !== staffId) continue;
    if (!map.has(s.staffId)) map.set(s.staffId, { staffId: s.staffId, name: s.staffName || "", shifts: 0, workedMin: 0, plannedMin: 0, lateCount: 0, lateMin: 0, salesCount: 0, salesTotal: 0, returnsCount: 0, diffCount: 0, diffTotal: 0 });
    const r = map.get(s.staffId);
    r.shifts++;
    r.workedMin += Math.max(0, Math.round((new Date(s.closedAt) - new Date(s.openedAt)) / MIN));
    if (s.plannedStart && s.plannedEnd) r.plannedMin += Math.max(0, Math.round((new Date(s.plannedEnd) - new Date(s.plannedStart)) / MIN));
    if (s.lateMin > 0) { r.lateCount++; r.lateMin += s.lateMin; }
    if (s.report) { r.salesCount += s.report.salesCount || 0; r.salesTotal += s.report.salesTotal || 0; r.returnsCount += s.report.returnsCount || 0; }
    if (s.difference) { r.diffCount++; r.diffTotal += s.difference; }
  }
  const round = (n) => Math.round(n * 100) / 100;
  return [...map.values()].map((r) => ({ ...r, salesTotal: round(r.salesTotal), diffTotal: round(r.diffTotal) })).sort((a, b) => b.salesTotal - a.salesTotal);
}
