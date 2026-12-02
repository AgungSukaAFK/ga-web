// lib/po-calc.ts
// Rumus keuangan Purchase Order - SATU-SATUNYA tempat rumus ini ditulis.
// Dipakai oleh form create PO, form edit PO, recomputePoFinancials (fitur
// Konversi Barang), serta halaman detail/approval/cetak, supaya angka di semua
// tempat identik (lihat planning-harga-desimal.md §4).
//
//   subtotal = Σ lineTotal(qty, price)
//   DPP      = max(0, subtotal − diskon)
//   PPN      = 0 kalau harga sudah termasuk PPN
//              DPP × tarif% kalau tarif diketahui (mode persentase)
//              nominal manual kalau mode manual
//   PPh      = DPP × tarif PPh%
//   total    = DPP − PPh + PPN + ongkir
//
// Semua hasil dibulatkan ke MONEY_DECIMALS & dijumlah eksak (sumMoney).

import { lineTotal, roundMoney, sumMoney } from "@/lib/money";

export interface PoCalcItem {
  qty: number | string | null | undefined;
  price: number | string | null | undefined;
}

export interface PoCalcInput {
  items: PoCalcItem[];
  discount?: number | null;
  postage?: number | null;
  /** true = harga item sudah termasuk PPN (PPN tambahan = 0). */
  taxIncluded?: boolean | null;
  /** Tarif PPN % utk mode persentase; null = mode manual (pakai manualTax). */
  ppnRate?: number | null;
  /** Nominal PPN manual (dipakai kalau ppnRate null). */
  manualTax?: number | null;
  /** Tarif PPh % (0 = tidak ada PPh). */
  pphRate?: number | null;
}

export interface PoFinancials {
  subtotal: number;
  dpp: number;
  tax: number;
  pph_amount: number;
  total_price: number;
}

/** Subtotal item PO = Σ qty × harga (eksak). */
export function poSubtotal(items: PoCalcItem[] | null | undefined): number {
  return sumMoney((items ?? []).map((item) => lineTotal(item.qty, item.price)));
}

export function computePoFinancials(input: PoCalcInput): PoFinancials {
  const subtotal = poSubtotal(input.items);
  const dpp = Math.max(0, sumMoney([subtotal, -(input.discount || 0)]));

  let tax = 0;
  if (!input.taxIncluded) {
    tax =
      input.ppnRate != null
        ? roundMoney((dpp * input.ppnRate) / 100)
        : roundMoney(input.manualTax || 0);
  }

  const pph_amount = roundMoney((dpp * (input.pphRate || 0)) / 100);
  const total_price = sumMoney([dpp, -pph_amount, tax, input.postage || 0]);

  return { subtotal, dpp, tax, pph_amount, total_price };
}
