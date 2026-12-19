/**
 * Bakkal Stok Takip — Güvenli Sadakat Sistemi Backend (Cloudflare Worker)
 *
 * Uç Noktalar:
 *   POST /api/loyalty/process-claim   → Müşteri fiş kodunu gönderir, sunucu doğrular ve damga ekler (atomik).
 *   POST /api/loyalty/generate-reward → Damga kartı tamamlandığında benzersiz, 7 gün geçerli ödül kodu üretir.
 *   POST /api/loyalty/validate-reward → Kasiyer ödül kodunu doğrular (önizleme / kontrol).
 *   POST /api/loyalty/redeem-reward   → Ödül kodunu harcar (satışla eşleştirir, kartı sıfırlar, idempotent).
 *   POST /api/loyalty/reverse         → İade/iptal durumunda sadakat puanı/damga işlemlerini tersine çevirir.
 *   GET  /api/loyalty/card            → Kart detaylarını ve işlemlerini döndürür (güvenli, telefon maskelenmiş).
 *
 * PHASE 1 IMPROVEMENTS:
 * - Real Firestore REST transactions (beginTransaction + commit with transaction ID)
 * - Durable Firestore-backed idempotency (loyaltyRequests committed in same transaction as loyalty mutations)
 * - Client-generated idempotency keys scoped to business + operation type
 * - SHA-256 payload hash validation for idempotency key reuse
 * - rewardCodes collection with SHA-256 hashed document IDs
 * - Reward lifecycle: available → reserved → redeemed/expired
 * - Sale trusted state verification before redemption
 * - Retry and transaction conflict handling
 */

const CODE_TTL_DAYS = 7;
const MAX_CLAIMS_PER_DAY = 3;
const MAX_REWARD_GUESSES_PER_HOUR = 10;
const REWARD_CODE_PREFIX = "RW-";
const MAX_TRANSACTION_RETRIES = 5;
const RESERVATION_TTL_MINUTES = 30;

// Owner-only operations require the "owner" role; cashiers may perform
// customer-facing and read operations but not reward creation or reversals.
const OWNER_ONLY_OPERATIONS = new Set(["generate-reward", "reverse"]);

// --- HTTP error helper ---

class HttpError extends Error {
  constructor(status, body) {
    super(JSON.stringify(body));
    this.status = status;
    this.body = body;
    this.isHttpError = true;
  }
}

function isRetryableError(e) {
  const msg = String(e);
  return (
    msg.includes("ABORTED") ||
    msg.includes("FAILED_PRECONDITION") ||
    msg.includes("DEADLINE_EXCEEDED")
  );
}

// --- Helpers ---

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Idempotency-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function json(env, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(env) }
  });
}

function str(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function secureRandomDigits(length = 6) {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  let res = "";
  for (let i = 0; i < length; i++) {
    res += (arr[i] % 10).toString();
  }
  return res;
}

function secureRandomAlphaNumeric(length = 16) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  let res = "";
  for (let i = 0; i < length; i++) {
    res += chars[arr[i] % chars.length];
  }
  return res;
}

function generateRewardCode() {
  return REWARD_CODE_PREFIX + secureRandomAlphaNumeric(8);
}

function generateIdempotencyKey(businessId, type, identifier) {
  return `${businessId}_${type}_${identifier}`;
}

async function sha256Hex(input) {
  const msgBuffer = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map(b => b.toString(16).padStart(2, "0")).join("");
}

// --- Auth ---

async function verifyBusinessAccess(env, businessId, authHeader) {
  if (!env.FIREBASE_PROJECT_ID) return { ok: false, reason: "FIREBASE_PROJECT_ID undefined" };
  if (!authHeader || !authHeader.startsWith("Bearer "))
    return { ok: false, reason: "Auth missing" };
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/isletmeler/${businessId}?mask.fieldPaths=businessName`;
  const res = await fetch(url, { headers: { Authorization: authHeader } });
  return res.status === 200 ? { ok: true } : { ok: false, reason: "Unauthorized" };
}

async function getAuthUser(env, authHeader) {
  if (!env.FIREBASE_PROJECT_ID) return { ok: false, reason: "FIREBASE_PROJECT_ID undefined" };
  if (!authHeader || !authHeader.startsWith("Bearer "))
    return { ok: false, reason: "Auth missing" };
  const token = authHeader.slice(7).trim();
  // Verify the Firebase ID token against the Identity Toolkit endpoint.
  const url = `https://identitytoolkit.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/accounts:lookup?key=${env.FIREBASE_API_KEY || ""}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: token })
    });
    if (!res.ok) return { ok: false, reason: "Invalid Firebase token" };
    const data = await res.json();
    const users = data.users || [];
    if (!users[0]) return { ok: false, reason: "User not found" };
    return { ok: true, uid: users[0].localId, email: users[0].email };
  } catch {
    return { ok: false, reason: "Auth lookup failed" };
  }
}

