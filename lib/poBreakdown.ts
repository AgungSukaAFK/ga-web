// Qty ter-PO per part_number untuk satu MR - murni, tanpa Supabase.
// Dipindah dari services/purchaseOrderService.ts (masih di-re-export dari
// sana) supaya bisa dipakai lib/* (lib/mrRelease.ts, lib/poReturn.ts).
import { MrConversionRecord, POItem, PoClosedRemainder, PoReturnLedgerLine } from "@/type";

export interface PoQtyBreakdownEntry {
  kode_po: string;
  po_id?: number;
  po_status: string;
  qty: number;
  is_manual?: boolean;
}

export type PoForBreakdown = {
  id: number;
  kode_po: string;
  status: string;
  items: POItem[] | null;
  closed_remainder?: PoClosedRemainder | null;
  /** Qty retur per baris PO (0034) - Rc (retur ditutup) tidak dihitung ter-PO. */
  return_ledger?: PoReturnLedgerLine[] | null;
};

// Inti fetchPoQtyBreakdownForMr tanpa fetch - dipisah supaya bisa dipakai
// batch untuk banyak MR sekaligus (fetchMrsForPoPicker). `orders` = Order
// MR mentah (dibaca manual_po_links & conversion_history-nya).
export const buildPoQtyBreakdown = (
  pos: PoForBreakdown[],
  orders: any[],
): Record<string, PoQtyBreakdownEntry[]> => {
  const poStatusByCode = new Map(pos.map((po) => [po.kode_po, po.status]));
  const poIdByCode = new Map(pos.map((po) => [po.kode_po, po.id]));

  const breakdown: Record<string, PoQtyBreakdownEntry[]> = {};
  for (const po of pos) {
    const items: POItem[] = Array.isArray(po.items) ? po.items : [];
    // Sisa PO yang ditutup admin tidak akan dikirim - tidak dihitung ter-PO.
    const closedQty = new Map<string, number>();
    for (const c of po.closed_remainder?.items || []) {
      closedQty.set(c.part_number, (closedQty.get(c.part_number) || 0) + c.closed_qty);
    }
    // Retur yang ditutup (vendor tidak akan kirim) juga keluar dari qty
    // ter-PO - per baris PO (index di `items`), lihat lib/poReturn.ts.
    const returnClosed = new Map<number, number>();
    for (const l of po.return_ledger || []) {
      returnClosed.set(Number(l.line_index), Number(l.closed_qty) || 0);
    }
    items.forEach((item, lineIndex) => {
      if (!item.part_number) return;
      if (!breakdown[item.part_number]) breakdown[item.part_number] = [];
      const closed = Math.min(closedQty.get(item.part_number) || 0, item.qty);
      closedQty.set(item.part_number, (closedQty.get(item.part_number) || 0) - closed);
      const rc = returnClosed.get(lineIndex) || 0;
      breakdown[item.part_number].push({
        kode_po: po.kode_po,
        po_id: po.id,
        po_status: po.status,
        qty: rc > 0 ? Math.round((item.qty - closed - rc) * 1e6) / 1e6 : item.qty - closed,
      });
    });
  }

  for (const order of orders) {
    if (!order.part_number || !Array.isArray(order.manual_po_links)) continue;
    for (const link of order.manual_po_links) {
      if (!breakdown[order.part_number]) breakdown[order.part_number] = [];
      // Hindari dobel-hitung kalau kode_po yang sama kebetulan juga
      // ke-detect otomatis (part_number sebenarnya cocok).
      if (
        breakdown[order.part_number].some(
          (e) => e.kode_po === link.kode_po && !e.is_manual,
        )
      ) {
        continue;
      }
      breakdown[order.part_number].push({
        kode_po: link.kode_po,
        po_id: poIdByCode.get(link.kode_po),
        po_status: poStatusByCode.get(link.kode_po) || "—",
        qty: link.qty,
        is_manual: true,
      });
    }
  }

  // Item yang pernah "Konversi Barang" (lihat mr-management/edit/[id]/page.tsx)
  // bisa punya PO lama yang SENGAJA tidak ikut dikonversi - PO itu masih
  // pakai part_number LAMA. Supaya qty-nya tetap ke-hitung sebagai bagian
  // dari item ini (bukan hilang), gabungkan entry di bawah part_number lama
  // ke bucket part_number SEKARANG.
  for (const order of orders) {
    if (!order.part_number || !Array.isArray(order.conversion_history)) {
      continue;
    }
    for (const record of order.conversion_history as MrConversionRecord[]) {
      const oldPn = record.from_part_number;
      if (!oldPn || oldPn === order.part_number) continue;
      const oldEntries = breakdown[oldPn];
      if (!oldEntries || oldEntries.length === 0) continue;
      if (!breakdown[order.part_number]) breakdown[order.part_number] = [];
      for (const entry of oldEntries) {
        if (
          breakdown[order.part_number].some(
            (e) => e.kode_po === entry.kode_po,
          )
        ) {
          continue;
        }
        breakdown[order.part_number].push(entry);
      }
    }
  }

  return breakdown;
};

// Qty item MR yang masih tersisa & belum ke-cover PO manapun (qty MR
// dikurangi qty kumulatif dari semua PO yang sudah nyantol, termasuk link
// manual, DAN qty yang sudah dipenuhi langsung dari Stok GA - lihat
// addStockFulfillment/services/mrService.ts - supaya Purchasing tidak diminta
// bikin PO utk qty yang sudah selesai dari stok). Dipakai halaman Buat PO
// (per item) & fetchMrsForPoPicker (MR masih bisa di-PO-kan atau tidak).
export const getOrderRemainingQty = (
  order: any,
  breakdown: Record<string, PoQtyBreakdownEntry[]>,
): number => {
  const covered = order.part_number
    ? (breakdown[order.part_number] || []).reduce(
        (sum, e) => sum + (e.qty || 0),
        0,
      )
    : 0;
  const fromStock = (order.stock_fulfillments || []).reduce(
    (sum: number, e: { qty: number }) => sum + (e.qty || 0),
    0,
  );
  return Math.max(0, Number(order.qty) - covered - fromStock);
};
