/**
 * YZTTS — trend tarama Worker'ı (Cloudflare Workers + Gemini + Google Arama).
 *
 *   POST /scan   { businessId, categoryLabel, filters, known: [ürün adları] }
 *   → { candidates: [...], sources: [{title,url}], model, at }
 *
 * Yetki: istek Firebase kimlik belirteciyle (Authorization: Bearer <idToken>) gelir.
 * Worker belirteci çözmez; Firestore'a o belirteçle `isletmeler/<businessId>` belgesini
 * okutur. Kurallar izin veriyorsa tarama yapılır, yoksa 403 (r2-worker ile aynı yöntem).
 *
 * Tarama: Gemini, "Google Arama ile dayanak (grounding)" aracıyla web, haber ve sosyal
 * medya yazılarını okur. Kanıt yoksa alan null kalır; uydurma yasak (komutta yazılı).
 * Dürüst sınır: Trendyol yorum sayısı çoğu zaman bulunamaz → null döner, uygulama
 * "Doğrula" der. TikTok/Instagram'ı doğrudan taramaz; arama motorunun gördüğü sayfaları okur.
 *
 * Ayarlar (Cloudflare panelinde):
 *   GEMINI_API_KEY      → Gizli (Secret)
 *   FIREBASE_PROJECT_ID → örn. bakkal-stok (metin)
 *   ALLOWED_ORIGIN      → (isteğe bağlı) örn. https://abuddaas.github.io
 *   GEMINI_MODEL        → (isteğe bağlı) varsayılan gemini-3.5-flash-lite
 */

// 500 ürünlük pazar setinden (300 başarılı / 200 başarısız) çıkarılan 15 kural.
const RULES = `
15 ELEME VE PUANLAMA KURALI (Türkiye pazarı):
1. Gerçek, günlük bir problemi çözen ürün (düzenleme, temizlik, aydınlatma, pratik mutfak) başarılıdır; yalnız komik/merak ürünleri satın alınmaz.
2. Yorumlarda "link / fiyat / nereden alınır" sorusu oranı yüksekse satın alma niyeti vardır; yorumlar sadece gülme emojisi ve etiketlemeyse ele.
3. Pazaryerinde başlangıçta az satıcı (yaklaşık 5 ve altı) iyidir; kısa sürede yüzlerce satıcı aynı ürünü getirdiyse kâr biter, ele.
4. Dürtüsel alım fiyat bandı yaklaşık 100-500 TL; çok pahalıysa düşün.
5. Videoda önce/sonra veya çalışırken gösterilebilen, görsel etkisi yüksek ürün öncelikli.
6. Sağlık/estetik mucize vaadi (diş beyazlatıcı, boy uzatıcı, yağ yakıcı, ağrı giderici) YÜKSEK iade ve yasal risk: ele.
7. Düşük güçlü/kalitesiz mini elektronik (bağlantı koparan, çekim gücü zayıf, çabuk biten pil) yüksek iade: ele.
8. Düz, standart, farksız ürün (düz renk kılıf, plastik süzgeç) fiyat kırılması yaşar: ele.
9. Türk alışkanlığına uyum: çay, kahve, temizlik, balkon, kış ısınma, ev düzeni uygundur; avokado, taco, küvet tepsisi, kar küreği gibi yabancı alışkanlık ürünleri uymaz.
10. Mevsim uyumu: talep penceresi şu an açık mı? (kışta termal/nemlendirici, yazda güneş/serinlik).
11. Hediyelik veya tekrar alınan (sarf) ürün ek değer taşır.
12. Kırılgan, ağır, hacimli veya ölçü seçenekli ürün kargo ve iade riski taşır.
13. "Pahalı markanın uygun muadili" algısı satışı artırır (fiyat/performans).
14. Tek sinyal yetmez: arama artışı + inceleme videoları + yorum niyeti birlikte olmalı; yalnız izlenme ele.
15. Kullanıcının filtreleri geçerlidir: birim maliyet üst sınırı, kargo, satış fiyatı >= toplam maliyetin belirtilen katı, Trendyol yorum aralığı.
`;

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin"
  };
}

function json(env, status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });
}

async function canReadBusiness(env, businessId, token) {
  const url = `https://firestore.googleapis.com/v1/projects/${env.FIREBASE_PROJECT_ID}/databases/(default)/documents/isletmeler/${businessId}?mask.fieldPaths=businessName`;
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  return r.status === 200;
}

