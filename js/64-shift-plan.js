// Vardiya planı (şablon + atama), çakışma kontrolü, geç kalma, devir teslim. Saf mantık; arayüz 63-shifts.js'te.
// Veri: state.shiftPlan = { templates:[{id,name,start,end,days}], assignments:[{id,staffId,staffName,templateId,date?}] }
//       state.shiftLog  = [{ type:"handover", ... }]
import { genId } from './02-utils.js';

export function emptyPlan() {
  return { templates: [], assignments: [] };
}

export function normalizePlan(p) {
  return {
    templates: Array.isArray(p && p.templates) ? p.templates : [],
    assignments: Array.isArray(p && p.assignments) ? p.assignments : [],
    ...(p && p.settings && typeof p.settings === "object" ? { settings: p.settings } : {})
  };
}

// ---- Vardiya ayarları (shiftPlan.settings içinde; yeni üst alan gerekmez) ----
export function normalizeSettings(plan) {
  const s = (plan && plan.settings) || {};
  const a = s.approvals || {};
  const pct = Number(a.discountPct);
  return {
    enabled: s.enabled === true ? true : s.enabled === false ? false : null,
    requireOpenShift: !!s.requireOpenShift,
    requireHandoverNote: !!s.requireHandoverNote,
    approvals: { refund: !!a.refund, cancel: !!a.cancel, discountPct: Number.isFinite(pct) && pct > 0 ? Math.min(pct, 100) : 0 }
  };
}

// Vardiya sistemi: tek kişilik işletmede (personel yok) otomatik kapalı; personel eklenince açılır. Elle de seçilebilir.
export function shiftsEnabled(plan, staffCount) {
  const e = normalizeSettings(plan).enabled;
  return e === null ? Number(staffCount) > 0 : e;
}

export function setSettings(plan, patch) {
  const p = normalizePlan(plan);
  const cur = normalizeSettings(p);
  const next = { ...cur, ...patch, approvals: { ...cur.approvals, ...((patch && patch.approvals) || {}) } };
  return { ...p, settings: normalizeSettings({ settings: next }) };
}

// kind: "refund" | "cancel" | "discount" (discount için pct: indirimin sepete oranı, %)
export function needsApproval(settings, kind, { pct } = {}) {
  const a = normalizeSettings({ settings }).approvals;
  if (kind === "refund") return a.refund;
  if (kind === "cancel") return a.cancel;
  if (kind === "discount") return a.discountPct > 0 && Number(pct) > a.discountPct;
  return false;
}

// ---- Yardım talebi (shiftLog içinde type:"help") ----
export function addHelp(log, { staffId, staffName, text, now, id }) {
  const t = String(text || "").trim().slice(0, 200);
  if (!t) return { error: "text" };
  const entry = { id: id || genId(), type: "help", status: "open", staffId, staffName: staffName || "", text: t, createdAt: now || new Date().toISOString() };
  return { log: trimLog([...(log || []), entry]), entry };
}

export function resolveHelp(log, id, { by, now }) {
  let found = false;
  const next = (log || []).map((h) => {
    if (h.id !== id || h.type !== "help" || h.status !== "open") return h;
    found = true;
    return { ...h, status: "resolved", by: by || "", at: now || new Date().toISOString() };
  });
  return found ? { log: next } : { error: "missing" };
}

export function openHelp(log) {
  return (log || []).filter((h) => h && h.type === "help" && h.status === "open");
}

export function toMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ""));
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  return h > 23 || mi > 59 ? null : h * 60 + mi;
}