async function getUserRole(env, businessId, uid, authHeader) {
  if (!env.FIREBASE_PROJECT_ID) return { ok: false, reason: "FIREBASE_PROJECT_ID undefined" };
  if (!uid) return { ok: false, reason: "Missing user id" };
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/isletmeler/${businessId}/users/${uid}?mask.fieldPaths=role,isActive`;
  const res = await fetch(url, { headers: { Authorization: authHeader } });
  if (res.status === 404) return { ok: false, reason: "User not a member of this business" };
  if (!res.ok) return { ok: false, reason: "User lookup failed" };
  const doc = await res.json();
  const fields = doc.fields || {};
  const role = fields.role ? (fields.role.stringValue || "") : "";
  const isActive = fields.isActive ? fields.isActive.booleanValue !== false : true;
  if (!isActive) return { ok: false, reason: "User is not active" };
  return { ok: true, role };
}

async function authorizeBusinessAccess(env, businessId, authHeader, requireRole) {
  const access = await verifyBusinessAccess(env, businessId, authHeader);
  if (!access.ok) return { ok: false, reason: access.reason };

  const user = await getAuthUser(env, authHeader);
  if (!user.ok) return { ok: false, reason: user.reason };

  const role = await getUserRole(env, businessId, user.uid, authHeader);
  if (!role.ok) return { ok: false, reason: role.reason };

  if (requireRole && role.role !== requireRole) {
    return { ok: false, reason: "Insufficient role" };
  }

  return { ok: true, role: role.role, uid: user.uid };
}

// --- Firestore REST field formatting ---

function formatFirestoreValue(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === "boolean") return { booleanValue: v };
  if (typeof v === "number") return { doubleValue: v };
  if (typeof v === "object" && v !== null && v.stringValue !== undefined) return v; // already formatted
  return { stringValue: String(v) };
}

function formatFirestoreFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = formatFirestoreValue(v);
  }
  return out;
}

// --- Firestore REST Transactions ---

async function beginFirestoreTransaction(env) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:beginTransaction`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({})
  });
  if (!res.ok) throw new Error(`Firestore beginTransaction failed: ${res.status}`);
  const data = await res.json();
  if (!data.transaction) throw new Error("Firestore beginTransaction returned no transaction id");
  return data.transaction;
}

async function commitFirestoreTransaction(env, transactionId, writes) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents:commit`;
  const formattedWrites = writes.map(w => {
    const update = {
      name: `projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${w.path}`,
      fields: formatFirestoreFields(w.fields),
      updateMask: { fieldPaths: Object.keys(w.fields) }
    };
    if (w.updateTime) {
      update.currentDocument = { updateTime: w.updateTime };
    }
    return { update };
  });
  const body = { transaction: transactionId, writes: formattedWrites };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    let detail = `status ${res.status}`;
    try {
      const err = await res.json();
      detail = err.error?.message || detail;
    } catch {}
    throw new Error(`Firestore transaction commit failed: ${detail}`);
  }
  return await res.json();
}

async function getFirestoreDocTxn(env, path, transactionId) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}?transaction=${encodeURIComponent(transactionId)}`;
  const res = await fetch(url, { headers: { "Content-Type": "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore read error: ${res.status}`);
  return await res.json();
}

async function getFirestoreDoc(env, path) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${path}`;
  const res = await fetch(url, { headers: { "Content-Type": "application/json" } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Firestore read error: ${res.status}`);
  return await res.json();
}

async function runQueryTxn(env, collectionPath, structuredQuery, transactionId) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/${collectionPath}:runQuery`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ transaction: transactionId, structuredQuery })
  });
  if (!res.ok) throw new Error(`Firestore runQuery error: ${res.status}`);
  const text = await res.text();
  const results = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed.document) results.push(parsed.document);
    } catch {}
  }
  return results;
}

function parseFirestoreDoc(doc) {
  const fields = doc.fields || {};
  const result = { _updateTime: doc.updateTime };
  for (const [k, v] of Object.entries(fields)) {
    if (v.stringValue !== undefined) result[k] = v.stringValue;
    else if (v.integerValue !== undefined) result[k] = parseInt(v.integerValue, 10);
    else if (v.doubleValue !== undefined) result[k] = parseFloat(v.doubleValue);
    else if (v.booleanValue !== undefined) result[k] = v.booleanValue;
    else if (v.timestampValue !== undefined) result[k] = v.timestampValue;
    else if (v.nullValue !== undefined) result[k] = null;
    else if (v.arrayValue) result[k] = (v.arrayValue.values || []).map(parseFirestoreValue);
    else if (v.mapValue) result[k] = parseFirestoreDoc({ fields: v.mapValue.fields });
    else result[k] = null;
  }
  return result;
}

function parseFirestoreValue(v) {
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.integerValue !== undefined) return parseInt(v.integerValue, 10);
  if (v.doubleValue !== undefined) return parseFloat(v.doubleValue);
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.timestampValue !== undefined) return v.timestampValue;
  if (v.nullValue !== undefined) return null;
  if (v.arrayValue) return (v.arrayValue.values || []).map(parseFirestoreValue);
  if (v.mapValue) return parseFirestoreDoc({ fields: v.mapValue.fields });
  return null;
}

// --- Idempotency (Firestore-backed, transactional) ---

async function checkIdempotencyTxn(env, businessId, key, transactionId) {
  const doc = await getFirestoreDocTxn(env, `isletmeler/${businessId}/loyaltyRequests/${key}`, transactionId);
  if (!doc) return { exists: false };
  const parsed = parseFirestoreDoc(doc);
  return {
    exists: true,
    result: parsed.result ? JSON.parse(parsed.result) : null,
    payloadHash: parsed.payloadHash || null
  };
}

function storeIdempotencyTxn(businessId, key, result, payloadHash, updateTime) {
  return {
    path: `isletmeler/${businessId}/loyaltyRequests/${key}`,
    fields: {
      result: { stringValue: JSON.stringify(result) },
      payloadHash: { stringValue: payloadHash || "" },
      createdAt: { timestampValue: new Date().toISOString() },
      businessId: { stringValue: businessId },
      idempotencyKey: { stringValue: key }
    },
    updateTime
  };
}

// --- Reward Codes (SHA-256 hashed lookup) ---

async function getRewardCodeDoc(env, businessId, rewardCode, transactionId) {
  const codeHash = await sha256Hex(rewardCode);
  const doc = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/rewardCodes/${codeHash}`,
    transactionId
  );
  if (!doc) return null;
  const parsed = parseFirestoreDoc(doc);
  return { docId: doc.name.split("/").pop(), codeHash, ...parsed };
}

async function generateUniqueRewardCode(env, businessId, transactionId) {
  for (let i = 0; i < 10; i++) {
    const code = generateRewardCode();
    const codeHash = await sha256Hex(code);
    const existing = await getFirestoreDocTxn(
      env,
      `isletmeler/${businessId}/rewardCodes/${codeHash}`,
      transactionId
    );
    if (!existing) return code;
  }
  throw new HttpError(500, { error: "reward_code_generation_failed" });
}

