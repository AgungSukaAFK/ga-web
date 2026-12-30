// services/mrPoSyncService.ts
//
// Sinkronisasi item MR <-> PO saat salah satu dokumennya DIEDIT (bukan
// dibuat/dibatalkan - itu sudah ditangani createPurchaseOrder &
// adminDocumentActionService). Aturan:
//
// Edit PO (purchase-order/edit & po-management/edit, lihat PoEditForm.tsx):
//  * Barang dihapus / qty dikurangi -> item MR yang tidak lagi penuh ter-cover
//    balik ke "Menunggu PO" (Open 2, status Processing kalau masih ada PO lain
//    yang meng-cover sebagian, Pending kalau tidak ada sama sekali). Nomor PO
//    dicabut dari `po_refs` item yang barangnya sudah tidak ada di PO ini.
//  * Barang ditambah / qty dinaikkan -> item MR yang cocok ditautkan (po_refs,
//    Processing, Open 3A kalau penuh) - sama seperti createPurchaseOrder.
//    Ditolak kalau total ter-PO + Stok GA melebihi qty item MR.
//  * Barang diganti (substitusi, "Ganti Barang" di form) -> item MR asalnya
//    otomatis dapat link manual ke PO ini, supaya qty-nya tetap terhitung.
//  * Barang yang sudah diterima (receive_record) tidak boleh dihapus/dikurangi
//    di bawah qty diterima; PO yang sisanya sudah ditutup admin tidak boleh
//    diubah barang/qty-nya.
//
// Edit MR admin (mr-management/edit/[id]):
//  * Item yang sudah ter-PO (PO aktif), sudah dipenuhi Stok GA, atau sudah
//    diterima tidak boleh dihapus / diganti barangnya (pakai Konversi Barang).
//  * Qty tidak boleh turun di bawah qty yang sudah ter-PO + Stok GA. Kalau
//    qty dinaikkan, item balik ke "Menunggu PO" (Open 2) utk sisanya.

import { createClient } from "@/lib/supabase/client";
import { Order, POItem, PoClosedRemainder, ReceiveRecord } from "@/type";
import { INACTIVE_DOC_STATUSES, MR_ITEM_STATUSES } from "@/type/enum";
import { MR_PRE_PO_STATUSES } from "@/lib/approvalOverride";
import {
  normalizeMrOrders,
  recalculateMrLevel,
  recalculateMrStatus,
} from "./mrService";
import { PoForBreakdown, buildPoQtyBreakdown } from "./purchaseOrderService";
import { hasReturnLedger } from "@/lib/poReturn";
import { renamePoInOrders } from "@/lib/poCode";
import { logActivity } from "./logService";

const supabase = createClient();

// ==========================================
// ATURAN BERSAMA
// ==========================================

// Sama dengan adminDocumentActionService.ts - item yang barangnya sudah fisik
// diterima tidak dimundurkan statusnya.
const RECEIVED_ITEM_STATUSES = new Set<string>([
  MR_ITEM_STATUSES.DITERIMA_GA,
  MR_ITEM_STATUSES.ON_DELIVERY,
  MR_ITEM_STATUSES.PENDING_BAST,
  MR_ITEM_STATUSES.COMPLETED,
]);

const CLOSED_ITEM_STATUSES = new Set<string>([
  MR_ITEM_STATUSES.CANCELLED,
  MR_ITEM_STATUSES.REPLACED,
]);

// Level yang berarti "qty sudah penuh ter-cover PO" (lihat recalculateMrStatus).
const COVERED_LEVELS = new Set<string>(["Open 3A", "Open 3B", "Open 4", "Open 5"]);
const PRE_COVER_LEVELS = new Set<string>(["", "Open 1", "Open 2"]);

const EPS = 0.0005;
const round = (n: number) => Math.round(n * 1000) / 1000;
const fmt = (n: number) => String(round(n));

const isActivePo = (status: string) => !INACTIVE_DOC_STATUSES.includes(status);