export function dateKeyOf(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// Hata: name | time | days
export function addTemplate(plan, { name, start, end, days, id }) {
  const nm = String(name || "").trim().slice(0, 40);
  if (!nm) return { error: "name" };
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === null || e === null || s === e) return { error: "time" };
  const ds = [...new Set((days || []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (!ds.length) return { error: "days" };
  const p = normalizePlan(plan);
  const tpl = { id: id || genId(), name: nm, start: String(start), end: String(end), days: ds };
  return { plan: { ...p, templates: [...p.templates, tpl].slice(-30) }, template: tpl };
}

export function removeTemplate(plan, id) {
  const p = normalizePlan(plan);
  return { ...p, templates: p.templates.filter((t) => t.id !== id), assignments: p.assignments.filter((a) => a.templateId !== id) };
}

// Bir şablonun belirli bir günde kapladığı aralık (dakika; gece vardiyasında bitiş 1440'ı geçer)
function span(tpl) {
  const s = toMinutes(tpl.start);
  let e = toMinutes(tpl.end);
  if (e <= s) e += 1440;
  return [s, e];
}

function overlap(a, b) {
  return a[0] < b[1] && b[0] < a[1];
}

function runsOn(assignment, tpl, weekday, dateKey) {
  if (assignment.date) return assignment.date === dateKey;
  return tpl.days.includes(weekday);
}

// Aynı çalışanın aynı gün çakışan vardiyası var mı? Dönüş: çakışan şablon adları
export function findConflicts(plan, { staffId, templateId, date }) {
  const p = normalizePlan(plan);
  const tpl = p.templates.find((t) => t.id === templateId);
  if (!tpl) return [];
  const mine = span(tpl);
  const names = new Set();
  const candidateDays = date ? [new Date(date + "T12:00:00").getDay()] : tpl.days;
  for (const a of p.assignments) {
    if (a.staffId !== staffId || a.templateId === templateId) continue;
    const other = p.templates.find((t) => t.id === a.templateId);
    if (!other) continue;
    const theirs = span(other);
    for (const wd of candidateDays) {
      const sameDay = a.date ? (date ? a.date === date : new Date(a.date + "T12:00:00").getDay() === wd) : other.days.includes(wd);
      if (sameDay && overlap(mine, theirs)) names.add(other.name);
      // dünün gece vardiyası bugüne taşabilir
      const prevDay = (wd + 6) % 7;
      const prevRuns = a.date ? new Date(a.date + "T12:00:00").getDay() === prevDay : other.days.includes(prevDay);
      if (prevRuns && theirs[1] > 1440 && overlap(mine, [theirs[0] - 1440, theirs[1] - 1440])) names.add(other.name);
    }
  }
  return [...names];
}

export function assign(plan, { staffId, staffName, templateId, date, id }) {
  const p = normalizePlan(plan);
  if (!staffId) return { error: "staff" };
  if (!p.templates.some((t) => t.id === templateId)) return { error: "template" };
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "date" };
  if (p.assignments.some((a) => a.staffId === staffId && a.templateId === templateId && (a.date || "") === (date || ""))) return { error: "duplicate" };
  const conflicts = findConflicts(p, { staffId, templateId, date });
  const entry = { id: id || genId(), staffId, staffName: staffName || "", templateId, ...(date ? { date } : {}) };
  return { plan: { ...p, assignments: [...p.assignments, entry].slice(-300) }, entry, conflicts };
}

export function unassign(plan, id) {
  const p = normalizePlan(plan);
  return { ...p, assignments: p.assignments.filter((a) => a.id !== id) };
}

// Çalışanın "şu an" için planlı vardiyası: bugünkü ve (gece vardiyası için) dünkü atamalar arasından,
// başlangıcı şimdiye en yakın olan. Dönüş: { template, plannedStart: Date, plannedEnd: Date } | null
export function plannedShiftNow(plan, staffId, now = new Date()) {
  const p = normalizePlan(plan);
  const options = [];
  for (const offset of [0, -1]) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const wd = day.getDay();
    const key = dateKeyOf(day);
    for (const a of p.assignments) {
      if (a.staffId !== staffId) continue;
      const tpl = p.templates.find((t) => t.id === a.templateId);
      if (!tpl || !runsOn(a, tpl, wd, key)) continue;
      const [s, e] = span(tpl);
      const start = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, s);
      const end = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, e);
      if (offset === -1 && end <= now) continue; // dünkü vardiya bitti
      options.push({ template: tpl, plannedStart: start, plannedEnd: end });
    }
  }
  if (!options.length) return null;
  options.sort((a, b) => Math.abs(a.plannedStart - now) - Math.abs(b.plannedStart - now));
  return options[0];
}

