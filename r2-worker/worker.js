
/**
 * Cloudflare R2 Worker
 *
 * PUT /img/product-images/<businessId>/<fileName>
 * GET /img/product-images/<businessId>/<fileName>
 *
 * PUT /img/business-logos/<businessId>/<fileName>
 * GET /img/business-logos/<businessId>/<fileName>
 *
 * Cloudflare R2 binding: IMAGES
 * Worker variable: FIREBASE_PROJECT_ID
 * Optional variable: ALLOWED_ORIGIN
 */

const MAX_IMAGE_BYTES = 1024 * 1024;

const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
]);

const ALLOWED_PREFIXES = new Set([
  "product-images",
  "business-logos"
]);

function corsHeaders(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function json(env, request, status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(env),
      ...extraHeaders
    }
  });
}

function parseImagePath(pathname) {
  if (!pathname.startsWith("/img/")) return null;

  let decoded;

  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }

  if (
    decoded.includes("\\") ||
    decoded.includes("\0") ||
    /[\u0000-\u001f\u007f]/.test(decoded)
  ) {
    return null;
  }

  const parts = decoded.split("/");

  if (parts.length !== 5) return null;

  const [, , prefix, businessId, fileName] = parts;

  if (!ALLOWED_PREFIXES.has(prefix)) return null;

  if (!/^[A-Za-z0-9_-]{6,128}$/.test(businessId)) {
    return null;
  }

  if (
    !fileName ||
    fileName.length > 180 ||
    fileName === "." ||
    fileName === ".." ||
    fileName.includes("..") ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(fileName)
  ) {
    return null;
  }

  const extension = fileName.split(".").pop().toLowerCase();

  if (!["jpg", "jpeg", "png", "webp", "gif"].includes(extension)) {
    return null;
  }

  return {
    prefix,
    businessId,
    fileName,
    key: `${prefix}/${businessId}/${fileName}`
  };
}

function getBearerToken(request) {
  const value = request.headers.get("Authorization") || "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(value.trim());

  return match ? match[1] : "";
}

/**
 * Firebase ID token ile işletme belgesine erişim kontrolü.
 * Firestore Security Rules erişim yetkisini belirler.
 */
async function canAccessBusiness(env, businessId, token) {
  if (!env.FIREBASE_PROJECT_ID) {
    return {
      allowed: false,
      status: 500,
      reason: "FIREBASE_PROJECT_ID ayarlanmamış"
    };
  }

  const projectId = String(env.FIREBASE_PROJECT_ID).trim();

  if (!/^[A-Za-z0-9-]+$/.test(projectId)) {
    return {
      allowed: false,
      status: 500,
      reason: "FIREBASE_PROJECT_ID geçersiz"
    };
  }

  const url =
    `https://firestore.googleapis.com/v1/projects/${projectId}` +
    `/databases/(default)/documents/isletmeler/${encodeURIComponent(businessId)}` +
    `?mask.fieldPaths=businessName`;

  let response;

  try {
    response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
      }
    });
  } catch {
    return {
      allowed: false,
      status: 502,
      reason: "Firestore bağlantı hatası"
    };
  }

  if (response.status === 200) {
    return {
      allowed: true,
      status: 200,
      reason: ""
    };
  }

  return {
    allowed: false,
    status: 403,
    reason: `Firestore ${response.status}`
  };
}

function normalizedContentType(request) {
  return (request.headers.get("Content-Type") || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
}

/**
 * R2'ye görsel yükleme.
 */
async function handleUpload(request, env, imagePath) {
  if (!env.IMAGES || typeof env.IMAGES.put !== "function") {
    return json(env, request, 500, {
      error: "storage_not_configured",
      reason: "IMAGES R2 binding bulunamadı"
    });
  }

  const token = getBearerToken(request);

  if (!token) {
    return json(env, request, 403, {
      error: "unauthorized",
      reason: "Firebase Bearer token gerekli"
    });
  }

  const access = await canAccessBusiness(
    env,
    imagePath.businessId,
    token
  );

  if (!access.allowed) {
    return json(env, request, access.status, {
      error: access.status === 403
        ? "forbidden"
        : "authorization_unavailable",
      reason: access.reason
    });
  }

  const contentType = normalizedContentType(request);

  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    return json(env, request, 415, {
      error: "unsupported_media_type",
      reason: "Yalnızca JPEG, PNG, WebP ve GIF kabul edilir"
    });
  }

  const declaredLength = Number(
    request.headers.get("Content-Length") || 0
  );

  if (declaredLength > MAX_IMAGE_BYTES) {
    return json(env, request, 413, {
      error: "file_too_large",
      reason: "Görsel en fazla 1 MB olabilir"
    });
  }

  let bytes;

  try {
    bytes = await request.arrayBuffer();
  } catch {
    return json(env, request, 400, {
      error: "invalid_body",
      reason: "Dosya içeriği okunamadı"
    });
  }

  if (bytes.byteLength === 0) {
    return json(env, request, 400, {
      error: "empty_file",
      reason: "Boş dosya yüklenemez"
    });
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    return json(env, request, 413, {
      error: "file_too_large",
      reason: "Görsel en fazla 1 MB olabilir"
    });
  }

  try {
    await env.IMAGES.put(imagePath.key, bytes, {
      httpMetadata: {
        contentType,
        cacheControl: "public, max-age=31536000, immutable"
      },
      customMetadata: {
        businessId: imagePath.businessId,
        uploadedAt: new Date().toISOString()
      }
    });
  } catch {
    return json(env, request, 502, {
      error: "storage_write_failed",
      reason: "R2 dosyayı kaydedemedi"
    });
  }

  return json(env, request, 200, {
    ok: true,
    key: imagePath.key
  });
}

/**
 * R2'den görsel okuma.
 */
async function handleRead(request, env, imagePath) {
  if (!env.IMAGES || typeof env.IMAGES.get !== "function") {
    return json(env, request, 500, {
      error: "storage_not_configured",
      reason: "IMAGES R2 binding bulunamadı"
    });
  }

  let object;

  try {
    object = await env.IMAGES.get(imagePath.key);
  } catch {
    return json(env, request, 502, {
      error: "storage_read_failed",
      reason: "R2 dosyası okunamadı"
    });
  }

  if (!object) {
    return json(env, request, 404, {
      error: "not_found",
      reason: "Görsel bulunamadı"
    });
  }

  const headers = new Headers(corsHeaders(env));

  headers.set("Content-Type", "application/octet-stream");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set(
    "Cache-Control",
    "public, max-age=31536000, immutable"
  );

  if (
    object.httpMetadata &&
    typeof object.httpMetadata.contentType === "string"
  ) {
    const type = object.httpMetadata.contentType.toLowerCase();

    if (ALLOWED_CONTENT_TYPES.has(type)) {
      headers.set("Content-Type", type);
    }
  }

  if (object.httpEtag) {
    headers.set("ETag", object.httpEtag);
  }

  return new Response(object.body, {
    status: 200,
    headers
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(env)
      });
    }

    const url = new URL(request.url);
    const imagePath = parseImagePath(url.pathname);

    if (!imagePath) {
      return json(env, request, 404, {
        error: "not_found",
        reason: "Geçersiz görsel yolu"
      });
    }

    if (request.method === "PUT") {
      return handleUpload(request, env, imagePath);
    }

    if (request.method === "GET") {
      return handleRead(request, env, imagePath);
    }

    return new Response("Method Not Allowed", {
      status: 405,
      headers: {
        ...corsHeaders(env),
        Allow: "GET, PUT, OPTIONS"
      }
    });
  }
};