function str(v, max) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function numOrNull(v) {
  const n = typeof v === "number" ? v : parseFloat(String(v == null ? "" : v).replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Saf: modelin metninden aday listesini güvenle ayıklar. */
export function parseCandidates(text) {
  const a = text.indexOf("{");
  const b = text.lastIndexOf("}");
  if (a < 0 || b <= a) return [];
  let data;
  try {
    data = JSON.parse(text.slice(a, b + 1));
  } catch {
    return [];
  }
  const list = Array.isArray(data.candidates) ? data.candidates : [];
  return list
    .slice(0, 10)
    .map((c) => ({
      name: str(c.name, 120),
      signal: str(c.signal, 400),
      signalSource: str(c.signalSource, 200),
      cost: numOrNull(c.costEstimateTL),
      price: numOrNull(c.priceEstimateTL),
      reviews: numOrNull(c.reviewsEstimate),
      growth: numOrNull(c.growthPct),
      flags: (Array.isArray(c.ruleFlags) ? c.ruleFlags : []).slice(0, 6).map((f) => str(f, 120)).filter(Boolean),
      aiScore: Math.min(100, Math.round(numOrNull(c.ruleScore0to100) || 0)),
      risk: str(c.risk, 300)
    }))
    .filter((c) => c.name);
}

function buildPrompt(categoryLabel, filters, known) {
  const f = filters || {};
  return `Bugün: ${new Date().toISOString().slice(0, 10)}. Bölge: Türkiye.
Kategori: ${categoryLabel}.
Görev: Google Arama ile son 30-60 günün Türkçe haber, blog, YouTube/TikTok/Instagram içerik yazıları ve pazaryeri (Trendyol, Hepsiburada) bültenlerini oku. Bu kategoride Türkiye'de talebi yükselen, FİZİKEL ve MEVCUT ürün adayları bul (en çok 8).
Kullanıcı filtreleri: en çok birim maliyet ${f.maxCost || 500} TL, kargo ${f.shipping || 110} TL, satış fiyatı toplam maliyetin en az ${f.minMult || 3} katı, Trendyol yorum aralığı ${f.minReviews || 20}-${f.maxReviews || 500}.
Zaten listede olanlar (tekrar etme): ${(known || []).slice(0, 40).join(", ") || "yok"}.
${RULES}
KATI KURALLAR: Kanıtı arama sonuçlarında görmediğin hiçbir sayıyı yazma; bilinmeyen alanı null bırak. Sağlık iddiası taşıyan ürünleri aday yapma. Aynı anda çok satıcılı, düz, farksız ürünleri aday yapma.
SADECE şu JSON'u döndür (başka metin yok):
{"candidates":[{"name":"","signal":"hangi kanıt, hangi kaynak, tarih","signalSource":"site adı","costEstimateTL":null,"priceEstimateTL":null,"reviewsEstimate":null,"growthPct":null,"ruleFlags":["hangi kurallar sağlandı/ihlal"],"ruleScore0to100":0,"risk":"başlıca risk"}]}`;
}

async function scan(env, body) {
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: buildPrompt(str(body.categoryLabel, 80) || "Ev ve günlük yaşam", body.filters, body.known) }] }],
      tools: [{ google_search: {} }],
      generationConfig: { temperature: 0.3 }
    })
  });
  if (!r.ok) {
    let detail = "";
    try {
      detail = str(((await r.json()).error || {}).message, 300);
    } catch {
      detail = "";
    }
    return { error: "gemini_" + r.status, detail };
  }
  const data = await r.json();
  const cand = (data.candidates || [])[0] || {};
  const text = ((cand.content || {}).parts || []).map((p) => p.text || "").join("");
  const chunks = ((cand.groundingMetadata || {}).groundingChunks || []).map((c) => c.web).filter((w) => w && w.uri);
  const seen = new Set();
  const sources = chunks
    .filter((w) => (seen.has(w.uri) ? false : seen.add(w.uri)))
    .slice(0, 12)
    .map((w) => ({ title: str(w.title, 120), url: w.uri }));
  return { candidates: parseCandidates(text), sources, model, at: new Date().toISOString() };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    const path = new URL(request.url).pathname;
    if (request.method !== "POST" || path !== "/scan") return json(env, 404, { error: "not_found" });

    const auth = request.headers.get("Authorization") || "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    if (!token) return json(env, 401, { error: "no_token" });
    const missing = ["GEMINI_API_KEY", "FIREBASE_PROJECT_ID"].filter((k) => !env[k]);
    if (missing.length) return json(env, 500, { error: "not_configured", missing });

    let body;
    try {
      body = await request.json();
    } catch {
      return json(env, 400, { error: "bad_json" });
    }
    const businessId = str(body.businessId, 128);
    if (!/^[A-Za-z0-9_-]{6,128}$/.test(businessId)) return json(env, 400, { error: "bad_business" });
    if (!(await canReadBusiness(env, businessId, token))) return json(env, 403, { error: "forbidden" });

    const out = await scan(env, body);
    if (out.error) return json(env, 502, out);
    return json(env, 200, out);
  }
};
