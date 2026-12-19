// Excel/CSV ürün aktarımı: sütun başlıklarını otomatik eşler, sayıları (12,50 / 1.250,75) okur,
// dosya içindeki tekrarları ve hatalı satırları ayırır. Saf mantık; arayüz 05-products.js'te.

import { parseDateCell } from './62-expiry.js';

function fold(s) {
  return String(s == null ? "" : s)
    .toLowerCase()
    .replace(/ı/g, "i").replace(/ş/g, "s").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9\u0600-\u06ff]/g, "");
}

const ALIASES = {
  name: ["ad", "adi", "urunadi", "urun", "isim", "name", "productname", "product", "اسم", "المنتج"],
  category: ["kategori", "category", "grup", "tur", "الفئة", "التصنيف"],
  qty: ["adet", "stok", "miktar", "qty", "quantity", "stokadedi", "mevcut", "الكمية"],
  min: ["min", "minimum", "minstok", "kritik", "kritikstok", "minimumstok"],
  price: ["fiyat", "satisfiyati", "satis", "price", "satisfiyat", "سعر", "السعر"],
  costPrice: ["maliyet", "alis", "alisfiyati", "alisfiyat", "cost", "costprice", "maliyetfiyati"],
  barcode: ["barkod", "barcode", "kod", "barkodno", "الباركود"],
  unit: ["birim", "unit", "olcubirimi", "الوحدة"],
  expiry: ["skt", "sonkullanma", "sonkullanmatarihi", "expiry", "expirydate", "bestbefore", "تاريخالانتهاء"]
};

export const TEMPLATE_HEADERS = ["Ürün adı", "Kategori", "Adet", "Min stok", "Satış fiyatı", "Alış fiyatı", "Barkod", "Birim", "SKT"];

export function templateRows() {
  return [
    TEMPLATE_HEADERS,
    ["Süt 1 L", "Süt Ürünleri", 24, 6, 32.5, 27, "8690000000011", "adet", "2027-03-31"],
    ["Domates", "Sebze", 15.5, 5, 45, 35, "", "kg", ""]
  ];
}

// "12,50" "1.250,75" "12.5" "₺ 12" "1 250" -> sayı; olmuyorsa NaN. Boş -> 0
export function parseNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : Number.NaN;
  let s = String(v == null ? "" : v).trim().replace(/[₺$€\s]|tl$/gi, "");
  if (s === "") return 0;
  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    // hangisi sonda ise ondalık ayracıdır
    if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (lastComma > -1) {
    s = s.replace(",", ".");
  } else if (lastDot > -1 && (s.match(/\./g) || []).length > 1) {
    s = s.replace(/\./g, "");
  }
  if (!/^-?\d+(\.\d+)?$/.test(s)) return Number.NaN;
  return Number(s);
}

export function detectDelimiter(text) {
  const first = String(text).split(/\r?\n/).find((l) => l.trim()) || "";
  const counts = { ";": 0, "\t": 0, ",": 0 };
  let inQ = false;
  for (const ch of first) {
    if (ch === '"') inQ = !inQ;
    else if (!inQ && ch in counts) counts[ch]++;
  }
  if (counts[";"] >= counts[","] && counts[";"] > 0) return ";";
  if (counts["\t"] > counts[","]) return "\t";
  return ",";
}

export function splitCsvLine(line, delim) {
  const out = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === delim) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

export function parseCsvText(text) {
  const clean = String(text).replace(/^\uFEFF/, "");
  const delim = detectDelimiter(clean);
  return clean.split(/\r?\n/).filter((l) => l.trim()).map((l) => splitCsvLine(l, delim));
}

export function detectColumns(headerRow) {
  const map = {};
  headerRow.forEach((cell, idx) => {
    const f = fold(cell);
    if (!f) return;
    for (const [key, list] of Object.entries(ALIASES)) {
      if (map[key] === undefined && list.includes(f)) { map[key] = idx; break; }
    }
  });
  return map;
}

function normUnit(v) {
  const f = fold(v);
  return ["kg", "kilo", "kilogram", "كغ"].includes(f) ? "kg" : "adet";
}

// rows: dizi dizisi. Dönüş: { items, issues: {empty, invalid, duplicateInFile}, hasHeader }
export function mapRows(rows, defaultCategory = "Diğer") {
  const issues = { empty: 0, invalid: 0, duplicateInFile: 0 };
  if (!rows || !rows.length) return { items: [], issues, hasHeader: false };

  let cols = detectColumns(rows[0]);
  const hasHeader = cols.name !== undefined;
  let dataRows = rows;
  if (hasHeader) dataRows = rows.slice(1);
  else cols = { name: 0, category: 1, qty: 2, price: 3 }; // eski sabit sıra: ad, kategori, adet, fiyat

  const seen = new Set();
  const items = [];
  for (const r of dataRows) {
    const get = (k) => (cols[k] === undefined ? "" : r[cols[k]]);
    const name = String(get("name") == null ? "" : get("name")).trim();
    if (!name) { if (r.some((c) => String(c == null ? "" : c).trim())) issues.empty++; continue; }
    const qty = parseNumber(get("qty"));
    const min = cols.min === undefined ? 5 : parseNumber(get("min"));
    const price = parseNumber(get("price"));
    const costPrice = parseNumber(get("costPrice"));
    if ([qty, min, price, costPrice].some((n) => Number.isNaN(n) || n < 0)) { issues.invalid++; continue; }
    const key = name.toLowerCase();
    if (seen.has(key)) { issues.duplicateInFile++; continue; }
    seen.add(key);
    const barcode = String(get("barcode") == null ? "" : get("barcode")).trim();
    items.push({
      name,
      category: String(get("category") == null ? "" : get("category")).trim() || defaultCategory,
      qty, min, price, costPrice,
      barcode,
      unit: normUnit(get("unit")),
      expiryDate: parseDateCell(get("expiry"))
    });
  }
  return { items, issues, hasHeader };
}

// Eldeki ürünlerle çakışanları ayırır (aynı ad ya da aynı barkod)
export function splitExisting(items, existingProducts) {
  const names = new Set(existingProducts.map((p) => String(p.name).trim().toLowerCase()));
  const codes = new Set(existingProducts.map((p) => String(p.barcode || "").trim()).filter(Boolean));
  const fresh = [];
  let existing = 0;
  for (const it of items) {
    if (names.has(it.name.toLowerCase()) || (it.barcode && codes.has(it.barcode))) existing++;
    else fresh.push(it);
  }
  return { fresh, existing };
}