const stockQty = (order: Order) =>
  (order.stock_fulfillments || []).reduce((sum, f) => sum + (Number(f.qty) || 0), 0);

// Part number PO yang dihitung ke item MR ini (sekarang + identitas lama
// dari Konversi Barang).
const orderPartNumbers = (order: Order) =>
  new Set(
    [
      order.part_number,
      ...(order.conversion_history || []).map((c) => c.from_part_number),
    ].filter(Boolean) as string[],
  );

const qtyByPartNumber = (items: { part_number?: string | null; qty: number }[]) => {
  const map = new Map<string, number>();
  for (const item of items) {
    if (!item.part_number) continue;
    map.set(item.part_number, (map.get(item.part_number) || 0) + (Number(item.qty) || 0));
  }
  return map;
};

type MrPoRow = PoForBreakdown;

/**
 * Qty ter-cover (PO aktif + Stok GA) per baris order MR. Beda dari
 * coveredQtyByIndex di adminDocumentActionService: baris kembar (part_number
 * sama) tidak berbagi bucket yang sama, tapi qty PO-nya dibagi berurutan
 * (baris pertama dipenuhi dulu, kelebihannya jatuh ke baris terakhir) -
 * supaya status per baris & deteksi kelebihan qty akurat.
 */
const allocateCoverage = (orders: Order[], pos: MrPoRow[]) => {
  const breakdown = buildPoQtyBreakdown(pos, orders);
  const covered = orders.map((o) => stockQty(o));
  const groups = new Map<string, number[]>();
  orders.forEach((o, i) => {
    if (!o.part_number || CLOSED_ITEM_STATUSES.has(o.status || "")) return;
    groups.set(o.part_number, [...(groups.get(o.part_number) || []), i]);
  });
  for (const [pn, idxs] of groups) {
    let left = (breakdown[pn] || []).reduce((s, e) => s + (Number(e.qty) || 0), 0);
    idxs.forEach((i, k) => {
      const need = Math.max(0, Number(orders[i].qty) - covered[i]);
      const take = k === idxs.length - 1 ? left : Math.min(left, need);
      covered[i] += take;
      left -= take;
    });
  }
  return { covered: covered.map(round), groups, breakdown };
};

// Status/level satu baris MR berdasarkan qty ter-cover yang baru. Baris yang
// sudah diterima / ditutup tidak disentuh.
const withCoverage = (order: Order, covered: number): Order => {
  if (CLOSED_ITEM_STATUSES.has(order.status || "")) return order;
  if (RECEIVED_ITEM_STATUSES.has(order.status || "")) return order;
  // Sedang diretur - statusnya diatur fitur Retur Barang (lib/poReturn.ts).
  if (order.status === MR_ITEM_STATUSES.RETUR_VENDOR) return order;
  const qty = Number(order.qty) || 0;
  const level = order.level || "";
  if (covered > 0 && covered + EPS >= qty) {
    return {
      ...order,
      status:
        order.status === MR_ITEM_STATUSES.PENDING ? MR_ITEM_STATUSES.PROCESSING : order.status,
      level: PRE_COVER_LEVELS.has(level) ? "Open 3A" : order.level,
    };
  }
  // Belum penuh: sisanya masih perlu di-PO-kan.
  const { payment_issue_note: _drop, ...rest } = order;
  const nextLevel = COVERED_LEVELS.has(level) ? "Open 2" : order.level;
  return {
    ...(COVERED_LEVELS.has(level) ? rest : order),
    status: covered > EPS ? MR_ITEM_STATUSES.PROCESSING : MR_ITEM_STATUSES.PENDING,
    level: nextLevel,
  } as Order;
};

const sameOrder = (a: Order, b: Order) => JSON.stringify(a) === JSON.stringify(b);

const stamp = (order: Order, userId: string): Order => ({
  ...order,
  updated_by: userId,
  updated_at: new Date().toISOString(),
});

export interface MrSyncPlan {
  mrId: number;
  kodeMr: string;
  mrStatus: string;
  orders: Order[];
  changed: boolean;
  blockers: string[];
  warnings: string[];
  effects: string[];
}

