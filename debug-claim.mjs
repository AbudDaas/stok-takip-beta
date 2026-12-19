import worker from "./loyalty-worker/worker.js";

const env = { FIREBASE_PROJECT_ID: "test-project", ALLOWED_ORIGIN: "https://bakkal.example.com" };
const BIZ = "biz12345";

class FirestoreMock {
  constructor() { this.store = new Map(); this.calls = []; }
  async fetch(url, init) {
    const u = new URL(url);
    const path = u.pathname;
    this.calls.push({ url: path, method: init && init.method });
    if (path.endsWith(":beginTransaction")) return { ok: true, status: 200, json: async () => ({ transaction: "txn-1" }) };
    if (path.endsWith(":commit")) { return { ok: true, status: 200, json: async () => ({}) }; }
    if (path.endsWith(":runQuery")) {
      const collPath = path.replace(/:runQuery$/, "");
      const afterDocs = collPath.split("/documents/")[1];
      const docs = this.docsUnder(afterDocs);
      const text = docs.map((d) => JSON.stringify({ document: d })).join("\n");
      return { ok: true, status: 200, text: async () => text };
    }
    const match = path.match(/\/databases\/\(default\)\/documents\/(.+)$/);
    if (!match) return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    const afterDocs = match[1];
    const value = this.store.get(afterDocs);
    if (!value) return { ok: false, status: 404, json: async () => ({ error: { message: "not found" } }) };
    return { ok: true, status: 200, json: async () => value };
  }
  docsUnder(prefix) {
    const docs = []; const pref = prefix + "/";
    for (const [p] of this.store) if (p.startsWith(pref)) docs.push(this.store.get(p));
    return docs;
  }
  set(path, value) { this.store.set(path, { name: `projects/x/databases/(default)/documents/${path}`, fields: value, updateTime: "t" }); }
  setCollection(path, docs) {
    const arr = Array.isArray(docs) ? docs : (docs.documents || []);
    for (const doc of arr) {
      const docPath = doc.name ? doc.name.split("documents/")[1] : `${path}/${doc.id || "doc"}`;
      this.store.set(docPath, doc);
    }
  }
}

function makeDoc(path, fields) {
  return { name: `projects/test-project/databases/(default)/documents/${path}`, fields, updateTime: "t" };
}

async function call(mock, path, body) {
  globalThis.fetch = mock.fetch.bind(mock);
  try {
    const req = new Request(`https://worker.test${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer token" },
      body: JSON.stringify(body)
    });
    return await worker.fetch(req, env);
  } finally { globalThis.fetch = undefined; }
}

(async () => {
  const mock = new FirestoreMock();
  mock.set(`isletmeler/${BIZ}`, { businessName: "Test Bakkal" });
  mock.set(`isletmeler/${BIZ}/users/uid-token`, { uid: "uid-token", role: "owner", isActive: true });
  mock.setCollection(`isletmeler/${BIZ}/sales`, [makeDoc(`isletmeler/${BIZ}/sales/s1`, {
    loyaltyCode: "123456", loyaltyStamp: false, loyaltyClaimedBy: null,
    shopName: "Test Bakkal", brandColor: "#2563eb", loyaltyStampGoal: 5
  })]);
  mock.setCollection(`isletmeler/${BIZ}/loyaltyCards`, { documents: [] });
  mock.setCollection(`isletmeler/${BIZ}/loyaltyClaims`, { documents: [] });

  console.log("STORE KEYS:", [...mock.store.keys()]);
  const res = await call(mock, "/api/loyalty/process-claim", {
    businessId: BIZ, code: "123456", name: "Ali"
  });
  console.log("STATUS:", res.status);
  console.log("CALLS:", JSON.stringify(mock.calls, null, 2));
  const body = await res.json();
  console.log("BODY:", JSON.stringify(body, null, 2));
})();
