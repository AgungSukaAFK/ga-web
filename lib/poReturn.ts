// Retur Barang PO - rumus murni (tanpa Supabase). Lihat planning-retur-po.md.
//
// Satu-satunya tempat rumus qty retur ditulis di sisi klien. Database punya
// cerminnya sendiri (supabase/migrations/0034_po_returns.sql) dan SELALU
// jadi penentu akhir - fungsi di sini dipakai buat batas input UI, preview,
// planner orders MR, dan semua hitungan qty yang sudah ada (buildPoLines,
// buildPoQtyBreakdown) supaya qty retur ikut terhitung di mana pun.
//
// Buku qty per baris PO (§2.1):
//   O  = qty baris di PO
//   T  = ditutup lewat "Tutup Sisa PO" (closed_remainder)
//   A  = diterima sesuai (receive_record.received_qty)
//   Ro = retur terbuka (masih utang vendor)       -> return_ledger.open_qty
//   Rc = retur ditutup (vendor tidak akan kirim)  -> return_ledger.closed_qty
//   B  = belum datang = O - T - Rc - A - Ro  (>= 0)
//   coverage (ter-PO ke MR)       = O - T - Rc
//   confirmable (boleh requester) = O - T - Rc - Ro
import {
  Order,
  POItem,
  PoClosedRemainder,
  PoReturn,
  PoReturnLedgerLine,
  PoReturnReason,
  PoReturnStatus,
  PoReturnSummary,
  ReceiveRecord,
} from "@/type";
import { MR_ITEM_STATUSES } from "@/type/enum";
import { lineTotal, roundMoney, sumMoney } from "@/lib/money";
import { poSubtotal } from "@/lib/po-calc";
import { matchPoLinesToMrOrders } from "@/lib/mrOrderMatch";
import { PoForBreakdown } from "@/lib/poBreakdown";
import { releaseMrItems } from "@/lib/mrRelease";

export const RETURN_EPS = 1e-6;

const toQty = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** Qty boleh desimal - bulatkan supaya 0.1 + 0.2 tidak jadi 0.30000000000000004. */
export const roundQty = (n: number) => Math.round(n * 1e6) / 1e6;

/** Pesan error RPC retur -> teks untuk toast (buang prefix kode internal). */
export const cleanReturnError = (message: string | null | undefined) => {
  const text = (message || "Gagal menyimpan retur.").trim();
  if (text.startsWith("DOC_CHANGED:")) {
    return `${text.slice("DOC_CHANGED:".length).trim()} Muat ulang halaman lalu coba lagi.`;
  }
  return text.replace(/^QTY_RETUR:\s*/, "");
};

export const isDocChangedError = (message: string | null | undefined) =>
  (message || "").includes("DOC_CHANGED");

// ==========================================
// Label & warna
// ==========================================

export const PO_RETURN_REASONS: { value: PoReturnReason; label: string }[] = [
  { value: "salah_barang", label: "Salah barang" },
  { value: "rusak", label: "Rusak / cacat" },
  { value: "spek_beda", label: "Spesifikasi beda" },
  { value: "lainnya", label: "Lainnya" },
];

export const PO_RETURN_REASON_LABELS: Record<PoReturnReason, string> = {
  salah_barang: "Salah barang",
  rusak: "Rusak / cacat",
  spek_beda: "Spesifikasi beda",
  lainnya: "Lainnya",
};

/** Alasan yang wajib mengisi "barang yang sebenarnya datang". */
export const reasonNeedsDesc = (reason: PoReturnReason | "" | null | undefined) =>
  reason === "salah_barang" || reason === "spek_beda";

export const PO_RETURN_SOURCE_LABELS: Record<PoReturn["source"], string> = {
  checklist: "Checklist penerimaan",
  susulan: "Retur susulan",
  laporan_requester: "Laporan requester",
};

const AMBER =
  "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800";
const VIOLET =
  "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-900/40 dark:text-violet-300 dark:border-violet-800";
const RED =
  "bg-red-50 text-red-700 border-red-200 dark:bg-red-900/40 dark:text-red-300 dark:border-red-800";
const SLATE =
  "bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-800/60 dark:text-slate-300 dark:border-slate-600";
const SKY =
  "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-900/40 dark:text-sky-300 dark:border-sky-800";
const EMERALD =
  "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800";
const ROSE =
  "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-900/40 dark:text-rose-300 dark:border-rose-800";