// ==========================================
// EDIT PO
// ==========================================

type PoRowForSync = MrPoRow & {
  mr_id: number | null;
  receive_record: ReceiveRecord | null;
  closed_remainder: PoClosedRemainder | null;
};

/**
 * Validasi + rencana perubahan item MR untuk simpan Edit PO. `nextStatus`
 * = status PO setelah simpan (mode admin bisa mengubahnya). Mengembalikan
 * `blockers` (simpan harus dibatalkan) dan `orders` baru untuk MR-nya.
 * Null kalau PO tidak terhubung ke MR dan tidak ada yang perlu dicek.
 */
export const planMrSyncForPoEdit = async (
  poId: number,
  nextItems: POItem[],
  nextStatus: string,
  userId: string,
): Promise<MrSyncPlan | null> => {
  const { data: poData, error: poError } = await supabase
    .from("purchase_orders")
    .select("id, kode_po, status, items, mr_id, receive_record, closed_remainder, return_ledger")
    .eq("id", poId)
    .single();
  if (poError || !poData) throw new Error("Gagal mengambil data PO terbaru.");
  const po = poData as PoRowForSync;

  const beforeItems: POItem[] = Array.isArray(po.items) ? po.items : [];
  const beforeQty = qtyByPartNumber(beforeItems);
  const afterQty = qtyByPartNumber(nextItems);
  const itemsChanged =
    beforeQty.size !== afterQty.size ||
    [...beforeQty].some(([pn, q]) => Math.abs((afterQty.get(pn) || 0) - q) > EPS);

  const blockers: string[] = [];
  const warnings: string[] = [];
  const effects: string[] = [];

  // --- Aturan di level PO (berlaku walau PO tidak punya MR) ---
  if (itemsChanged && po.closed_remainder) {
    blockers.push(
      "Sisa PO ini sudah ditutup admin - barang & qty-nya tidak bisa diubah lagi.",
    );
  }
  if (itemsChanged && hasReturnLedger(po)) {
    blockers.push(
      "PO ini punya riwayat retur barang - barang & qty-nya terkunci. Perubahan barang dilakukan lewat kartu Retur Barang (terima apa adanya / tutup qty).",
    );
  }
  if (itemsChanged) {
    const receivedQty = new Map<string, { qty: number; name: string }>();
    for (const r of po.receive_record?.items || []) {
      if (!r.part_number || !(r.received_qty > 0)) continue;
      const prev = receivedQty.get(r.part_number);
      receivedQty.set(r.part_number, {
        qty: (prev?.qty || 0) + r.received_qty,
        name: r.part_name,
      });
    }
    for (const [pn, r] of receivedQty) {
      const nextQty = afterQty.get(pn) || 0;
      if (nextQty + EPS < r.qty) {
        blockers.push(
          nextQty <= 0
            ? `${r.name} sudah diterima ${fmt(r.qty)} - tidak bisa dihapus dari PO.`
            : `${r.name} sudah diterima ${fmt(r.qty)} - qty di PO minimal ${fmt(r.qty)}.`,
        );
      }
    }
  }

  if (!po.mr_id) {
    return blockers.length
      ? { mrId: 0, kodeMr: "", mrStatus: "", orders: [], changed: false, blockers, warnings, effects }
      : null;
  }

  const [mrResult, posResult] = await Promise.all([
    supabase
      .from("material_requests")
      .select("id, kode_mr, status, orders")
      .eq("id", po.mr_id)
      .single(),
    supabase
      .from("purchase_orders")
      .select("id, kode_po, status, items, closed_remainder, return_ledger")
      .eq("mr_id", po.mr_id),
  ]);
  if (mrResult.error || !mrResult.data) throw new Error("Gagal mengambil data MR terkait.");
  const mr = mrResult.data;
  const orders = normalizeMrOrders((mr.orders as any[]) || []);
  const base: MrSyncPlan = {
    mrId: mr.id,
    kodeMr: mr.kode_mr,
    mrStatus: mr.status,
    orders,
    changed: false,
    blockers,
    warnings,
    effects,
  };

  // PO batal/ditolak (sebelum atau sesudah simpan) - pelepasan item MR
  // ditangani aksi Batal PO, bukan di sini.
  if (!isActivePo(po.status) || !isActivePo(nextStatus)) return base;

  const kodePo = po.kode_po;
  const allPos = ((posResult.data as MrPoRow[]) || []).filter((p) => isActivePo(p.status));
  const posBefore = allPos.some((p) => p.id === po.id) ? allPos : [...allPos, po];
  const posAfter = posBefore.map((p) =>
    p.id === po.id ? { ...p, items: nextItems } : p,
  );

  // --- Substitusi: barang PO yang diganti ("Ganti Barang") dari barang item
  // MR -> link manual item MR asalnya ke PO ini ---
  const liveOrders = orders.filter((o) => !CLOSED_ITEM_STATUSES.has(o.status || ""));
  const knownPns = new Set(liveOrders.flatMap((o) => [...orderPartNumbers(o)]));
  const substituteQty = new Map<number, number>();
  const unmatched: POItem[] = [];
  for (const item of nextItems) {
    if (!item.part_number || knownPns.has(item.part_number)) continue;
    const origins = new Set(
      (item.conversion_history || []).map((c) => c.from_part_number).filter(Boolean),
    );
    const idx = orders.findIndex(
      (o) =>
        !CLOSED_ITEM_STATUSES.has(o.status || "") &&
        [...orderPartNumbers(o)].some((pn) => origins.has(pn)),
    );
    if (idx === -1) {
      unmatched.push(item);
      continue;
    }
    substituteQty.set(idx, (substituteQty.get(idx) || 0) + (Number(item.qty) || 0));
  }

  const linkedOrders = orders.map((o, i) => {
    const links = Array.isArray(o.manual_po_links) ? o.manual_po_links : [];
    const sub = substituteQty.get(i);
    if (sub !== undefined) {
      return {
        ...o,
        manual_po_links: [
          ...links.filter((l) => l.kode_po !== kodePo),
          { kode_po: kodePo, qty: round(sub) },
        ],
      };
    }
    // Tidak ada lagi barang substitusi (tak cocok ke item MR) di PO ini ->
    // link manual ke PO ini sudah tidak punya barang.
    if (unmatched.length === 0 && links.some((l) => l.kode_po === kodePo)) {
      return { ...o, manual_po_links: links.filter((l) => l.kode_po !== kodePo) };
    }
    return o;
  });

  const beforePns = new Set(beforeItems.map((i) => i.part_number));
  const newUnmatched = unmatched.filter((i) => !beforePns.has(i.part_number));
  if (newUnmatched.length) {
    warnings.push(
      `Barang ${newUnmatched.map((i) => i.name).join(", ")} tidak cocok ke item MR ${mr.kode_mr} mana pun - tautkan lewat "Link manual ke PO" di halaman MR kalau ini barang pengganti.`,
    );
  }

  const covBefore = allocateCoverage(orders, posBefore).covered;
  const after = allocateCoverage(linkedOrders, posAfter);
  const covAfter = after.covered;

  // --- Kelebihan qty (per kelompok part_number) ---
  const thisPoAfterByPn = (pn: string) =>
    (after.breakdown[pn] || [])
      .filter((e) => e.kode_po === kodePo)
      .reduce((s, e) => s + (Number(e.qty) || 0), 0);
  for (const [pn, idxs] of after.groups) {
    const needed = idxs.reduce((s, i) => s + (Number(linkedOrders[i].qty) || 0), 0);
    const totalAfter = idxs.reduce((s, i) => s + covAfter[i], 0);
    const totalBefore = idxs.reduce((s, i) => s + covBefore[i], 0);
    if (totalAfter > needed + EPS && totalAfter > totalBefore + EPS) {
      const name = linkedOrders[idxs[0]].name;
      const maxThisPo = Math.max(0, thisPoAfterByPn(pn) - (totalAfter - needed));
      blockers.push(
        `${name}: qty melebihi kebutuhan MR (diminta ${fmt(needed)}, jadi ter-PO + Stok GA ${fmt(totalAfter)}). Maksimal di PO ini ${fmt(maxThisPo)}.`,
      );
    }
  }
  // Barang yang cuma cocok ke item MR yang sudah Cancelled/Replaced.
  for (const [pn, q] of afterQty) {
    if (q <= (beforeQty.get(pn) || 0) + EPS) continue;
    const matches = orders.filter((o) => orderPartNumbers(o).has(pn));
    if (matches.length && matches.every((o) => CLOSED_ITEM_STATUSES.has(o.status || ""))) {
      blockers.push(
        `${matches[0].name}: item MR-nya sudah ${matches[0].status} - qty tidak bisa ditambah di PO.`,
      );
    }
  }

  // --- Rencana item MR ---
  const afterPns = new Set(nextItems.map((i) => i.part_number).filter(Boolean));
  const nextOrders = linkedOrders.map((o, i) => {
    if (CLOSED_ITEM_STATUSES.has(o.status || "")) return o;
    const inPo =
      [...orderPartNumbers(o)].some((pn) => afterPns.has(pn)) ||
      (o.manual_po_links || []).some((l) => l.kode_po === kodePo);
    const refs = o.po_refs || [];
    const hadRef = refs.includes(kodePo);
    let next: Order = o;
    if (inPo && !hadRef) next = { ...next, po_refs: [...refs, kodePo] };
    if (!inPo && hadRef) next = { ...next, po_refs: refs.filter((r) => r !== kodePo) };
    if (Math.abs(covAfter[i] - covBefore[i]) > EPS || inPo !== hadRef) {
      next = withCoverage(next, covAfter[i]);
    }
    if (sameOrder(next, orders[i])) return orders[i];

    const qty = Number(o.qty) || 0;
    if (!inPo && hadRef) {
      effects.push(
        covAfter[i] > EPS
          ? `${o.name}: dilepas dari ${kodePo}, sisa ter-cover ${fmt(covAfter[i])}/${fmt(qty)} (parsial).`
          : `${o.name}: dilepas dari ${kodePo}, kembali Menunggu PO.`,
      );
    } else if (inPo && !hadRef) {
      effects.push(`${o.name}: ditautkan ke ${kodePo}.`);
    } else if (covAfter[i] + EPS < covBefore[i]) {
      effects.push(`${o.name}: qty ter-cover turun ${fmt(covBefore[i])} -> ${fmt(covAfter[i])} dari ${fmt(qty)}.`);
    } else if (covAfter[i] > covBefore[i] + EPS) {
      effects.push(`${o.name}: qty ter-cover naik ${fmt(covBefore[i])} -> ${fmt(covAfter[i])} dari ${fmt(qty)}.`);
    } else if (substituteQty.has(i)) {
      effects.push(`${o.name}: ditautkan manual ke ${kodePo} (barang pengganti).`);
    } else {
      effects.push(`${o.name}: tautan ke ${kodePo} disesuaikan.`);
    }
    return stamp(next, userId);
  });

  const changed = nextOrders.some((o, i) => o !== orders[i]);
  return { ...base, orders: nextOrders, changed };
};

