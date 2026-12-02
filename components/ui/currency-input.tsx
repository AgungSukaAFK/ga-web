// src/components/ui/currency-input.tsx

"use client";

import * as React from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import {
  formatCurrencyDisplay,
  parseCurrencyDisplay,
  resolveTypedInput,
} from "@/lib/currency-input-logic";
import { MAX_MONEY, MONEY_DECIMALS, parseLooseMoney, roundTo } from "@/lib/money";
import { cn } from "@/lib/utils";

// Input nominal Rupiah dengan dukungan desimal (koma), format id-ID:
//   ketik 18000,359  ->  tampil "Rp 18.000,359"  ->  onValueChange(18000.359)
// Seluruh aturan ketik/kursor ada di lib/currency-input-logic.ts.

export interface CurrencyInputProps
  extends Omit<React.ComponentProps<"input">, "onChange" | "value"> {
  value: number | null | undefined;
  onValueChange: (value: number) => void;
  /** Maks digit desimal (default MONEY_DECIMALS). Isi 0 utk nominal bulat. */
  decimals?: number;
}

const CurrencyInput = React.forwardRef<HTMLInputElement, CurrencyInputProps>(
  (
    {
      className,
      value,
      onValueChange,
      onBlur,
      onPaste,
      decimals = MONEY_DECIMALS,
      ...props
    },
    forwardedRef,
  ) => {
    const inputRef = React.useRef<HTMLInputElement | null>(null);
    const pendingCaret = React.useRef<number | null>(null);
    const [displayValue, setDisplayValue] = React.useState<string>(() =>
      formatCurrencyDisplay(value, decimals),
    );
    // Paksa render walau teks tampilan tidak berubah (ketikan ditolak / huruf
    // dibuang): React mengembalikan value DOM ke state lama & kursor loncat ke
    // akhir - render ulang memberi kesempatan useLayoutEffect memulihkannya.
    const [, forceRender] = React.useReducer((x: number) => x + 1, 0);

    const setRefs = React.useCallback(
      (node: HTMLInputElement | null) => {
        inputRef.current = node;
        if (typeof forwardedRef === "function") forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [forwardedRef],
    );

    // Sinkron dari prop `value` (mis. diisi dari DB / di-reset parent). Tampilan
    // hanya ditimpa kalau angkanya memang beda, supaya keadaan antara saat
    // mengetik ("Rp 18.000," / "Rp 18.000,30") tidak hilang.
    React.useEffect(() => {
      const incoming = roundTo(value ?? 0, decimals);
      setDisplayValue((current) =>
        roundTo(parseCurrencyDisplay(current), decimals) === incoming
          ? current
          : formatCurrencyDisplay(incoming, decimals),
      );
    }, [value, decimals]);

    React.useLayoutEffect(() => {
      const node = inputRef.current;
      const caret = pendingCaret.current;
      pendingCaret.current = null;
      if (node && caret !== null && document.activeElement === node) {
        node.setSelectionRange(caret, caret);
      }
    });

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const native = e.nativeEvent as InputEvent;
      const result = resolveTypedInput(
        displayValue,
        e.target.value,
        e.target.selectionStart ?? e.target.value.length,
        native.data,
        native.inputType,
        decimals,
      );
      pendingCaret.current = result.caret;
      forceRender();
      if (!result.ok) return;
      setDisplayValue(result.display);
      onValueChange(result.value);
    };

    const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
      onPaste?.(e);
      if (e.defaultPrevented) return;

      const text = e.clipboardData.getData("text");
      // Digit polos: biarkan perilaku bawaan (sisip di posisi kursor),
      // diproses handleChange seperti ketikan biasa.
      if (/^\s*\d+\s*$/.test(text)) return;

      e.preventDefault();
      const parsed = parseLooseMoney(text);
      if (parsed === null || parsed < 0) {
        toast.error("Teks yang ditempel bukan nominal yang valid.");
        return;
      }
      if (parsed > MAX_MONEY) {
        toast.error("Nominal melebihi batas maksimal.");
        return;
      }
      const rounded = roundTo(parsed, decimals);
      if (rounded !== parsed) {
        toast.info(
          decimals === 0
            ? "Nominal dibulatkan ke rupiah penuh."
            : `Nominal dibulatkan ke ${decimals} angka di belakang koma.`,
        );
      }
      const display = formatCurrencyDisplay(rounded, decimals);
      pendingCaret.current = display.length;
      setDisplayValue(display);
      onValueChange(rounded);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      // Rapikan keadaan antara: "Rp 18.000," -> "Rp 18.000",
      // "Rp 18.000,30" -> "Rp 18.000,3", "Rp 0" -> "".
      setDisplayValue((current) =>
        formatCurrencyDisplay(parseCurrencyDisplay(current), decimals),
      );
      onBlur?.(e);
    };

    return (
      <Input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        placeholder="Rp 0"
        {...props}
        className={cn("text-right", className)}
        ref={setRefs}
        value={displayValue}
        onChange={handleChange}
        onPaste={handlePaste}
        onBlur={handleBlur}
      />
    );
  },
);
CurrencyInput.displayName = "CurrencyInput";

export { CurrencyInput };