export const PO_RETURN_STATUS_COLORS: Record<PoReturnStatus, string> = {
  "Menunggu Verifikasi GA": SKY,
  "Menunggu Persetujuan Requester": VIOLET,
  "Menunggu Persetujuan Kerugian": VIOLET,
  "Menunggu Keputusan": AMBER,
  "Menunggu Pengganti": AMBER,
  "Menunggu Refund": ROSE,
  "Menunggu Pengembalian Barang": AMBER,
  Selesai: EMERALD,
  Dibatalkan: SLATE,
};

export const PO_RETURN_FINAL_STATUSES: PoReturnStatus[] = ["Selesai", "Dibatalkan"];
export const isReturnActive = (status: string | null | undefined) =>
  !!status && !PO_RETURN_FINAL_STATUSES.includes(status as PoReturnStatus);

export const PO_RETURN_EVENT_LABELS: Record<string, string> = {
  created: "Retur dibuat",
  reported: "Dilaporkan requester",
  verified: "Laporan diverifikasi GA",
  report_rejected: "Laporan ditolak GA",
  cancelled: "Retur dibatalkan",
  decision: "Keputusan: vendor kirim pengganti",
  replacement_received: "Barang pengganti diterima",
  accept_requested: "Diajukan terima apa adanya",
  accept_approved: "Terima apa adanya disetujui",
  accept_rejected: "Terima apa adanya ditolak",
  qty_closed: "Qty ditutup",
  wrong_returned: "Barang salah diserahkan ke vendor",
  wrong_kept: "Barang salah tidak dikembalikan",
  settlement: "Uang kembali dicatat",
  loss_submitted: "Kerugian diajukan",
  loss_step_approved: "Kerugian disetujui approver",
  loss_rejected: "Kerugian ditolak",
  loss_approved: "Kerugian disetujui final",
};

export const SETTLEMENT_KIND_LABELS: Record<string, string> = {
  refund: "Refund (transfer masuk)",
  potong_tagihan: "Potong tagihan pelunasan",
  potongan: "Potongan harga barang apa adanya",
};

// ==========================================
// Ledger per baris PO
// ==========================================

export interface PoLedgerInput {
  items: POItem[] | null | undefined;
  receive_record?: ReceiveRecord | null;
  closed_remainder?: PoClosedRemainder | null;
  return_ledger?: PoReturnLedgerLine[] | null;
}

export interface PoLedgerLine {
  lineIndex: number; // index di po.items
  recordIndex: number; // index di receive_record.items (-1 = belum ada)
  part_number: string;
  part_name: string;
  uom: string;
  price: number;
  O: number;
  T: number;
  A: number;
  Ro: number;
  Rc: number;
  /** ordered_qty di receive_record (sudah dikurangi Tutup Sisa), atau O. */
  recordOrdered: number;
  /** Target terima = recordOrdered - Rc. */
  target: number;
  /** Belum datang = target - A - Ro (min 0). */
  B: number;
  coverage: number;
  confirmable: number;
  isFull: boolean;
}

export const hasReturnLedger = (po: { return_ledger?: PoReturnLedgerLine[] | null }) =>
  Array.isArray(po.return_ledger) && po.return_ledger.length > 0;

/**
 * Baris PO ber-part_number dipasangkan ke receive_record & closed_remainder.
 * Cara klaim SAMA PERSIS dengan `_po_lines` (0034) dan buildPoLines lama:
 * record diklaim berurutan per part_number, sisa ditutup dibagi berurutan.
 */
