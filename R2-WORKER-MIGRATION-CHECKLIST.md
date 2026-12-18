# R2 Worker Migration Checklist

Bu doküman, Cloudflare R2 Worker'ın **private repo** (gizli depo) olarak dağıtılması için yapılması gereken değişiklikleri listeler. Şu an worker `r2-worker/` klasöründe public olarak duruyor; güvenlik ve maliyet kontrolü için ayrı bir private repository'ye taşınacak.

---

## 1. Yeni Private Repository Oluştur

1. GitHub'da yeni bir **private** repository oluştur: `bakkal-r2-worker` (veya tercih edilen isim)
2. `r2-worker/` klasörünün **tam içeriğini** bu repoya taşı:
   - `worker.js`
   - `package.json`
   - `wrangler.toml` (aşağıdaki güncellemelerle)
   - `wrangler.lock` (varsa)

---

## 2. `wrangler.toml` Güncellemeleri (Private Repoda)

### Mevcut (Public Repodaki):
```toml
# İsteğe bağlı: wrangler ile kurulum yapacaksan. Panelden kuracaksan KURULUM.md'yi izle.
name = "bakkal-images"
main = "worker.js"
compatibility_date = "2024-11-01"

[[r2_buckets]]
binding = "IMAGES"
bucket_name = "bakkal-images"

[vars]
FIREBASE_PROJECT_ID = "bakkal-stok"
```

### Yeni (Private Repoda Olması Gereken):
```toml
name = "bakkal-images"
main = "worker.js"
compatibility_date = "2024-11-01"
# compatibility_flags = ["nodejs_compat"]  # gerekirse

[[r2_buckets]]
binding = "IMAGES"
bucket_name = "bakkal-images"

[vars]
FIREBASE_PROJECT_ID = "bakkal-stok"
# ALLOWED_ORIGIN = "https://abuddaas.github.io"  # Veya production domain'iniz
# ALLOWED_ORIGIN = "https://your-custom-domain.com"

# [triggers]  # Cron tetikleyicisi gerekirse (örn. düzenli temizlik)
# crons = ["0 3 * * *"]  # Her gece 03:00
```

### Cloudflare Dashboard'da Ayarlanacak **Secrets** (wrangler.toml'ye YAZILMAZ):
| Secret Adı | Açıklama | Nereden Alınır |
|------------|----------|----------------|
| `FIREBASE_PROJECT_ID` | zaten `vars` içinde plain text, secret gerekmez | Firebase Console |
| `ALLOWED_ORIGIN` | CORS origin (isteğe bağlı) | Production domain |

> **Not:** `ALLOWED_ORIGIN` varsayılan olarak `*` (herkese açık) gelir. Production'da kendi domain'inizi kısıtlamak için Cloudflare Dashboard → Worker → Settings → Variables and Secrets → **Add Secret** olarak ekleyin. `wrangler.toml`'de `[vars]` altına plain text yazarsanız da çalışır ama secret daha güvenlidir.

---

## 3. `js/image-config.js` Güncellemesi (Frontend Repoda)

### Mevcut:
```javascript
const imageConfig = {
  workerUrl: "green-sea-b462.abdulrazakdaas0.workers.dev"
};
```

### Yeni (Worker deploy edildikten sonra):
```javascript
// Ürün fotoğrafları ve logo için Cloudflare R2 Worker adresi
// Sonunda "/" olmasın. Boş bırakırsan eski yol (Firebase Storage) kullanılır.
// Bu adresin görünmesi güvenlik riski oluşturmaz; yükleme için Firebase girişi gerekir.

export const imageConfig = {
  workerUrl: "https://bakkal-images.<HESAP_ADI>.workers.dev"
  // VEYA custom domain: "https://images.bakkal-stok.com"
};
```

> **Önemli:** `export` anahtar kelimesi eklendi (ESM uyumu için). Worker URL'si **HTTPS** ile tam olmalı.

---

## 4. Worker Deploy Adımları (Private Repodan)

### Seçenek A: Cloudflare Dashboard (Önerilen - Node.js gerekmez)
1. Cloudflare → Workers & Pages → **Create** → **Create Worker**
2. Name: `bakkal-images` → **Deploy**
3. **Edit code** → `worker.js` içeriğini tamamen yapıştır → **Save and Deploy**
4. **Settings** → **Variables and Secrets**:
   - `FIREBASE_PROJECT_ID` (Text) = `bakkal-stok`
   - `ALLOWED_ORIGIN` (Secret, isteğe bağlı) = `https://your-domain.com`
