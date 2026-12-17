/**
 * Kalıcı denetim (audit) kaydı ve hata kaydı.
 *
 * Eski `state.auditLog` işletme belgesinin İÇİNDE son 300 kaydı tutar; belge
 * büyüdükçe eski kayıtlar silinir ve bir kasiyer kendi izini belgeden
 * silebilir. Bu modül her kritik işlemi ayrıca
 *   isletmeler/{id}/denetim/{kayitId}
 * alt koleksiyonuna YAZAR. Firestore kuralları bu koleksiyonda güncelleme ve
 * silmeyi herkese kapatır (yalnızca ekleme): kayıt sonradan değiştirilemez.
 *
 * Hata kaydı: yakalanmamış tarayıcı hataları `isletmeler/{id}/hatalar`
 * koleksiyonuna (oturum başına en çok 20, aynı hata bir kez) yazılır; böylece
 * ücretli bir hata izleme servisi olmadan sahada neyin bozulduğu görülür.
 *
 * Yazma başarısız olursa (internet yok, kural yok) uygulama ASLA bozulmaz;
 * kayıt cihazda yerel olarak (son 200) saklanır.
 */

import { state } from './00-state.js';
import { genId } from './02-utils.js';

export const AUDIT_COLLECTION = "denetim";
export const ERROR_COLLECTION = "hatalar";
const LOCAL_AUDIT_KEY = "bakkal_denetim_bekleyen";
const LOCAL_MAX = 200;
const MAX_ERRORS_PER_SESSION = 20;

function clip(value, max) {
  return String(value == null ? "" : value).slice(0, max);
}

/** Saf: bir denetim kaydı nesnesi üretir (yazma yapmaz, test edilebilir). */
export function buildAuditEntry({ action, details, actor, uid, role, branch, device, now, id }) {
  const entry = {
    id: id || genId(),
    timestamp: now || new Date().toISOString(),
    actor: clip(actor || "?", 120),
    action: clip(action, 200),
    details: clip(details, 600)
  };
  if (uid) entry.uid = clip(uid, 128);
  if (role) entry.role = clip(role, 20);
  if (branch) entry.branch = clip(branch, 120);
  if (device) entry.device = clip(device, 120);
  return entry;
}

/** Saf: bir hata kaydı üretir. */
export function buildErrorEntry({ message, source, line, col, stack, page, uid, now, id }) {
  return {
    id: id || genId(),
    timestamp: now || new Date().toISOString(),
    message: clip(message, 300),
    source: clip(source, 200),
    line: Number(line) || 0,
    col: Number(col) || 0,
    stack: clip(stack, 800),
    page: clip(page, 120),
    uid: clip(uid || "", 128)
  };
}

/** Saf: aynı hatanın tekrar yazılmasını önleyen anahtar. */
export function errorKey(e) {
  return `${e.message}|${e.source}|${e.line}`;
}

function readLocal() {
  try {
    const list = JSON.parse(localStorage.getItem(LOCAL_AUDIT_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch (e) {
    return [];
  }
}

function saveLocal(entry) {
  try {
    const list = readLocal();
    list.push(entry);
    localStorage.setItem(LOCAL_AUDIT_KEY, JSON.stringify(list.slice(-LOCAL_MAX)));
  } catch (e) {
    // localStorage dolu/erişilemez: sessizce vazgeç
  }
}

function writeCloud(collection, entry, onFail) {
  if (!(state.cloudEnabled && state.docRef) || state._accountDeleting) return false;
  try {
    state.docRef.collection(collection).doc(entry.id).set(entry).catch((e) => {
      state.auditWriteError = (e && e.code) || "error";
      if (onFail) onFail(entry);
    });
    return true;
  } catch (e) {
    return false;
  }
}

function currentRole() {
  const s = state.currentStaff;
  return s ? s.role : "owner";
}

function currentBranch() {
  const b = state.branchInfo || state.currentBranch;
  return b && (b.name || b.branchName) ? b.name || b.branchName : "";
}

/** Bir işlemi kalıcı denetim koleksiyonuna yazar. Asla hata fırlatmaz. */
export function persistAudit(action, details, actor) {
  try {
    const entry = buildAuditEntry({
      action,
      details,
      actor,
      uid: state.currentUser && state.currentUser.uid,
      role: currentRole(),
      branch: currentBranch(),
      device: typeof navigator !== "undefined" ? navigator.platform || "" : ""
    });
    if (!writeCloud(AUDIT_COLLECTION, entry, saveLocal)) saveLocal(entry);
    return entry;
  } catch (e) {
    return null;
  }
}

/** Çevrimdışıyken/başarısızken yerelde kalan kayıtları buluta tekrar gönderir. */
export function flushPendingAudit() {
  if (!(state.cloudEnabled && state.docRef)) return 0;
  const list = readLocal();
  if (!list.length) return 0;
  try {
    localStorage.removeItem(LOCAL_AUDIT_KEY);
  } catch (e) {
    return 0;
  }
  list.forEach((entry) => writeCloud(AUDIT_COLLECTION, entry, saveLocal));
  return list.length;
}

const seenErrors = new Set();
let errorCount = 0;

function reportError(info) {
  if (errorCount >= MAX_ERRORS_PER_SESSION) return;
  const entry = buildErrorEntry({
    ...info,
    page: typeof location !== "undefined" ? location.pathname : "",
    uid: state.currentUser && state.currentUser.uid
  });
  const key = errorKey(entry);
  if (seenErrors.has(key)) return;
  seenErrors.add(key);
  errorCount += 1;
  writeCloud(ERROR_COLLECTION, entry, null);
}

/** Yakalanmamış hataları ve reddedilmiş promise'leri kaydeder (bir kez çağır). */
export function initErrorReporting() {
  if (typeof window === "undefined") return;
  window.addEventListener("error", (ev) => {
    reportError({
      message: ev.message,
      source: ev.filename,
      line: ev.lineno,
      col: ev.colno,
      stack: ev.error && ev.error.stack
    });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason;
    reportError({ message: (r && r.message) || String(r), source: "promise", stack: r && r.stack });
  });
}
