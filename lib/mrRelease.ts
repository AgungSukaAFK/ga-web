// Lepas / rilis item MR dari PO - murni, tanpa Supabase. Dipindah dari
// services/adminDocumentActionService.ts supaya dipakai juga planner retur
// (lib/poReturn.ts - qty retur ditutup + "pesan ulang"). Aturannya tidak
// berubah.
import { Order } from "@/type";
import { DOC_STATUS_CANCELLED, MR_ITEM_STATUSES } from "@/type/enum";
import { MR_PRE_PO_STATUSES } from "@/lib/approvalOverride";
import { PoForBreakdown, buildPoQtyBreakdown } from "@/lib/poBreakdown";

// Item MR yang barangnya sudah fisik diterima (GA/requester) - tidak bisa
// dibatalkan / dilepas dari PO-nya.
export const RECEIVED_ITEM_STATUSES = new Set<string>([
  MR_ITEM_STATUSES.DITERIMA_GA,
  MR_ITEM_STATUSES.ON_DELIVERY,
  MR_ITEM_STATUSES.PENDING_BAST,
  MR_ITEM_STATUSES.COMPLETED,
]);

// Item yang sudah tidak dihitung lagi (tidak disentuh aksi apa pun).
export const CLOSED_ITEM_STATUSES = new Set<string>([
  MR_ITEM_STATUSES.CANCELLED,
  MR_ITEM_STATUSES.REPLACED,
]);

export const stockQty = (order: Order) =>
  (order.stock_fulfillments || []).reduce((sum, f) => sum + (Number(f.qty) || 0), 0);

// Qty tiap baris order MR yang ter-cover PO (`pos`) + Stok GA. Baris
// duplikat (part_number sama 2x) berbagi bucket breakdown yang sama - sama
// seperti cara halaman MR menghitungnya.
export const coveredQtyByIndex = (orders: Order[], pos: PoForBreakdown[]) => {
  const breakdown = buildPoQtyBreakdown(pos, orders);
  return orders.map((order) => {
    const fromPo = order.part_number
      ? (breakdown[order.part_number] || []).reduce(
          (sum, e) => sum + (Number(e.qty) || 0),
          0,
        )
      : 0;
    return fromPo + stockQty(order);
  });
};

/**
 * Lepas item MR dari PO yang dibatalkan: link manual ke PO itu dihapus
 * (po_refs tetap sebagai riwayat - badge-nya ikut berwarna "Cancelled"),
 * lalu item yang qty-nya tidak lagi penuh ter-cover PO aktif lain + Stok GA
 * balik ke "Menunggu PO" (Open 2) supaya bisa di-PO ulang.
 */
export const releaseMrItems = (
  orders: Order[],
  cancelledCodes: Set<string>,
  activePosBefore: PoForBreakdown[],
  activePosAfter: PoForBreakdown[],
  // orders sesudah perubahan lain di transaksi yang sama (mis. link manual
  // dikurangi retur) - coverage "sesudah" dihitung dari sini. Default: `orders`.
  ordersAfter?: Order[],
) => {
  const coveredBefore = coveredQtyByIndex(orders, activePosBefore);
  const stripped = (ordersAfter ?? orders).map((order) =>
    Array.isArray(order.manual_po_links) &&
    order.manual_po_links.some((l) => cancelledCodes.has(l.kode_po))
      ? {
          ...order,
          manual_po_links: order.manual_po_links.filter(
            (l) => !cancelledCodes.has(l.kode_po),
          ),
        }
      : order,
  );
  const coveredAfter = coveredQtyByIndex(stripped, activePosAfter);
  const releasedNames: string[] = [];

  const next = stripped.map((order, i) => {
    if (coveredAfter[i] === coveredBefore[i]) return order;
    if (CLOSED_ITEM_STATUSES.has(order.status || "")) return order;
    if (RECEIVED_ITEM_STATUSES.has(order.status || "")) return order;
    if (coveredAfter[i] >= Number(order.qty)) return order;
    releasedNames.push(order.name);
    const { payment_issue_note: _drop, ...rest } = order;
    return {
      ...rest,
      status: coveredAfter[i] > 0 ? MR_ITEM_STATUSES.PROCESSING : MR_ITEM_STATUSES.PENDING,
      level: "Open 2" as const,
    };
  });

  return { orders: next, releasedNames };
};

// Status MR setelah PO-nya dibatalkan. Tidak ada PO aktif lagi = balik ke
// "Waiting PO"; masih ada tapi belum semua item ter-cover = "On Process"
// (keduanya masih bisa dibuatkan PO, lihat PO_ELIGIBLE_MR_STATUSES).
// Selebihnya dirapikan recalculateMrStatus setelah simpan.
export const mrStatusAfterRelease = (
  status: string,
  hasActivePo: boolean,
  releasedCount: number,
) => {
  if ((MR_PRE_PO_STATUSES as readonly string[]).includes(status)) return status;
  if (status === DOC_STATUS_CANCELLED) return status;
  if (!hasActivePo) return "Waiting PO";
  if (releasedCount > 0 && status !== "Waiting PO") return "On Process";
  return status;
};