// --- Business logic helpers ---

function stampPlan(stamps, rewards, goal) {
  const g = Math.max(1, Math.floor(Number(goal) || 5));
  const s = Math.max(0, Math.floor(Number(stamps) || 0));
  const r = Math.max(0, Math.floor(Number(rewards) || 0));
  const next = s + 1;
  if (next >= g) {
    return { stamps: 0, rewards: r + 1, granted: true };
  }
  return { stamps: next, rewards: r, granted: false };
}

function unstampPlan(stamps, rewards, goal, sale) {
  const g = Math.max(1, Math.floor(Number(goal) || 5));
  let s = Math.max(0, Math.floor(Number(stamps) || 0));
  let r = Math.max(0, Math.floor(Number(rewards) || 0));
  if (sale.loyaltyRewardGranted && r > 0) {
    r -= 1;
    s = g - 1;
  } else if (sale.loyaltyStamp) {
    s = Math.max(0, s - 1);
  }
  if (sale.loyaltyRewardUsed && r >= 0) {
    r += 1;
  }
  return { stamps: s, rewards: r };
}

function maskPhone(phone) {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return digits.slice(0, 3) + "****" + digits.slice(-2);
}

// --- Rate limiting (in-memory, per Worker isolate) ---

const guessCache = new Map();

function checkGuessRateLimit(ip) {
  const now = Date.now();
  const hourAgo = now - 3600000;
  const attempts = (guessCache.get(ip) || []).filter(t => t > hourAgo);
  if (attempts.length >= MAX_REWARD_GUESSES_PER_HOUR) {
    return { allowed: false, remaining: 0, resetAt: Math.min(...attempts) + 3600000 };
  }
  attempts.push(now);
  guessCache.set(ip, attempts);
  return { allowed: true, remaining: MAX_REWARD_GUESSES_PER_HOUR - attempts.length };
}

// --- Endpoint handlers ---

