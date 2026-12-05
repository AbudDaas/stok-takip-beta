/**
 * Çalışan giriş hesapları (gerçek yetki ayrımı, 1. aşama).
 *
 * Her çalışan kendi Firebase hesabıyla (e-posta + şifre) girer. Yetkisi `staffAccess/{uid}` belgesinde
 * tutulur ve Firestore güvenlik kuralları bu belgeye bakarak çalışanın yazabileceği alanları SUNUCUDA
 * sınırlar (bkz. firestore.rules): kasiyer; personel listesini, sahip PIN'ini, ayarları, gideri,
 * tedarikçiyi değiştiremez, işletmeyi kapatamaz.
 *
 * Hesap, işletme sahibinin oturumunu bozmamak için ikinci bir Firebase uygulaması (staffCreator)
 * üzerinden oluşturulur. Auth kullanıcısını silmek/şifresini sıfırlamak yönetici (Admin) yetkisi
 * gerektirir (Worker); bu yüzden "kapatma", staffAccess belgesine `disabled:true` yazarak yapılır:
 * kapatılan hesap giriş yapsa bile hiçbir veriye erişemez. Şifre unutulursa hesap kapatılıp yenisi açılır.
 *
 * KALAN SINIR (2. aşamada çözülecek): çalışan, işletme belgesini OKUYABİLİR (maliyet, kâr, PIN özetleri
 * dahil). Okumayı ayırmak için hassas veriler ayrı belgelere bölünmelidir.
 */

import { state } from './00-state.js';
import { showPrompt, showToast } from './02-utils.js';

const EMAIL_DOMAIN = "calisan.bakkal.app";
const PW_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function slug(name) {
  const map = { ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" };
  const s = String(name || "")
    .toLowerCase()
    .replace(/[çğıöşü]/g, (c) => map[c])
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 16);
  return s || "calisan";
}

/** Saf: örnek giriş e-postası (sahip düzenleyebilir). rand: 4 hanelik rastgele ek. */
export function suggestStaffEmail(name, rand = Math.random().toString(36).slice(2, 6)) {
  return `${slug(name)}.${rand}@${EMAIL_DOMAIN}`;
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(email || "").trim());
}

/** Saf: şifre uygunluğu (en az 8 karakter, harf ve rakam). */
export function isStrongEnough(pw) {
  const s = String(pw || "");
  return s.length >= 8 && /[A-Za-z]/.test(s) && /[0-9]/.test(s);
}

/** Rastgele şifre (karıştırılan karakterler yok). */
export function generatePassword(len = 10, rng = (n) => crypto.getRandomValues(new Uint32Array(n))) {
  const r = rng(len);
  let out = "";
  for (let i = 0; i < len; i++) out += PW_ALPHABET[r[i] % PW_ALPHABET.length];
  // en az bir rakam ve bir harf olsun
  if (!/[0-9]/.test(out)) out = out.slice(0, -1) + "7";
  if (!/[A-Za-z]/.test(out)) out = "k" + out.slice(1);
  return out;
}

/** Saf: staffAccess belgesi (kurallardaki izinli alanlarla birebir). */
export function buildAccessDoc({ businessId, staff, now = new Date().toISOString() }) {
  const doc = {
    businessId,
    staffId: staff.id,
    name: staff.name,
    role: staff.role === "manager" ? "manager" : "cashier",
    disabled: false,
    createdAt: now
  };
  if (staff.perms && Object.keys(staff.perms).length) doc.perms = { ...staff.perms };
  return doc;
}

/** Saf: bu çalışanın girişi var mı. */
export function hasLogin(staff) {
  return Boolean(staff && staff.authUid);
}

function secondaryAuth() {
  const existing = firebase.apps.find((a) => a.name === "staffCreator");
  const app = existing || firebase.initializeApp(firebase.app().options, "staffCreator");
  return app.auth();
}

/**
 * Çalışana giriş hesabı açar. businessUid: çalışanın bağlı olduğu işletme belgesinin kimliği
 * (kendi hesabın ya da patron olarak bir şubenin uid'si).
 * Dönüş: { ok:true, uid } | { ok:false, error }  (error: email|weak|exists|fail)
 */
