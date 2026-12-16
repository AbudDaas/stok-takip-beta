#!/usr/bin/env node
/**
 * Depoda gizli anahtar kalmış mı diye tarar (CI'da ve elle: npm run verify-secrets).
 * Firebase web apiKey'i (AIza...) tarayıcı uygulamalarında herkese açık olmak
 * zorundadır; yalnızca js/firebase-config.js içinde izinlidir. Başka yerde
 * görülen AIza, özel anahtar, Bearer jetonu, Gemini/OpenAI/AWS/Stripe anahtarı = hata.
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const SKIP_DIRS = new Set(["node_modules", ".git", "screenshots", "icons", "migration-history"]);
const TEXT_EXT = new Set([".js", ".mjs", ".json", ".html", ".css", ".md", ".toml", ".txt", ".yml", ".yaml", ".rules"]);
const ALLOWED_FIREBASE_KEY_FILE = path.join("js", "firebase-config.js");

const RULES = [
  { name: "Google API anahtarı (AIza…)", re: /AIza[0-9A-Za-z_\-]{35}/g, allowIn: [ALLOWED_FIREBASE_KEY_FILE] },
  { name: "Özel anahtar bloğu", re: /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/g },
  { name: "AWS erişim anahtarı", re: /AKIA[0-9A-Z]{16}/g },
  { name: "OpenAI/Stripe tarzı gizli anahtar (sk-…)", re: /\bsk[-_](?:live|test|proj)?[-_]?[A-Za-z0-9]{24,}/g },
  { name: "GitHub jetonu", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/g },
  { name: "Sabit Bearer jetonu", re: /Bearer\s+[A-Za-z0-9\-_.]{30,}/g, ignoreLine: /idToken|token\b|\$\{|`|\+/ },
  { name: "Gizli alan ataması (secret/api_key = \"…\")", re: /(?:secret|api[_-]?key|private[_-]?key)["']?\s*[:=]\s*["'][A-Za-z0-9\-_./+]{24,}["']/gi, allowIn: [ALLOWED_FIREBASE_KEY_FILE] }
];

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name));
    } else if (TEXT_EXT.has(path.extname(entry.name))) {
      yield path.join(dir, entry.name);
    }
  }
}

/** Saf: bir metindeki bulguları döndürür (test edilebilir). */
function scanText(text, relPath) {
  const found = [];
  const lines = text.split("\n");
  for (const rule of RULES) {
    if (rule.allowIn && rule.allowIn.includes(relPath)) continue;
    lines.forEach((line, i) => {
      rule.re.lastIndex = 0;
      if (rule.re.test(line) && !(rule.ignoreLine && rule.ignoreLine.test(line))) {
        found.push({ file: relPath, line: i + 1, rule: rule.name });
      }
    });
  }
  return found;
}

module.exports = { scanText };

if (require.main === module) {
  const findings = [];
  for (const file of walk(ROOT)) {
    const rel = path.relative(ROOT, file);
    if (rel === "verify-secrets.js") continue;
    findings.push(...scanText(fs.readFileSync(file, "utf8"), rel));
  }
  if (findings.length) {
    console.error("GİZLİ ANAHTAR UYARISI:");
    findings.forEach((f) => console.error(`  ${f.file}:${f.line}  ${f.rule}`));
    process.exit(1);
  }
  console.log("verify-secrets: temiz");
}