/**
 * Terapkan rencana planMrSyncForPoEdit / planMrEditAgainstPos setelah
 * dokumennya tersimpan: tulis `orders` MR (khusus Edit PO), lalu hitung ulang
 * status & level MR, dan catat ke log MR.
 */
export const applyMrSyncPlan = async (
  plan: MrSyncPlan | null,
  ctx: { actorId: string; actorName: string; source: string; writeOrders: boolean },
) => {
  if (!plan || !plan.mrId || !plan.changed) return;
  if (ctx.writeOrders) {
    const { error } = await supabase
      .from("material_requests")
      .update({ orders: plan.orders })
      .eq("id", plan.mrId);
    if (error) throw new Error("Gagal sinkron item MR: " + error.message);
  }

  // Status MR ikut agregat item: ada item yang belum penuh ter-cover ->
  // "On Process" (masih bisa dibuatkan PO), semua ter-cover -> lanjut
  // "Pending Receive" dst. (lihat recalculateMrStatus).
  if (!(MR_PRE_PO_STATUSES as readonly string[]).includes(plan.mrStatus)) {
    await recalculateMrStatus(plan.mrId);
    await recalculateMrLevel(plan.mrId);
  }

  if (plan.effects.length) {
    await logActivity(
      ctx.actorId,
      "SYNC_MR_ITEMS",
      "material_request",
      String(plan.mrId),
      `${ctx.actorName}: item MR ${plan.kodeMr} disesuaikan karena ${ctx.source}`,
      { effects: plan.effects },
    );
  }
};