async function handleGetCard(env, businessId, customerId, transactionId) {
  const cardDoc = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/loyaltyCards/${customerId}`,
    transactionId
  );
  if (!cardDoc) throw new HttpError(404, { error: "card_not_found" });
  const card = parseFirestoreDoc(cardDoc);

  // Per-customer transaction-scoped query — no collection scan outside the
  // transaction. Only this customer's transactions are returned.
  const structuredQuery = {
    select: { fields: [] },
    from: [{ collectionId: "loyaltyTransactions" }],
    where: {
      fieldFilter: { field: { fieldPath: "customerId" }, op: "EQUAL", value: { stringValue: customerId } }
    },
    orderBy: [{ field: { fieldPath: "timestamp" }, direction: "DESCENDING" }],
    limit: 50
  };
  const txnDocs = await runQueryTxn(
    env,
    `isletmeler/${businessId}`,
    structuredQuery,
    transactionId
  );
  const transactions = txnDocs.map(d => parseFirestoreDoc(d));

  return {
    result: {
      ok: true,
      card: {
        customerId: card.customerId,
        shopName: card.shopName,
        brandColor: card.brandColor,
        name: card.name,
        stamps: card.stamps || 0,
        goal: card.goal || 5,
        rewards: card.rewards || 0,
        rewardText: card.rewardText || "",
        visits: card.visits || 0,
        lastVisit: card.lastVisit || null,
        updatedAt: card.updatedAt || null,
        phoneMasked: maskPhone(card.phone)
      },
      transactions
    },
    writes: []
  };
}

async function handleProcessClaim(env, businessId, body, transactionId) {
  const code = str(body.code, 6);
  const customerName = str(body.name, 60);
  const customerPhone = str(body.phone, 20);
  const cardId = str(body.cardId, 40);

  if (!/^[0-9]{6}$/.test(code)) throw new HttpError(400, { error: "invalid_code_format" });

  // 1. Satışı bul (6 haneli kodla eşleşen, henüz damgalanmamış ve claim edilmemiş)
  //    Query inside the transaction — no collection scan outside it.
  const saleQuery = {
    select: { fields: [] },
    from: [{ collectionId: "sales" }],
    where: {
      compositeFilter: {
        op: "AND",
        children: [
          { fieldFilter: { field: { fieldPath: "loyaltyCode" }, op: "EQUAL", value: { stringValue: code } } },
          { fieldFilter: { field: { fieldPath: "loyaltyStamp" }, op: "==", value: { booleanValue: false } } },
          { fieldFilter: { field: { fieldPath: "loyaltyClaimedBy" }, op: "==", value: { nullValue: null } } }
        ]
      }
    },
    limit: 1
  };
  const saleDocs = await runQueryTxn(env, `isletmeler/${businessId}`, saleQuery, transactionId);
  if (!saleDocs.length) {
    throw new HttpError(404, { error: "sale_not_found_or_already_claimed", code });
  }

  const matchingSaleDoc = saleDocs[0];
  const matchingSaleId = matchingSaleDoc.name.split("/").pop();
  const matchingSale = parseFirestoreDoc(matchingSaleDoc);

  // Re-read inside transaction for optimistic concurrency verification.
  const saleDocTxn = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/sales/${matchingSaleId}`,
    transactionId
  );
  if (!saleDocTxn) {
    throw new HttpError(404, { error: "sale_not_found_or_already_claimed", code });
  }
  const saleTxn = parseFirestoreDoc(saleDocTxn);
  if (saleTxn.loyaltyStamp || saleTxn.loyaltyClaimedBy || saleTxn.loyaltyCode !== code) {
    throw new HttpError(404, { error: "sale_not_found_or_already_claimed", code });
  }

  // 2. Müşteriyi bul veya oluştur (transaction içinde)
  let customer = null;
  let customerDocId = null;

  if (cardId) {
    const cardDoc = await getFirestoreDocTxn(
      env,
      `isletmeler/${businessId}/loyaltyCards/${cardId}`,
      transactionId
    );
    if (cardDoc) {
      customer = parseFirestoreDoc(cardDoc);
      customerDocId = cardDoc.name.split("/").pop();
    }
  }

  if (!customer && customerPhone) {
    // Phone lookup inside transaction via query, not a collection scan.
    const claimPhoneKey = customerPhone.replace(/\D/g, "").slice(-10);
    const cardQuery = {
      select: { fields: [] },
      from: [{ collectionId: "loyaltyCards" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "phone" },
          op: "==",
          value: { stringValue: customerPhone }
        }
      },
      limit: 1
    };
    const cardDocs = await runQueryTxn(env, `isletmeler/${businessId}`, cardQuery, transactionId);
    if (cardDocs.length) {
      customer = parseFirestoreDoc(cardDocs[0]);
      customerDocId = cardDocs[0].name.split("/").pop();
    }
  }

  // Bugünkü claim sayısı kontrolü — transaction içinde query ile
  const today = new Date().toISOString().slice(0, 10);
  const claimCustomerId = customer ? customer.customerId : cardId || "";
  if (claimCustomerId) {
    const claimsQuery = {
      select: { fields: [] },
      from: [{ collectionId: "loyaltyClaims" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "customerId" },
          op: "==",
          value: { stringValue: claimCustomerId }
        }
      }
    };
    const claimDocs = await runQueryTxn(env, `isletmeler/${businessId}`, claimsQuery, transactionId);
    let todayClaims = 0;
    for (const doc of claimDocs) {
      const claim = parseFirestoreDoc(doc);
      if (claim.createdAt?.startsWith(today)) todayClaims++;
    }
    if (todayClaims >= MAX_CLAIMS_PER_DAY) {
      throw new HttpError(429, { error: "daily_claim_limit_exceeded" });
    }
  }

  // Yeni müşteri ise oluştur
  let isNewCustomer = false;
  if (!customer) {
    isNewCustomer = true;
    customer = {
      customerId: cardId || secureRandomAlphaNumeric(16),
      name: customerName || "—",
      phone: customerPhone,
      stamps: 0,
      rewards: 0,
      visits: 0,
      loyaltyPoints: 0
    };
  }

  // Damga ekle
  const plan = stampPlan(customer.stamps || 0, customer.rewards || 0, matchingSale.loyaltyStampGoal || 5);
  const granted = plan.granted;

  const now = new Date().toISOString();
  const transactionIdStr = secureRandomAlphaNumeric(16);

  const writes = [
    // 1. Satışı güncelle
    {
      path: `isletmeler/${businessId}/sales/${matchingSaleId}`,
      fields: {
        loyaltyStamp: true,
        loyaltyRewardGranted: granted,
        loyaltyClaimedBy: customer.customerId,
        loyaltyClaimedAt: now,
        customerId: customer.customerId,
        customerName: customer.name
      },
      updateTime: saleDocTxn.updateTime
    },
    // 2. Müşteri kartını güncelle/oluştur
    {
      path: `isletmeler/${businessId}/loyaltyCards/${customerDocId || customer.customerId}`,
      fields: {
        businessId,
        customerId: customer.customerId,
        shopName: matchingSale.shopName || "Mağaza",
        brandColor: matchingSale.brandColor || "#2563eb",
        name: customer.name,
        phone: customer.phone,
        stamps: plan.stamps,
        rewards: plan.rewards,
        goal: matchingSale.loyaltyStampGoal || 5,
        rewardText: matchingSale.loyaltyReward || "",
        visits: (customer.visits || 0) + 1,
        lastVisit: now,
        updatedAt: now,
        pending: false,
        lastResult: {
          stringValue: JSON.stringify({ claimId: body.claimId || "server", ok: true, granted, at: now })
        }
      },
      updateTime: customerDocId
        ? (await getFirestoreDocTxn(
            env,
            `isletmeler/${businessId}/loyaltyCards/${customerDocId}`,
            transactionId
          ))?.updateTime
        : undefined
    },
    // 3. Claim'i işlenmiş olarak işaretle
    {
      path: `isletmeler/${businessId}/loyaltyClaims/${body.claimId || "unknown"}`,
      fields: { processedAt: now, processedBy: "server", result: "granted" }
    },
    // 4. İşlem günlüğü
    {
      path: `isletmeler/${businessId}/loyaltyTransactions/${transactionIdStr}`,
      fields: {
        id: transactionIdStr,
        businessId,
        customerId: customer.customerId,
        type: "stamp_earned",
        saleId: matchingSaleId,
        stampsBefore: customer.stamps || 0,
        stampsAfter: plan.stamps,
        rewardsBefore: customer.rewards || 0,
        rewardsAfter: plan.rewards,
        granted,
        timestamp: now,
        actor: "customer_claim",
        details: `Fiş kodu ${code} ile damga eklendi${granted ? " - Hediye kazandırıldı" : ""}`
      }
    }
  ];

  const result = {
    ok: true,
    message: "Claim processed successfully",
    stampsAdded: 1,
    stampsTotal: plan.stamps,
    rewardsTotal: plan.rewards,
    granted,
    isNewCustomer,
    timestamp: now
  };

  return { result, writes };
}

