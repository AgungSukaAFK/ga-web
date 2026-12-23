// Pencocokan baris MR (orders) <-> baris PO - murni, tanpa Supabase.
// Dipindah dari services/mrService.ts (masih di-re-export dari sana) supaya
// bisa dipakai lib/* (lib/poReturn.ts, lib/mrRelease.ts) tanpa import
// melingkar ke service yang bikin Supabase client saat modul dimuat.

// Cari index baris `orders` yang paling tepat utk 1 part_number. Perlu
// disambiguasi karena satu MR BISA punya >1 baris dengan part_number yang
// SAMA (barang yang sama diminta 2x secara terpisah - legal, bukan data
// anomali/rusak) - kalau cuma dicari pakai `findIndex` murni by part_number,
// baris duplikat ke-2/dst TIDAK PERNAH ke-reach (selalu ke-resolve ke
// kemunculan PERTAMA), jadi update yang sebenarnya dimaksud utk baris
// duplikat malah salah sasaran nimpa baris pertama yang sudah benar (bug
// nyata yang pernah kejadian - lihat MR GMI/MR/VI/26/TE/435, part_number
// GA-TLS-0179-10mm/12mm/13mm masing2 double).
//
// `preferredIndex` (index yang sudah diketahui pemanggil - dari posisi row
// di UI yang diklik, atau dari loop pemanggil yang iterasi `orders` itu
// sendiri) diprioritaskan dulu asal masih cocok part_number-nya (atau memang
// item ini tidak punya part_number sama sekali - kasus data anomali/legacy,
// satu2nya cara nemuin itemnya ya lewat posisinya) DAN belum "diklaim"
// pemanggil lain di batch yang sama (`claimed` - dipakai pemanggil yang loop
// BANYAK item eksternal sekaligus, mis. createPurchaseOrder/
// submitReceiveRecord di purchaseOrderService.ts, supaya tiap item eksternal
// dgn part_number sama tetap kebagian baris `orders` yang BEDA, bukan nubruk
// ke baris yang sama berkali-kali). Baru kalau preferredIndex gak dikasih/gak
// valid, fallback cari kemunculan part_number pertama yang belum diklaim.
export const findMrOrderIndex = (
  orders: { part_number?: string | null }[],
  partNumber: string | null | undefined,
  preferredIndex?: number,
  claimed?: Set<number>,
): number => {
  if (
    preferredIndex !== undefined &&
    orders[preferredIndex] &&
    (!partNumber || orders[preferredIndex].part_number === partNumber) &&
    !claimed?.has(preferredIndex)
  ) {
    return preferredIndex;
  }
  if (!partNumber) return -1;
  for (let i = 0; i < orders.length; i++) {
    if (orders[i]?.part_number === partNumber && !claimed?.has(i)) {
      return i;
    }
  }
  return -1;
};

export const CLOSED_ORDER_STATUSES = ["Completed", "Cancelled", "Replaced"];

// Versi findMrOrderIndex utk mencocokkan baris PO ke baris MR saat MR punya
// part_number kembar. Klaim berurutan saja tidak cukup: kalau baris kembar
// pertama sudah di-PO-kan lewat PO lain, baris PO ini bisa nyasar ke baris
// pertama itu (dan ikut menandainya diterima/selesai), sementara baris yang
// benar tidak pernah bergerak. Urutan pilihan:
//  1. baris yang sudah tercatat milik PO ini (`po_refs` berisi `kodePo`),
//  2. baris yang belum punya PO sama sekali dan belum ditutup,
//  3. kemunculan part_number pertama yang belum diklaim (perilaku lama),
//  4. baris yang part_number LAMA-nya cocok (PO yang tidak ikut "Konversi
//     Barang").
export const findMrOrderIndexForPo = (
  orders: {
    part_number?: string | null;
    po_refs?: string[] | null;
    status?: string | null;
    conversion_history?: { from_part_number?: string | null }[] | null;
  }[],
  partNumber: string | null | undefined,
  kodePo: string | null | undefined,
  claimed: Set<number>,
): number => {
  if (!partNumber) return -1;
  const isFree = (i: number) => !claimed.has(i);
  const isSamePart = (o: (typeof orders)[number]) => o?.part_number === partNumber;
  const refs = (o: (typeof orders)[number]) =>
    Array.isArray(o?.po_refs) ? o.po_refs : [];

  if (kodePo) {
    const own = orders.findIndex(
      (o, i) => isFree(i) && isSamePart(o) && refs(o).includes(kodePo),
    );
    if (own !== -1) return own;
  }
  const fresh = orders.findIndex(
    (o, i) =>
      isFree(i) &&
      isSamePart(o) &&
      refs(o).length === 0 &&
      !CLOSED_ORDER_STATUSES.includes(o?.status || ""),
  );
  if (fresh !== -1) return fresh;
  const first = findMrOrderIndex(orders, partNumber, undefined, claimed);
  if (first !== -1) return first;
  return orders.findIndex(
    (o, i) =>
      isFree(i) &&
      (o?.conversion_history || []).some((c) => c?.from_part_number === partNumber),
  );
};

// Pasangkan setiap baris PO (urutan `partNumbers`) ke index baris MR - tiap
// baris PO kebagian baris MR yang berbeda selama masih ada. Kalau PO punya
// part_number kembar tapi MR-nya cuma 1 baris, baris PO sisanya ikut ke baris
// MR yang sama (qty-nya tetap dihitung, bukan hilang). -1 = tidak terhubung.
export const matchPoLinesToMrOrders = (
  orders: Parameters<typeof findMrOrderIndexForPo>[0],
  partNumbers: (string | null | undefined)[],
  kodePo: string | null | undefined,
): number[] => {
  const claimed = new Set<number>();
  return partNumbers.map((partNumber) => {
    const index = findMrOrderIndexForPo(orders, partNumber, kodePo, claimed);
    if (index !== -1) {
      claimed.add(index);
      return index;
    }
    return findMrOrderIndexForPo(orders, partNumber, kodePo, new Set());
  });
};