export function lateMinutes(plannedStart, actualStart) {
  const diff = Math.floor((new Date(actualStart) - new Date(plannedStart)) / 60000);
  return diff > 0 ? diff : 0;
}

// Biten kayıtları (onaylanmış devir teslim, tamamlanan/iptal görev) eskiden başlayarak atar; AÇIK görev ve açık sorun asla atılmaz
export function trimLog(log, max = 300) {
  const out = [...(log || [])];
  const finished = (e) => (e.type === "task" ? e.status !== "open" : e.type === "handover" ? !!e.ack && !(e.issue && e.issue.status === "open") : e.type === "announcement" ? e.status !== "active" : e.type === "help" ? e.status !== "open" : true);
  while (out.length > max) {
    const i = out.findIndex(finished);
    if (i === -1) break;
    out.splice(i, 1);
  }
  return out;
}

// ---- Devir teslim ----

// Mevcut verilerden bekleyen işleri otomatik çıkarır
export function buildHandoverAuto({ incomingOrders, products }) {
  const pendingOrders = (incomingOrders || []).filter((o) => o.status !== "tamamlandi").length;
  let outOfStock = 0;
  let lowStock = 0;
  for (const p of products || []) {
    const q = Number(p.qty) || 0;
    if (q <= 0) outOfStock++;
    else if (Number(p.min) > 0 && q <= Number(p.min)) lowStock++;
  }
  return { pendingOrders, outOfStock, lowStock };
}

export function createHandover(log, { shiftId, fromStaffId, fromStaffName, note, auto, now, id }) {
  const entry = {
    id: id || genId(),
    type: "handover",
    shiftId: shiftId || null,
    fromStaffId,
    fromStaffName: fromStaffName || "",
    note: String(note || "").trim().slice(0, 500),
    auto: auto || {},
    createdAt: now || new Date().toISOString(),
    ack: null
  };
  return { log: trimLog([...(log || []), entry]), entry };
}

// Kendi bıraktığın devir teslimi kendin onaylayamazsın; en yeni onaylanmamış olan
export function latestPendingHandover(log, staffId) {
  const list = (log || []).filter((h) => h && h.type === "handover" && !h.ack && h.fromStaffId !== staffId);
  return list.length ? list[list.length - 1] : null;
}

// Gelen çalışan onaylar ya da sorun bildirir (onaylamaya zorlanmaz: issue=true ile itiraz eder)
export function ackHandover(log, id, { byId, byName, issue, comment, now }) {
  let found = false;
  const next = (log || []).map((h) => {
    if (h.id !== id || h.ack) return h;
    found = true;
    return {
      ...h,
      ack: { byId, byName: byName || "", at: now || new Date().toISOString(), comment: String(comment || "").trim().slice(0, 300) },
      ...(issue ? { issue: { status: "open" } } : {})
    };
  });
  return found ? { log: next } : { error: "missing" };
}

export function resolveHandoverIssue(log, id, { by, note, now }) {
  let found = false;
  const next = (log || []).map((h) => {
    if (h.id !== id || !h.issue || h.issue.status !== "open") return h;
    found = true;
    return { ...h, issue: { status: "resolved", by: by || "", note: String(note || "").trim().slice(0, 300), at: now || new Date().toISOString() } };
  });
  return found ? { log: next } : { error: "missing" };
}

export function openIssues(log) {
  return (log || []).filter((h) => h && h.issue && h.issue.status === "open");
}