async function handleGenerateReward(env, businessId, body, transactionId) {
  const customerId = str(body.customerId, 64);
  if (!customerId) throw new HttpError(400, { error: "missing_customer_id" });

  const cardDoc = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/loyaltyCards/${customerId}`,
    transactionId
  );
  if (!cardDoc) throw new HttpError(404, { error: "customer_card_not_found" });
  const card = parseFirestoreDoc(cardDoc);

  if ((card.rewards || 0) <= 0) {
    throw new HttpError(400, { error: "no_reward_available" });
  }

  const rewardCode = await generateUniqueRewardCode(env, businessId, transactionId);
  const expiresAt = new Date(Date.now() + CODE_TTL_DAYS * 86400000).toISOString();
  const now = new Date().toISOString();
  const codeHash = await sha256Hex(rewardCode);
  const reservationId = secureRandomAlphaNumeric(16);
  const reservationExpiresAt = new Date(Date.now() + RESERVATION_TTL_MINUTES * 60000).toISOString();

  const newRewards = (card.rewards || 0) - 1;

  const cardUpdateTime = cardDoc.updateTime;

  const writes = [
    // 1. Ödül kodu oluştur — başlangıç durumu "reserved" (müşteri henüz satış tamamlamadı)
    {
      path: `isletmeler/${businessId}/rewardCodes/${codeHash}`,
      fields: {
        rewardCode,
        status: "reserved",
        customerId,
        businessId,
        createdAt: now,
        expiresAt,
        reservationId,
        reservedAt: now,
        reservationExpiresAt,
        rewardText: card.rewardText || "",
        rewardValue: body.rewardValue || 0
      }
    },
    // 2. Müşteri kartından hediye hakkını düş
    {
      path: `isletmeler/${businessId}/loyaltyCards/${customerId}`,
      fields: {
        rewards: newRewards,
        updatedAt: now,
        lastResult: {
          stringValue: JSON.stringify({ ok: true, action: "reward_reserved", rewardCode, reservationId, at: now })
        }
      },
      updateTime: cardUpdateTime
    },
    // 3. İşlem günlüğü
    {
      path: `isletmeler/${businessId}/loyaltyTransactions/${secureRandomAlphaNumeric(16)}`,
      fields: {
        id: secureRandomAlphaNumeric(16),
        businessId,
        customerId,
        type: "reward_reserved",
        rewardCode,
        reservationId,
        rewardsBefore: card.rewards || 0,
        rewardsAfter: newRewards,
        expiresAt,
        reservationExpiresAt,
        timestamp: now,
        actor: "staff",
        details: `Ödül kodu rezerve edildi: ${rewardCode} (rezervasyon: ${reservationId}, ${CODE_TTL_DAYS} gün geçerli)`
      }
    }
  ];

  const result = {
    ok: true,
    rewardCode,
    reservationId,
    expiresAt,
    reservationExpiresAt,
    rewardsRemaining: newRewards
  };

  return { result, writes };
}

async function handleValidateReward(env, businessId, body, clientIp, transactionId) {
  const rateLimit = checkGuessRateLimit(clientIp);
  if (!rateLimit.allowed) {
    throw new HttpError(429, {
      error: "too_many_attempts",
      resetAt: new Date(rateLimit.resetAt).toISOString()
    });
  }

  const rewardCode = str(body.rewardCode, 32);
  if (!rewardCode) throw new HttpError(400, { error: "missing_reward_code" });

  if (!rewardCode.startsWith(REWARD_CODE_PREFIX)) {
    throw new HttpError(400, { error: "invalid_reward_code_format" });
  }

  const reward = await getRewardCodeDoc(env, businessId, rewardCode, transactionId);
  if (!reward) {
    throw new HttpError(404, { error: "reward_not_found", valid: false });
  }

  const now = new Date();
  const expiresAt = new Date(reward.expiresAt);

  if (reward.status !== "available" && reward.status !== "reserved") {
    throw new HttpError(400, {
      error: "reward_not_active",
      valid: false,
      status: reward.status
    });
  }

  if (now > expiresAt) {
    throw new HttpError(400, { error: "reward_expired", valid: false });
  }

  // A reserved reward that has passed its reservation expiration but not yet
  // been redeemed is still valid for validation (the sale may complete later).
  // Expiration is enforced at redemption finalization time.

  const result = {
    ok: true,
    valid: true,
    rewardCode: reward.rewardCode,
    status: reward.status,
    rewardText: reward.rewardText || "Ödül",
    rewardValue: reward.rewardValue || 0,
    expiresAt: reward.expiresAt,
    reservationId: reward.reservationId || null,
    reservationExpiresAt: reward.reservationExpiresAt || null,
    customerId: reward.customerId,
    rateLimitRemaining: rateLimit.remaining
  };

  return { result, writes: [] };
}

async function handleRedeemReward(env, businessId, body, transactionId) {
  const rewardCode = str(body.rewardCode, 32);
  const saleId = str(body.saleId, 64);
  const customerId = str(body.customerId, 64);
  const reservationId = str(body.reservationId, 64);

  if (!rewardCode || !saleId || !customerId) {
    throw new HttpError(400, { error: "missing_parameters" });
  }

  if (!rewardCode.startsWith(REWARD_CODE_PREFIX)) {
    throw new HttpError(400, { error: "invalid_reward_code_format" });
  }

  const reward = await getRewardCodeDoc(env, businessId, rewardCode, transactionId);
  if (!reward) {
    throw new HttpError(404, { error: "reward_not_found" });
  }

  // A reward must be reserved before it can be redeemed. Directly "available"
  // codes (legacy, pre-reservation) cannot be redeemed without a reservation.
  if (reward.status !== "reserved") {
    throw new HttpError(400, { error: "reward_not_active", status: reward.status });
  }

  const now = new Date();
  const expiresAt = new Date(reward.expiresAt);
  if (now > expiresAt) {
    throw new HttpError(400, { error: "reward_expired" });
  }

  // Reservation must not have expired before the sale completes.
  const reservationExpiresAt = reward.reservationExpiresAt
    ? new Date(reward.reservationExpiresAt)
    : null;
  if (reservationExpiresAt && now > reservationExpiresAt) {
    throw new HttpError(400, { error: "reservation_expired" });
  }

  // Müşteri kontrolü
  if (reward.customerId !== customerId) {
    throw new HttpError(403, { error: "reward_customer_mismatch" });
  }

  // If a reservation ID was provided, it must match the reward's reservation.
  if (reservationId && reward.reservationId !== reservationId) {
    throw new HttpError(400, { error: "reservation_mismatch" });
  }

  // Satışı kontrol et (transaction içinde) — satış tamamlanmış ve ters çevrilmemiş olmalı
  const saleDoc = await getFirestoreDocTxn(env, `isletmeler/${businessId}/sales/${saleId}`, transactionId);
  if (!saleDoc) {
    throw new HttpError(404, { error: "sale_not_found" });
  }
  const sale = parseFirestoreDoc(saleDoc);

  if (sale.customerId !== customerId) {
    throw new HttpError(403, { error: "sale_customer_mismatch" });
  }

  // Sale trusted state: must not be already reversed
  if (sale.loyaltyReversed) {
    throw new HttpError(400, { error: "sale_already_reversed" });
  }

  if (sale.loyaltyRewardUsed) {
    throw new HttpError(400, { error: "reward_already_used_on_sale" });
  }

  // Müşteri kartını al
  const cardDoc = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/loyaltyCards/${customerId}`,
    transactionId
  );
  if (!cardDoc) {
    throw new HttpError(404, { error: "customer_card_not_found" });
  }
  const card = parseFirestoreDoc(cardDoc);

  const nowIso = now.toISOString();
  const transactionIdStr = secureRandomAlphaNumeric(16);

  const writes = [
    // 1. Ödül kodunu finalize et (reserved → redeemed) — satış tamamlandığında atomik
    {
      path: `isletmeler/${businessId}/rewardCodes/${reward.codeHash}`,
      fields: {
        status: "redeemed",
        redeemedAt: nowIso,
        redeemedSaleId: saleId
      },
      updateTime: reward._updateTime
    },
    // 2. Satışı güncelle (ödül kullanılmış olarak işaretle)
    {
      path: `isletmeler/${businessId}/sales/${saleId}`,
      fields: {
        loyaltyRewardUsed: true,
        loyaltyRewardCode: rewardCode,
        loyaltyRewardRedeemedAt: nowIso
      },
      updateTime: saleDoc.updateTime
    },
    // 3. Müşteri kartını sıfırla — Sadece satış tamamlandıktan sonra, atomik bir write içinde
    {
      path: `isletmeler/${businessId}/loyaltyCards/${customerId}`,
      fields: {
        stamps: 0,
        rewards: 0,
        updatedAt: nowIso,
        lastResult: {
          stringValue: JSON.stringify({
            ok: true,
            action: "reward_redeemed",
            rewardCode,
            saleId,
            at: nowIso
          })
        }
      },
      updateTime: cardDoc.updateTime
    },
    // 4. İşlem günlüğü
    {
      path: `isletmeler/${businessId}/loyaltyTransactions/${transactionIdStr}`,
      fields: {
        id: transactionIdStr,
        businessId,
        customerId,
        type: "reward_redeemed",
        saleId,
        rewardCode,
        reservationId: reward.reservationId || null,
        rewardText: reward.rewardText,
        rewardValue: reward.rewardValue,
        stampsBefore: card.stamps || 0,
        stampsAfter: 0,
        rewardsBefore: card.rewards || 0,
        rewardsAfter: 0,
        timestamp: nowIso,
        actor: "staff",
        details: `Ödül kullanıldı: ${rewardCode} (${reward.rewardText}) - Satış: ${saleId}`
      }
    }
  ];

  const result = {
    ok: true,
    message: "Reward redeemed successfully",
    redeemedAt: nowIso,
    reservationId: reward.reservationId || null,
    rewardText: reward.rewardText,
    rewardValue: reward.rewardValue,
    stampsReset: true
  };

  return { result, writes };
}

