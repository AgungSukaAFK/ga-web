// lib/money.ts
// Satu-satunya sumber kebenaran untuk nominal uang (Rupiah) di app:
// pembulatan, penjumlahan eksak, format tampilan & parsing input.
//
// Aturan pakai (lihat planning-harga-desimal.md):
//   - Total per baris   -> lineTotal(qty, price)
//   - Penjumlahan uang  -> sumMoney([...])   (JANGAN reduce dgn `+` biasa)
//   - Hasil persentase  -> roundMoney(...)   (PPN, PPh, DP, dst.)
//   - Tampilan          -> formatMoney / formatMoneyNumber
//   - Ke DB             -> selalu number (atau String(number) utk kolom text
//                          spt cost_estimation), JANGAN hasil formatMoney.

/** Maksimal digit di belakang koma untuk semua nominal uang. */
export const MONEY_DECIMALS = 3;

/**
 * Nominal maksimal yang masih presisi di JavaScript dengan 3 desimal
 * (15 digit signifikan). Dipakai sebagai batas input.
 */
export const MAX_MONEY = 999_999_999_999.999;

/** Jumlah digit bagian bulat maksimal (999.999.999.999). */
export const MAX_MONEY_INTEGER_DIGITS = 12;

const MONEY_SCALE = 10 ** MONEY_DECIMALS;

const toFiniteNumber = (value: unknown): number => {
  if (value === null || value === undefined || value === "") return 0;
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

/**
 * Bulatkan ke `decimals` digit, half-up simetris (−1,5 -> −2; 1,0005 -> 1,001).
 * Memakai trik eksponen string supaya kasus seperti 1.0005 (yg di biner
 * sebenarnya 1.000499999…) tetap dibulatkan sesuai angka desimalnya.
 */
export function roundTo(value: unknown, decimals: number): number {
  const n = toFiniteNumber(value);
  const abs = Math.abs(n);
  if (abs === 0) return 0;
  // Di atas ini double sudah tidak punya digit desimal yang bermakna, dan
  // String(abs) bisa berbentuk eksponen ("1e+21") yang merusak trik di bawah.
  if (abs >= 1e15) return n;
  // String(abs) utk angka sangat kecil berbentuk eksponen ("1e-7") -> trik
  // string jadi NaN. Nilai sekecil ini memang 0 di presisi uang.
  if (abs < 1e-6) return 0;
  const rounded = Number(
    `${Math.round(Number(`${abs}e${decimals}`))}e-${decimals}`,
  );
  if (!Number.isFinite(rounded) || rounded === 0) return 0;
  return n < 0 ? -rounded : rounded;
}

/** Bulatkan nominal uang ke MONEY_DECIMALS digit. Non-angka -> 0. */
export function roundMoney(value: unknown): number {
  return roundTo(value, MONEY_DECIMALS);
}

/** Nominal -> satuan bulat terkecil (×1000), utk penjumlahan eksak. */
const toMoneyUnits = (value: unknown): number =>
  Math.round(roundMoney(value) * MONEY_SCALE);

/**
 * Jumlah eksak beberapa nominal. Tiap nilai dibulatkan ke MONEY_DECIMALS lalu
 * dijumlah dalam satuan bulat, sehingga tidak ada drift float walau ratusan
 * baris (eksak s.d. ±9 triliun). null/undefined/NaN dianggap 0.
 */
export function sumMoney(values: Iterable<unknown>): number {
  let units = 0;
  for (const value of values) units += toMoneyUnits(value);
  return roundMoney(units / MONEY_SCALE);
}

/** Angka -> desimal eksak {digits, scale} dari representasi terpendek JS. */
const toExactDecimal = (
  n: number,
): { digits: bigint; scale: number } | null => {
  const text = String(Math.abs(n));
  if (/e/i.test(text)) return null; // bentuk eksponen (sangat kecil/besar)
  const [intPart, fracPart = ""] = text.split(".");
  const digits = BigInt(`${intPart}${fracPart}`);
  return { digits: n < 0 ? -digits : digits, scale: fracPart.length };
};

/**
 * qty × harga, dibulatkan ke MONEY_DECIMALS (half-up, menjauhi nol).
 *
 * Dihitung dengan aritmatika desimal EKSAK (BigInt), bukan float, supaya
 * hasilnya identik dengan `round(qty * unit_price, 3)` di Postgres (numeric).
 * Penting utk Petty Cash: server menghitung ulang nominal tarikan dari
 * qty × unit_price & membandingkannya dgn total dari client - selisih 0,001
 * di kasus seri (mis. 1,5 × 0,333 = 0,4995) bisa membuat tarikan ditolak.
 */
export function lineTotal(qty: unknown, price: unknown): number {
  const q = toFiniteNumber(qty);
  const p = toFiniteNumber(price);
  if (q === 0 || p === 0) return 0;

  const a = toExactDecimal(q);
  const b = toExactDecimal(p);
  if (!a || !b) return roundMoney(q * p);

  // BigInt(...) bukan literal 10n: tsconfig target ES2017.
  const ZERO = BigInt(0);
  const ONE = BigInt(1);
  const TWO = BigInt(2);
  const TEN = BigInt(10);
  const pow10 = (exp: number) => {
    let result = ONE;
    for (let i = 0; i < exp; i++) result *= TEN;
    return result;
  };

  const product = a.digits * b.digits;
  const scale = a.scale + b.scale;
  let units: bigint; // dalam satuan 10^-MONEY_DECIMALS
  if (scale <= MONEY_DECIMALS) {
    units = product * pow10(MONEY_DECIMALS - scale);
  } else {
    const divisor = pow10(scale - MONEY_DECIMALS);
    const abs = product < ZERO ? -product : product;
    let quotient = abs / divisor;
    if ((abs % divisor) * TWO >= divisor) quotient += ONE;
    units = product < ZERO ? -quotient : quotient;
  }
  const result = Number(`${units}e-${MONEY_DECIMALS}`);
  return result === 0 ? 0 : result;
}

/** Bandingkan dua nominal setelah dibulatkan (aman dari sampah float). */
export function moneyEquals(a: unknown, b: unknown): boolean {
  return roundMoney(a) === roundMoney(b);
}

// --- Format -----------------------------------------------------------------

// Instance Intl di-cache: formatMoney dipanggil ratusan kali per render tabel.
const currencyFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  minimumFractionDigits: 0,
  maximumFractionDigits: MONEY_DECIMALS,
});