export const poLineLedger = (po: PoLedgerInput): PoLedgerLine[] => {
  const records = [...(po.receive_record?.items || [])].map((r, i) => ({ r, i }));
  const closed = new Map<string, number>();
  for (const c of po.closed_remainder?.items || []) {
    closed.set(c.part_number, (closed.get(c.part_number) || 0) + toQty(c.closed_qty));
  }
  const ledger = new Map<number, PoReturnLedgerLine>();
  for (const l of po.return_ledger || []) ledger.set(Number(l.line_index), l);

  const lines: PoLedgerLine[] = [];
  (po.items || []).forEach((item, lineIndex) => {
    if (!item?.part_number) return;
    const at = records.findIndex((x) => x.r.part_number === item.part_number);
    const rec = at !== -1 ? records.splice(at, 1)[0] : null;
    const O = toQty(item.qty);
    const left = closed.get(item.part_number) || 0;
    const T = Math.min(left, O);
    closed.set(item.part_number, left - T);
    const led = ledger.get(lineIndex);
    const Ro = toQty(led?.open_qty);
    const Rc = toQty(led?.closed_qty);
    const A = rec ? toQty(rec.r.received_qty) : 0;
    const recordOrdered = rec && rec.r.ordered_qty != null ? toQty(rec.r.ordered_qty) : O;
    const target = roundQty(recordOrdered - Rc);
    lines.push({
      lineIndex,
      recordIndex: rec ? rec.i : -1,
      part_number: item.part_number,
      part_name: item.name,
      uom: item.uom,
      price: toQty(item.price),
      O,
      T,
      A,
      Ro,
      Rc,
      recordOrdered,
      target,
      B: roundQty(Math.max(0, target - A - Ro)),
      coverage: roundQty(O - T - Rc),
      confirmable: roundQty(O - T - Rc - Ro),
      isFull: Math.abs(A - target) <= RETURN_EPS && Ro <= RETURN_EPS,
    });
  });
  return lines;
};

export const ledgerLine = (po: PoLedgerInput, lineIndex: number) =>
  poLineLedger(po).find((l) => l.lineIndex === lineIndex) || null;

/** Sama dengan v_full di `_po_return_refresh` (0034). */
export const isPoFullMatch = (po: PoLedgerInput) =>
  poLineLedger(po).every((l) => l.isFull);

/** Batas qty "Diterima sesuai" + "Ditolak" di checklist (§2.5). */
export const checklistCapacity = (line: PoLedgerLine) =>
  roundQty(Math.max(0, line.O - line.T - line.Rc - line.Ro));

// ==========================================
// Nilai (§4.1) - preview; angka resmi dihitung database.
// ==========================================

export const poValueFactor = (po: {
  items: POItem[] | null | undefined;
  total_price?: number | null;
  postage?: number | null;
}) => {
  const subtotal = poSubtotal(po.items);
  if (subtotal <= 0) return 0;
  return (toQty(po.total_price) - toQty(po.postage)) / subtotal;
};

export const returnValue = (unitPrice: number, factor: number, qty: number) =>
  roundMoney(lineTotal(qty, unitPrice) * factor);

export const caseValue = (c: Pick<PoReturn, "unit_price" | "value_factor">, qty: number) =>
  returnValue(toQty(c.unit_price), toQty(c.value_factor), qty);

// ==========================================
// Progres kasus
// ==========================================

export const caseOpen = (c: PoReturn) =>
  roundQty(
    toQty(c.qty_rejected) - toQty(c.qty_replaced) - toQty(c.qty_accepted_as_is) - toQty(c.qty_closed),
  );

export const caseWrongAtHand = (c: PoReturn) =>
  roundQty(
    toQty(c.wrong_in) - toQty(c.wrong_returned) - toQty(c.wrong_kept) - toQty(c.qty_accepted_as_is),
  );

export const caseUnsettled = (c: PoReturn) =>
  roundMoney(
    sumMoney([toQty(c.value_closed), -toQty(c.settled_tutup), -toQty(c.loss_charged)]),
  );

export const caseQtyForDisplay = (c: PoReturn) =>
  c.verified ? toQty(c.qty_rejected) : toQty(c.reported_qty);

// ==========================================
// Baris MR
// ==========================================

/** Status item yang boleh dihitung ulang oleh penerimaan / retur (§2.4). */
export const RETURN_ROW_ELIGIBLE_STATUSES: string[] = [
  "PO Created",
  MR_ITEM_STATUSES.PROCESSING,
  MR_ITEM_STATUSES.SHIPPED_BY_VENDOR,
  MR_ITEM_STATUSES.DITERIMA_GA,
  MR_ITEM_STATUSES.PENDING_BAST,
  MR_ITEM_STATUSES.RETUR_VENDOR,
];

/** Status item yang boleh dijadikan retur susulan / dilaporkan requester. */
export const LATE_RETURN_ROW_STATUSES: string[] = [
  ...RETURN_ROW_ELIGIBLE_STATUSES,
  MR_ITEM_STATUSES.ON_DELIVERY,
];

