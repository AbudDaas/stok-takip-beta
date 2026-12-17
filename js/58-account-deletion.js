/**
 * Hesap silme (KVKK silme hakkı + Google Play / App Store zorunluluğu).
 *
 * Yalnız BAĞIMSIZ işletmenin sahibi kendi hesabını silebilir. Şube/patron hesapları
 * ve çalışanlar silemez (zincir verisi başkalarını etkiler; destek/yönetici yapar).
 *
 * Sıra (hepsi bu cihazdan, sahibin kendi yetkisiyle):
 *  1. Şifre yeniden doğrulanır (Firebase'in "yakın zamanda giriş" şartı).
 *  2. İşletme belgesine accountDeleting=true yazılır → kurallar silmeye izin verir.
 *  3. Uygulama yazmayı bırakır (kayıt/arşiv/denetim yazmaları durur).
 *  4. Alt koleksiyonlar, çalışan erişim kayıtları, damga kartı/istekleri,
 *     katalog müşteri kayıtları silinir.
 *  5. İşletme belgesi ve Firebase hesabı silinir; yerel veriler temizlenir.
 * Not: ürün fotoğrafları Cloudflare R2'de durur; istemciden silinemez (destekle silinir).
 * Çalışanların Firebase giriş hesapları (varsa) erişim kaydı silindiği için işe yaramaz hale gelir.
 */

import { state } from './00-state.js';
import { showToast } from './02-utils.js';

export const SUBCOLLECTIONS = ["satislar", "stokHareketleri", "denetim", "hatalar", "backups", "gizli"];
const PHRASES = { tr: "SİL", en: "DELETE", ar: "حذف" };

/** Saf: bu oturum hesabı silebilir mi? Sebep döner (null = evet). */
export function deletionBlockedReason({ accountType, isStaff, hasChainOwner, viewingBranch, cloudEnabled }) {
  if (!cloudEnabled) return "cloud";
  if (isStaff) return "staff";
  if (viewingBranch) return "branch";
  if (hasChainOwner || (accountType && accountType !== "standalone")) return "chain";
  return null;
}

/** Saf: onay kelimesi (dile göre). */
export function deletionPhrase(lang) {
  return PHRASES[lang] || PHRASES.tr;
}

/** Saf: yazılan kelime doğru mu (büyük/küçük harf ve baştaki/sondaki boşluk yok sayılır). */
export function phraseMatches(typed, lang) {
  const norm = (t) => String(t || "").trim().toLocaleUpperCase("tr");
  return norm(typed) === norm(deletionPhrase(lang));
}