async function handleCancelReservation(env, businessId, body, transactionId) {
  const rewardCode = str(body.rewardCode, 32);
  const reservationId = str(body.reservationId, 64);
  const customerId = str(body.customerId, 64);

  if (!rewardCode || !reservationId || !customerId) {
    throw new HttpError(400, { error: "missing_parameters" });
  }

  const reward = await getRewardCodeDoc(env, businessId, rewardCode, transactionId);
  if (!reward) throw new HttpError(404, { error: "reward_not_found" });

  if (reward.status !== "reserved") {
    throw new HttpError(400, { error: "reward_not_reserved", status: reward.status });
  }
  if (reward.reservationId !== reservationId) {
    throw new HttpError(400, { error: "reservation_mismatch" });
  }
  if (reward.customerId !== customerId) {
    throw new HttpError(403, { error: "reward_customer_mismatch" });
  }

  const codeHash = await sha256Hex(rewardCode);
  const now = new Date().toISOString();

  // Find customer card to restore reward
  const cardDoc = await getFirestoreDocTxn(env, `isletmeler/${businessId}/loyaltyCards/${customerId}`, transactionId);
  if (!cardDoc) throw new HttpError(404, { error: "customer_card_not_found" });
  const card = parseFirestoreDoc(cardDoc);
  const newRewards = (card.rewards || 0) + 1;

  const writes = [
    {
      path: `isletmeler/${businessId}/rewardCodes/${codeHash}`,
      fields: {
        status: "available",
        reservationId: null,
        reservedAt: null,
        reservationExpiresAt: null,
        updatedAt: now
      },
      updateTime: reward._updateTime
    },
    {
      path: `isletmeler/${businessId}/loyaltyCards/${customerId}`,
      fields: {
        rewards: newRewards,
        updatedAt: now
      },
      updateTime: cardDoc.updateTime
    },
    {
      path: `isletmeler/${businessId}/loyaltyTransactions/${secureRandomAlphaNumeric(16)}`,
      fields: {
        id: secureRandomAlphaNumeric(16),
        businessId,
        customerId,
        type: "reservation_cancelled",
        rewardCode,
        reservationId,
        timestamp: now,
        details: `Ödül rezervasyonu iptal edildi ve karta iade edildi: ${rewardCode}`
      }
    }
  ];

  return {
    result: { ok: true, released: true, rewardCode, reservationId },
    writes
  };
}