/**
 * Kode PO berubah (Edit PO: departemen/lokasi atau penanda Aset) -> perbarui
 * kode yang tersimpan sebagai teks di item MR-nya. Membaca `orders` terbaru
 * dan hanya menulis kalau masih ada kode lama.
 */
export const syncRenamedPoCodeToMr = async (
  mrId: number,
  oldKode: string,
  newKode: string,
) => {
  const { data, error } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();
  if (error || !data) throw new Error("Gagal mengambil data MR terkait.");
  const orders: Order[] = Array.isArray(data.orders) ? data.orders : [];
  const next = renamePoInOrders(orders, oldKode, newKode);
  if (next.every((o, i) => o === orders[i])) return;
  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: next })
    .eq("id", mrId);
  if (updateError) throw new Error(updateError.message);
};

// ==========================================
// EDIT MR (admin)
// ==========================================

/**
 * Validasi + penyesuaian status/level item saat admin menyimpan Edit MR.
 * Baseline = orders MR yang tersimpan di DB saat ini, `nextOrdersRaw` = hasil edit.
 * `orders` di hasil = nextOrders dengan status/level yang sudah disesuaikan
 * (dipakai sebagai payload simpan).
 */
export const planMrEditAgainstPos = async (
  mrId: number,
  kodeMr: string,
  mrStatus: string,
  nextOrdersRaw: Order[],
  userId: string,
): Promise<MrSyncPlan> => {
  const { data: mrRow, error: mrError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();
  if (mrError || !mrRow) throw new Error("Gagal mengambil data MR terbaru.");
  const baseline = normalizeMrOrders((mrRow.orders as any[]) || []);
  const nextOrders = normalizeMrOrders(nextOrdersRaw || []);
  const blockers: string[] = [];
  const effects: string[] = [];
  const plan: MrSyncPlan = {
    mrId,
    kodeMr,
    mrStatus,
    orders: nextOrders,
    changed: false,
    blockers,
    warnings: [],
    effects,
  };

  const [{ data, error }, { data: activeCases }] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select("id, kode_po, status, items, closed_remainder, return_ledger")
      .eq("mr_id", mrId),
    supabase
      .from("po_returns")
      .select("kode_retur, mr_order_index, status")
      .eq("mr_id", mrId)
      .not("status", "in", '("Selesai","Dibatalkan")'),
  ]);
  if (error) throw new Error("Gagal mengambil data PO milik MR ini.");
  const pos = ((data as MrPoRow[]) || []).filter((p) => isActivePo(p.status));

  // --- Baris yang sedang diretur ke vendor dikunci (juga dijaga trigger DB) ---
  for (const c of activeCases || []) {
    const i = c.mr_order_index;
    if (i == null || !baseline[i]) continue;
    const next = nextOrders[i];
    if (
      !next ||
      next.part_number !== baseline[i].part_number ||
      String(next.qty) !== String(baseline[i].qty)
    ) {
      blockers.push(
        `${baseline[i].name} (baris ${i + 1}) sedang dalam retur ${c.kode_retur} - barang & qty-nya tidak bisa diubah sampai retur selesai.`,
      );
    }
  }

  // --- Item yang sudah berjalan tidak boleh dihapus / diganti barangnya ---
  const baseAlloc = allocateCoverage(baseline, pos);
  const nextPns = new Set(nextOrders.map((o) => o.part_number).filter(Boolean));
  baseline.forEach((o, i) => {
    if (CLOSED_ITEM_STATUSES.has(o.status || "")) return;
    if (o.part_number && nextPns.has(o.part_number)) return;
    const poCodes = [
      ...new Set(
        (o.part_number ? baseAlloc.breakdown[o.part_number] || [] : []).map((e) => e.kode_po),
      ),
    ];
    const reasons: string[] = [];
    if (poCodes.length) reasons.push(`sudah ter-PO di ${poCodes.join(", ")}`);
    if (stockQty(o) > 0) reasons.push(`sudah dipenuhi Stok GA ${fmt(stockQty(o))}`);
    if (RECEIVED_ITEM_STATUSES.has(o.status || "")) reasons.push(`berstatus ${o.status}`);
    if (!reasons.length && baseAlloc.covered[i] <= EPS) return;
    if (!reasons.length) reasons.push("sudah ter-PO");
    blockers.push(
      `${o.name} ${reasons.join(" & ")} - tidak bisa dihapus/diganti barangnya di sini. Hapus/kurangi barangnya di PO dulu (atau batalkan PO), dan untuk ganti barang pakai "Konversi Barang".`,
    );
  });

  // --- Qty tidak boleh di bawah yang sudah ter-PO + Stok GA ---
  const after = allocateCoverage(nextOrders, pos);
  const baseQtyByPn = qtyByPartNumber(
    baseline
      .filter((o) => !CLOSED_ITEM_STATUSES.has(o.status || ""))
      .map((o) => ({ part_number: o.part_number, qty: Number(o.qty) || 0 })),
  );
  for (const [pn, idxs] of after.groups) {
    const needed = idxs.reduce((s, i) => s + (Number(nextOrders[i].qty) || 0), 0);
    const covered = idxs.reduce((s, i) => s + after.covered[i], 0);
    const before = baseQtyByPn.get(pn);
    if (covered > needed + EPS && (before === undefined || needed + EPS < before)) {
      const fromStock = idxs.reduce((s, i) => s + stockQty(nextOrders[i]), 0);
      blockers.push(
        `Qty ${nextOrders[idxs[0]].name} minimal ${fmt(covered)} (sudah ter-PO ${fmt(covered - fromStock)}${fromStock > 0 ? ` + Stok GA ${fmt(fromStock)}` : ""}).`,
      );
    }
  }

  // --- Status/level mengikuti qty baru (hanya utk MR yang sudah lewat
  // approval, item baru/qty berubah) ---
  if ((MR_PRE_PO_STATUSES as readonly string[]).includes(mrStatus)) return plan;
  const baseByPn = new Map(baseline.map((o) => [o.part_number, o]));
  const adjusted = nextOrders.map((o, i) => {
    const prev = o.part_number ? baseByPn.get(o.part_number) : undefined;
    const isNew = !prev;
    const qtyChanged = !!prev && Math.abs(Number(prev.qty) - Number(o.qty)) > EPS;
    if (!isNew && !qtyChanged) return o;
    let next = withCoverage(o, after.covered[i]);
    if (isNew && !next.level) next = { ...next, level: "Open 2" };
    if (sameOrder(next, o)) return o;
    effects.push(
      isNew
        ? `${o.name}: item baru, menunggu PO.`
        : `${o.name}: qty ${fmt(Number(prev!.qty))} -> ${fmt(Number(o.qty))}, ter-cover ${fmt(after.covered[i])}${after.covered[i] + EPS < Number(o.qty) ? " (kembali Menunggu PO utk sisanya)" : ""}.`,
    );
    return stamp(next, userId);
  });

  plan.orders = adjusted;
  // Hapus/tambah item juga bisa mengubah status MR (mis. item terakhir yang
  // belum ter-PO dihapus) - recalculate begitu ada perubahan item apa pun.
  plan.changed = JSON.stringify(adjusted) !== JSON.stringify(baseline);
  return plan;
};