/** Saf: listeyi n'lik parçalara böler (Firestore batch sınırı için). */
export function chunk(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

const TEXT = {
  tr: { cloud: "Hesap silme yalnız bulut hesabında kullanılabilir.", staff: "Hesabı yalnız işletme sahibi silebilir.", branch: "Şube görünümündeyken hesap silinemez.", chain: "Zincir/şube hesapları destek üzerinden silinir.", pass: "Şifreyi gir.", phrase: "Onay kelimesini doğru yaz.", wrong: "Şifre yanlış.", fail: "Silme tamamlanamadı. İnterneti kontrol edip tekrar dene.", done: "Hesabın ve verilerin silindi." },
  en: { cloud: "Account deletion is only available for cloud accounts.", staff: "Only the business owner can delete the account.", branch: "You cannot delete the account while viewing a branch.", chain: "Chain/branch accounts are deleted through support.", pass: "Enter your password.", phrase: "Type the confirmation word correctly.", wrong: "Wrong password.", fail: "Deletion could not be completed. Check your connection and try again.", done: "Your account and data were deleted." },
  ar: { cloud: "حذف الحساب متاح للحسابات السحابية فقط.", staff: "يمكن لصاحب النشاط فقط حذف الحساب.", branch: "لا يمكن حذف الحساب أثناء عرض فرع.", chain: "تُحذف حسابات السلسلة/الفروع عبر الدعم.", pass: "أدخل كلمة المرور.", phrase: "اكتب كلمة التأكيد بشكل صحيح.", wrong: "كلمة المرور غير صحيحة.", fail: "تعذّر إكمال الحذف. تحقق من الاتصال وحاول مجدداً.", done: "تم حذف حسابك وبياناتك." }
};

function lang() {
  return document.documentElement.lang || "tr";
}

function tx(key) {
  return (TEXT[lang()] || TEXT.tr)[key];
}

async function deleteCollection(colRef) {
  for (;;) {
    const snap = await colRef.limit(300).get();
    if (snap.empty) return;
    const batch = state.db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

async function deleteQuery(query) {
  for (;;) {
    const snap = await query.limit(300).get();
    if (snap.empty) return;
    const batch = state.db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

export function openDeleteAccountModal() {
  const reason = deletionBlockedReason({
    accountType: state.accountType,
    isStaff: !!state.staffAccess || !!(state.currentStaff && state.currentStaff.role && state.currentStaff.role !== "owner"),
    hasChainOwner: !!state.chainOwnerUid,
    viewingBranch: !!state.viewingBranchUid,
    cloudEnabled: !!(state.cloudEnabled && state.docRef)
  });
  if (reason) {
    showToast(tx(reason), "error");
    return;
  }
  document.getElementById("deleteAccountPassword").value = "";
  document.getElementById("deleteAccountPhrase").value = "";
  document.getElementById("deleteAccountPhraseHint").textContent = deletionPhrase(lang());
  document.getElementById("deleteAccountError").style.display = "none";
  document.getElementById("deleteAccountModal").style.display = "flex";
}

export function closeDeleteAccountModal() {
  document.getElementById("deleteAccountModal").style.display = "none";
}

function showError(msg) {
  const el = document.getElementById("deleteAccountError");
  el.textContent = msg;
  el.style.display = "block";
}

export async function confirmDeleteAccount() {
  const password = document.getElementById("deleteAccountPassword").value;
  const phrase = document.getElementById("deleteAccountPhrase").value;
  if (!password) return showError(tx("pass"));
  if (!phraseMatches(phrase, lang())) return showError(tx("phrase"));
  const user = state.auth && state.auth.currentUser;
  if (!user || !user.email) return showError(tx("fail"));
  const btn = document.getElementById("confirmDeleteAccountBtn");
  btn.disabled = true;
  try {
    // 1) yeniden doğrulama
    try {
      const cred = firebase.auth.EmailAuthProvider.credential(user.email, password);
      await user.reauthenticateWithCredential(cred);
    } catch (e) {
      return showError(tx("wrong"));
    }
    const uid = user.uid;
    const docRef = state.docRef;
    // 2) silme izni işareti + 3) yazmaları durdur
    await docRef.update({ accountDeleting: true });
    state._accountDeleting = true;
    if (state.firestoreUnsubscribe) state.firestoreUnsubscribe();
    // 4) bağlı veriler
    const cardIds = (state.customers || []).map((c) => c.cardId).filter(Boolean);
    for (const part of chunk(cardIds, 300)) {
      const batch = state.db.batch();
      part.forEach((id) => batch.delete(state.db.collection("loyaltyCards").doc(id)));
      await batch.commit().catch(() => {});
    }
    for (const col of ["staffAccess", "loyaltyClaims", "customerAccounts"]) {
      await deleteQuery(state.db.collection(col).where("businessId", "==", uid));
    }
    for (const name of SUBCOLLECTIONS) await deleteCollection(docRef.collection(name));
    // 5) belge ve hesap
    await docRef.delete();
    try {
      localStorage.clear();
    } catch (e) {
      // sessiz
    }
    await user.delete().catch(() => state.auth.signOut());
    showToast(tx("done"), "success");
    setTimeout(() => location.reload(), 1200);
  } catch (e) {
    console.error("Hesap silme hatası", e);
    state._accountDeleting = false;
    showError(tx("fail"));
  } finally {
    btn.disabled = false;
  }
}
