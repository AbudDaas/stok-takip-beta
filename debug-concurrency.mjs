import worker from "./loyalty-worker/worker.js";

const env = {
  FIREBASE_PROJECT_ID: "test-project",
  ALLOWED_ORIGIN: "https://bakkal.example.com"
};
const BIZ = "biz12345";

function formatFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === "string") out[k] = { stringValue: v };
    else if (typeof v === "number") out[k] = { doubleValue: v };
    else if (typeof v === "boolean") out[k] = { booleanValue: v };
    else if (v === null) out[k] = { nullValue: null };
    else out[k] = v;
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

class FirestoreMock {
  constructor() {
    this.store = new Map();
    this.calls = [];
    this.beginTxnCount = 0;
    this.commitCount = 0;
    this.failNextBeginTxn = false;
    this.failNextCommit = false;
    this.failNextRead = false;
    this.log = [];
  }

  async fetch(url, init) {
    const u = new URL(url);
    const path = u.pathname;
    this.calls.push({ url: path, method: init && init.method });

    if (url.includes("identitytoolkit.googleapis.com") && url.includes("/accounts:lookup")) {
      const body = init && init.body ? JSON.parse(init.body) : {};
      const identifier = body.identifier || "";
      if (identifier) {
        return { ok: true, status: 200, json: async () => ({ users: [{ localId: "uid-" + identifier.slice(0, 8), email: "user@example.com" }] }) };
      }
      return { ok: false, status: 400, json: async () => ({ error: { message: "INVALID_IDENTIFIER" } }) };
    }

    if (path.endsWith(":beginTransaction")) {
      this.beginTxnCount++;
      this.log.push(`beginTxn #${this.beginTxnCount}`);
      if (this.failNextBeginTxn) {
        this.failNextBeginTxn = false;
        return { ok: false, status: 500, json: async () => ({ error: { message: "begin failed" } }) };
      }
      return { ok: true, status: 200, json: async () => ({ transaction: "txn-" + this.beginTxnCount }) };
    }

    if (path.endsWith(":commit")) {
      this.commitCount++;
      this.log.push(`commit #${this.commitCount}`);
      if (this.failNextCommit) {
        this.failNextCommit = false;
        return { ok: false, status: 500, json: async () => ({ error: { message: "commit failed" } }) };
      }
      if (init && init.body) {
        try {
          const body = JSON.parse(init.body);
          if (body.writes) {
            for (const w of body.writes) {
              if (w.update) {
                const docPath = w.update.name.split("documents/")[1];
                this.store.set(docPath, {
                  name: w.update.name,
                  fields: w.update.fields,
                  updateTime: "2026-12-13T12:00:00.000Z"
                });
              }
            }
          }
        } catch {}
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }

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
          docs.push(doc);
        }
      }
      const text = docs.map((d) => JSON.stringify({ document: d })).join("\n");
      return { ok: true, status: 200, text: async () => text };
    }

    const match = path.match(/\/databases\/\(default\)\/documents\/(.+)$/);
    if (!match) {
      return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    }
    const docPath = match[1];
    const value = this.store.get(docPath);
    if (!value) {
      return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    }
    return { ok: true, status: 200, json: async () => value };
  }

  set(path, value) {
    this.store.set(path, { name: `projects/test-project/databases/(default)/documents/${path}`, fields: formatFields(value), updateTime: "2026-12-13T12:00:00.000Z" });
  }

  setCollection(path, docs) {
    const arr = Array.isArray(docs) ? docs : (docs.documents || []);
    for (const doc of arr) {
      const docPath = doc.name ? doc.name.split("documents/")[1] : `${path}/${doc.id || "doc"}`;
      this.store.set(docPath, doc);
    }
  }
}

const originalFetch = globalThis.fetch;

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

async function withBusinessAccess(mock, role = "owner") {
  mock.set(`isletmeler/${BIZ}`, { businessName: "Test Bakkal" });
  mock.set(`isletmeler/${BIZ}/users/uid-token`, {
    uid: "uid-token", role, isActive: true, businessId: BIZ
  });
}

async function main() {
  // Test 1: two simultaneous claims
  console.log("=== Test: two simultaneous claims ===");
  {
    const mock = new FirestoreMock();
    await withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "CONC1", loyaltyStamp: false, loyaltyClaimedBy: null,
        shopName: "Test Bakkal", brandColor: "#2563eb", loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/process-claim", body: { businessId: BIZ, code: "CONC1", name: "Ali" } },
      { path: "/api/loyalty/process-claim", body: { businessId: BIZ, code: "CONC1", name: "Veli" } }
    ]);
    for (const r of results) {
      const b = await r.json().catch(() => ({}));
      console.log(`  status=${r.status}`, JSON.stringify(b));
    }
    console.log(`  commitCount=${mock.commitCount}, beginTxnCount=${mock.beginTxnCount}`);
    console.log(`  call log:`, mock.log.join(" -> "));
    console.log(`  store sales/s1:`, JSON.stringify(mock.store.get(`isletmeler/${BIZ}/sales/s1`)));
  }

  // Test 2: same idempotency key + same payload
  console.log("\n=== Test: same idempotency key + same payload ===");
  {
    const mock = new FirestoreMock();
    await withBusinessAccess(mock);
    mock.setCollection(`isletmeler/${BIZ}/sales`, [
      makeDoc(`isletmeler/${BIZ}/sales/s1`, {
        loyaltyCode: "IDEME", loyaltyStamp: false, loyaltyClaimedBy: null,
        shopName: "Test Bakkal", brandColor: "#2563eb", loyaltyStampGoal: 5
      })
    ]);
    mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
    mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

    const key = "idem-conc-key";
    const body = { businessId: BIZ, code: "IDEME", name: "Ali" };
    const results = await callConcurrent(mock, [
      { path: "/api/loyalty/process-claim", body, key },
      { path: "/api/loyalty/process-claim", body, key }
    ]);
    for (const r of results) {
      const b = await r.json().catch(() => ({}));
      console.log(`  status=${r.status}`, JSON.stringify(b));
    }
    console.log(`  commitCount=${mock.commitCount}, beginTxnCount=${mock.beginTxnCount}`);
    console.log(`  call log:`, mock.log.join(" -> "));
  }

  // Test 3: completed sale + concurrent release
  console.log("\n=== Test: completed sale + concurrent release ===");
  {
    const mock = new FirestoreMock();
    await withBusinessAccess(mock);
    const codeHash = await (await crypto.subtle.digest("SHA-256", new TextEncoder().encode("RW-COMP"))).then(buf => Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join(""));
    const future = new Date(Date.now() + 86400000).toISOString();
    mock.setDoc = (path, value) => {
      mock.store.set(path, { name: `projects/test-project/databases/(default)/documents/${path}`, fields: formatFields(value), updateTime: "2026-12-13T12:00:00.000Z" });
    };
    mock.setDoc(`isletmeler/${BIZ}/rewardCodes/${codeHash}`, {
      rewardCode: "RW-COMP", status: "redeemed", reservationId: "res-comp",
      reservationExpiresAt: future, customerId: "c1", rewardText: "Su", expiresAt: future, businessId: BIZ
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
    for (const r of results) {
      const b = await r.json().catch(() => ({}));
      console.log(`  status=${r.status}`, JSON.stringify(b));
    }
    console.log(`  commitCount=${mock.commitCount}, beginTxnCount=${mock.beginTxnCount}`);
    console.log(`  call log:`, mock.log.join(" -> "));
  }
}

main().catch(e => { console.error(e); process.exit(1); });