async function handleReverse(env, businessId, body, transactionId) {
  const saleId = str(body.saleId, 64);
  const customerId = str(body.customerId, 64);
  const reason = str(body.reason, 100) || "refund";

  if (!saleId) throw new HttpError(400, { error: "missing_sale_id" });
  if (!customerId) throw new HttpError(400, { error: "missing_customer_id" });

  const saleDoc = await getFirestoreDocTxn(env, `isletmeler/${businessId}/sales/${saleId}`, transactionId);
  if (!saleDoc) throw new HttpError(404, { error: "sale_not_found" });
  const sale = parseFirestoreDoc(saleDoc);

  if (sale.customerId !== customerId) {
    throw new HttpError(403, { error: "sale_customer_mismatch" });
  }

  // Double-reversal prevention: a sale that has already been reversed cannot
  // be reversed again. Reversal operations are idempotent — the idempotency
  // layer (checked by the caller) returns the cached result for repeat keys.
  if (sale.loyaltyReversed) {
    throw new HttpError(400, { error: "sale_already_reversed" });
  }

  const cardDoc = await getFirestoreDocTxn(
    env,
    `isletmeler/${businessId}/loyaltyCards/${customerId}`,
    transactionId
  );
  if (!cardDoc) throw new HttpError(404, { error: "customer_card_not_found" });
  const card = parseFirestoreDoc(cardDoc);

  const nowIso = new Date().toISOString();
  const transactionIdStr = secureRandomAlphaNumeric(16);

  // Cumulative refund tracking: read existing reversal totals from the sale
  // so multiple partial refund attempts cannot exceed the originally earned value.
  const alreadyReversedPoints = Number(sale.loyaltyPointsReversedTotal || 0);
  const alreadyReversedStamps = Number(sale.loyaltyStampsReversedTotal || 0);
  const alreadyReversedRewards = Number(sale.loyaltyRewardsReversedTotal || 0);
  const alreadyReversedCount = Number(sale.loyaltyReversedCount || 0);

  // Caps: cannot reverse more than was originally earned/used on this sale.
  const maxPointsReversible = Math.max(0, Number(sale.loyaltyEarned || 0) - alreadyReversedPoints);
  const maxStampsReversible = sale.loyaltyStamp ? 1 : 0; // one stamp per sale
  // Reward redemption (loyaltyRewardUsed) is NOT automatically restored by a
  // refund unless an explicit authorized policy permits it. Rewards are only
  // reversed here when this sale itself GRANTED a reward (loyaltyRewardGranted).
  const maxRewardsReversible = sale.loyaltyRewardGranted ? 1 : 0;

  let pointsReversed = 0;
  let stampsReversed = 0;
  let rewardsReversed = 0;
  let newStamps = card.stamps || 0;
  let newRewards = card.rewards || 0;
  let newPoints = card.loyaltyPoints || 0;

  // Reverse points earned on this sale, capped at what remains unreversed
  // and at the card's current point balance.
  if (sale.loyaltyEarned && sale.loyaltyEarned > 0 && maxPointsReversible > 0) {
    pointsReversed = Math.min(maxPointsReversible, newPoints);
    newPoints = Math.max(0, newPoints - pointsReversed);
  }
  // Restore points used (redeemed) on this sale — this is not a reversal of
  // earned value, it restores purchasing power that was spent on this sale.
  if (sale.loyaltyUsed && sale.loyaltyUsed > 0) {
    newPoints += sale.loyaltyUsed;
  }
  // Reverse stamp earned on this sale, capped at one unreversed stamp.
  if (sale.loyaltyStamp && maxStampsReversible > alreadyReversedStamps) {
    stampsReversed = Math.min(1, maxStampsReversible - alreadyReversedStamps);
    newStamps = Math.max(0, newStamps - stampsReversed);
    // If this sale's stamp granted a reward, reverse that granted reward too.
    if (sale.loyaltyRewardGranted && newRewards > 0 && maxRewardsReversible > alreadyReversedRewards) {
      rewardsReversed = Math.min(1, maxRewardsReversible - alreadyReversedRewards);
      newRewards = Math.max(0, newRewards - rewardsReversed);
    }
  }
  // NOTE: sale.loyaltyRewardUsed (a reward was redeemed on this sale) does NOT
  // restore the reward. The reward code remains "redeemed" and is auditable.

  const totalPointsReversed = alreadyReversedPoints + pointsReversed;
  const totalStampsReversed = alreadyReversedStamps + stampsReversed;
  const totalRewardsReversed = alreadyReversedRewards + rewardsReversed;

  const writes = [
    // 1. Müşteri kartını güncelle
    {
      path: `isletmeler/${businessId}/loyaltyCards/${customerId}`,
      fields: {
        stamps: newStamps,
        rewards: newRewards,
        loyaltyPoints: newPoints,
        updatedAt: nowIso,
        lastResult: {
          stringValue: JSON.stringify({ ok: true, action: "reversed", saleId, reason, at: nowIso })
        }
      },
      updateTime: cardDoc.updateTime
    },
    // 2. Satışı güncelle (iptal/iade işaretle) — cumulative reversal tracking
    {
      path: `isletmeler/${businessId}/sales/${saleId}`,
      fields: {
        loyaltyReversed: true,
        loyaltyReversedAt: nowIso,
        loyaltyReverseReason: reason,
        loyaltyReversedCount: alreadyReversedCount + 1,
        loyaltyPointsReversedTotal: totalPointsReversed,
        loyaltyStampsReversedTotal: totalStampsReversed,
        loyaltyRewardsReversedTotal: totalRewardsReversed,
        loyaltyPointsReversed: pointsReversed,
        loyaltyStampsReversed: stampsReversed,
        loyaltyRewardsReversed: rewardsReversed
      },
      updateTime: saleDoc.updateTime
    },
    // 3. İşlem günlüğü
    {
      path: `isletmeler/${businessId}/loyaltyTransactions/${transactionIdStr}`,
      fields: {
        id: transactionIdStr,
        businessId,
        customerId,
        type: "reversed",
        saleId,
        reason,
        pointsBefore: card.loyaltyPoints || 0,
        pointsAfter: newPoints,
        pointsReversed,
        stampsBefore: card.stamps || 0,
        stampsAfter: newStamps,
        stampsReversed,
        rewardsBefore: card.rewards || 0,
        rewardsAfter: newRewards,
        rewardsReversed,
        timestamp: nowIso,
        actor: "staff",
        details: `Sadakat tersine çevrildi: ${reason} - Satış: ${saleId}`
      }
    }
  ];

  const result = {
    ok: true,
    message: "Loyalty reversed successfully",
    reversedAt: nowIso,
    pointsReversed,
    pointsRestored: sale.loyaltyUsed || 0,
    stampsReversed,
    rewardsReversed,
    newStamps,
    newRewards,
    newPoints,
    cumulative: {
      pointsReversedTotal: totalPointsReversed,
      stampsReversedTotal: totalStampsReversed,
      rewardsReversedTotal: totalRewardsReversed,
      reversalCount: alreadyReversedCount + 1
    }
  };

  return { result, writes };
}

