/**
 * Bakkal Stok Takip — görsel depolama Worker'ı (Cloudflare R2).
 *
 * Firebase Storage yerine ürün fotoğrafları ve logolar R2'de tutulur.
 *
 *   GET    /img/<klasör>/<işletmeId>/<dosya>   → görsel (herkese açık, önbellekli)
 *   PUT    /img/<klasör>/<işletmeId>/<dosya>   → yükle  (giriş gerekir)
 *   DELETE /img/<klasör>/<işletmeId>/<dosya>   → sil    (giriş gerekir)
 *
 * Yetki: istek, Firebase girişinin kimlik belirteciyle (Authorization: Bearer <idToken>)
 * gelir. Worker, belirteci KENDİSİ çözmez; Firestore'a o belirteçle
 * `isletmeler/<işletmeId>` belgesini okutur. Firestore güvenlik kuralları
 * kullanıcıya o işletmenin verisini okutuyorsa yükleme/silme serbest, aksi halde 403.
 * Böylece yetki kuralları tek yerde (Firestore) kalır, ayrı bir liste tutulmaz.
 *
 * Ayarlar (Cloudflare panelinde):
 *   IMAGES              → R2 bucket bağlaması (binding)
 *   FIREBASE_PROJECT_ID → örn. bakkal-stok (metin değişkeni)
 *   ALLOWED_ORIGIN      → (isteğe bağlı) örn. https://abuddaas.github.io ; boşsa herkese açık (*)
 */

const MAX_BYTES = 1024 * 1024; // 1 MB (uygulama zaten ~600x600 JPEG gönderir)
const PATH_RE = /^\/img\/(product-images|business-logos)\/([A-Za-z0-9_-]{6,128})\/([A-Za-z0-9_.-]{1,128})$/;

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function json(env, status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });
}

/**
 * Kullanıcı bu işletmenin belgesini okuyabiliyor mu? (Firestore kurallarına göre)
 * Dönüş: { ok, reason } — reason, 403 cevabında sorunu bulmak için gönderilir.
 */
async function canAccessBusiness(env, businessId, authHeader) {
  if (!env.FIREBASE_PROJECT_ID) return { ok: false, reason: "FIREBASE_PROJECT_ID tanımlı değil (Worker > Settings > Variables)" };
  if (!authHeader || !authHeader.startsWith("Bearer ")) return { ok: false, reason: "Authorization başlığı yok" };
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/isletmeler/${businessId}?mask.fieldPaths=businessName`;
  const res = await fetch(url, { headers: { Authorization: authHeader } });
  if (res.status === 200) return { ok: true, reason: "" };
  let detail = "";
  try {
    const body = await res.json();
    detail = (body && body.error && (body.error.message || body.error.status)) || "";
  } catch (e) {
    // cevap JSON değil
  }
  return { ok: false, reason: `Firestore ${res.status}${detail ? ": " + String(detail).slice(0, 200) : ""}` };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });

    const m = PATH_RE.exec(url.pathname);
    if (!m) return json(env, 404, { error: "not_found" });
    const key = `${m[1]}/${m[2]}/${m[3]}`;

    if (request.method === "GET") {
      const obj = await env.IMAGES.get(key);
      if (!obj) return json(env, 404, { error: "not_found" });
      return new Response(obj.body, {
        headers: {
          "Content-Type": (obj.httpMetadata && obj.httpMetadata.contentType) || "image/jpeg",
          // Adres her yüklemede ?v=zaman ile değişir, bu yüzden uzun süre önbelleğe alınabilir.
          "Cache-Control": "public, max-age=31536000, immutable",
          ETag: obj.httpEtag,
          ...cors(env)
        }
      });
    }

    if (request.method === "PUT" || request.method === "DELETE") {
      const access = await canAccessBusiness(env, m[2], request.headers.get("Authorization"));
      if (!access.ok) return json(env, 403, { error: "forbidden", reason: access.reason });
      if (request.method === "DELETE") {
        await env.IMAGES.delete(key);
        return json(env, 200, { ok: true });
      }
      const type = (request.headers.get("Content-Type") || "").split(";")[0].trim();
      if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") {
        return json(env, 415, { error: "unsupported_type" });
      }
      const data = await request.arrayBuffer();
      if (data.byteLength === 0 || data.byteLength > MAX_BYTES) return json(env, 413, { error: "bad_size" });
      await env.IMAGES.put(key, data, { httpMetadata: { contentType: type } });
      return json(env, 200, { ok: true, key });
    }

    return json(env, 405, { error: "method_not_allowed" });
  }
};
