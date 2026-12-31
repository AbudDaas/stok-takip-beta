import { state } from './00-state.js';
import { mkProduct, showToast } from './02-utils.js';
import { applyAccountTypeUI, checkStaffSelection } from './03-staff-roles.js';
import { productAlreadyExists } from './05-products.js';
import { loadAdminBusinessList, loadAdminFeedback } from './14-admin-panel.js';
import { maybeCreateDailyBackup, reapplySimpleModeIfSet } from './18-settings-backup.js';
import { lookupStaffAccess } from './49-staff-accounts.js';
import { checkOnboarding } from './19-onboarding.js';
import { renderAll } from './20-navigation.js';
import { checkDataSize, validateBackup } from './43-data-guard.js';
import { captureBase, mergeSales, mergeProducts, hasConflict, savePending, loadPending, clearPending } from './56-sale-sync.js';

export function locale() {
    const lang = window.i18n.getLang();
    if (lang === "en") return "en-US";
    // ar-SA, tarayıcıda Hicri takvim ve Arap-Hint rakamları kullanır; Suriye için Miladi takvim + 0-9 rakamları.
    if (lang === "ar") return "ar-SY-u-nu-latn";
    return "tr-TR";
  }

export function initFirebaseIfConfigured() {
    try {
      if (typeof firebaseConfig === "undefined") return false;
      if (!firebaseConfig.apiKey || firebaseConfig.apiKey.indexOf("BURAYA") === 0) return false;
      firebase.initializeApp(firebaseConfig);
      // App Check (isteğe bağlı): js/firebase-config.js içinde `appCheckSiteKey` varsa
      // botlardan ve uygulama dışı isteklerden korur. Anahtar yoksa hiçbir şey değişmez.
      try {
        if (firebaseConfig.appCheckSiteKey && typeof firebase.appCheck === "function") {
          firebase.appCheck().activate(firebaseConfig.appCheckSiteKey, true);
        }
      } catch (e) {
        console.warn("App Check başlatılamadı", e && e.code);
      }
      state.db = firebase.firestore();
      state.auth = firebase.auth();
      state.storage = firebase.storage();
      state.cloudEnabled = true;

      // Çevrimdışı (offline) destek: Firestore'un kendi yerleşik önbelleğini
      // etkinleştiriyoruz. Bu sayede internet kesildiğinde bile:
      //  - Daha önce yüklenmiş veriler (ürünler, satışlar) okunabilir kalır
      //  - Yapılan değişiklikler (yeni satış, stok güncellemesi) yerel
      //    olarak kaydedilir ve internet geri gelince OTOMATİK olarak
      //    sunucuya gönderilir — elle bir şey yapmaya gerek yok.
      // "synchronizeTabs: true" ile aynı cihazda birden fazla sekme/pencere
      // açık olsa bile önbellek tutarlı kalır.
      state.db.enablePersistence({ synchronizeTabs: true }).catch((err) => {
        if (err.code === "failed-precondition") {
          console.warn("Çevrimdışı önbellek: aynı tarayıcıda başka bir sekme zaten açık, bu sekmede pasif kalacak.");
        } else if (err.code === "unimplemented") {
          console.warn("Bu tarayıcı çevrimdışı önbelleği desteklemiyor.");
        }
      });

      return true;
    } catch (e) {
      console.error("Firebase başlatma hatası", e);
      return false;
    }
  }

export function showApp(show) {
    document.getElementById("app").style.display = show ? "block" : "none";
    document.querySelector(".bottom-nav").style.display = show ? "flex" : "none";
  }

const FLASH_KEY = "bakkal_flash";

/** Sayfa yenilendikten sonra bir kez gösterilecek mesaj (örn. "hesap kapatıldı"). */
export function setFlashMessage(key) {
  try {
    sessionStorage.setItem(FLASH_KEY, key);
  } catch (e) {}
}

/**
 * Hesap değişti ya da çıkış yapıldı: önceki hesabın bellekteki TÜM verisini (ürün, satış, ayarlar, personel,
 * şubeler, patron paneli, ekrandaki listeler) kalıntısız temizlemenin tek güvenilir yolu sayfayı yeniden yüklemektir.
 * Alan alan sıfırlamak yeni eklenen her alanda unutulur ve bir önceki hesabın verisi yeni hesapta görünür.
 */