/** §2.4 - urutan: lengkap -> Retur Vendor -> Processing. */
export const resolveRowReceiveStatus = ({
  fullyReceived,
  openReturn,
  isSite,
}: {
  fullyReceived: boolean;
  openReturn: number;
  isSite: boolean;
}): string => {
  if (fullyReceived) {
    return isSite ? MR_ITEM_STATUSES.PENDING_BAST : MR_ITEM_STATUSES.DITERIMA_GA;
  }
  if (openReturn > RETURN_EPS) return MR_ITEM_STATUSES.RETUR_VENDOR;
  return MR_ITEM_STATUSES.PROCESSING;
};

/** Retur terbuka per index baris MR (kasus terverifikasi & tidak batal). */
export const openReturnByRow = (cases: PoReturn[]) => {
  const map = new Map<number, number>();
  for (const c of cases) {
    if (!c.verified || c.status === "Dibatalkan" || c.mr_order_index == null) continue;
    const open = caseOpen(c);
    if (open <= RETURN_EPS) continue;
    map.set(c.mr_order_index, roundQty((map.get(c.mr_order_index) || 0) + open));
  }
  return map;
};

const requesterReceived = (order: Order) =>
  (order.requester_receipts || []).reduce((sum, e) => sum + toQty(e.qty), 0);
const stockOf = (order: Order) =>
  (order.stock_fulfillments || []).reduce((sum, s) => sum + toQty(s.qty), 0);

/**
 * `ruang_r` (§2.5): qty yang boleh dikurangi dari "diterima" baris MR tanpa
 * mengambil barang yang sudah dikonfirmasi requester. Dihitung per baris MR
 * (bukan dari `allocations`) karena di alur normal (GA catat dulu, requester
 * konfirmasi belakangan) planRequesterReceipt tidak menulis alokasi.
 */
export const returnRoom = (order: Order, acceptedRow: number) => {
  if (order.status === MR_ITEM_STATUSES.COMPLETED) return 0;
  const confirmed = Math.max(0, requesterReceived(order) - stockOf(order));
  return roundQty(Math.max(0, acceptedRow - confirmed));
};

// ==========================================
// Hak akses (cermin _po_return_actor di 0034)
// ==========================================

export interface ReturnActorFlags {
  userId: string | null;
  isAdmin: boolean;
  isRequester: boolean;
  canReceive: boolean;
  canManage: boolean;
  canWrong: boolean;
}

const GA_DEPTS = ["General Affair", "HRGA-HSE"];
const PURCHASING_DEPTS = ["Purchasing", "Procurement"];

export const returnActorFlags = (
  profile: { id?: string | null; role?: string | null; department?: string | null } | null | undefined,
  ctx: {
    userId: string | null | undefined;
    mrRequesterId?: string | null;
    isSiteVendor: boolean;
    approvals?: { type: string; userid: string }[] | null;
  },
): ReturnActorFlags => {
  const uid = ctx.userId || profile?.id || null;
  const isAdmin = profile?.role === "admin";
  const isGa = GA_DEPTS.includes(profile?.department || "");
  const isPur = PURCHASING_DEPTS.includes(profile?.department || "");
  const isFin = profile?.department === "Finance";
  const isRequester = !!uid && !!ctx.mrRequesterId && ctx.mrRequesterId === uid;
  const isReceiver = (ctx.approvals || []).some(
    (a) => a.type === "Receiver" && !!uid && a.userid === uid,
  );
  const canReceive =
    isAdmin || isReceiver || (ctx.isSiteVendor ? isRequester : isGa);
  return {
    userId: uid,
    isAdmin,
    isRequester,
    canReceive,
    canManage: isAdmin || isGa || isPur || isFin,
    canWrong: canReceive || isPur,
  };
};

// ==========================================
// Label PO (§5.1)
// ==========================================

export interface ReturnBadge {
  key: string;
  label: string;
  className: string;
  tooltip: string;
}

export const poReturnBadges = (
  summary: PoReturnSummary | null | undefined,
  formatMoney: (n: number) => string,
): ReturnBadge[] => {
  if (!summary || !summary.total_count) return [];
  const codes = (summary.codes || [])
    .map((c) => `${c.kode} - ${c.part_name}: ${c.status}`)
    .join("\n");
  const badges: ReturnBadge[] = [];
  if (summary.pending_loss_count > 0) {
    badges.push({
      key: "loss_pending",
      label: "Menunggu Persetujuan Kerugian",
      className: VIOLET,
      tooltip: codes,
    });
  }
  if (summary.active_count > 0) {
    badges.push({
      key: "active",
      label: `Retur Berjalan · ${summary.active_count}`,
      className: AMBER,
      tooltip: codes,
    });
  }
  if (toQty(summary.loss_charged) > 0.001) {
    badges.push({
      key: "loss",
      label: `Kerugian ${formatMoney(toQty(summary.loss_charged))}`,
      className: RED,
      tooltip: codes,
    });
  }
  if (!badges.length) {
    badges.push({
      key: "history",
      label: "Ada Riwayat Retur",
      className: SLATE,
      tooltip: codes,
    });
  }
  return badges;
};

