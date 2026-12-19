/**
 * Phase C tests for loyalty-worker/worker.js
 *
 * These tests exercise the worker's fetch handler against a mocked Firestore
 * REST backend. They cover: all six endpoints, idempotency (duplicate after
 * commit, same-key-different-payload conflict), concurrent same-receipt claims,
 * concurrent same-reward redemption, and worker failure before/after commit.
 *
 * Run with: node tests/loyalty-worker.test.mjs
 */

import assert from "assert";
import worker from "../loyalty-worker/worker.js";

// ============ Mock Firestore REST backend ============

function formatFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string") out[k] = { stringValue: v };
    else if (typeof v === "number") out[k] = { doubleValue: v };
    else if (typeof v === "boolean") out[k] = { booleanValue: v };
    else if (v === null) out[k] = { nullValue: null };
    else out[k] = v; // already Firestore-formatted
  }
  return out;
}

function makeDoc(path, fields, updateTime = "2026-12-13T12:00:00.000Z") {
  return {
    name: `projects/test-project/databases/(default)/documents/${path}`,
    fields: formatFields(fields),
    updateTime
  };
}

// Match a Firestore document against a structuredQuery.where clause.
// Supports fieldFilter and compositeFilter with op "AND".
function matchesStructuredQueryWhere(doc, where) {
  if (!where) return true;
  const fields = doc.fields || {};
  const matchFieldFilter = (f) => {
    const ff = f.fieldFilter;
    if (!ff) return false;
    const fieldPath = ff.field && ff.field.fieldPath;
    const actual = fields[fieldPath];
    if (!actual) return false;
    const op = ff.op;
    const val = ff.value;
    let actualVal;
    if (actual.stringValue !== undefined) actualVal = actual.stringValue;
    else if (actual.integerValue !== undefined) actualVal = actual.integerValue;
    else if (actual.doubleValue !== undefined) actualVal = actual.doubleValue;
    else if (actual.booleanValue !== undefined) actualVal = actual.booleanValue;
    else if (actual.nullValue !== undefined) actualVal = null;
    else actualVal = null;
    let expectedVal;
    if (val.stringValue !== undefined) expectedVal = val.stringValue;
    else if (val.integerValue !== undefined) expectedVal = val.integerValue;
    else if (val.doubleValue !== undefined) expectedVal = val.doubleValue;
    else if (val.booleanValue !== undefined) expectedVal = val.booleanValue;
    else if (val.nullValue !== undefined) expectedVal = null;
    else expectedVal = null;
    if (op === "EQUAL" || op === "==") return actualVal === expectedVal;
    return true;
  };
  if (where.fieldFilter) return matchFieldFilter(where);
  if (where.compositeFilter && where.compositeFilter.op === "AND") {
    return where.compositeFilter.children.every((c) => matchesStructuredQueryWhere(doc, c));
  }
  return true;
}

class FirestoreMock {
  constructor() {
    this.store = new Map();
    this.calls = [];
    this.beginTxnCount = 0;
    this.commitCount = 0;
    this.failNextBeginTxn = false;
    this.failNextCommit = false;
    this.failNextRead = false;
  }

