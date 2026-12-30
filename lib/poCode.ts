import { Order } from "@/type";

// Format kode:
//   MR: {CO}/MR/{BULAN}/{YY}/{IDENTIFIER}/{SEQ}
//   PO: {CO}/PO[/AST]/{BULAN}/{YY}/{IDENTIFIER}/{SEQ}
// IDENTIFIER = singkatan departemen (Head Office) atau lokasi/site.

const poIdentifierIndex = (parts: string[]): number => {
  const poIdx = parts.indexOf("PO");
  if (poIdx === -1) return -1;
  const idx = poIdx + (parts[poIdx + 1] === "AST" ? 4 : 3);
  // Identifier harus tepat sebelum nomor urut, selain itu format tak dikenali.
  return parts.length === idx + 2 ? idx : -1;
};

/** Segmen departemen/lokasi kode_po, `null` bila formatnya tak dikenali. */
export const getPoIdentifier = (kodePo: string): string | null => {
  const parts = kodePo.split("/");
  const idx = poIdentifierIndex(parts);
  return idx === -1 ? null : parts[idx];
};

/**
 * Ganti segmen departemen/lokasi kode_po. Nomor urut (unik per company per
 * tahun) tidak diubah, jadi kode tetap unik.
 */
export const withPoIdentifier = (kodePo: string, identifier: string): string => {
  const parts = kodePo.split("/");
  const idx = poIdentifierIndex(parts);
  if (idx === -1 || !identifier) return kodePo;
  parts[idx] = identifier;
  return parts.join("/");
};

/** Segmen departemen/lokasi kode_mr. */
export const extractIdentifierFromMrCode = (
  kodeMr: string,
): string | undefined => {
  const parts = kodeMr.split("/");
  const mrIdx = parts.indexOf("MR");
  if (mrIdx === -1 || parts.length < mrIdx + 4) return undefined;
  return parts[mrIdx + 3];
};

/**
 * Ganti kode PO yang tersimpan sebagai teks di item MR (`po_refs`,
 * `manual_po_links`, alokasi konfirmasi terima). `conversion_history` sengaja
 * dibiarkan: itu catatan kode pada saat konversi. Baris yang tidak merujuk PO
 * ini dikembalikan apa adanya (referensi objek sama).
 */
export const renamePoInOrders = (
  orders: Order[],
  oldKode: string,
  newKode: string,
): Order[] =>
  orders.map((order) => {
    const inRefs = order.po_refs?.includes(oldKode);
    const inLinks = order.manual_po_links?.some((l) => l.kode_po === oldKode);
    const inReceipts = order.requester_receipts?.some((r) =>
      r.allocations?.some((a) => a.kode_po === oldKode),
    );
    if (!inRefs && !inLinks && !inReceipts) return order;
    const rename = <T extends { kode_po: string }>(entry: T): T =>
      entry.kode_po === oldKode ? { ...entry, kode_po: newKode } : entry;
    return {
      ...order,
      ...(inRefs && {
        po_refs: [
          ...new Set(order.po_refs!.map((r) => (r === oldKode ? newKode : r))),
        ],
      }),
      ...(inLinks && { manual_po_links: order.manual_po_links!.map(rename) }),
      ...(inReceipts && {
        requester_receipts: order.requester_receipts!.map((r) => ({
          ...r,
          allocations: r.allocations?.map(rename),
        })),
      }),
    };
  });