// ==========================================
// Langkah berikutnya (tombol utama kartu retur, §6.2)
// ==========================================

export type ReturnStepAction =
  | "verify_report"
  | "decide"
  | "receive_replacement"
  | "decide_accept"
  | "settlement"
  | "wrong_goods"
  | "review_loss";

export interface ReturnNextStep {
  action: ReturnStepAction;
  label: string;
  /** Penjelasan untuk yang tidak bisa bertindak. */
  waitingFor: string;
  canAct: boolean;
}

export const nextReturnStep = (
  c: PoReturn,
  flags: ReturnActorFlags,
  pendingLossTurn: boolean,
): ReturnNextStep | null => {
  switch (c.status) {
    case "Menunggu Verifikasi GA":
      return {
        action: "verify_report",
        label: "Verifikasi Laporan",
        waitingFor: "GA memverifikasi laporan requester",
        canAct: flags.canReceive,
      };
    case "Menunggu Persetujuan Requester":
      return {
        action: "decide_accept",
        label: "Putuskan Terima Apa Adanya",
        waitingFor: "Requester memutuskan terima apa adanya",
        canAct: flags.isRequester || flags.isAdmin,
      };
    case "Menunggu Persetujuan Kerugian":
      return {
        action: "review_loss",
        label: "Tinjau Kerugian",
        waitingFor: "Approver PO & admin menyetujui kerugian",
        canAct: pendingLossTurn,
      };
    case "Menunggu Keputusan":
      return {
        action: "decide",
        label: "Tentukan Keputusan",
        waitingFor: "Purchasing / Finance / GA menentukan keputusan",
        canAct: flags.canManage,
      };
    case "Menunggu Pengganti":
      return {
        action: "receive_replacement",
        label: "Terima Barang Pengganti",
        waitingFor: "Vendor mengirim barang pengganti",
        canAct: flags.canReceive,
      };
    case "Menunggu Refund":
      return {
        action: "settlement",
        label: "Catat Uang Kembali / Ajukan Kerugian",
        waitingFor: "Refund dari vendor dicatat atau kerugian diajukan",
        canAct: flags.canManage,
      };
    case "Menunggu Pengembalian Barang":
      return {
        action: "wrong_goods",
        label: "Catat Barang Salah",
        waitingFor: "GA menyerahkan barang salah ke vendor / mencatatnya",
        canAct: flags.canWrong,
      };
    default:
      return null;
  }
};

// ==========================================
// Planner orders MR (dikirim ke RPC sebagai p_mr - DB menolak kalau MR
// berubah sejak dibaca, lihat _po_return_write_mr)
// ==========================================

export interface ReturnPlanPo extends PoLedgerInput {
  id: number;
  kode_po: string;
  status: string;
  vendor_details?: { tipe_vendor?: string | null } | null;
}

export const isSitePo = (po: { vendor_details?: { tipe_vendor?: string | null } | null } | null | undefined) =>
  po?.vendor_details?.tipe_vendor === "Site";

/** Σ A per baris MR - sama dengan fetchReceivedQtyByOrderIndex. `pos` = PO aktif. */
export const acceptedByRow = (orders: Order[], pos: ReturnPlanPo[]) => {
  const totals = new Map<number, number>();
  for (const po of pos) {
    const recordItems = (po.receive_record?.items || []).filter((i) => !!i.part_number);
    const indices = matchPoLinesToMrOrders(
      orders,
      recordItems.map((i) => i.part_number),
      po.kode_po,
    );
    recordItems.forEach((item, i) => {
      const index = indices[i];
      if (index === -1) return;
      totals.set(index, roundQty((totals.get(index) || 0) + toQty(item.received_qty)));
    });
  }
  return totals;
};