const numberFormatters = new Map<number, Intl.NumberFormat>();
const getNumberFormatter = (decimals: number) => {
  let formatter = numberFormatters.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat("id-ID", {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals,
    });
    numberFormatters.set(decimals, formatter);
  }
  return formatter;
};

/**
 * Format Rupiah: 18000.359 -> "Rp 18.000,359", 18000 -> "Rp 18.000".
 * Desimal 0 di belakang disembunyikan. null/undefined/""/NaN -> "Rp 0".
 * Menerima string angka format JS (mis. cost_estimation "18000.359").
 */
export function formatMoney(value?: unknown): string {
  return currencyFormatter.format(roundMoney(value));
}

/** Seperti formatMoney tapi tanpa "Rp": 18000.359 -> "18.000,359". */
export function formatMoneyNumber(value?: unknown): string {
  return getNumberFormatter(MONEY_DECIMALS).format(roundMoney(value));
}

/** Format angka id-ID dengan jumlah desimal tertentu (dipakai CurrencyInput). */
export function formatDecimalId(value: unknown, decimals: number): string {
  return getNumberFormatter(decimals).format(roundTo(value, decimals));
}

// --- Parsing ----------------------------------------------------------------

/**
 * Parse teks format id-ID yang tegas ("Rp 18.000,359", "18.000,359"):
 * titik = ribuan, koma = desimal. Teks tanpa angka -> 0.
 */
export function parseMoneyId(text: string): number {
  const cleaned = String(text ?? "").replace(/[^\d,-]/g, "");
  const negative = cleaned.startsWith("-");
  const [intPart = "", decPart = ""] = cleaned.replace(/-/g, "").split(",");
  if (!/\d/.test(intPart + decPart)) return 0;
  const n = Number(`${intPart || "0"}.${decPart || "0"}`);
  return roundMoney(negative ? -n : n);
}

/**
 * Parse teks bebas (mis. hasil paste dari Excel/WA/email) yang formatnya bisa
 * id-ID atau en-US. Mengembalikan null kalau tidak ada angka sama sekali.
 * Hasil TIDAK dibulatkan (pemanggil yg memutuskan & bisa memberi tahu user).
 *
 * Aturan:
 *  - ada "." DAN ","          -> separator paling akhir = desimal
 *                               ("18.000,359" & "18,000.359" -> 18000.359)
 *  - hanya ",", sekali        -> desimal ("18000,5")
 *  - hanya ",", berkali-kali  -> ribuan ("1,000,000")
 *  - hanya ".", berkali-kali  -> ribuan ("1.000.000")
 *  - hanya ".", sekali + tepat 3 digit di belakang -> ribuan (konvensi id-ID:
 *    "18.000" = delapan belas ribu)
 *  - hanya ".", sekali + selain 3 digit -> desimal ("18000.5")
 */
export function parseLooseMoney(text: string): number | null {
  let s = String(text ?? "").replace(/[^\d.,-]/g, "");
  const negative = s.startsWith("-");
  s = s.replace(/-/g, "");
  if (!/\d/.test(s)) return null;

  const dotCount = (s.match(/\./g) ?? []).length;
  const commaCount = (s.match(/,/g) ?? []).length;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");

  let decimalIndex = -1;
  if (dotCount > 0 && commaCount > 0) {
    decimalIndex = Math.max(lastDot, lastComma);
  } else if (commaCount === 1) {
    decimalIndex = lastComma;
  } else if (dotCount === 1) {
    const digitsAfter = s.slice(lastDot + 1).replace(/\D/g, "").length;
    decimalIndex = digitsAfter === 3 ? -1 : lastDot;
  }

  const intDigits = (decimalIndex === -1 ? s : s.slice(0, decimalIndex)).replace(
    /\D/g,
    "",
  );
  const decDigits =
    decimalIndex === -1 ? "" : s.slice(decimalIndex + 1).replace(/\D/g, "");
  const n = Number(`${intDigits || "0"}.${decDigits || "0"}`);
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}