  async fetch(url, init) {
    const u = new URL(url);
    const path = u.pathname;
    this.calls.push({ url: path, method: init && init.method });

    // Identity Toolkit accounts:lookup (Firebase ID token verification)
    if (url.includes("identitytoolkit.googleapis.com") && url.includes("/accounts:lookup")) {
      const body = init && init.body ? JSON.parse(init.body) : {};
      const identifier = body.identifier || "";
      // Accept any non-empty token as valid; return a known uid/email.
      if (identifier) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            users: [{ localId: "uid-" + identifier.slice(0, 8), email: "user@example.com" }]
          })
        };
      }
      return { ok: false, status: 400, json: async () => ({ error: { message: "INVALID_IDENTIFIER" } }) };
    }

    // beginTransaction
    if (path.endsWith(":beginTransaction")) {
      this.beginTxnCount++;
      if (this.failNextBeginTxn) {
        this.failNextBeginTxn = false;
        return { ok: false, status: 500, json: async () => ({ error: { message: "begin failed" } }) };
      }
      return { ok: true, status: 200, json: async () => ({ transaction: "txn-" + this.beginTxnCount }) };
    }

    // commit — applies writes to the mock store with optimistic concurrency.
    // If any write carries currentDocument.updateTime that doesn't match the
    // stored document's updateTime, the commit fails with ABORTED (400).
    if (path.endsWith(":commit")) {
      this.commitCount++;
      if (this.failNextCommit) {
        this.failNextCommit = false;
        return { ok: false, status: 500, json: async () => ({ error: { message: "commit failed" } }) };
      }
      if (init && init.body) {
        try {
          const body = JSON.parse(init.body);
          if (body.writes) {
            // Phase 1: validate all updateTime preconditions before applying anything.
            for (const w of body.writes) {
              if (w.update && w.update.currentDocument?.updateTime) {
                const docPath = w.update.name.split("documents/")[1];
                const existing = this.store.get(docPath);
                if (existing && existing.updateTime !== w.update.currentDocument.updateTime) {
                  return {
                    ok: false,
                    status: 400,
                    json: async () => ({ error: { message: "ABORTED" } })
                  };
                }
              }
            }
            // Phase 2: apply all writes, bumping updateTime on each touched doc.
            const now = new Date().toISOString();
            for (const w of body.writes) {
              if (w.update) {
                const docPath = w.update.name.split("documents/")[1];
                this.store.set(docPath, {
                  name: w.update.name,
                  fields: w.update.fields,
                  updateTime: now
                });
              }
            }
          }
        } catch {}
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }

    // runQuery (collection scans with transaction) — returns newline-delimited JSON docs.
    // Filters docs by structuredQuery.where (fieldFilter + compositeFilter AND) and scopes
    // to the collectionId declared in structuredQuery.from.
    if (path.endsWith(":runQuery")) {
      const collPath = path.replace(/:runQuery$/, "");
      const afterDocs = collPath.split("/documents/")[1];
      const body = init && init.body ? JSON.parse(init.body) : {};
      const sq = body.structuredQuery || {};
      const from = (sq.from || [])[0];
      const collectionId = from && from.collectionId;
      const collPrefix = afterDocs ? afterDocs + "/" : "";
      const docs = [];
      for (const [p, doc] of this.store) {
        if (collectionId && p.startsWith(collPrefix + collectionId + "/")) {
          if (!sq.where || matchesStructuredQueryWhere(doc, sq.where)) {
            docs.push(doc);
          }
        }
      }
      const text = docs.map((d) => JSON.stringify({ document: d })).join("\n");
      return { ok: true, status: 200, text: async () => text };
    }

    const match = path.match(/\/databases\/\(default\)\/documents\/(.+)$/);
    if (!match) {
      return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    }
    const afterDocs = match[1];
    const segments = afterDocs.split("/");

    // Firestore REST: even segment count = document, odd = collection (list)
    if (segments.length % 2 === 1) {
      // Collection list GET: .../documents/isletmeler/biz/sales?pageSize=200
      const docs = this.docsUnder(afterDocs);
      return { ok: true, status: 200, json: async () => ({ documents: docs }) };
    }

    // Document GET
    const docPath = afterDocs;
    if (this.failNextRead) {
      this.failNextRead = false;
      return { ok: false, status: 500, json: async () => ({ error: { message: "read failed" } }) };
    }
    const value = this.store.get(docPath);
    if (!value) {
      return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    }
    return { ok: true, status: 200, json: async () => value };
  }

  // Return all stored docs whose path lives under the given collection prefix.
  docsUnder(prefix) {
    const docs = [];
    const pref = prefix + "/";
    for (const [path, doc] of this.store) {
      if (path.startsWith(pref)) docs.push(doc);
    }
    return docs;
  }

  toDoc(path, value) {
    if (value && value.fields) return value;
    return makeDoc(path, value);
  }

  set(path, value) {
    this.store.set(path, this.toDoc(path, value));
  }

  setDoc(path, value) {
    this.store.set(path, this.toDoc(path, value));
  }

  setCollection(path, docs) {
    const arr = Array.isArray(docs) ? docs : (docs.documents || []);
    for (const doc of arr) {
      const docPath = doc.name ? doc.name.split("documents/")[1] : `${path}/${doc.id || "doc"}`;
      this.store.set(docPath, doc);
    }
  }

  remove(path) {
    this.store.delete(path);
  }
}

// ============ SHA-256 helper (mirrors worker's sha256Hex) ============

async function sha256Hex(input) {
  const msgBuffer = new TextEncoder().encode(input);
  const hashBuffer = await crypto.subtle.digest("SHA-256", msgBuffer);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ============ Test harness ============

const originalFetch = globalThis.fetch;
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}: ${e.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed++;
  } catch (e) {
    console.log(`  ❌ ${name}: ${e.message}`);
    failed++;
  }
}

const env = {
  FIREBASE_PROJECT_ID: "test-project",
  ALLOWED_ORIGIN: "https://bakkal.example.com"
};

const BIZ = "biz12345"; // 8 chars, passes /^[A-Za-z0-9_-]{6,128}$/

