/**
 * Güvenlik entegrasyon testleri — Firebase Emulator ile.
 *
 * Bu testler aşağıdaki senaryoları kapsar:
 *  1. Çalışan alan kısıtlamaları (ownerPin, staffMembers, chainOwnerUid yazılamaz)
 *  2. İzinli alanlar beyaz listesi (staffFieldsOk doğrulaması)
 *  3. Denetim günlükleri (denetim) sadece ekleme (append-only), güncelleme/silme yok
 *  4. Kiracı (tenant) yalıtımı: A işletmesinin çalışanı B işletmesine erişemez
 *
 * Çalıştırma: npx firebase emulators:exec --project demo-test "node tests/security.test.mjs"
 */
import assert from "assert";
import { initializeApp } from "firebase/app";
import { getFirestore, collection, doc, setDoc, getDoc, updateDoc, deleteDoc, writeBatch, FirestoreError } from "firebase/firestore";
import { initializeAuth, getAuth, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { firebaseConfig } from "../js/firebase-config.js";

// ---- Test yardımcıları ----

let db;
let auth;
const testProjectId = "demo-test";

// Firebase'i emulator modunda başlat
function setupEmulator() {
  const app = initializeApp({ projectId: testProjectId, ...firebaseConfig });
  db = getFirestore(app);
  auth = getAuth(app);

  // Emulator yönlendirmeleri
  if (typeof process !== "undefined" && process.env.FIRESTORE_EMULATOR_HOST) {
    const { connectFirestoreEmulator } = require("firebase/firestore");
    const { connectAuthEmulator } = require("firebase/auth");
    connectFirestoreEmulator(db, "localhost", 8080);
    connectAuthEmulator(auth, "http://localhost:9099", { disableWarnings: true });
  }
}

// Test kullanıcısı oluştur ve giriş yap
async function createTestUser(email, password) {
  // Emulator'da kullanıcı oluşturmak için REST API kullan
  const { signInWithEmailAndPassword: signIn } = await import("firebase/auth");
  try {
    await signIn(auth, email, password);
  } catch (e) {
    // Kullanıcı yoksa oluştur (emulator'da createUserWithEmailAndPassword yok, admin SDK lazım)
    // Testlerde önceden oluşturulmuş kullanıcıları kullanacağız
  }
  return auth.currentUser;
}

// Belge yazma (permissions testi için)
async function writeDoc(path, data, user = null) {
  if (user) await signInWithEmailAndPassword(auth, user.email, user.password);
  const ref = doc(db, path);
  await setDoc(ref, data);
  return ref;
}

// Belge güncelleme
async function updateDocTest(path, data, user = null) {
  if (user) await signInWithEmailAndPassword(auth, user.email, user.password);
  const ref = doc(db, path);
  await updateDoc(ref, data);
  return ref;
}

// Belge silme
async function deleteDocTest(path, user = null) {
  if (user) await signInWithEmailAndPassword(auth, user.email, user.password);
  const ref = doc(db, path);
  await deleteDoc(ref);
  return ref;
}

// ---- Test Senaryoları ----

async function runTests() {
  setupEmulator();

  // Test kullanıcıları (emulator'da önceden oluşturulmuş olmalı)
  const ownerA = { email: "ownerA@test.com", password: "password123", uid: "ownerA_uid" };
  const ownerB = { email: "ownerB@test.com", password: "password123", uid: "ownerB_uid" };
  const managerA = { email: "managerA@test.com", password: "password123", uid: "managerA_uid" };
  const cashierA = { email: "cashierA@test.com", password: "password123", uid: "cashierA_uid" };
  const managerB = { email: "managerB@test.com", password: "password123", uid: "managerB_uid" };

  // Admin kullanıcısı (admins koleksiyonunda)
  const adminUser = { email: "admin@test.com", password: "password123", uid: "admin_uid" };

  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log("  ✅", name);
      passed++;
    } catch (e) {
      console.log("  ❌", name, "-", e.message);
      failed++;
    }
  }

  async function testAsync(name, fn) {
    try {
      await fn();
      console.log("  ✅", name);
      passed++;
    } catch (e) {
      console.log("  ❌", name, "-", e.message);
      failed++;
    }
  }

  console.log("\n🔒 Güvenlik Testleri Başlıyor...\n");

  // ============================================================
  // SENARYO 1: Çalışan alan kısıtlamaları
  // ============================================================
  console.log("📋 Senaryo 1: Çalışan korumalı alanları yazamaz");

  await testAsync("Müdür ownerPin yazmaya çalışır → reddedilir", async () => {
    // ownerA işletmesini oluştur
    await writeDoc("isletmeler/ownerA_uid", {
      businessName: "Owner A Market",
      ownerPin: "hashed123",
      staffMembers: [],
      chainOwnerUid: "",
      accountType: "standalone"
    }, ownerA);

    // managerA için staffAccess belgesi oluştur (ownerA tarafından)
    await writeDoc("staffAccess/managerA_uid", {
      businessId: "ownerA_uid",
      staffId: "staff_1",
      name: "Müdür Ali",
      role: "manager",
      perms: { products: true, settings: true },
      disabled: false,
      createdAt: new Date().toISOString()
    }, ownerA);

    // managerA giriş yapıp ownerPin yazmayı dener
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);

    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { ownerPin: "newhash" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "ownerPin yazımı izin verildi!");
  });

  await testAsync("Müdür staffMembers yazmaya çalışır → reddedilir", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { staffMembers: [{ id: "x", name: "X", pinHash: "h", role: "cashier" }] });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "staffMembers yazımı izin verildi!");
  });

  await testAsync("Müdür chainOwnerUid yazmaya çalışır → reddedilir", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { chainOwnerUid: "another_uid" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "chainOwnerUid yazımı izin verildi!");
  });

  await testAsync("Müdür accountDisabled yazmaya çalışır → reddedilir", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { accountDisabled: true });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "accountDisabled yazımı izin verildi!");
  });

  await testAsync("Kasiyer accountType yazmaya çalışır → reddedilir", async () => {
    // kasiyer için staffAccess
    await writeDoc("staffAccess/cashierA_uid", {
      businessId: "ownerA_uid",
      staffId: "staff_2",
      name: "Kasiyer Ayşe",
      role: "cashier",
      perms: { products: true },
      disabled: false,
      createdAt: new Date().toISOString()
    }, ownerA);

    await signInWithEmailAndPassword(auth, cashierA.email, cashierA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { accountType: "chain" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "accountType yazımı izin verildi!");
  });

  // ============================================================
  // SENARYO 2: İzinli alanlar beyaz listesi (staffFieldsOk)
  // ============================================================
  console.log("\n📋 Senaryo 2: Çalışan sadece izinli alanları yazabilir");

  await testAsync("Müdür products yazabilir (products izni varsa)", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    await updateDoc(ref, { products: [{ id: "p1", name: "Test", category: "genel", price: 10, cost: 5, unit: "adet" }] });
    const snap = await getDoc(ref);
    assert.ok(snap.data().products.length > 0, "products yazılamadı!");
  });

  await testAsync("Müdür sales yazabilir", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    await updateDoc(ref, { sales: [{ id: "s1", total: 100, items: [], timestamp: new Date().toISOString() }] });
    const snap = await getDoc(ref);
    assert.ok(snap.data().sales.length > 0, "sales yazılamadı!");
  });

  await testAsync("Müdür suppliers yazamaz (suppliers izni yoksa)", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { suppliers: [{ id: "sup1", name: "Tedarikçi" }] });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "suppliers izni olmadan yazıldı!");
  });

  await testAsync("Müdür suppliers yazabilir (suppliers izni verildiyse)", async () => {
    // staffAccess güncelle: suppliers izni ver
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    await updateDoc(doc(db, "staffAccess/managerA_uid"), { "perms.suppliers": true });

    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    await updateDoc(ref, { suppliers: [{ id: "sup1", name: "Tedarikçi" }] });
    const snap = await getDoc(ref);
    assert.ok(snap.data().suppliers.length > 0, "suppliers izniyle yazılamadı!");
  });

  await testAsync("Müdür expenses yazamaz (expenses izni yoksa)", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { expenses: [{ id: "e1", amount: 50, category: "kira" }] });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "expenses izni olmadan yazıldı!");
  });

  await testAsync("Müdür settings alanlarını yazabilir (settings izni varsa)", async () => {
    // settings izni ver
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    await updateDoc(doc(db, "staffAccess/managerA_uid"), { "perms.settings": true });

    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid");
    await updateDoc(ref, { businessName: "Yeni İsim", currency: "EUR" });
    const snap = await getDoc(ref);
    assert.strictEqual(snap.data().businessName, "Yeni İsim", "settings alanı yazılamadı!");
  });

  // ============================================================
  // SENARYO 3: Denetim günlükleri (denetim) - Append-only
  // ============================================================
  console.log("\n📋 Senaryo 3: Denetim günlükleri sadece ekleme (append-only)");

  await testAsync("Sahip denetim kaydı ekleyebilir (create)", async () => {
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry1");
    await setDoc(ref, {
      id: "entry1",
      timestamp: new Date().toISOString(),
      actor: "Sahip",
      action: "test_action",
      details: "test detay"
    });
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Denetim kaydı oluşturulamadı!");
  });

  await testAsync("Çalışan denetim kaydı ekleyebilir (create)", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry2");
    await setDoc(ref, {
      id: "entry2",
      timestamp: new Date().toISOString(),
      actor: "Müdür Ali",
      action: "sale",
      details: "Satış yapıldı"
    });
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Çalışan denetim kaydı oluşturulamadı!");
  });

  await testAsync("Sahip denetim kaydını GÜNCELLEYEMEZ (update reddedilir)", async () => {
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry1");
    let rejected = false;
    try {
      await updateDoc(ref, { details: "değiştirildi" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "Sahip denetim kaydını güncelleyebildi!");
  });

  await testAsync("Çalışan denetim kaydını GÜNCELLEYEMEZ (update reddedilir)", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry2");
    let rejected = false;
    try {
      await updateDoc(ref, { details: "değiştirildi" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "Çalışan denetim kaydını güncelleyebildi!");
  });

  await testAsync("Sahip denetim kaydını SİLEMEZ (delete reddedilir)", async () => {
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry1");
    let rejected = false;
    try {
      await deleteDoc(ref);
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "Sahip denetim kaydını silebildi!");
  });

  await testAsync("Admin denetim kaydını okuyabilir", async () => {
    // Admin kullanıcısı için admins belgesi oluştur
    await writeDoc("admins/admin_uid", {}, adminUser);
    await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
    const ref = doc(db, "isletmeler/ownerA_uid/denetim/entry1");
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Admin denetim kaydını okuyamadı!");
  });

  // ============================================================
  // SENARYO 4: Kiracı (tenant) yalıtımı - Cross-tenant isolation
  // ============================================================
  console.log("\n📋 Senaryo 4: Kiracı yalıtımı - A işletmesi çalışanı B'ye erişemez");

  // ownerB işletmesi oluştur
  await writeDoc("isletmeler/ownerB_uid", {
    businessName: "Owner B Bakkal",
    ownerPin: "hashB",
    staffMembers: [],
    chainOwnerUid: "",
    accountType: "standalone"
  }, ownerB);

  // managerB için staffAccess (ownerB işletmesine)
  await writeDoc("staffAccess/managerB_uid", {
    businessId: "ownerB_uid",
    staffId: "staff_b1",
    name: "Müdür Veli",
    role: "manager",
    perms: { products: true },
    disabled: false,
    createdAt: new Date().toISOString()
  }, ownerB);

  await testAsync("managerA ownerB işletmesini OKUYAMAZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerB_uid");
    let rejected = false;
    try {
      await getDoc(ref);
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    // getDoc permission-denied fırlatmaz, exists() false döner
    const snap = await getDoc(ref);
    assert.strictEqual(snap.exists(), false, "managerA ownerB işletmesini okuyabildi!");
  });

  await testAsync("managerA ownerB işletmesine YAZAMAZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerB_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { businessName: "Hacked" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "managerA ownerB işletmesine yazabildi!");
  });

  await testAsync("managerA ownerB denetim koleksiyonuna YAZAMAZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerB_uid/denetim/fake");
    let rejected = false;
    try {
      await setDoc(ref, { id: "fake", timestamp: new Date().toISOString(), actor: "X", action: "x" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "managerA ownerB denetim yazabildi!");
  });

  await testAsync("managerA ownerB stokHareketleri koleksiyonuna YAZAMAZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "isletmeler/ownerB_uid/stokHareketleri/move1");
    let rejected = false;
    try {
      await setDoc(ref, { productId: "p1", qty: 10, type: "in" });
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "managerA ownerB stok hareketi yazabildi!");
  });

  await testAsync("managerB kendi işletmesine (ownerB) YAZABİLİR", async () => {
    await signInWithEmailAndPassword(auth, managerB.email, managerB.password);
    const ref = doc(db, "isletmeler/ownerB_uid");
    await updateDoc(ref, { products: [{ id: "pB1", name: "B Ürünü", price: 20 }] });
    const snap = await getDoc(ref);
    assert.ok(snap.data().products.length > 0, "managerB kendi işletmesine yazamadı!");
  });

  // ============================================================
  // SENARYO 5: Ekstra - staffAccess belgesi güvenliği
  // ============================================================
  console.log("\n📋 Senaryo 5: staffAccess belgesi güvenliği");

  await testAsync("Çalışan KENDİ staffAccess belgesini okur", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "staffAccess/managerA_uid");
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Çalışan kendi staffAccess'ini okuyamadı!");
    assert.strictEqual(snap.data().businessId, "ownerA_uid");
  });

  await testAsync("Çalışan BAŞKA birinin staffAccess belgesini OKUYAMAZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "staffAccess/managerB_uid");
    const snap = await getDoc(ref);
    assert.strictEqual(snap.exists(), false, "Çalışan başkasının staffAccess'ini okuyabildi!");
  });

  await testAsync("Sahip çalışanın staffAccess belgesini GÜNCELLEYEBİLİR", async () => {
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    const ref = doc(db, "staffAccess/managerA_uid");
    await updateDoc(ref, { "perms.expenses": true });
    const snap = await getDoc(ref);
    assert.strictEqual(snap.data().perms.expenses, true, "Sahip staffAccess güncelleyemedi!");
  });

  await testAsync("Çalışan KENDİ staffAccess belgesini GÜNCELLEYEMEZ", async () => {
    await signInWithEmailAndPassword(auth, managerA.email, managerA.password);
    const ref = doc(db, "staffAccess/managerA_uid");
    let rejected = false;
    try {
      await updateDoc(ref, { role: "manager" }); // zaten manager ama test amaçlı
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "Çalışan kendi staffAccess'ini güncelleyebildi!");
  });

  // ============================================================
  // SENARYO 6: Admin koleksiyonu güvenliği
  // ============================================================
  console.log("\n📋 Senaryo 6: Admin koleksiyonu güvenliği");

  await testAsync("Admin admins koleksiyonunu okur", async () => {
    await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
    const ref = doc(db, "admins/admin_uid");
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Admin admins belgesini okuyamadı!");
  });

  await testAsync("Admin KENDİSİNİ admins koleksiyonuna EKLEYEBİLİR", async () => {
    await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
    const ref = doc(db, "admins/new_admin_uid");
    await setDoc(ref, {});
    const snap = await getDoc(ref);
    assert.ok(snap.exists(), "Admin kendini ekleyemedi!");
  });

  await testAsync("Admin BAŞKASINI admins koleksiyonuna EKLEYEMEZ (uid eşleşmez)", async () => {
    await signInWithEmailAndPassword(auth, adminUser.email, adminUser.password);
    const ref = doc(db, "admins/another_uid");
    let rejected = false;
    try {
      await setDoc(ref, {});
    } catch (e) {
      if (e.code === "permission-denied") rejected = true;
    }
    assert.strictEqual(rejected, true, "Admin başkalarını ekleyebildi!");
  });

  await testAsync("Sahip (ownerA) admins koleksiyonunu OKUYAMAZ", async () => {
    await signInWithEmailAndPassword(auth, ownerA.email, ownerA.password);
    const ref = doc(db, "admins/admin_uid");
    const snap = await getDoc(ref);
    assert.strictEqual(snap.exists(), false, "Sahip admins koleksiyonunu okuyabildi!");
  });

  // ============================================================
  // Özet
  // ============================================================
  console.log("\n" + "=".repeat(50));
  console.log(`📊 Sonuç: ${passed} başarılı, ${failed} başarısız`);
  console.log("=".repeat(50));

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((e) => {
  console.error("Test hatası:", e);
  process.exit(1);
});