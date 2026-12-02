// lib/currency-input-logic.ts
// Logika murni (tanpa React) untuk components/ui/currency-input.tsx, dipisah
// supaya bisa diuji langsung. Lihat planning-harga-desimal.md §3.
//
//   ketik 18000,359  ->  tampil "Rp 18.000,359"  ->  nilai 18000.359
//
// Aturan:
//   - Keadaan antara saat mengetik dipertahankan: "Rp 18.000," & "Rp 18.000,30"
//     tidak ditimpa jadi "Rp 18.000" / "Rp 18.000,3" sebelum blur.
//   - "0" bisa diketik (supaya "0,5" bisa); field dikosongkan saat blur kalau 0.
//   - Titik yang DIKETIK user = koma (titik ribuan selalu dibuat otomatis).
//   - Backspace/Delete pada titik ribuan menghapus digit di sebelahnya.
//   - Posisi kursor dipertahankan, dihitung dari KANAN (tahan terhadap
//     penambahan titik ribuan, prefix "Rp ", & penghapusan nol di depan).

import {
  MAX_MONEY_INTEGER_DIGITS,
  formatDecimalId,
  roundTo,
} from "./money";

export const CURRENCY_PREFIX = "Rp ";

/** Karakter "bermakna" = digit & koma desimal (titik ribuan/prefix tidak). */
const isSignificant = (ch: string) => (ch >= "0" && ch <= "9") || ch === ",";

export const countSignificant = (text: string) => {
  let count = 0;
  for (const ch of text) if (isSignificant(ch)) count++;
  return count;
};

/** Posisi kursor di `text` sehingga di kanannya ada `sigRight` karakter bermakna. */
export const caretFromRight = (text: string, sigRight: number) => {
  if (sigRight <= 0) return text.length;
  let seen = 0;
  for (let i = text.length - 1; i >= 0; i--) {
    if (isSignificant(text[i])) {
      seen++;
      if (seen === sigRight) return i;
    }
  }
  return text.length;
};

const groupThousands = (intDigits: string) =>
  intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** Nilai number -> teks tampilan ("" utk 0/kosong). */
export const formatCurrencyDisplay = (
  value: number | null | undefined,
  decimals: number,
) => {
  const rounded = roundTo(value ?? 0, decimals);
  if (rounded === 0) return "";
  return `${CURRENCY_PREFIX}${formatDecimalId(rounded, decimals)}`;
};

/** Teks tampilan (format komponen ini sendiri, tegas id-ID) -> number. */
export const parseCurrencyDisplay = (text: string): number => {
  const commaIndex = text.indexOf(",");
  const intDigits = (commaIndex === -1 ? text : text.slice(0, commaIndex)).replace(
    /\D/g,
    "",
  );
  const decDigits =
    commaIndex === -1 ? "" : text.slice(commaIndex + 1).replace(/\D/g, "");
  if (!intDigits && !decDigits) return 0;
  return Number(`${intDigits || "0"}.${decDigits || "0"}`);
};

export type TypedInputResult =
  | { ok: true; display: string; value: number; caret: number }
  | { ok: false; caret: number };

/**
 * Proses satu kejadian onChange.
 * @param prevDisplay teks tampilan sebelum kejadian
 * @param rawInput    e.target.value
 * @param caretAfter  e.target.selectionStart
 * @param data        InputEvent.data (karakter yg disisipkan; null kalau hapus/tidak tersedia)
 * @param inputType   InputEvent.inputType
 * @returns ok:false = ketikan ditolak (tampilan lama dipertahankan, kursor
 *          dikembalikan ke `caret` di teks lama).
 */
export const resolveTypedInput = (
  prevDisplay: string,
  rawInput: string,
  caretAfter: number,
  data: string | null | undefined,
  inputType: string | undefined,
  decimals: number,
): TypedInputResult => {
  let raw = rawInput;
  let caret = Math.min(Math.max(caretAfter, 0), rawInput.length);

  // 1) Titik yang baru diketik -> koma (kalau belum ada koma).
  if (!prevDisplay.includes(",") && !rawInput.includes(",")) {
    if (data === "." && caret > 0 && raw[caret - 1] === ".") {
      raw = `${raw.slice(0, caret - 1)},${raw.slice(caret)}`;
    } else if (data == null && raw.length === prevDisplay.length + 1) {
      // Fallback tanpa InputEvent.data: cari satu karakter yang disisipkan.
      let i = 0;
      while (i < prevDisplay.length && prevDisplay[i] === raw[i]) i++;
      if (raw[i] === "." && raw.slice(i + 1) === prevDisplay.slice(i)) {
        raw = `${raw.slice(0, i)},${raw.slice(i + 1)}`;
      }
    }
  }

  // 2) Backspace/Delete yg cuma menghapus titik ribuan -> hapus digit sebelahnya.
  const removedOnlySeparator =
    rawInput.length === prevDisplay.length - 1 &&
    prevDisplay[caret] === "." &&
    `${prevDisplay.slice(0, caret)}${prevDisplay.slice(caret + 1)}` === rawInput;
  if (removedOnlySeparator) {
    if (inputType === "deleteContentBackward" && caret > 0) {
      raw = `${raw.slice(0, caret - 1)}${raw.slice(caret)}`;
      caret -= 1;
    } else if (inputType === "deleteContentForward") {
      raw = `${raw.slice(0, caret)}${raw.slice(caret + 1)}`;
    }
  }

  const sigRight = countSignificant(raw.slice(caret));
  const reject = (): TypedInputResult => ({
    ok: false,
    // Karakter yg ditolak ada di kiri kursor -> hitungan dari kanan tetap sama.
    caret: caretFromRight(prevDisplay, sigRight),
  });

  // 3) Normalisasi.
  const commaCount = (raw.match(/,/g) ?? []).length;
  if (commaCount > 1) return reject();
  if (commaCount === 1 && decimals === 0) return reject();

  const commaIndex = raw.indexOf(",");
  const hasComma = commaIndex !== -1;
  let intDigits = (hasComma ? raw.slice(0, commaIndex) : raw).replace(/\D/g, "");
  const decDigits = hasComma ? raw.slice(commaIndex + 1).replace(/\D/g, "") : "";

  if (decDigits.length > decimals) return reject();

  intDigits = intDigits.replace(/^0+(?=\d)/, "");
  if (!intDigits && !hasComma) {
    return { ok: true, display: "", value: 0, caret: 0 };
  }
  if (!intDigits) intDigits = "0";
  if (intDigits.length > MAX_MONEY_INTEGER_DIGITS) return reject();

  const display = `${CURRENCY_PREFIX}${groupThousands(intDigits)}${
    hasComma ? `,${decDigits}` : ""
  }`;
  return {
    ok: true,
    display,
    value: Number(`${intDigits}.${decDigits || "0"}`),
    caret: caretFromRight(display, sigRight),
  };
};