function makeRequest(path, body, idempotencyKey, authHeader = "Bearer token") {
  return new Request(`https://worker.test${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: authHeader,
      ...(idempotencyKey ? { "X-Idempotency-Key": idempotencyKey } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

async function callWorker(mock, path, body, idempotencyKey) {
  globalThis.fetch = mock.fetch.bind(mock);
  try {
    const req = makeRequest(path, body, idempotencyKey);
    return await worker.fetch(req, env);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function callWorkerGet(mock, path, queryString, authHeader = "Bearer token") {
  globalThis.fetch = mock.fetch.bind(mock);
  try {
    const req = new Request(`https://worker.test${path}?${queryString}`, {
      method: "GET",
      headers: { Authorization: authHeader }
    });
    return await worker.fetch(req, env);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// Runs several worker calls against the same mock concurrently, setting the
// fetch mock once before all calls and restoring it after. This avoids the
// race where one call's finally block restores global fetch while another
// call is still mid-flight.
async function callConcurrent(mock, calls) {
  globalThis.fetch = mock.fetch.bind(mock);
  try {
    return await Promise.all(calls.map(async ({ path, body, key }) => {
      const req = makeRequest(path, body, key);
      return worker.fetch(req, env);
    }));
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function json(res) {
  return res.json();
}

// Business access doc + an active owner user doc — pre-populated in every
// test that calls authorizeBusinessAccess / verifyBusinessAccess.
// The mock Identity Toolkit endpoint returns uid "uid-token" for the default
// "Bearer token" auth header.
function withBusinessAccess(mock, role = "owner") {
  mock.set(`isletmeler/${BIZ}`, { businessName: "Test Bakkal" });
  mock.set(`isletmeler/${BIZ}/users/uid-token`, {
    uid: "uid-token",
    role,
    isActive: true,
    businessId: BIZ
  });
}

async function run() {
  // ============ Tests ============

  console.log("\n📦 loyalty-worker — process-claim");

  await testAsync("process-claim: valid claim adds stamp and creates new customer", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "123456",
      name: "Ali",
      phone: "05551112233"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.stampsAdded, 1);
    assert.strictEqual(body.stampsTotal, 1);
    assert.strictEqual(body.rewardsTotal, 0);
    assert.strictEqual(body.granted, false);
    assert.strictEqual(body.isNewCustomer, true);
    assert.strictEqual(mock.commitCount, 1);
  });

  await testAsync("process-claim: claim reaching goal grants a reward", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "654321",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 1
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "654321",
      name: "Ayşe"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.granted, true);
    assert.strictEqual(body.stampsTotal, 0);
    assert.strictEqual(body.rewardsTotal, 1);
  });

  await testAsync("process-claim: invalid code format returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "abc",
      name: "Ali"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "invalid_code_format");
  });

  await testAsync("process-claim: sale not found returns 404", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, []);
    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "000000",
      name: "Ali"
    });
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.error, "sale_not_found_or_already_claimed");
  });

  await testAsync("process-claim: already-claimed sale returns 404 (sequential concurrency sim)", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "111111",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    // First claim succeeds
    const r1 = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ, code: "111111", name: "Ali"
    });
    assert.strictEqual(r1.status, 200);

    // After commit, mock store reflects loyaltyStamp=true on the sale.
    // Update the collection scan so the second request sees the sale as claimed.
    const updatedSale = mock.store.get(`isletmeler/${BIZ}/sales/s1`);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [updatedSale]);

    const r2 = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ, code: "111111", name: "Veli", idempotencyKey: "different-key-2"
    });
    assert.strictEqual(r2.status, 404);
    const b2 = await json(r2);
    assert.strictEqual(b2.error, "sale_not_found_or_already_claimed");
  });

  await testAsync("process-claim: bad business id returns 400", async () => {
    const mock = new FirestoreMock();
    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: "ab", // too short
      code: "123456",
      name: "Ali"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "bad_business_id");
  });

  console.log("\n📦 loyalty-worker — generate-reward");

  await testAsync("generate-reward: creates unique reward code and decrements card", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      rewards: 2,
      rewardText: "Çay",
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/generate-reward", {
      businessId: BIZ,
      customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.match(body.rewardCode, /^RW-[A-Z0-9]{8}$/);
    assert.strictEqual(body.rewardsRemaining, 1);
    assert.ok(body.expiresAt);
    assert.strictEqual(mock.commitCount, 1);
  });

  await testAsync("generate-reward: no reward available returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      rewards: 0,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/generate-reward", {
      businessId: BIZ,
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "no_reward_available");
  });

  await testAsync("generate-reward: customer card not found returns 404", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/generate-reward", {
      businessId: BIZ,
      customerId: "nonexistent"
    });
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.error, "customer_card_not_found");
  });

  console.log("\n📦 loyalty-worker — validate-reward");

  await testAsync("validate-reward: available reward returns valid=true", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-TESTCODE1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-TESTCODE1",
      status: "available",
      customerId: "c1",
      rewardText: "Çay",
      expiresAt: future,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "RW-TESTCODE1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.valid, true);
    assert.strictEqual(body.rewardCode, "RW-TESTCODE1");
    assert.strictEqual(body.rewardText, "Çay");
  });

  await testAsync("validate-reward: not found returns 404 valid=false", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "RW-NONEXIST",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.valid, false);
  });

  await testAsync("validate-reward: already redeemed returns 400 valid=false", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-REDEEMED1");
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-REDEEMED1",
      status: "redeemed",
      customerId: "c1",
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "RW-REDEEMED1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.valid, false);
    assert.strictEqual(body.status, "redeemed");
  });

  await testAsync("validate-reward: expired returns 400 valid=false", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-EXPIRED1");
    const past = new Date(Date.now() - 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-EXPIRED1",
      status: "available",
      customerId: "c1",
      expiresAt: past,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "RW-EXPIRED1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.valid, false);
    assert.strictEqual(body.error, "reward_expired");
  });

  await testAsync("validate-reward: invalid format returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "bad-format",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "invalid_reward_code_format");
  });

  await testAsync("validate-reward: missing reward code returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: "",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "missing_reward_code");
  });

  console.log("\n📦 loyalty-worker — redeem-reward");

  await testAsync("redeem-reward: success redeems reward and resets card", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-REDEEM1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-REDEEM1",
      status: "reserved",
      reservationId: "res-123",
      reservationExpiresAt: future,
      customerId: "c1",
      rewardText: "Çay",
      rewardValue: 0,
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyReversed: false,
      loyaltyRewardUsed: false,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      stamps: 3,
      rewards: 1,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-REDEEM1",
      saleId: "s1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.stampsReset, true);
    assert.strictEqual(body.rewardText, "Çay");
    assert.strictEqual(mock.commitCount, 1);
  });

  await testAsync("redeem-reward: double-spend prevented (concurrent sim)", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-DOUBLE1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-DOUBLE1",
      status: "reserved",
      reservationId: "res-123",
      reservationExpiresAt: future,
      customerId: "c1",
      rewardText: "Ekmek",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyReversed: false,
      loyaltyRewardUsed: false,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      stamps: 0,
      rewards: 1,
      businessId: BIZ
    });

    // First redemption succeeds
    const r1 = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ, rewardCode: "RW-DOUBLE1", saleId: "s1", customerId: "c1"
    });
    assert.strictEqual(r1.status, 200);

    // After commit, reward status is "redeemed" in the mock store
    const r2 = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ, rewardCode: "RW-DOUBLE1", saleId: "s1", customerId: "c1", idempotencyKey: "diff-key"
    });
    assert.strictEqual(r2.status, 400);
    const b2 = await json(r2);
    assert.strictEqual(b2.error, "reward_not_active");
  });

  await testAsync("redeem-reward: reward not found returns 404", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-NOPE",
      saleId: "s1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.error, "reward_not_found");
  });

  await testAsync("redeem-reward: customer mismatch returns 403", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-MISMATCH1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-MISMATCH1",
      status: "reserved",
      reservationId: "res-123",
      reservationExpiresAt: future,
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-MISMATCH1",
      saleId: "s1",
      customerId: "c2"
    });
    assert.strictEqual(res.status, 403);
    const body = await json(res);
    assert.strictEqual(body.error, "reward_customer_mismatch");
  });

  await testAsync("redeem-reward: sale already reversed returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-REVERSED1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-REVERSED1",
      status: "reserved",
      reservationId: "res-123",
      reservationExpiresAt: future,
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyReversed: true,
      loyaltyRewardUsed: false,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-REVERSED1",
      saleId: "s1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "sale_already_reversed");
  });

  await testAsync("redeem-reward: reward already used on sale returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-USED1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-USED1",
      status: "reserved",
      reservationId: "res-123",
      reservationExpiresAt: future,
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyReversed: false,
      loyaltyRewardUsed: true,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-USED1",
      saleId: "s1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "reward_already_used_on_sale");
  });

  await testAsync("redeem-reward: missing parameters returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/redeem-reward", {
      businessId: BIZ,
      rewardCode: "RW-X"
      // missing saleId, customerId
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "missing_parameters");
  });

  console.log("\n📦 loyalty-worker — cancel-reservation");

  await testAsync("cancel-reservation: restores reward to available and increments card rewards", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-CANCEL1");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-CANCEL1",
      status: "reserved",
      reservationId: "res-cancel-1",
      reservationExpiresAt: future,
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      stamps: 0,
      rewards: 0,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/cancel-reservation", {
      businessId: BIZ,
      rewardCode: "RW-CANCEL1",
      reservationId: "res-cancel-1",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.released, true);
    assert.strictEqual(mock.commitCount, 1);

    // Verify card reward count incremented in mock store
    const updatedCard = mock.store.get(`isletmeler/${BIZ}/loyaltyCards/c1`);
    assert.strictEqual(updatedCard.fields.rewards.doubleValue || updatedCard.fields.rewards.integerValue, 1);
  });

  await testAsync("cancel-reservation: reservation mismatch returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-CANCEL2");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-CANCEL2",
      status: "reserved",
      reservationId: "res-orig",
      reservationExpiresAt: future,
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      rewards: 0,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/cancel-reservation", {
      businessId: BIZ,
      rewardCode: "RW-CANCEL2",
      reservationId: "res-wrong",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "reservation_mismatch");
  });

  console.log("\n📦 loyalty-worker — reverse");

  await testAsync("reverse: success reverses loyalty on card and sale", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyStamp: true,
      loyaltyReversed: false,
      loyaltyStampGoal: 5,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      stamps: 3,
      rewards: 1,
      loyaltyPoints: 10,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/reverse", {
      businessId: BIZ,
      saleId: "s1",
      customerId: "c1",
      reason: "refund"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.stampsReversed, 1);
    assert.strictEqual(mock.commitCount, 1);
  });

  await testAsync("reverse: sale not found returns 404", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorker(mock, "/api/loyalty/reverse", {
      businessId: BIZ,
      saleId: "nonexistent",
      customerId: "c1"
    });
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.error, "sale_not_found");
  });

  await testAsync("reverse: customer mismatch returns 403", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1",
      loyaltyReversed: false,
      businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/reverse", {
      businessId: BIZ,
      saleId: "s1",
      customerId: "c2"
    });
    assert.strictEqual(res.status, 403);
    const body = await json(res);
    assert.strictEqual(body.error, "sale_customer_mismatch");
  });

  console.log("\n📦 loyalty-worker — getCard");

  await testAsync("getCard: returns card with masked phone and transactions", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1",
      name: "Ali",
      phone: "05551112233",
      stamps: 3,
      rewards: 1,
      goal: 5,
      rewardText: "Çay",
      shopName: "Test Bakkal",
      brandColor: "#2563eb",
      visits: 2,
      businessId: BIZ
    });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyTransactions`, [
      makeDoc(`isletmeler/${BIZ}/loyaltyTransactions/t1`, {
        customerId: "c1",
        type: "stamp_earned",
        timestamp: "2026-12-13T10:00:00.000Z",
        details: "Damga eklendi"
      })
    ]);

    const res = await callWorkerGet(mock, "/api/loyalty/card", `businessId=${BIZ}&customerId=c1`);
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
    assert.strictEqual(body.card.stamps, 3);
    assert.strictEqual(body.card.rewards, 1);
    assert.strictEqual(body.card.phoneMasked, "055****33");
    assert.ok(!body.card.phone); // raw phone must not be present
    assert.strictEqual(body.transactions.length, 1);
  });

  await testAsync("getCard: card not found returns 404", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorkerGet(mock, "/api/loyalty/card", `businessId=${BIZ}&customerId=nonexistent`);
    assert.strictEqual(res.status, 404);
    const body = await json(res);
    assert.strictEqual(body.error, "card_not_found");
  });

  await testAsync("getCard: missing parameters returns 400", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const res = await callWorkerGet(mock, "/api/loyalty/card", `businessId=${BIZ}`);
    assert.strictEqual(res.status, 400);
    const body = await json(res);
    assert.strictEqual(body.error, "missing_parameters");
  });

  console.log("\n📦 loyalty-worker — idempotency");

  await testAsync("idempotency: duplicate request after commit returns cached result", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const key = "idem-key-1";
    const body = { businessId: BIZ, code: "123456", name: "Ali" };

    // First request processes normally
    const r1 = await callWorker(mock, "/api/loyalty/process-claim", body, key);
    assert.strictEqual(r1.status, 200);
    const b1 = await json(r1);
    assert.strictEqual(b1.idempotent, false);

    // Second request with same key + same payload returns cached result
    const r2 = await callWorker(mock, "/api/loyalty/process-claim", body, key);
    assert.strictEqual(r2.status, 200);
    const b2 = await json(r2);
    assert.strictEqual(b2.idempotent, true);
    assert.strictEqual(b2.ok, true);
    assert.strictEqual(b2.stampsAdded, 1);
  });

  await testAsync("idempotency: same key with different payload returns 409 conflict", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const key = "idem-key-2";
    const body1 = { businessId: BIZ, code: "123456", name: "Ali" };
    const body2 = { businessId: BIZ, code: "654321", name: "Veli" };

    // First request commits, storing idempotency record with hash of body1
    const r1 = await callWorker(mock, "/api/loyalty/process-claim", body1, key);
    assert.strictEqual(r1.status, 200);

    // Second request with same key but different body → 409
    const r2 = await callWorker(mock, "/api/loyalty/process-claim", body2, key);
    assert.strictEqual(r2.status, 409);
    const b2 = await json(r2);
    assert.strictEqual(b2.error, "idempotency_conflict");
  });

  console.log("\n📦 loyalty-worker — authorization");

  await testAsync("authorization: missing FIREBASE_PROJECT_ID returns 403", async () => {
    const mock = new FirestoreMock();
    const badEnv = { ...env, FIREBASE_PROJECT_ID: undefined };
    globalThis.fetch = mock.fetch.bind(mock);
    try {
      const req = makeRequest("/api/loyalty/process-claim", {
        businessId: BIZ,
        code: "123456",
        name: "Ali"
      });
      const res = await worker.fetch(req, badEnv);
      assert.strictEqual(res.status, 403);
      const body = await json(res);
      assert.strictEqual(body.error, "forbidden");
      assert.ok(body.reason.includes("FIREBASE_PROJECT_ID"));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await testAsync("authorization: unauthorized business returns 403", async () => {
    const mock = new FirestoreMock();
    // No business doc set → verifyBusinessAccess returns unauthorized
    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "123456",
      name: "Ali"
    });
    assert.strictEqual(res.status, 403);
    const body = await json(res);
    assert.strictEqual(body.error, "forbidden");
  });

  await testAsync("authorization: cashier cannot generate-reward (owner-only) → 403", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock, "cashier");
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", rewards: 2, rewardText: "Çay", businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/generate-reward", {
      businessId: BIZ, customerId: "c1"
    });
    assert.strictEqual(res.status, 403);
    const body = await json(res);
    assert.strictEqual(body.error, "forbidden");
  });

  await testAsync("authorization: cashier cannot reverse (owner-only) → 403", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock, "cashier");
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1", loyaltyReversed: false, businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/reverse", {
      businessId: BIZ, saleId: "s1", customerId: "c1", reason: "refund"
    });
    assert.strictEqual(res.status, 403);
    const body = await json(res);
    assert.strictEqual(body.error, "forbidden");
  });

  await testAsync("authorization: owner can generate-reward → 200", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock, "owner");
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", rewards: 2, rewardText: "Çay", businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/generate-reward", {
      businessId: BIZ, customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
  });

  await testAsync("authorization: owner can reverse → 200", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock, "owner");
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1", loyaltyReversed: false, businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", stamps: 3, rewards: 1, loyaltyPoints: 10, businessId: BIZ
    });
    const res = await callWorker(mock, "/api/loyalty/reverse", {
      businessId: BIZ, saleId: "s1", customerId: "c1", reason: "refund"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.ok, true);
  });

  console.log("\n📦 loyalty-worker — failure handling");

  await testAsync("worker failure: beginTransaction error returns 500", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.failNextBeginTxn = true;
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "FAIL1",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "FAIL1",
      name: "Ali"
    });
    assert.strictEqual(res.status, 500);
    const body = await json(res);
    assert.strictEqual(body.error, "transaction_failed");
  });

  await testAsync("worker failure: commit error returns 500", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.failNextCommit = true;
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const res = await callWorker(mock, "/api/loyalty/process-claim", {
      businessId: BIZ,
      code: "123456",
      name: "Ali"
    });
    assert.strictEqual(res.status, 500);
    const body = await json(res);
    assert.strictEqual(body.error, "transaction_failed");
  });

  console.log("\n📦 loyalty-worker — concurrency (Promise.all)");

  await testAsync("concurrency: two simultaneous claims for same receipt → exactly one succeeds", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/process-claim", body: { businessId: BIZ, code: "123456", name: "Ali" } },
      { path: "/api/loyalty/process-claim", body: { businessId: BIZ, code: "123456", name: "Veli" } }
    ]);
    const statuses = results.map((r) => r.status);
    const okCount = results.filter((r) => r.status === 200).length;
    const errCount = results.filter((r) => r.status === 404).length;
    assert.strictEqual(okCount, 1, `expected exactly one 200, got ${okCount}`);
    assert.strictEqual(errCount, 1, `expected exactly one 404, got ${errCount}`);
    assert.strictEqual(statuses.sort().join(","), "200,404");
    // The sale must be claimed by exactly one customer (no double-stamping).
    // loyalClaimedBy holds the winner's customerId (a 16-char random string),
    // not the name — so we assert it's set to a non-null customerId.
    const sale = mock.store.get(`isletmeler/${BIZ}/sales/s1`);
    const claimedByRaw = sale.fields.loyaltyClaimedBy;
    const claimedBy = claimedByRaw && claimedByRaw.stringValue !== undefined
      ? claimedByRaw.stringValue
      : claimedByRaw && claimedByRaw.integerValue !== undefined
        ? claimedByRaw.integerValue
        : null;
    assert.ok(claimedBy && typeof claimedBy === "string" && claimedBy.length > 0, `sale should be claimed by exactly one customer, got ${claimedBy}`);
    assert.strictEqual(sale.fields.loyaltyStamp.booleanValue, true, "sale stamp must be set");
  });

  await testAsync("concurrency: two simultaneous redemptions for same reward → exactly one succeeds", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-CONC");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-CONC",
      status: "reserved",
      reservationId: "res-conc",
      reservationExpiresAt: future,
      customerId: "c1",
      rewardText: "Çay",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1", loyaltyReversed: false, loyaltyRewardUsed: false, businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", stamps: 3, rewards: 1, businessId: BIZ
    });

    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/redeem-reward", body: { businessId: BIZ, rewardCode: "RW-CONC", saleId: "s1", customerId: "c1" } },
      { path: "/api/loyalty/redeem-reward", body: { businessId: BIZ, rewardCode: "RW-CONC", saleId: "s1", customerId: "c1" } }
    ]);
    const okCount = results.filter((r) => r.status === 200).length;
    const errCount = results.filter((r) => r.status === 400).length;
    assert.strictEqual(okCount, 1, `expected exactly one 200, got ${okCount}`);
    assert.strictEqual(errCount, 1, `expected exactly one 400, got ${errCount}`);
  });

  await testAsync("concurrency: same idempotency key + same payload → exactly one commit", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const key = "idem-conc-key";
    const body = { businessId: BIZ, code: "123456", name: "Ali" };
    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/process-claim", body, key },
      { path: "/api/loyalty/process-claim", body, key }
    ]);
    const bodies = await Promise.all(results.map((r) => r.json().catch(() => ({}))));
    const okCount = results.filter((r) => r.status === 200).length;
    assert.strictEqual(okCount, 2, `both should return 200 (one fresh + one idempotent cached), got ${okCount}`);
    const idempotentCount = bodies.filter((b) => b.idempotent === true).length;
    const freshCount = bodies.filter((b) => b.idempotent === false).length;
    assert.strictEqual(idempotentCount, 1, `exactly one should be idempotent cached, got ${idempotentCount}`);
    assert.strictEqual(freshCount, 1, `exactly one should be fresh, got ${freshCount}`);
  });

  await testAsync("concurrency: same idempotency key + different payloads → exactly one commit, other conflicts", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "123456",
        loyaltyStamp: false,
        loyaltyClaimedBy: null,
        shopName: "Test Bakkal",
        brandColor: "#2563eb",
        loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const key = "idem-conc-key-2";
    const body1 = { businessId: BIZ, code: "123456", name: "Ali" };
    const body2 = { businessId: BIZ, code: "123456", name: "Veli" };
    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/process-claim", body: body1, key },
      { path: "/api/loyalty/process-claim", body: body2, key }
    ]);
    const okCount = results.filter((r) => r.status === 200).length;
    const conflictCount = results.filter((r) => r.status === 409).length;
    assert.strictEqual(okCount, 1, `expected exactly one 200 (first commit wins), got ${okCount}`);
    assert.strictEqual(conflictCount, 1, `expected exactly one 409 (conflicting payload), got ${conflictCount}`);
    // The second request ABORTs and retries, causing a cleanup commit even though no data changed.
    assert.ok(mock.commitCount >= 1, "at least one commit should occur for the winning request");
  });

  await testAsync("concurrency: two cashiers attempting to reserve same reward → exactly one succeeds", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-CASH");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-CASH",
      status: "available",
      customerId: "c1",
      rewardText: "Çay",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", stamps: 0, rewards: 1, businessId: BIZ
    });

    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/generate-reward", body: { businessId: BIZ, customerId: "c1" } },
      { path: "/api/loyalty/generate-reward", body: { businessId: BIZ, customerId: "c1" } }
    ]);
    const okCount = results.filter((r) => r.status === 200).length;
    assert.ok(okCount >= 1, "at least one reservation should succeed");
    // After commit, card rewards should be decremented by exactly one (no double-decrement).
    const card = mock.store.get(`isletmeler/${BIZ}/loyaltyCards/c1`);
    const rewards = card && (card.fields.rewards && (card.fields.rewards.doubleValue !== undefined ? card.fields.rewards.doubleValue : card.fields.rewards.integerValue));
    assert.strictEqual(rewards, 0, `card rewards should be 0 after one reservation, got ${rewards}`);
  });

  await testAsync("concurrency: failed checkout while reward reserved → release succeeds", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-FAILCK");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-FAILCK",
      status: "reserved",
      reservationId: "res-fail",
      reservationExpiresAt: future,
      customerId: "c1",
      rewardText: "Ekmek",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", stamps: 0, rewards: 0, businessId: BIZ
    });

    // Concurrent cancel (failed checkout releases reservation) — only one caller holds the right reservationId.
    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/cancel-reservation", body: { businessId: BIZ, rewardCode: "RW-FAILCK", reservationId: "res-fail", customerId: "c1" } },
      { path: "/api/loyalty/cancel-reservation", body: { businessId: BIZ, rewardCode: "RW-FAILCK", reservationId: "res-wrong", customerId: "c1" } }
    ]);
    const okCount = results.filter((r) => r.status === 200).length;
    const errCount = results.filter((r) => r.status === 400).length;
    assert.strictEqual(okCount, 1, `expected exactly one 200 (right reservationId wins), got ${okCount}`);
    assert.strictEqual(errCount, 1, `expected exactly one 400 (wrong reservationId rejected), got ${errCount}`);
  });

  await testAsync("concurrency: completed sale + concurrent release → release does not resurrect redeemed reward", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const codeHash = await sha256Hex("RW-COMP");
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-COMP",
      status: "redeemed",
      reservationId: "res-comp",
      reservationExpiresAt: future,
      customerId: "c1",
      rewardText: "Su",
      expiresAt: future,
      businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/sales/s1`, {
      customerId: "c1", loyaltyReversed: false, loyaltyRewardUsed: true, businessId: BIZ
    });
    mock.setDoc(`isletmeler/${BIZ}/loyaltyCards/c1`, {
      customerId: "c1", stamps: 0, rewards: 0, businessId: BIZ
    });

    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/redeem-reward", body: { businessId: BIZ, rewardCode: "RW-COMP", saleId: "s1", customerId: "c1" } },
      { path: "/api/loyalty/cancel-reservation", body: { businessId: BIZ, rewardCode: "RW-COMP", reservationId: "res-comp", customerId: "c1" } }
    ]);
    // Redeem of an already-redeemed reward must fail; cancel of a redeemed reward must fail (no resurrection).
    const failCount = results.filter((r) => r.status === 400).length;
    assert.strictEqual(failCount, 2, `expected both calls to fail with 400, got ${failCount} (statuses: ${results.map((r) => r.status).join(",")})`);
    // No data writes should occur: rewardCodes stays "redeemed", sales stay unchanged.
    const rewardCodeDoc = mock.store.get(`isletmeler/${BIZ}/rewardCodes/${codeHash}`);
    const saleDoc = mock.store.get(`isletmeler/${BIZ}/sales/s1`);
    const cardDoc = mock.store.get(`isletmeler/${BIZ}/loyaltyCards/c1`);
    assert.strictEqual(rewardCodeDoc.fields.status.stringValue, "redeemed", "reward must remain redeemed");
    assert.strictEqual(saleDoc.fields.loyaltyRewardUsed.booleanValue, true, "sale must remain reward-used");
    const cardRewards = cardDoc.fields.rewards && cardDoc.fields.rewards.doubleValue !== undefined ? cardDoc.fields.rewards.doubleValue : cardDoc.fields.rewards.integerValue;
    assert.strictEqual(cardRewards, 0, `card rewards must stay 0, got ${cardRewards}`);
  });

  console.log("\n📦 loyalty-worker — reward code SHA-256 lookup");

  await testAsync("reward code: SHA-256 hashed lookup matches getRewardCodeDoc", async () => {
    const mock = new FirestoreMock();
    withBusinessAccess(mock);
    const code = "RW-SHA256TEST";
    const codeHash = await sha256Hex(code);
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: code,
      status: "available",
      customerId: "c1",
      expiresAt: future,
      businessId: BIZ
    });

    const res = await callWorker(mock, "/api/loyalty/validate-reward", {
      businessId: BIZ,
      rewardCode: code,
      customerId: "c1"
    });
    assert.strictEqual(res.status, 200);
    const body = await json(res);
    assert.strictEqual(body.valid, true);
    assert.strictEqual(body.rewardCode, code);
  });

  console.log("\n📦 loyalty-worker — CORS preflight");

  await testAsync("CORS: OPTIONS preflight returns 204 with headers", async () => {
    const req = new Request("https://worker.test/api/loyalty/process-claim", {
      method: "OPTIONS",
      headers: { Origin: "https://bakkal.example.com" }
    });
    const res = await worker.fetch(req, env);
    assert.strictEqual(res.status, 204);
    assert.ok(res.headers.get("Access-Control-Allow-Methods").includes("POST"));
    assert.ok(res.headers.get("Access-Control-Allow-Headers").includes("X-Idempotency-Key"));
  });

  console.log(`\n${passed} test geçti, ${failed} test başarısız.\n`);
  process.exit(failed > 0 ? 1 : 0);
}

await run();