function resetForAccountChange() {
  try {
    sessionStorage.removeItem("bakkal_current_staff_id");
  } catch (e) {}
  document.body.classList.remove("owner-mode", "owner-menu-open", "staff-session");
  showApp(false);
  const shell = document.getElementById("ownerShell");
  if (shell) shell.style.display = "none";
  window.location.reload();
}

export function handleAuthChange(user) {
    if (state.firestoreUnsubscribe) {
      state.firestoreUnsubscribe();
      state.firestoreUnsubscribe = null;
    }
    const previous = state.currentUser;
    if (previous && (!user || previous.uid !== user.uid)) {
      state.currentUser = null;
      resetForAccountChange();
      return;
    }
    if (user) {
      state.currentUser = user;
      document.getElementById("authScreen").style.display = "none";
      document.getElementById("logoutBtn").style.display = "flex";
      showApp(true);
      setSyncStatus("connecting");
      state.staffAccess = null;
      document.body.classList.remove("staff-session");
      // Bu kullanıcı bir ÇALIŞAN mı? (staffAccess belgesi) Çalışansa işletmenin belgesine kendi hesabıyla bağlanır.
      resolveSession(user).then((access) => {
        if (state.currentUser !== user) return; // bu arada çıkış yapıldı
        if (access === "disabled") {
          setFlashMessage("staffLoginDisabledMsg");
          state.auth.signOut();
          return;
        }
        if (access) {
          state.staffAccess = access;
          document.body.classList.add("staff-session");
          state.docRef = state.db.collection("isletmeler").doc(access.businessId);
        } else {
          state.docRef = state.db.collection("isletmeler").doc(user.uid);
        }
        attachFirestoreListener();
      });
      const importBtn = document.getElementById("importBackupBtn");
      if (importBtn) importBtn.style.display = hasImportableLocalBackup() ? "flex" : "none";

      const adminNavBtn = document.getElementById("adminNavBtn");
      if (adminNavBtn) {
        adminNavBtn.style.display = user.uid === state.ADMIN_UID ? "flex" : "none";
        if (user.uid === state.ADMIN_UID) {
          loadAdminBusinessList();
          loadAdminFeedback();
        }
      }
    } else {
      state.currentUser = null;
      state.staffAccess = null;
      document.body.classList.remove("staff-session");
      try {
        sessionStorage.removeItem("bakkal_current_staff_id");
      } catch (e) {}
      document.body.classList.remove("owner-mode", "owner-menu-open");
      const ownerShell = document.getElementById("ownerShell");
      if (ownerShell) ownerShell.style.display = "none";
      state.docRef = null;
      state.products = [];
      state.sales = [];
      state.dataReady = false;
      state.customers = [];
      state.payments = [];
      state.cart = [];
      document.getElementById("authScreen").style.display = "flex";
      document.getElementById("logoutBtn").style.display = "none";
      showApp(false);
      setSyncStatus("local");
      try {
        const flash = sessionStorage.getItem(FLASH_KEY);
        if (flash) {
          sessionStorage.removeItem(FLASH_KEY);
          showToast(state.t(flash), "error");
        }
      } catch (e) {}
      const adminNavBtn = document.getElementById("adminNavBtn");
      if (adminNavBtn) adminNavBtn.style.display = "none";
    }
  }

/**
 * Oturum türünü belirler: çalışan erişim belgesi | "disabled" | null (işletme sahibi).
 * Ağ hatasında birkaç kez dener; yine olmazsa sahip gibi devam eder (kayıt kuralları yine korur).
 */
