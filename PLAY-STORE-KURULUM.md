# Google Play'e koyma rehberi (TWA)

Uygulama zaten PWA. Google Play'e "Trusted Web Activity" (TWA) ile, yani Play'de görünen ama içinde senin
sitenin açıldığı bir kabuk olarak konur. Kod yazmak gerekmez; aşağıdaki adımlar senin yapacağın işlerdir.

## 0. Önce gerekenler
- **Google Play geliştirici hesabı** (tek seferlik 25 USD). Kişisel hesapta, yayına almadan önce **en az 12 test kullanıcısıyla
  14 gün kapalı test** şartı olabilir; güncel kuralı Play Console'da kontrol et.
- **Gizlilik politikası adresi**: `https://abuddaas.github.io/stok-takip-beta/yasal.html` (önce `yasal.html` içindeki
  `[ŞİRKET / KİŞİ ADI]`, `[DESTEK E-POSTASI]`, `[ADRES, ŞEHİR]` alanlarını doldur ve avukata okut).
- Play Console'da "Veri güvenliği" formu: e-posta, işletme verisi (ürün/satış), müşteri adı/telefonu (damga kartı), çökme/hata
  kayıtları toplanıyor; hepsi aktarım sırasında şifreli, hesap silme uygulama içinde var (Ayarlar → Hesabı ve Verileri Sil).
  Play ayrıca **uygulama dışı hesap silme sayfası** ister: `yasal.html` içindeki silme bölümünün adresini ver.

## 1. Paketi üret (kodsuz, en kolay yol)
1. https://www.pwabuilder.com adresine siteni gir: `https://abuddaas.github.io/stok-takip-beta/`
2. "Package for stores" → **Android** → Google Play seç.
3. Alanlar:
   - Package ID: `io.github.abuddaas.twa` (manifest'teki `related_applications` ile aynı; başka seçersen manifest'i de değiştir)
   - App name: `Bakkal Stok Takip`, Launcher name: `Stok Takip`
   - Signing key: **"New"** seç ve inen `.keystore` dosyası ile şifreleri **güvenli yerde yedekle**. Kaybedersen uygulamayı bir daha güncelleyemezsin.
4. İnen zipte `.aab` (Play'e yüklenen) ve `assetlinks.json` (aşağıda) bulunur.

## 2. Digital Asset Links (adres çubuğunu gizler)
Play'e yükleyince Play Console → Uygulama bütünlüğü → "Uygulama imzalama" altında **SHA-256 parmak izi** görünür.
`.well-known/assetlinks.json` dosyası **alan adının kökünde** olmalıdır. GitHub Pages'te proje sitesi
(`/stok-takip-beta/`) olarak yayınlandığı için kökte dosya koyamazsın; bu yüzden **kendi alan adı** (ör. `stoktakip.com`) bağla
(GitHub repo → Settings → Pages → Custom domain) ve `assetlinks.json` dosyasını `.well-known/` klasörüyle birlikte repoya ekle.
Örnek içerik: `docs/assetlinks.ornek.json`. Alan adı yoksa uygulama yine açılır ama üstte adres çubuğu görünür.

> Alan adı bağlayınca manifest'teki `id`, `start_url`, `scope` göreli olduğu için değişmez; yalnızca `manifest.json` içindeki
> `tab_strip` yolunu (`/stok-takip-beta/*`) kontrol et.

## 3. Mağaza varlıkları (hazır)
- Uygulama ikonu 512×512: `icons/icon-512.png`
- Öne çıkan grafik 1024×500: `screenshots/play-feature-graphic-1024x500.png`
- Ekran görüntüleri: telefondan en az 2 adet (Play 16:9 veya 9:16 ister). `screenshots/screenshot-narrow.png` bir başlangıçtır,
  gerçek telefon görüntüsü daha iyi olur.
- Kısa açıklama (80 karakter): "Bakkal ve market için stok, kasa ve veresiye takibi. Çevrimdışı çalışır."
- Kategori: İş / Alışveriş.

## 4. Yayın sırası
1. Dahili test kanalı → kendi telefonunda dene (kasa, çevrimdışı satış, kamera ile barkod).
2. Kapalı test (gerekiyorsa 12 kişi / 14 gün).
3. Üretim.

## Bilinmesi gerekenler
- TWA, Chrome'u kullanır; kamera (barkod tarama) ve bildirim izni siteyle aynı çalışır.
- Uygulama içi satın alma yok: abonelik ödemesini **Play faturalandırması dışında** web sitenden almak, Play'in dijital ürün kurallarına
  takılabilir. Ödeme akışını kurmadan önce Play'in güncel "Ödeme politikası"nı oku. Bu risk yüzünden ödeme adımını senin onayına bıraktım.
- iOS için ayrı yol gerekir (Capacitor + Apple geliştirici hesabı, 99 USD/yıl).