/** Index baris MR yang dipasangkan ke tiap baris PO (index di po.items). */
export const mrRowByPoLine = (orders: Order[], po: ReturnPlanPo) => {
  const lines = poLineLedger(po);
  const indices = matchPoLinesToMrOrders(
    orders,
    lines.map((l) => l.part_number),
    po.kode_po,
  );
  const map = new Map<number, number>();
  lines.forEach((l, i) => map.set(l.lineIndex, indices[i]));
  return map;
};

const LEVEL_RECEIVED = "Open 5" as const;

/**
 * Status baris setelah qty diterima / retur berubah (§2.4). Baris di luar
 * `allowed` tidak disentuh. Qty yang sudah dikonfirmasi requester penuh
 * (mis. setelah qty diturunkan karena "Batalkan dari MR") -> Completed.
 */
export const resolveReturnRow = (
  order: Order,
  facts: { accepted: number; openReturn: number; isSite: boolean },
  allowed: string[] = RETURN_ROW_ELIGIBLE_STATUSES,
): Order => {
  if (!allowed.includes(order.status || "")) return order;
  const qty = toQty(order.qty);
  if (qty > RETURN_EPS && requesterReceived(order) >= qty - RETURN_EPS) {
    return { ...order, status: MR_ITEM_STATUSES.COMPLETED, level: "Close" };
  }
  const status = resolveRowReceiveStatus({
    fullyReceived: facts.accepted + stockOf(order) >= qty - RETURN_EPS,
    openReturn: facts.openReturn,
    isSite: facts.isSite,
  });
  if (status === order.status) return order;
  const received =
    status === MR_ITEM_STATUSES.DITERIMA_GA || status === MR_ITEM_STATUSES.PENDING_BAST;
  return { ...order, status: status as Order["status"], ...(received ? { level: LEVEL_RECEIVED } : {}) };
};

export interface ReturnConvertTarget {
  to_barang_id: number | null;
  to_part_number: string;
  to_name: string;
  to_uom: string | null;
}

export type ReturnMrAction =
  // Retur susulan / verifikasi laporan: A -= q, retur terbuka += q.
  | { kind: "late"; qty: number }
  // Pengganti sesuai / terima apa adanya tanpa konversi: A += q, terbuka -= q.
  | { kind: "accepted"; qty: number }
  // Terima apa adanya + konversi A -> B (§3.5).
  | { kind: "convert"; qty: number; target: ReturnConvertTarget }
  // Tutup qty: Rc += q, terbuka -= q.
  | { kind: "close"; qty: number; followup: "reorder" | "cancel" }
  // Batalkan kasus terverifikasi: semua qty terbuka kembali ke A.
  | { kind: "cancel_case" };

export interface ReturnMrPlanInput {
  orders: Order[];
  /** PO aktif milik MR (status bukan Cancelled/Rejected), SEBELUM aksi. */
  pos: ReturnPlanPo[];
  /** Semua kasus retur MR ini SEBELUM aksi. */
  cases: PoReturn[];
  target: {
    po_id: number;
    po_line_index: number;
    mr_order_index: number | null;
    kode_retur?: string;
    /** Qty terbuka kasus ini (untuk cancel_case). */
    open?: number;
  };
  action: ReturnMrAction;
  actor: { id: string; name: string };
  now: string;
}

export interface ReturnMrPlan {
  orders: Order[];
  changed: boolean;
  effects: string[];
  /** Index baris baru hasil pecah (konversi sebagian). */
  newRowIndex?: number;
}

const fmtQty = (n: number) =>
  Number.isInteger(n) ? String(n) : String(roundQty(n)).replace(".", ",");

const reduceManualLink = (order: Order, kodePo: string, linePart: string, q: number) => {
  if (order.part_number === linePart) return order;
  const links = order.manual_po_links || [];
  const at = links.findIndex((l) => l.kode_po === kodePo);
  if (at === -1) return order;
  const left = roundQty(toQty(links[at].qty) - q);
  const nextLinks =
    left > RETURN_EPS
      ? links.map((l, i) => (i === at ? { ...l, qty: left } : l))
      : links.filter((_, i) => i !== at);
  return { ...order, manual_po_links: nextLinks };
};