export async function createStaffLogin({ businessUid, staff, email, password }) {
  if (!isValidEmail(email)) return { ok: false, error: "email" };
  if (!isStrongEnough(password)) return { ok: false, error: "weak" };
  const auth2 = secondaryAuth();
  let uid;
  try {
    const cred = await auth2.createUserWithEmailAndPassword(String(email).trim(), password);
    uid = cred.user.uid;
  } catch (e) {
    console.error("Çalışan hesabı açılamadı", e);
    return { ok: false, error: e && e.code === "auth/email-already-in-use" ? "exists" : "fail" };
  } finally {
    try {
      await auth2.signOut();
    } catch (e) {}
  }
  try {
    await state.db.collection("staffAccess").doc(uid).set(buildAccessDoc({ businessId: businessUid, staff }));
    await linkStaff(businessUid, staff.id, { authUid: uid, authEmail: String(email).trim() });
    return { ok: true, uid };
  } catch (e) {
    console.error("Çalışan erişim kaydı yazılamadı", e);
    return { ok: false, error: "fail" };
  }
}

/** Şube/işletme belgesindeki çalışan kaydına authUid/authEmail yazar (işlemle). */
async function linkStaff(businessUid, staffId, fields) {
  const ref = state.db.collection("isletmeler").doc(businessUid);
  await state.db.runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const d = doc.exists ? doc.data() : null;
    if (!d) throw new Error("no_business");
    const list = (d.staffMembers || []).map((s) => (s.id === staffId ? { ...s, ...fields } : s));
    tx.update(ref, { staffMembers: list, _rev: (Number(d._rev) || 0) + 1 });
  });
}

/** Girişi kapatır (staffAccess.disabled=true). Çalışan kaydını silmeden önce çağır. */
export async function disableStaffLogin(staff) {
  if (!hasLogin(staff)) return { ok: true };
  try {
    await state.db.collection("staffAccess").doc(staff.authUid).update({ disabled: true });
    return { ok: true };
  } catch (e) {
    console.error("Çalışan girişi kapatılamadı", e);
    return { ok: false, error: "fail" };
  }
}

/** Rol/yetki değişince staffAccess'i eşitler (kurallar bu belgeye bakar). */
export async function syncAccess(businessUid, staff) {
  if (!hasLogin(staff)) return { ok: true };
  try {
    const doc = buildAccessDoc({ businessId: businessUid, staff });
    await state.db.collection("staffAccess").doc(staff.authUid).set(doc);
    return { ok: true };
  } catch (e) {
    console.error("Çalışan yetkisi eşitlenemedi", e);
    return { ok: false, error: "fail" };
  }
}

/** Giriş sırasında: bu kullanıcı bir çalışan mı? Dönüş: erişim belgesi | null | "error" */
export async function lookupStaffAccess(uid) {
  try {
    const snap = await state.db.collection("staffAccess").doc(uid).get();
    return snap.exists ? snap.data() : null;
  } catch (e) {
    console.warn("staffAccess okunamadı", e && e.code);
    return "error";
  }
}


const FLOW_ERR = { email: "staffLoginErrEmail", weak: "staffLoginErrWeak", exists: "staffLoginErrExists", fail: "staffLoginErrFail" };

/**
 * Arayüz akışı: e-posta sor → hesabı aç → e-posta ve şifreyi göster (kopyalanabilir).
 * Dönüş: { ok } (iptal: { ok:false, cancelled:true })
 */
export async function createLoginFlow(businessUid, staff) {
  const email = await showPrompt(state.t("staffLoginEmailPrompt"), suggestStaffEmail(staff.name));
  if (!email) return { ok: false, cancelled: true };
  const password = generatePassword();
  const r = await createStaffLogin({ businessUid, staff, email, password });
  if (!r.ok) {
    showToast(state.t(FLOW_ERR[r.error] || "staffLoginErrFail"), "error");
    return r;
  }
  await showPrompt(state.t("staffLoginCreated"), `${String(email).trim()}  |  ${password}`);
  return r;
}