5. **R2** → **Add binding** → Variable name: `IMAGES`, Bucket: `bakkal-images`
6. Worker URL'sini kopyala (örn. `https://bakkal-images.abdulrazakdaas0.workers.dev`)
7. `js/image-config.js`'i güncelle ve frontend deploy et

### Seçenek B: Wrangler CLI (Private repodan)
```bash
cd bakkal-r2-worker  # private repo klasörü
npm install -g wrangler
wrangler login
# wrangler.toml'daki vars/secret'lar dashboard'da ayarlanmış olmalı
wrangler deploy
```

---

## 5. Firebase Storage'dan R2'ye Geçiş (İsteğe Bağlı)

Eğer mevcut Firebase Storage'daki resimleri R2'ye taşımak isterseniz:

1. **Worker deploy edildikten sonra** uygulamada:
   - Yönetici → Ayarlar → **R2 Worker URL** alanına yeni worker URL'sini gir
   - "Resimleri R2'ye Taşı" butonuna bas (varsa) veya `migrateImagesToR2()` fonksiyonunu çalıştır

2. `js/32-image-storage.js` içindeki `migrateImagesToR2()` fonksiyonu:
   - Eski Firebase Storage URL'lerini tarar
   - Her birini indirip R2 Worker'a PUT eder
   - Başarılı olanları yeni URL ile günceller
   - 402 (kota aşıldı) hatasında durur, hiçbir adresi bozmaz

---

## 6. Güvenlik Notları

| Konu | Durum |
|------|-------|
| Worker kodu public mı? | **Hayır** - Artık private repoda |
| `FIREBASE_PROJECT_ID` secret mi? | Plain text `[vars]` - risk yok, proje ID'si public'tir |
| `ALLOWED_ORIGIN` secret mi? | **Evet** - Dashboard'da Secret olarak saklanmalı |
| R2 bucket erişimi | Sadece Worker binding'i ile (`IMAGES`) |
| Yetkilendirme | Firebase ID token → Firestore kuralları (tek kaynak) |
| CORS | `ALLOWED_ORIGIN` ile kısıtlanabilir |

---

## 7. Maliyet Kontrolü

- **R2**: Class A operasyonları (PUT/LIST) $4.50/milyon, Class B (GET) $0.36/milyon
- **Worker**: 100,000 istek/gün ücretsiz, sonrası $0.30/milyon
- **Eski Firebase Storage**: GB/ay $0.026 + network egress
- **Tahmini tasarruf**: Küçük işletmeler için %70-90 düşüş

---

## 8. Rollback Planı (Sorun Olursa)

1. `js/image-config.js`'de `workerUrl: ""` (boş) yap → otomatik Firebase Storage'a döner
2. Veya eski worker URL'sini geçici olarak geri yaz
3. `js/32-image-storage.js`'deki `buildImageUrl()` hem eski hem yeni URL'leri destekler

---

## 9. Yapılacaklar Özeti (Checklist)

- [ ] Private GitHub repo oluştur (`bakkal-r2-worker`)
- [ ] `r2-worker/` içeriğini private repoya taşı
- [ ] `wrangler.toml` güncelle (yukarıdaki şablon)
- [ ] Cloudflare Dashboard'da Worker oluştur (`bakkal-images`)
- [ ] Worker kodunu dashboard'dan deploy et
- [ ] R2 bucket binding ekle (`IMAGES` → `bakkal-images`)
- [ ] `FIREBASE_PROJECT_ID` variable ekle
- [ ] `ALLOWED_ORIGIN` secret ekle (production domain)
- [ ] Worker URL'sini kopyala
- [ ] `js/image-config.js` güncelle (export + HTTPS URL)
- [ ] Frontend deploy et
- [ ] Test et: Ürün fotoğrafı yükle/sil, logo yükle
- [ ] (İsteğe bağlı) Mevcut resimleri `migrateImagesToR2()` ile taşı
- [ ] Firebase Storage bucket'ını temizle/kaldır (maliyet durdurmak için)

---

## 10. İlgili Dosyalar

| Dosya | Konum | Açıklama |
|-------|-------|----------|
| `worker.js` | `r2-worker/` / private repo | Worker kodu |
| `wrangler.toml` | `r2-worker/` / private repo | Wrangler konfigürasyonu |
| `image-config.js` | `js/` (frontend repo) | Frontend worker URL config |
| `32-image-storage.js` | `js/` | Upload/migrate mantığı |
| `firebase-config.js` | `js/` | Firebase config (projectId referansı) |

---

**Son güncelleme:** 2025-12-18  
**Hazırlayan:** Claude Code (Phase 0 Security & Core Stabilization)