const withLedgerDelta = (
  po: ReturnPlanPo,
  lineIndex: number,
  delta: { open?: number; closed?: number },
): PoForBreakdown => {
  const ledger = [...(po.return_ledger || [])];
  const at = ledger.findIndex((l) => Number(l.line_index) === lineIndex);
  const base =
    at !== -1
      ? ledger[at]
      : { line_index: lineIndex, part_number: po.items?.[lineIndex]?.part_number ?? null, open_qty: 0, closed_qty: 0 };
  const next = {
    ...base,
    open_qty: roundQty(toQty(base.open_qty) + (delta.open || 0)),
    closed_qty: roundQty(toQty(base.closed_qty) + (delta.closed || 0)),
  };
  if (at !== -1) ledger[at] = next;
  else ledger.push(next);
  return {
    id: po.id,
    kode_po: po.kode_po,
    status: po.status,
    items: po.items || null,
    closed_remainder: po.closed_remainder ?? null,
    return_ledger: ledger,
  };
};

const toBreakdown = (po: ReturnPlanPo): PoForBreakdown => ({
  id: po.id,
  kode_po: po.kode_po,
  status: po.status,
  items: po.items || null,
  closed_remainder: po.closed_remainder ?? null,
  return_ledger: po.return_ledger ?? null,
});

/**
 * orders MR setelah satu aksi retur. Melempar Error kalau qty melewati batas
 * yang bisa dicek di sisi klien (DB tetap memvalidasi ulang di bawah lock).
 */
