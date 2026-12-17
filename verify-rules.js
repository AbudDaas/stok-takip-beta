#!/usr/bin/env node
/**
 * firestore.rules için hızlı statik güvenlik denetimi (emulator gerekmez).
 * Tam davranış testi için ileride Firebase Emulator eklenmeli; bu denetim
 * en sık yapılan hataları CI'da yakalar.
 */
const fs = require("fs");
const text = fs.readFileSync(require("path").join(__dirname, "firestore.rules"), "utf8");
const errors = [];

// loyaltyCards için tek belge okuma (get) bilerek herkese açıktır; başka hiçbir yerde `if true` olmamalı
const openRules = (text.match(/allow\s+[^;]*:\s*if\s+true\s*;/g) || []).filter((r) => !/^allow get:/.test(r));
if (openRules.length) errors.push("`if true` ile herkese açık kural var: " + openRules.join(" | "));
if (!/match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/.test(text)) errors.push("son satırda varsayılan 'hepsi kapalı' kuralı yok");
const audit = text.match(/match \/denetim\/\{entry\}\s*\{[\s\S]*?\n      \}/);
if (!audit) errors.push("denetim koleksiyonu kuralı yok");
else {
  if (!/allow update: if false;/.test(audit[0])) errors.push("denetim kaydı değiştirilebilir durumda");
  // silme yalnız hesap silme işaretiyle mümkün olmalı
  if (!/allow delete: if deletingAccount\(id\);/.test(audit[0])) errors.push("denetim silme kuralı yalnız deletingAccount olmalı");
  if (/allow[^;]*\b(create, update|update, delete|write)\b/.test(audit[0])) errors.push("denetimde geniş yazma izni var");
}
if (!/coll != 'denetim'/.test(text)) errors.push("alt koleksiyon joker kuralı denetim kaydını dışlamıyor (sahip silebilir)");
for (const must of ["loyaltyClaims", "loyaltyCards", "staffAccess", "customerAccounts"]) {
  if (!text.includes(`match /${must}/`)) errors.push(`${must} için kural yok`);
}
// çalışanın değiştirebildiği alanlarda yetki alanı olmamalı
const staffList = (text.match(/function staffFieldsOk\(\)[\s\S]*?\n    \}/) || [""])[0];
for (const forbidden of ["ownerPin", "staffMembers", "accountType", "chainOwnerUid", "accountDisabled", "fiscal"]) {
  if (new RegExp(`'${forbidden}[A-Za-z]*'`).test(staffList)) errors.push(`çalışan '${forbidden}' alanını değiştirebiliyor`);
}
if (errors.length) {
  console.error("firestore.rules sorunları:\n - " + errors.join("\n - "));
  process.exit(1);
}
console.log("verify-rules: temiz");