// --- Main fetch handler ---

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors(env) });
    }

    const path = url.pathname;
    const authHeader = request.headers.get("Authorization") || "";
    const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";

    // GET /api/loyalty/card — customer-facing and staff read operation; any
    // active business member may read a card. Reads are wrapped in a
    // transaction so card + transactions are read at a consistent snapshot.
    if (request.method === "GET" && path === "/api/loyalty/card") {
      const businessId = str(url.searchParams.get("businessId"), 128);
      const customerId = str(url.searchParams.get("customerId"), 64);
      if (!businessId || !customerId) {
        return json(env, 400, { error: "missing_parameters" });
      }

      const access = await authorizeBusinessAccess(env, businessId, authHeader);
      if (!access.ok) {
        return json(env, 403, { error: "forbidden", reason: access.reason });
      }

      let transactionId;
      try {
        transactionId = await beginFirestoreTransaction(env);
        const { result } = await handleGetCard(env, businessId, customerId, transactionId);
        await commitFirestoreTransaction(env, transactionId, []);
        return json(env, 200, result);
      } catch (e) {
        if (transactionId) {
          try { await commitFirestoreTransaction(env, transactionId, []); } catch {}
        }
        if (e.isHttpError) return json(env, e.status, e.body);
        return json(env, 500, { error: "internal_error", detail: e.message });
      }
    }

    if (request.method !== "POST") {
      return json(env, 405, { error: "method_not_allowed" });
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return json(env, 400, { error: "bad_json" });
    }

    const businessId = str(body.businessId, 128);
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(businessId)) {
      return json(env, 400, { error: "bad_business_id" });
    }

    const op = path.slice("/api/loyalty/".length);
    const requireOwner = OWNER_ONLY_OPERATIONS.has(op);

    const access = await authorizeBusinessAccess(env, businessId, authHeader, requireOwner ? "owner" : undefined);
    if (!access.ok) {
      return json(env, 403, { error: "forbidden", reason: access.reason });
    }

    const rawBody = JSON.stringify(body);
    const payloadHash = await sha256Hex(rawBody);

    const idempotencyKey =
      request.headers.get("X-Idempotency-Key") ||
      generateIdempotencyKey(businessId, path.slice("/api/loyalty/".length), rawBody.slice(0, 100));

    let lastError;
    for (let attempt = 0; attempt < MAX_TRANSACTION_RETRIES; attempt++) {
      let transactionId;
      try {
        transactionId = await beginFirestoreTransaction(env);

        // Idempotency check within transaction
        const idemCheck = await checkIdempotencyTxn(env, businessId, idempotencyKey, transactionId);
        if (idemCheck.exists) {
          if (idemCheck.payloadHash && idemCheck.payloadHash !== payloadHash) {
            await commitFirestoreTransaction(env, transactionId, []);
            return json(env, 409, { error: "idempotency_conflict", message: "Same idempotency key used with different payload" });
          }
          await commitFirestoreTransaction(env, transactionId, []);
          return json(env, 200, { ...idemCheck.result, idempotent: true });
        }

        // Route to handler
        let handlerResult;
        if (path === "/api/loyalty/process-claim") {
          handlerResult = await handleProcessClaim(env, businessId, body, transactionId);
        } else if (path === "/api/loyalty/generate-reward") {
          handlerResult = await handleGenerateReward(env, businessId, body, transactionId);
        } else if (path === "/api/loyalty/validate-reward") {
          handlerResult = await handleValidateReward(env, businessId, body, clientIp, transactionId);
        } else if (path === "/api/loyalty/redeem-reward") {
          handlerResult = await handleRedeemReward(env, businessId, body, transactionId);
        } else if (path === "/api/loyalty/cancel-reservation") {
          handlerResult = await handleCancelReservation(env, businessId, body, transactionId);
        } else if (path === "/api/loyalty/reverse") {
          handlerResult = await handleReverse(env, businessId, body, transactionId);
        } else {
          await commitFirestoreTransaction(env, transactionId, []);
          return json(env, 404, { error: "not_found" });
        }

        // Add idempotency record to the same transaction
        const allWrites = [
          ...handlerResult.writes,
          storeIdempotencyTxn(businessId, idempotencyKey, handlerResult.result, payloadHash)
        ];

        await commitFirestoreTransaction(env, transactionId, allWrites);
        return json(env, 200, { ...handlerResult.result, idempotent: false });
      } catch (e) {
        lastError = e;
        if (e.isHttpError) {
          if (transactionId) {
            try { await commitFirestoreTransaction(env, transactionId, []); } catch {}
          }
          return json(env, e.status, e.body);
        }
        if (isRetryableError(e)) {
          continue;
        }
        if (transactionId) {
          try { await commitFirestoreTransaction(env, transactionId, []); } catch {}
        }
        return json(env, 500, { error: "transaction_failed", detail: e.message });
      }
    }

    return json(env, 500, { error: "transaction_failed", detail: String(lastError) });
  }
};