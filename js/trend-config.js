// YZTTS (trend ürün tarama) Cloudflare Worker adresi. Boşsa "Şimdi tara" kurulum uyarısı verir.
// Kurulum: trend-worker/KURULUM.md. Adresin görünmesi güvenlik riski değildir; yetki Firebase kimliğiyle doğrulanır.

const trendConfig = {
  workerUrl: "bakkal-trend-api.abdulrazakdaas0.workers.dev"
};