async function resolveSession(user) {
  for (let i = 0; i < 3; i++) {
    const access = await lookupStaffAccess(user.uid);
    if (access !== "error") {
      if (access && access.disabled === true) return "disabled";
      return access;
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

// Tanılama: konsolda localStorage.setItem("bakkal_debug_snapshots","1") yazıp sayfayı yenilersen,
// her Firestore bildiriminde HANGİ alanın değiştiği ve kimin yazdığı konsola yazılır.
let _lastFieldSig = {};
let _snapshotCount = 0;
function logSnapshotDiff(snap, data) {
  try {
    if (localStorage.getItem("bakkal_debug_snapshots") !== "1") return;
    const changed = [];
    Object.keys(data).forEach((k) => {
      const sig = JSON.stringify(data[k]);
      if (_lastFieldSig[k] !== sig) changed.push(k);
      _lastFieldSig[k] = sig;
    });
    _snapshotCount++;
    console.log(`[snapshot #${_snapshotCount}]`, new Date().toLocaleTimeString(), {
      degisenAlanlar: changed,
      rev: data._rev,
      kendiYazimimiz: snap.metadata.hasPendingWrites,
      onbellek: snap.metadata.fromCache
    });
  } catch (e) {}
}

let _disabledHandled = false;

/**
 * Silinmiş/kapatılmış şube hesabı: oturumu kapatır, bu cihazdaki yerel kopyayı siler.
 * Patron şubeyi silerken hesaba accountDisabled işareti koyar; işaret görülünce hesap açılmaz.
 */
function handleDisabledAccount() {
  if (_disabledHandled) return;
  _disabledHandled = true;
  try {
    if (state.firestoreUnsubscribe) state.firestoreUnsubscribe();
    localStorage.removeItem(state.STORAGE_KEY);
    sessionStorage.removeItem("bakkal_current_staff_id");
  } catch (e) {}
  state.products = [];
  state.sales = [];
  state.dataReady = false;
  state.customers = [];
  state.payments = [];
  setFlashMessage("accountDisabledMsg");
  state.auth.signOut().finally(() => {
    setTimeout(() => {
      _disabledHandled = false;
    }, 3000);
  });
}

export function attachFirestoreListener() {
    state.firestoreUnsubscribe = state.docRef.onSnapshot(
      (snap) => {
        if (state.suppressNextSnapshot) {
          state.suppressNextSnapshot = false;
          return;
        }
        // Çevrimdışıyken yapılan, henüz gönderilmemiş değişiklikler varsa sunucu
        // görüntüsü onları ezmesin; bağlanınca birleştirilerek gönderilir (flushOffline).
        if (state._offlineDirty) return;
        // Eski hesap ama işletme kaydı yok (sunucuda silinmiş): yeni boş işletme AÇMA, oturumu kapat.
        // Yeni kayıt olanlar (1 saatten genç hesap) ve çevrimdışı önbellek okumaları muaftır.
        if (!snap.exists && !snap.metadata.fromCache && !state.viewingBranchUid && state.currentUser && state.currentUser.uid !== state.ADMIN_UID) {
          const created = new Date((state.currentUser.metadata && state.currentUser.metadata.creationTime) || Date.now()).getTime();
          if (Date.now() - created > 3600000) {
            handleDisabledAccount();
            return;
          }
        }
        // Çalışan oturumu: işletme belgesi yoksa/kapatılmışsa ASLA yeni işletme açma.
        if (state.staffAccess && !snap.exists && !snap.metadata.fromCache) {
          handleDisabledAccount();
          return;
        }
        // Kapatılmış (silinmiş) şube hesabı: hiçbir veri yüklenmeden oturum kapatılır.
        if (snap.exists && snap.data().accountDisabled === true && !state.viewingBranchUid) {
          handleDisabledAccount();
          return;
        }
        if (snap.exists && snap.data().products) {
          const data = snap.data();
          logSnapshotDiff(snap, data);
          state.products = data.products;
          state.sales = data.sales || [];
          state.dataReady = true;
          state._base = captureBase(state.sales, state.products, data._rev);
          state.customers = data.customers || [];
          state.payments = data.payments || [];
          state.breadLog = data.breadLog || [];
          state.dailyResetConfig = data.dailyResetConfig || [];
          state.breadWhatsAppNumber = data.breadWhatsAppNumber || "";
          state.priceChangeLog = data.priceChangeLog || [];
          state.fiscalEnabled = data.fiscalEnabled || false;
          state.fiscalProvider = data.fiscalProvider || "foriba";
          // API anahtarı artık ana belgede değil `gizli/fiscal` alt belgesinde (bkz. 04-fiscal.js).
          // Eski belgede hâlâ varsa geçiş için okunur ve taşınır.
          {
            const fRef = state.originalDocRef || state.docRef;
            const keep = fRef && state._fiscalKeyFor === fRef.path ? state.fiscalApiKey : "";
            state.fiscalApiKey = data.fiscalApiKey || keep || "";
            state.fiscalKeyLegacy = !!data.fiscalApiKey;
          }
          state.fiscalEndpoint = data.fiscalEndpoint || "";
          state.fiscalVkn = data.fiscalVkn || "";
          state.suppliers = data.suppliers || [];
          state.supplierTransactions = data.supplierTransactions || [];
          state.returns = data.returns || [];
          state.expenses = data.expenses || [];
          state.publicCatalogEnabled = data.publicCatalogEnabled || false;
          state.publicCatalogPhone = data.publicCatalogPhone || "";
          state.businessName = data.businessName || "";
          state.loyaltyEnabled = data.loyaltyEnabled || false;
          state.currency = data.currency || "TRY";
          state.exchangeRates = data.exchangeRates || [];
          state.loyaltyEarnRate = data.loyaltyEarnRate || 10;
          state.loyaltyRedeemRate = data.loyaltyRedeemRate || 10;
          state.loyaltyMode = data.loyaltyMode || (data.loyaltyEnabled ? "points" : "stamps");
          state.loyaltyStampGoal = data.loyaltyStampGoal || 5;
          state.loyaltyReward = data.loyaltyReward || "";
          state.loyaltyRewardValue = Number(data.loyaltyRewardValue) || 0;
          state.loyaltyStampMin = Number(data.loyaltyStampMin) || 0;
          state.loyaltyApproveNew = data.loyaltyApproveNew !== false;
          state.giftCards = data.giftCards || [];
          state.scaleBarcodeEnabled = data.scaleBarcodeEnabled || false;
          state.scaleBarcodePrefix = data.scaleBarcodePrefix || "20";
          state.scaleBarcodeCodeLength = data.scaleBarcodeCodeLength || 5;
          state.scaleBarcodeWeightLength = data.scaleBarcodeWeightLength || 5;
          state.businessLat = data.businessLat || null;
          state.businessLng = data.businessLng || null;
          state.perKmDeliveryFee = data.perKmDeliveryFee || 0;
          state.bulkPriceEnabled = data.bulkPriceEnabled || false;
          state.receiptSettings = data.receiptSettings || { enabled: false, connection: "system", paper: 58, lang: "auto", baud: 9600, shopName: "", headerExtra: "", footer: "", autoPrint: false };
          state.chainShowFinance = data.chainShowFinance || false;
          state.branchMeta = data.branchMeta || {};
          state.transfers = data.transfers || [];
          state.creditControl = data.creditControl || { enabled: false, limit: 0, dueDays: 0, mode: "block" };
          state.lastBulkPrice = data.lastBulkPrice || null;
          state.businessLogo = data.businessLogo || "";
          state.brandColor = data.brandColor || "#A9553A";
          state.incomingOrders = data.incomingOrders || [];
          state.blockedPhones = data.blockedPhones || [];
          state.blockedIPs = data.blockedIPs || [];
          state.zReports = data.zReports || [];
          state.cashSessions = data.cashSessions || [];
          state.wasteLog = data.wasteLog || [];
          state.shiftPlan = data.shiftPlan || { templates: [], assignments: [] };
          state.shiftLog = data.shiftLog || [];
          state.staffRoles = data.staffRoles || [];
          state.orderTemplates = data.orderTemplates || [];
          state.purchaseOrders = data.purchaseOrders || [];
          state.trendCategory = data.trendCategory || "auto";
          state.trendFilters = data.trendFilters || {};
          state.trendCandidates = data.trendCandidates || [];
          state.trendLastScan = data.trendLastScan || {};
          state.businessCategory = data.businessCategory || "";

          // ---- Çakışma tespiti ----
          // Bu koda ulaşan her anlık görüntü, KENDİ yazdığımız bir kayıt
          // DEĞİLDİR (kendi yazdığımız kayıtlar suppressNextSnapshot ile
          // yukarıda filtreleniyor). Yani buraya ulaşan, ya ilk yükleme ya da
          // BAŞKA bir cihazdan gelen bir değişikliktir. Daha önce zaten veri
          // yüklemişsek ve gelen "_rev" sayacı bizim bildiğimizden farklıysa,
          // bu, başka bir cihazın araya girip veri değiştirdiği anlamına gelir.
          const incomingRev = data._rev || 0;
          if (state._hasLoadedOnce && incomingRev !== state._rev) {
            showToast(state.t("dataChangedElsewhereWarning"), "info");
          }
          state._rev = incomingRev;
          state._hasLoadedOnce = true;
          state.accountType = data.accountType || "standalone";
          state.auditLog = data.auditLog || [];
          state.staffMembers = data.staffMembers || [];
          state.plan = data.plan || "";
          state.ownerPin = data.ownerPin || "";
          state.masterCatalog = data.masterCatalog || [];
          // Uygulama çevrimdışıyken kapanmış olabilir: bekleyen değişiklikleri geri yükle
          setTimeout(restorePendingOffline, 0);
        } else if (snap.metadata.fromCache) {
          // KRİTİK GÜVENLİK KONTROLÜ: Bu anlık görüntü henüz sunucudan değil,
          // cihazın YEREL ÖNBELLEĞİNDEN geliyor (örn. telefon ilk kez açıldığında,
          // internet henüz tam bağlanmadan). Belge "yok" gibi görünse bile bu
          // GERÇEK olmayabilir — sunucudan gelecek asıl veriyi bekle, ASLA bu
          // durumda örnek veriyle üzerine yazma (gerçek veriyi silme riski var).
          console.warn("Önbellekten boş/eksik anlık görüntü geldi, sunucu onayı bekleniyor — üzerine yazılmadı.");
          return;
        } else {
          const initial = { products: seedData(), sales: [], customers: [], payments: [] };
          state.docRef.set(initial);
          state.products = initial.products;
          state.sales = initial.sales;
          state.customers = initial.customers;
          state.payments = initial.payments;
          state.breadLog = [];
          state.dailyResetConfig = [];
          state.breadWhatsAppNumber = "";
          state.priceChangeLog = [];
        }
        if (state.staffAccess) {
          // Çalışan oturumu: kimlik, giriş hesabına bağlı çalışan kaydıdır (PIN ekranı yok).
          const me = state.staffMembers.find((s) => s.id === state.staffAccess.staffId && s.authUid === state.currentUser.uid);
          if (!me) {
            handleDisabledAccount();
            return;
          }
          state.currentStaff = me;
        }
        applyAccountTypeUI();
        checkStaffSelection();
        reapplySimpleModeIfSet();
        checkOnboarding();
        maybeCreateDailyBackup();
        setSyncStatus("connected");
        renderAll();
      },
      (err) => {
        console.error("Firestore hata", err);
        if (err && err.code === "permission-denied" && !state.viewingBranchUid) {
          handleDisabledAccount();
          return;
        }
        setSyncStatus("error");
      }
    );
  }

export function setSyncStatus(status) {
    const icon = document.getElementById("syncIcon");
    const text = document.getElementById("syncText");
    if (!icon || !text) return;
    if (status === "connected") {
      icon.className = "fa-solid fa-circle-check";
      text.textContent = state.t("syncConnected");
    } else if (status === "connecting") {
      icon.className = "fa-solid fa-arrows-rotate";
      text.textContent = state.t("syncConnecting");
    } else if (status === "offline") {
      icon.className = "fa-solid fa-plane";
      text.textContent = state.t("syncOffline");
    } else if (status === "error") {
      icon.className = "fa-solid fa-triangle-exclamation";
      text.textContent = state.t("syncError");
    } else {
      icon.className = "fa-solid fa-cloud";
      text.textContent = state.t("syncLocal");
    }
  }

/**
 * Tarayıcının kendi çevrimiçi/çevrimdışı olaylarını dinleyerek senkronizasyon
 * göstergesini günceller. Firestore'un kendi önbelleği zaten arka planda
 * çalışmaya devam ediyor — bu sadece kullanıcıya "şu an internetin yok ama
 * merak etme, değişiklikler kaydediliyor" demenin bir yolu.
 */
export function setupOfflineDetection() {
    window.addEventListener("offline", () => {
      if (state.cloudEnabled) setSyncStatus("offline");
    });
    window.addEventListener("online", () => {
      if (state.cloudEnabled) setSyncStatus("connecting");
    });
    if (!navigator.onLine && state.cloudEnabled) {
      setSyncStatus("offline");
    }
  }

export function showAuthError(message) {
    const el = document.getElementById("authError");
    el.textContent = message;
    el.style.display = "block";
  }

export function mapAuthError(code) {
    const messages = {
      "auth/invalid-email": state.t("authErrInvalidEmail"),
      "auth/user-not-found": state.t("authErrUserNotFound"),
      "auth/wrong-password": state.t("authErrWrongPassword"),
      "auth/invalid-credential": state.t("authErrInvalidCredential"),
      "auth/too-many-requests": state.t("authErrTooMany")
    };
    return messages[code] || state.t("authErrGeneric");
  }

export function submitAuth() {
    const email = document.getElementById("authEmail").value.trim();
    const password = document.getElementById("authPassword").value;
    if (!email || !password) {
      showAuthError(state.t("authErrRequired"));
      return;
    }
    document.getElementById("authError").style.display = "none";
    state.auth.signInWithEmailAndPassword(email, password).catch((e) => showAuthError(mapAuthError(e.code)));
  }

export function forgotPassword() {
    const email = document.getElementById("authEmail").value.trim();
    if (!email) {
      showAuthError(state.t("authErrForgotNeedsEmail"));
      return;
    }
    document.getElementById("authError").style.display = "none";
    state.auth
      .sendPasswordResetEmail(email)
      .then(() => showToast(state.t("authResetSent"), "success"))
      .catch((e) => showAuthError(mapAuthError(e.code)));
  }

export function logout() {
    if (confirm(state.t("confirmLogout"))) {
      state.auth.signOut();
    }
  }

export function load() {
    const cloudReady = initFirebaseIfConfigured();
    if (cloudReady) setupOfflineDetection();

    if (!cloudReady) {
      // Yerel mod: Firebase ayarlanmamış, tek cihazlık kullanım
      try {
        const raw = localStorage.getItem(state.STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        state.products = (parsed && parsed.products) || seedData();
        state.sales = (parsed && parsed.sales) || [];
        state.customers = (parsed && parsed.customers) || [];
        state.payments = (parsed && parsed.payments) || [];
        state.dailyResetConfig = (parsed && parsed.dailyResetConfig) || [];
        state.breadWhatsAppNumber = (parsed && parsed.breadWhatsAppNumber) || "";
        state.priceChangeLog = (parsed && parsed.priceChangeLog) || [];
      } catch (e) {
        state.products = seedData();
        state.sales = [];
        state.customers = [];
        state.payments = [];
        state.dailyResetConfig = [];
        state.breadWhatsAppNumber = "";
        state.priceChangeLog = [];
      }
      if (!Array.isArray(state.products) || !state.products.length) state.products = seedData();
      if (!Array.isArray(state.sales)) state.sales = [];
      if (!Array.isArray(state.customers)) state.customers = [];
      if (!Array.isArray(state.payments)) state.payments = [];
      renderAll();
    } else {
      // Bulut modu: giriş yapılana kadar uygulama gizli
      showApp(false);
      state.auth.onAuthStateChanged(handleAuthChange);
    }
  }

export function cloudPayload() {
  return { products: state.products, sales: state.sales, customers: state.customers, payments: state.payments, dailyResetConfig: state.dailyResetConfig, breadWhatsAppNumber: state.breadWhatsAppNumber, priceChangeLog: state.priceChangeLog, auditLog: state.auditLog, staffMembers: state.staffMembers, suppliers: state.suppliers, supplierTransactions: state.supplierTransactions, returns: state.returns, expenses: state.expenses, giftCards: state.giftCards, incomingOrders: state.incomingOrders, blockedPhones: state.blockedPhones, blockedIPs: state.blockedIPs, zReports: state.zReports, cashSessions: state.cashSessions, wasteLog: state.wasteLog, orderTemplates: state.orderTemplates, purchaseOrders: state.purchaseOrders, trendCategory: state.trendCategory, trendFilters: state.trendFilters, trendCandidates: state.trendCandidates, trendLastScan: state.trendLastScan, shiftPlan: state.shiftPlan, shiftLog: state.shiftLog, staffRoles: state.staffRoles, _rev: state._rev };
}

function pendingScope() {
  return state.docRef && state.docRef.path ? state.docRef.path : "yerel";
}

/** İnternet yokken: değişiklik cihazda saklanır (Firestore kuyruğu belgenin tamamını ezerdi). */
function storePendingOffline() {
  if (!state._offlineDirty) {
    // ilk çevrimdışı kayıtta taban zaten son sunucu sürümünü gösteriyor; dokunma
    state._offlineDirty = true;
  }
  savePending(pendingScope(), cloudPayload(), state._base);
  setSyncStatus("offline");
}

/** Açılışta: önceki oturumdan kalan gönderilmemiş değişiklikleri geri yükler ve gönderir. */
export function restorePendingOffline() {
  if (!state.docRef || state._offlineDirty) return;
  const pending = loadPending(pendingScope());
  if (!pending) return;
  Object.keys(pending.payload).forEach((k) => {
    state[k] = pending.payload[k];
  });
  state._base = pending.base;
  state._offlineDirty = true;
  renderAll();
  flushOffline();
}

/** Bağlantı gelince: bekleyen değişiklikleri sunucu sürümüyle birleştirerek gönderir. */
export async function flushOffline() {
  if (!state._offlineDirty || !state.cloudEnabled || !state.docRef) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const ok = await saveWithMerge({ noFallback: true });
  if (!ok) return false;
  state._offlineDirty = false;
  clearPending(pendingScope());
  return true;
}

/** Son bilinen sunucu sürümünün 'tabanı' (3 yönlü birleştirme için). */
export function markSynced() {
  state._base = captureBase(state.sales, state.products, state._rev);
}

export function save() {
    if (state._accountDeleting) return; // hesap siliniyor: hiçbir şey yazma
    state._rev = (state._rev || 0) + 1;
    checkDataSize();
    if (state.cloudEnabled) {
      if (!state.docRef) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        storePendingOffline();
        return;
      }
      state.suppressNextSnapshot = true;
      markSynced();
      state.docRef.set(cloudPayload(), { merge: true }).catch((e) => {
        console.error("Bulut kaydetme hatası", e);
        setSyncStatus("error");
        registerBackgroundSync();
      });
    } else {
      try {
        localStorage.setItem(state.STORAGE_KEY, JSON.stringify({ products: state.products, sales: state.sales, customers: state.customers, payments: state.payments, dailyResetConfig: state.dailyResetConfig, breadWhatsAppNumber: state.breadWhatsAppNumber, priceChangeLog: state.priceChangeLog, auditLog: state.auditLog, staffMembers: state.staffMembers, suppliers: state.suppliers, supplierTransactions: state.supplierTransactions, returns: state.returns, expenses: state.expenses, giftCards: state.giftCards, incomingOrders: state.incomingOrders, blockedPhones: state.blockedPhones, blockedIPs: state.blockedIPs, zReports: state.zReports, cashSessions: state.cashSessions, wasteLog: state.wasteLog, orderTemplates: state.orderTemplates, purchaseOrders: state.purchaseOrders, trendCategory: state.trendCategory, trendFilters: state.trendFilters, trendCandidates: state.trendCandidates, trendLastScan: state.trendLastScan, shiftPlan: state.shiftPlan, shiftLog: state.shiftLog, staffRoles: state.staffRoles, _rev: state._rev }));
      } catch (e) {
        console.error("Yerel kaydetme hatası", e);
      }
    }
  }

/**
 * Kritik işlemler (satış, iade, iptal) için çok cihazlı güvenli kayıt.
 * Çevrimiçiyse transaction ile sunucudaki sürümü okur; başka cihaz arada yazmışsa
 * satışları ve stok farklarını birleştirir (bkz. 56-sale-sync.js). Çevrimdışıysa
 * veya transaction başarısız olursa eski `save()` davranışına döner.
 */
export async function saveWithMerge(opts = {}) {
  if (state._accountDeleting) return false;
  if (!state.cloudEnabled || !state.docRef || !state.db || (typeof navigator !== "undefined" && navigator.onLine === false)) {
    save();
    return false;
  }
  state._rev = (state._rev || 0) + 1;
  checkDataSize();
  state.suppressNextSnapshot = true;
  let mergedLocally = false;
  try {
    const outcome = await state.db.runTransaction(async (tx) => {
      const snap = await tx.get(state.docRef);
      const server = snap.exists ? snap.data() : null;
      const payload = cloudPayload();
      let merged = false;
      if (server && state._base && hasConflict(state._base, server._rev)) {
        payload.sales = mergeSales(state._base, state.sales, server.sales);
        payload.products = mergeProducts(state._base, state.products, server.products);
        payload._rev = Math.max(state._rev, (Number(server._rev) || 0) + 1);
        merged = true;
      }
      tx.set(state.docRef, payload, { merge: true });
      return { merged, payload };
    });
    if (outcome.merged) {
      state.sales = outcome.payload.sales;
      state.products = outcome.payload.products;
      state._rev = outcome.payload._rev;
      state.suppressNextSnapshot = false;
      mergedLocally = true;
    }
    markSynced();
    setSyncStatus("connected");
  } catch (e) {
    console.warn("Güvenli kayıt başarısız, normal kayda dönülüyor", e && (e.code || e.message));
    state._rev -= 1; // save() yeniden artıracak
    state.suppressNextSnapshot = false;
    if (opts.noFallback) return false; // çevrimdışı kuyruk: bekleyen değişiklik korunur, sonra tekrar denenir
    save();
    return false;
  }
  if (mergedLocally) {
    try {
      renderAll();
    } catch (e) {
      console.warn("Birleştirme sonrası ekran çizilemedi", e && e.message); // kayıt başarılı; çizim hatası onu etkilemesin
    }
  }
  return true;
}

export function registerBackgroundSync() {
    if (!("serviceWorker" in navigator) || !("SyncManager" in window)) return;
    navigator.serviceWorker.ready
      .then((reg) => reg.sync.register("bakkal-sync"))
      .catch(() => {});
  }

export function registerPeriodicSync() {
    if (!("serviceWorker" in navigator) || !("permissions" in navigator)) return;
    navigator.permissions
      .query({ name: "periodic-background-sync" })
      .then((status) => {
        if (status.state !== "granted") return;
        navigator.serviceWorker.ready.then((reg) => {
          if ("periodicSync" in reg) {
            reg.periodicSync.register("bakkal-refresh", { minInterval: 12 * 60 * 60 * 1000 }).catch(() => {});
          }
        });
      })
      .catch(() => {});
  }

export function seedData() {
    return [
      mkProduct("pepsi 1 lt", "içecekler", 12, 10, 22, "", "adet", 16),
      mkProduct("pepsi 2.5 lt", "içecekler", 3, 5, 45, "", "adet", 34),
      mkProduct("cocacola 1 lt", "içecekler", 0, 8, 24, "", "adet", 17),
      mkProduct("ekmek", "fırın", 15, 10, 8, "", "adet", 5),
      mkProduct("beyaz peynir", "süt ürünleri", 5, 2, 180, "", "kg", 140)
    ];
  }

export function hasImportableLocalBackup() {
    try {
      const raw = localStorage.getItem(state.STORAGE_KEY);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed.products) && parsed.products.length > 0;
    } catch (e) {
      return false;
    }
  }

export function importLocalBackup() {
    let parsed;
    try {
      parsed = JSON.parse(localStorage.getItem(state.STORAGE_KEY));
    } catch (e) {
      showToast(state.t("importParseError"), "error");
      return;
    }
    const check = validateBackup(parsed);
    if (!check.ok) {
      console.error("Geçersiz yerel yedek", check.errors);
      showToast(state.t("backupInvalid").replace("{n}", check.errors.length), "error");
      return;
    }
    const localProducts = (parsed && parsed.products) || [];
    if (!localProducts.length) {
      showToast(state.t("importNoLocalBackup"), "info");
      return;
    }
    if (!confirm(state.t("importConfirm").replace("{n}", localProducts.length))) return;

    let addedCount = 0;
    localProducts.forEach((lp) => {
      if (!productAlreadyExists(lp.name)) {
        state.products.push(lp);
        addedCount++;
      }
    });
    if (Array.isArray(parsed.sales)) {
      const existingSaleIds = new Set(state.sales.map((s) => s.id));
      parsed.sales.forEach((s) => {
        if (!existingSaleIds.has(s.id)) state.sales.push(s);
      });
    }
    if (Array.isArray(parsed.customers)) {
      const existingCustomerIds = new Set(state.customers.map((c) => c.id));
      parsed.customers.forEach((c) => {
        if (!existingCustomerIds.has(c.id)) state.customers.push(c);
      });
    }
    if (Array.isArray(parsed.payments)) {
      const existingPaymentIds = new Set(state.payments.map((p) => p.id));
      parsed.payments.forEach((p) => {
        if (!existingPaymentIds.has(p.id)) state.payments.push(p);
      });
    }

    save();
    renderAll();
    document.getElementById("importBackupBtn").style.display = "none";
    showToast(state.t("importSuccess").replace("{n}", addedCount), "success");
  }