export const planReturnMrOrders = (input: ReturnMrPlanInput): ReturnMrPlan => {
  const { orders, pos, cases, target, action, actor, now } = input;
  const r = target.mr_order_index;
  const unchanged: ReturnMrPlan = { orders, changed: false, effects: [] };
  if (r == null || !orders[r]) return unchanged;

  const po = pos.find((p) => p.id === target.po_id);
  if (!po) return unchanged;
  const line = ledgerLine(po, target.po_line_index);
  if (!line) return unchanged;

  const order = orders[r];
  const accepted = acceptedByRow(orders, pos).get(r) || 0;
  const open = openReturnByRow(cases).get(r) || 0;
  const isSite = isSitePo(po);
  const stamp = { updated_by: actor.id, updated_at: now };
  const next = orders.map((o) => ({ ...o }));
  const effects: string[] = [];
  const label = `${order.name} (baris ${r + 1})`;

  const finish = (rowAfter: Order, extra?: Partial<ReturnMrPlan>): ReturnMrPlan => {
    const changed = JSON.stringify(rowAfter) !== JSON.stringify(order) || !!extra?.newRowIndex;
    next[r] = changed ? { ...rowAfter, ...stamp } : order;
    if (changed && rowAfter.status !== order.status) {
      effects.push(`Status ${label}: ${order.status || "Pending"} -> ${rowAfter.status}.`);
    }
    return { orders: next, changed: changed || next.length !== orders.length, effects, ...extra };
  };

  switch (action.kind) {
    case "late": {
      const q = roundQty(action.qty);
      const room = returnRoom(order, accepted);
      if (q > Math.min(line.A, room) + RETURN_EPS) {
        throw new Error(
          `Qty retur maksimal ${fmtQty(Math.min(line.A, room))} ${order.uom} - sisanya sudah dikonfirmasi diterima requester.`,
        );
      }
      return finish(
        resolveReturnRow(
          order,
          { accepted: roundQty(accepted - q), openReturn: roundQty(open + q), isSite },
          LATE_RETURN_ROW_STATUSES,
        ),
      );
    }
    case "accepted": {
      const q = roundQty(action.qty);
      return finish(
        resolveReturnRow(order, {
          accepted: roundQty(accepted + q),
          openReturn: roundQty(Math.max(0, open - q)),
          isSite,
        }),
      );
    }
    case "cancel_case": {
      const q = roundQty(target.open || 0);
      if (q <= RETURN_EPS) return unchanged;
      return finish(
        resolveReturnRow(order, {
          accepted: roundQty(accepted + q),
          openReturn: roundQty(Math.max(0, open - q)),
          isSite,
        }),
      );
    }
    case "convert": {
      const q = roundQty(action.qty);
      const t = action.target;
      const qtyR = toQty(order.qty);
      const openAfter = roundQty(Math.max(0, open - q));
      if (q >= qtyR - RETURN_EPS) {
        // Seluruh baris MR -> identitas diganti di tempat.
        const replaced: Order = {
          ...order,
          barang_id: t.to_barang_id,
          part_number: t.to_part_number,
          name: t.to_name,
          uom: t.to_uom || order.uom,
          substitution_history: [
            ...(order.substitution_history || []),
            {
              from_barang_id: order.barang_id ?? null,
              from_part_number: order.part_number ?? null,
              from_name: order.name,
              to_part_number: t.to_part_number,
              to_name: t.to_name,
              qty: q,
              kode_retur: target.kode_retur || "",
              at: now,
            },
          ],
        };
        effects.push(
          `${label} diganti identitasnya ke ${t.to_name} (${t.to_part_number}) - diterima apa adanya.`,
        );
        return finish(
          resolveReturnRow(replaced, {
            accepted: roundQty(accepted + q),
            openReturn: openAfter,
            isSite,
          }),
        );
      }
      // Sebagian -> baris MR dipecah, baris baru di AKHIR (index lain tidak geser).
      const rest = resolveReturnRow(
        { ...order, qty: String(roundQty(qtyR - q)) },
        { accepted, openReturn: openAfter, isSite },
      );
      const fresh: Order = resolveReturnRow(
        {
          name: t.to_name,
          qty: String(q),
          uom: t.to_uom || order.uom,
          estimasi_harga: order.estimasi_harga,
          note: order.note,
          url: order.url,
          barang_id: t.to_barang_id,
          part_number: t.to_part_number,
          status: MR_ITEM_STATUSES.PROCESSING,
          level: order.level,
          po_refs: [po.kode_po],
          status_note: "",
          split_from: {
            index: r,
            part_number: order.part_number ?? null,
            name: order.name,
            qty: q,
            kode_retur: target.kode_retur || "",
          },
          ...stamp,
        },
        { accepted: q, openReturn: 0, isSite },
      );
      next.push(fresh);
      effects.push(
        `${label}: qty ${fmtQty(qtyR)} -> ${fmtQty(qtyR - q)}; baris baru ${t.to_name} (${t.to_part_number}) qty ${fmtQty(q)} - diterima apa adanya.`,
      );
      return finish(rest, { newRowIndex: next.length - 1 });
    }
    case "close": {
      const q = roundQty(action.qty);
      const openAfter = roundQty(Math.max(0, open - q));
      let row = reduceManualLink(order, po.kode_po, line.part_number, q);
      if (row !== order) {
        effects.push(`Link manual ${label} ke ${po.kode_po} dikurangi ${fmtQty(q)}.`);
      }
      if (action.followup === "cancel") {
        const qtyR = toQty(order.qty);
        const nextQty = roundQty(Math.max(0, qtyR - q));
        effects.push(`Qty ${label}: ${fmtQty(qtyR)} -> ${fmtQty(nextQty)} (dibatalkan dari MR).`);
        if (nextQty <= RETURN_EPS) {
          return finish({
            ...row,
            status: MR_ITEM_STATUSES.CANCELLED,
            status_note: `Dibatalkan karena retur ${target.kode_retur || ""} ditutup`.trim(),
            qty_before_close: order.qty_before_close ?? order.qty,
          });
        }
        row = {
          ...row,
          qty: String(nextQty),
          qty_before_close: order.qty_before_close ?? order.qty,
        };
        return finish(resolveReturnRow(row, { accepted, openReturn: openAfter, isSite }));
      }
      // Pesan ulang: coverage baris turun q -> rilis ke "Menunggu PO" (Open 2).
      const before = pos.map(toBreakdown);
      const after = pos.map((p) =>
        p.id === po.id ? withLedgerDelta(p, target.po_line_index, { open: -q, closed: q }) : toBreakdown(p),
      );
      const base = next.map((o, i) => (i === r ? row : o));
      // coverage "sebelum" dihitung dari orders asli (link manual belum
      // dikurangi) supaya baris yang ditautkan manual juga ikut terilis.
      const released = releaseMrItems(orders, new Set(), before, after, base);
      released.orders.forEach((o, i) => {
        if (i !== r && o !== base[i]) next[i] = { ...o, ...stamp };
      });
      let rowAfter = released.orders[r];
      if (rowAfter !== row) {
        effects.push(`${label} kembali ke "Menunggu PO" untuk dipesan ulang (${fmtQty(q)} ${order.uom}).`);
        if (openAfter > RETURN_EPS) {
          rowAfter = { ...rowAfter, status: MR_ITEM_STATUSES.RETUR_VENDOR };
        }
      } else {
        rowAfter = resolveReturnRow(row, { accepted, openReturn: openAfter, isSite });
      }
      return finish(rowAfter);
    }
  }
};
