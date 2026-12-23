// services/poReturnService.ts
//
// Retur Barang PO (salah barang / rusak / spek beda) - fetch, pemanggil RPC
// (0034_po_returns.sql), notifikasi & activity log. Rumus qty & planner
// orders MR ada di lib/poReturn.ts; database (RPC + trigger) yang jadi
// penentu akhir, jadi semua tulisan lewat RPC di sini.
import { createClient } from "@/lib/supabase/client";
import {
  Attachment,
  Order,
  PoReturn,
  PoReturnEvent,
  PoReturnLossRequest,
  PoReturnReason,
  PoReturnSettlement,
} from "@/type";
import { INACTIVE_DOC_STATUS_FILTER } from "@/type/enum";
import { GA_DEPARTMENTS } from "@/lib/constants/departments";
import {
  NotificationEventType,
  sendNotifications,
} from "@/lib/notifications/client";
import {
  ReturnMrAction,
  ReturnMrPlan,
  ReturnPlanPo,
  acceptedByRow,
  caseOpen,
  cleanReturnError,
  mrRowByPoLine,
  planReturnMrOrders,
  poLineLedger,
  returnRoom,
  roundQty,
  PO_RETURN_REASON_LABELS,
} from "@/lib/poReturn";
import { normalizeMrOrders, recalculateMrLevel, recalculateMrStatus } from "./mrService";
import { logActivity } from "./logService";
import { formatCurrency } from "@/lib/utils";

const supabase = createClient();

// ==========================================
// FETCH
// ==========================================

export interface PoReturnBundle {
  cases: PoReturn[];
  events: PoReturnEvent[];
  settlements: PoReturnSettlement[];
  lossRequests: PoReturnLossRequest[];
}

export const EMPTY_RETURN_BUNDLE: PoReturnBundle = {
  cases: [],
  events: [],
  settlements: [],
  lossRequests: [],
};

const fetchBundle = async (column: "po_id" | "mr_id", id: number): Promise<PoReturnBundle> => {
  const { data: cases, error } = await supabase
    .from("po_returns")
    .select("*")
    .eq(column, id)
    .order("id", { ascending: true });
  if (error) {
    // Migrasi 0034 belum dijalankan -> fitur retur dianggap tidak ada.
    console.error("Gagal mengambil data retur:", error);
    return EMPTY_RETURN_BUNDLE;
  }
  if (!cases?.length) return EMPTY_RETURN_BUNDLE;
  const ids = cases.map((c) => c.id);
  const [events, settlements, loss] = await Promise.all([
    supabase
      .from("po_return_events")
      .select("*")
      .in("return_id", ids)
      .order("created_at", { ascending: true }),
    supabase
      .from("po_return_settlements")
      .select("*")
      .in("return_id", ids)
      .order("created_at", { ascending: true }),
    supabase
      .from("po_return_loss_requests")
      .select("*, cost_centers(name, code)")
      .in("return_id", ids)
      .order("created_at", { ascending: true }),
  ]);
  return {
    cases: cases as PoReturn[],
    events: (events.data as PoReturnEvent[]) || [],
    settlements: (settlements.data as PoReturnSettlement[]) || [],
    lossRequests: (loss.data as PoReturnLossRequest[]) || [],
  };
};

export const fetchReturnsForPo = (poId: number) => fetchBundle("po_id", poId);
export const fetchReturnsForMr = (mrId: number) => fetchBundle("mr_id", mrId);

export const groupByReturn = <T extends { return_id: number }>(rows: T[]) => {
  const map = new Map<number, T[]>();
  for (const row of rows) map.set(row.return_id, [...(map.get(row.return_id) || []), row]);
  return map;
};

export interface ReturnListRow extends PoReturn {
  purchase_orders: { kode_po: string; status: string } | null;
  material_requests: { kode_mr: string } | null;
}

export interface ReturnListFilters {
  status?: string; // "active" | "done" | status persis | ""
  search?: string;
  companyCode?: string;
  page?: number;
  pageSize?: number;
}

export const fetchReturnList = async (
  filters: ReturnListFilters,
): Promise<{ rows: ReturnListRow[]; total: number }> => {
  const page = filters.page || 1;
  const pageSize = filters.pageSize || 25;
  let query = supabase
    .from("po_returns")
    .select("*, purchase_orders!po_id(kode_po, status), material_requests!mr_id(kode_mr)", {
      count: "exact",
    })
    .order("created_at", { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);
  if (filters.status === "active") {
    query = query.not("status", "in", '("Selesai","Dibatalkan")');
  } else if (filters.status === "done") {
    query = query.in("status", ["Selesai", "Dibatalkan"]);
  } else if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.companyCode && filters.companyCode !== "LOURDES") {
    query = query.eq("company_code", filters.companyCode);
  }
  const search = filters.search?.trim().replace(/[,()]/g, " ");
  if (search) {
    query = query.or(
      `kode_retur.ilike.%${search}%,part_name.ilike.%${search}%,part_number.ilike.%${search}%,vendor_name.ilike.%${search}%`,
    );
  }
  const { data, error, count } = await query;
  if (error) throw new Error("Gagal mengambil daftar retur: " + error.message);
  return { rows: (data as ReturnListRow[]) || [], total: count || 0 };
};

/** Pengajuan kerugian yang menunggu user ini (approver snapshot / admin final). */
export const fetchPendingLossApprovals = async (
  userId: string,
  isAdmin: boolean,
): Promise<(PoReturnLossRequest & { po_returns: ReturnListRow | null })[]> => {
  const { data, error } = await supabase
    .from("po_return_loss_requests")
    .select(
      "*, cost_centers(name, code), po_returns(*, purchase_orders!po_id(kode_po, status), material_requests!mr_id(kode_mr))",
    )
    .eq("status", "pending")
    .order("created_at", { ascending: true });
  if (error) {
    console.error("Gagal mengambil pengajuan kerugian retur:", error);
    return [];
  }
  return ((data as any[]) || []).filter((req: PoReturnLossRequest) => {
    const steps = req.approvals || [];
    const mine = steps.some(
      (s) => s.type !== "Admin" && s.userid === userId && s.status === "pending",
    );
    if (mine) return true;
    if (!isAdmin) return false;
    const othersDone = steps
      .filter((s) => s.type !== "Admin")
      .every((s) => s.status === "approved");
    return othersDone && steps.some((s) => s.type === "Admin" && s.status === "pending");
  });
};

export interface VendorReturnStat {
  count: number;
  lossCount: number;
  lossAmount: number;
}

/** Riwayat retur vendor 12 bulan terakhir (indikator di picker vendor / halaman vendor). */
export const fetchVendorReturnStats = async (
  vendorIds: number[],
): Promise<Map<number, VendorReturnStat>> => {
  const map = new Map<number, VendorReturnStat>();
  const ids = [...new Set(vendorIds.filter((id) => Number.isFinite(id)))];
  if (!ids.length) return map;
  const since = new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString();
  const { data, error } = await supabase
    .from("po_returns")
    .select("vendor_id, loss_charged, status")
    .in("vendor_id", ids)
    .neq("status", "Dibatalkan")
    .gte("created_at", since);
  if (error) return map;
  for (const row of data || []) {
    const stat = map.get(row.vendor_id) || { count: 0, lossCount: 0, lossAmount: 0 };
    stat.count += 1;
    const loss = Number(row.loss_charged) || 0;
    if (loss > 0.001) {
      stat.lossCount += 1;
      stat.lossAmount += loss;
    }
    map.set(row.vendor_id, stat);
  }
  return map;
};

/** Baris MR yang dirujuk kasus retur aktif: index baris -> kode retur. */
export const fetchActiveReturnRows = async (mrId: number): Promise<Map<number, string[]>> => {
  const map = new Map<number, string[]>();
  const { data, error } = await supabase
    .from("po_returns")
    .select("mr_order_index, kode_retur, status")
    .eq("mr_id", mrId)
    .not("status", "in", '("Selesai","Dibatalkan")');
  if (error) return map;
  for (const row of data || []) {
    if (row.mr_order_index == null) continue;
    map.set(row.mr_order_index, [...(map.get(row.mr_order_index) || []), row.kode_retur]);
  }
  return map;
};

/** PO (dari daftar id) yang punya riwayat retur - item-nya terkunci. */
export const fetchPoIdsWithReturnHistory = async (poIds: number[]): Promise<Set<number>> => {
  const ids = [...new Set(poIds)];
  if (!ids.length) return new Set();
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("id, return_ledger")
    .in("id", ids)
    .not("return_ledger", "is", null);
  if (error) return new Set();
  return new Set((data || []).map((p: { id: number }) => p.id));
};

// ==========================================
// KONTEKS PLANNER
// ==========================================

export interface ReturnPlanContext {
  mr: {
    id: number;
    kode_mr: string;
    status: string;
    userid: string;
    company_code: string | null;
    cost_center_id: number | null;
  } | null;
  /** orders persis seperti tersimpan - dikirim sebagai expected_orders. */
  rawOrders: any[] | null;
  orders: Order[];
  pos: ReturnPlanPo[];
  cases: PoReturn[];
}

export const loadReturnPlanContext = async (mrId: number | null): Promise<ReturnPlanContext> => {
  if (!mrId) return { mr: null, rawOrders: null, orders: [], pos: [], cases: [] };
  const [mrRes, posRes, casesRes] = await Promise.all([
    supabase
      .from("material_requests")
      .select("id, kode_mr, status, orders, userid, company_code, cost_center_id")
      .eq("id", mrId)
      .single(),
    supabase
      .from("purchase_orders")
      .select("id, kode_po, status, items, receive_record, closed_remainder, return_ledger, vendor_details")
      .eq("mr_id", mrId)
      .not("status", "in", INACTIVE_DOC_STATUS_FILTER)
      .order("id", { ascending: true }),
    supabase.from("po_returns").select("*").eq("mr_id", mrId),
  ]);
  if (mrRes.error || !mrRes.data) throw new Error("Gagal mengambil data MR terbaru.");
  if (posRes.error) throw new Error("Gagal mengambil data PO milik MR.");
  const { orders, ...mr } = mrRes.data as any;
  return {
    mr,
    rawOrders: (orders as any[]) ?? null,
    orders: normalizeMrOrders((orders as any[]) || []),
    pos: (posRes.data as ReturnPlanPo[]) || [],
    cases: (casesRes.data as PoReturn[]) || [],
  };
};

const mrPayload = (ctx: ReturnPlanContext, plan: ReturnMrPlan | null) =>
  ctx.mr && plan?.changed
    ? { id: ctx.mr.id, expected_orders: ctx.rawOrders ?? null, orders: plan.orders }
    : null;

/** Baris PO (dengan qty diterima) yang memasok satu baris MR - untuk laporan requester. */
export const poLinesForMrRow = (ctx: ReturnPlanContext, orderIndex: number) => {
  const out: { po: ReturnPlanPo; lineIndex: number; accepted: number; name: string }[] = [];
  for (const po of ctx.pos) {
    const rows = mrRowByPoLine(ctx.orders, po);
    for (const line of poLineLedger(po)) {
      if (rows.get(line.lineIndex) !== orderIndex) continue;
      if (line.A <= 0) continue;
      out.push({ po, lineIndex: line.lineIndex, accepted: line.A, name: line.part_name });
    }
  }
  return out;
};

export interface ChecklistFloor {
  /** Qty "Diterima sesuai" minimum baris ini (tidak boleh di bawah yang dikonfirmasi requester). */
  floor: number;
  /** Qty yang sudah dikonfirmasi requester di baris MR-nya (untuk hint). */
  confirmed: number;
}

/** Batas bawah checklist per baris PO (§2.5): A - ruang_r. */
export const fetchChecklistFloors = async (
  poId: number,
  mrId: number | null,
): Promise<Record<number, ChecklistFloor>> => {
  if (!mrId) return {};
  const ctx = await loadReturnPlanContext(mrId);
  const po = ctx.pos.find((p) => p.id === poId);
  if (!po) return {};
  const rows = mrRowByPoLine(ctx.orders, po);
  const accepted = acceptedByRow(ctx.orders, ctx.pos);
  const out: Record<number, ChecklistFloor> = {};
  for (const line of poLineLedger(po)) {
    const r = rows.get(line.lineIndex);
    if (r == null || r === -1 || !ctx.orders[r]) continue;
    const order = ctx.orders[r];
    const room = returnRoom(order, accepted.get(r) || 0);
    const floor = roundQty(Math.max(0, line.A - room));
    if (floor <= 0) continue;
    out[line.lineIndex] = {
      floor,
      confirmed: roundQty(
        (order.requester_receipts || []).reduce((sum, e) => sum + (Number(e.qty) || 0), 0),
      ),
    };
  }
  return out;
};

// ==========================================
// NOTIFIKASI
// ==========================================

const PURCHASING_DEPTS = ["Purchasing", "Procurement"];

const companyScope = (companyCode: string | null | undefined) =>
  !companyCode || companyCode === "LOURDES" ? ["LOURDES"] : [companyCode, "LOURDES"];

/** GA + Purchasing + Finance (yang mengelola retur) di company PO. */
export const getReturnManagerIds = async (companyCode: string | null | undefined) => {
  const { data } = await supabase
    .from("profiles")
    .select("id")
    .in("department", [...GA_DEPARTMENTS, ...PURCHASING_DEPTS, "Finance"])
    .in("company", companyScope(companyCode));
  return (data || []).map((p: { id: string }) => p.id);
};

const getGaIds = async (companyCode: string | null | undefined) => {
  const { data } = await supabase
    .from("profiles")
    .select("id")
    .in("department", GA_DEPARTMENTS as readonly string[])
    .in("company", companyScope(companyCode));
  return (data || []).map((p: { id: string }) => p.id);
};

const getAdminIds = async () => {
  const { data } = await supabase.from("profiles").select("id").eq("role", "admin");
  return (data || []).map((p: { id: string }) => p.id);
};

interface NotifyDocs {
  po: { id: number; kode_po: string; user_id: string | null; company_code: string | null };
  mr: { id: number; kode_mr: string; userid: string | null } | null;
}

const fetchNotifyDocs = async (poId: number): Promise<NotifyDocs | null> => {
  const { data } = await supabase
    .from("purchase_orders")
    .select("id, kode_po, user_id, company_code, mr_id, material_requests!mr_id(id, kode_mr, userid)")
    .eq("id", poId)
    .single();
  if (!data) return null;
  const mr = Array.isArray((data as any).material_requests)
    ? (data as any).material_requests[0]
    : (data as any).material_requests;
  return {
    po: { id: data.id, kode_po: data.kode_po, user_id: data.user_id, company_code: data.company_code },
    mr: mr || null,
  };
};

const notify = async (
  recipients: (string | null | undefined)[],
  actorId: string,
  type: NotificationEventType,
  title: string,
  message: string,
  link: string,
  resource: { id: number; type: "purchase_order" | "material_request" },
) => {
  const ids = recipients.filter((id): id is string => !!id && id !== actorId);
  if (!ids.length) return;
  await sendNotifications(ids, {
    actorId,
    type,
    title,
    message,
    link,
    resourceId: String(resource.id),
    resourceType: resource.type,
  });
};

export const returnLink = (poId: number, returnId?: number) =>
  `/purchase-order/${poId}${returnId ? `?retur=${returnId}#retur-${returnId}` : "#retur"}`;

// ==========================================
// AKSI
// ==========================================

export interface ReturnActor {
  id: string;
  name: string;
}

const afterMrChange = async (mrId: number | null | undefined, changed: boolean) => {
  if (!mrId || !changed) return;
  await recalculateMrStatus(mrId);
  await recalculateMrLevel(mrId);
};

const log = async (
  actor: ReturnActor,
  action: string,
  poId: number,
  mrId: number | null | undefined,
  description: string,
  metadata?: Record<string, unknown>,
) => {
  await logActivity(actor.id, action, "purchase_order", String(poId), description, metadata);
  if (mrId) {
    await logActivity(actor.id, action, "material_request", String(mrId), description, metadata);
  }
};

export interface NewReturnInput {
  lineIndex: number;
  qty: number;
  reason: PoReturnReason;
  received_item_desc: string;
  note: string;
  attachments: Attachment[];
}

/** Notifikasi + log setelah checklist penerimaan membuat kasus retur baru. */
export const notifyChecklistReturns = async (
  poId: number,
  actor: ReturnActor,
  created: { name: string; qty: number; uom: string; reason: PoReturnReason }[],
) => {
  if (!created.length) return;
  const docs = await fetchNotifyDocs(poId);
  if (!docs) return;
  const summary = created
    .map((c) => `${c.name} ${c.qty} ${c.uom} (${PO_RETURN_REASON_LABELS[c.reason]})`)
    .join(", ");
  await log(actor, "po_return_created", poId, docs.mr?.id, `Barang ditolak saat penerimaan: ${summary}`);
  const managers = await getReturnManagerIds(docs.po.company_code);
  await notify(
    [...managers, docs.po.user_id, docs.mr?.userid],
    actor.id,
    "po_return_created",
    `Retur barang PO ${docs.po.kode_po}`,
    `${actor.name} menolak barang yang datang: ${summary}. Tentukan tindak lanjutnya.`,
    returnLink(poId),
    { id: poId, type: "purchase_order" },
  );
};

/** Retur susulan: barang yang sudah tercatat diterima ternyata salah/rusak. */
export const createLateReturn = async (
  po: { id: number; mr_id: number | null },
  input: NewReturnInput,
  actor: ReturnActor,
): Promise<number> => {
  const ctx = await loadReturnPlanContext(po.mr_id);
  const planPo = ctx.pos.find((p) => p.id === po.id);
  const mrRow = planPo ? mrRowByPoLine(ctx.orders, planPo).get(input.lineIndex) ?? -1 : -1;
  const plan =
    planPo && mrRow !== -1
      ? planReturnMrOrders({
          orders: ctx.orders,
          pos: ctx.pos,
          cases: ctx.cases,
          target: { po_id: po.id, po_line_index: input.lineIndex, mr_order_index: mrRow },
          action: { kind: "late", qty: input.qty },
          actor,
          now: new Date().toISOString(),
        })
      : null;
  const { data, error } = await supabase.rpc("po_return_late", {
    p_po_id: po.id,
    p_po_line_index: input.lineIndex,
    p_mr_order_index: mrRow === -1 ? null : mrRow,
    p_qty: input.qty,
    p_reason: input.reason,
    p_desc: input.received_item_desc?.trim() || null,
    p_note: input.note?.trim() || null,
    p_attachments: input.attachments,
    p_mr: mrPayload(ctx, plan),
  });
  if (error) throw new Error(cleanReturnError(error.message));
  await afterMrChange(po.mr_id, !!plan?.changed);

  const line = planPo ? poLineLedger(planPo).find((l) => l.lineIndex === input.lineIndex) : null;
  const docs = await fetchNotifyDocs(po.id);
  const what = `${line?.part_name || "Barang"} ${input.qty} ${line?.uom || ""}`.trim();
  await log(actor, "po_return_created", po.id, po.mr_id, `Retur susulan: ${what} (${PO_RETURN_REASON_LABELS[input.reason]})`, {
    return_id: data,
  });
  if (docs) {
    const managers = await getReturnManagerIds(docs.po.company_code);
    await notify(
      [...managers, docs.po.user_id, docs.mr?.userid],
      actor.id,
      "po_return_created",
      `Retur susulan PO ${docs.po.kode_po}`,
      `${actor.name} meretur ${what} yang sudah tercatat diterima (${PO_RETURN_REASON_LABELS[input.reason]}).`,
      returnLink(po.id, Number(data)),
      { id: po.id, type: "purchase_order" },
    );
  }
  return Number(data);
};

/** Requester: "Laporkan Tidak Sesuai" dari detail MR. Belum ada efek qty. */
export const reportMismatch = async (
  input: NewReturnInput & { poId: number; mrId: number; orderIndex: number },
  actor: ReturnActor,
): Promise<number> => {
  const { data, error } = await supabase.rpc("po_return_report", {
    p_po_id: input.poId,
    p_po_line_index: input.lineIndex,
    p_mr_order_index: input.orderIndex,
    p_qty: input.qty,
    p_reason: input.reason,
    p_desc: input.received_item_desc?.trim() || null,
    p_note: input.note?.trim() || null,
    p_attachments: input.attachments,
  });
  if (error) throw new Error(cleanReturnError(error.message));
  const docs = await fetchNotifyDocs(input.poId);
  await log(actor, "po_return_reported", input.poId, input.mrId, `Requester melaporkan barang tidak sesuai (${input.qty}, ${PO_RETURN_REASON_LABELS[input.reason]})`, {
    return_id: data,
  });
  if (docs) {
    const ga = await getGaIds(docs.po.company_code);
    await notify(
      ga,
      actor.id,
      "po_return_reported",
      `Laporan barang tidak sesuai - PO ${docs.po.kode_po}`,
      `${actor.name} melaporkan barang tidak sesuai di MR ${docs.mr?.kode_mr || ""}. Verifikasi laporannya.`,
      returnLink(input.poId, Number(data)),
      { id: input.poId, type: "purchase_order" },
    );
  }
  return Number(data);
};

export type ReturnActionName =
  | "verify_report"
  | "reject_report"
  | "cancel"
  | "set_decision"
  | "receive_replacement"
  | "request_accept"
  | "decide_accept"
  | "close_qty"
  | "wrong_goods"
  | "add_settlement"
  | "submit_loss"
  | "decide_loss";

/** Aksi -> perubahan baris MR yang harus dihitung planner (null = tidak ada). */
const mrActionFor = (
  ret: PoReturn,
  action: ReturnActionName,
  data: Record<string, any>,
): ReturnMrAction | null => {
  switch (action) {
    case "verify_report":
      return { kind: "late", qty: Number(data.qty) || 0 };
    case "receive_replacement":
      return Number(data.qty_ok) > 0 ? { kind: "accepted", qty: Number(data.qty_ok) } : null;
    case "decide_accept": {
      const pa = ret.pending_accept;
      if (!data.approve || !pa) return null;
      return pa.convert
        ? {
            kind: "convert",
            qty: Number(pa.qty),
            target: {
              to_barang_id: pa.to_barang_id ?? null,
              to_part_number: pa.to_part_number || "",
              to_name: pa.to_name || "",
              to_uom: pa.to_uom ?? null,
            },
          }
        : { kind: "accepted", qty: Number(pa.qty) };
    }
    case "close_qty":
      return { kind: "close", qty: Number(data.qty) || 0, followup: data.followup };
    case "cancel":
      return ret.verified ? { kind: "cancel_case" } : null;
    default:
      return null;
  }
};

const ACTION_LOG: Record<ReturnActionName, string> = {
  verify_report: "Laporan retur diverifikasi",
  reject_report: "Laporan retur ditolak",
  cancel: "Retur dibatalkan",
  set_decision: "Keputusan retur: vendor kirim pengganti",
  receive_replacement: "Barang pengganti diterima",
  request_accept: "Diajukan terima apa adanya",
  decide_accept: "Keputusan terima apa adanya",
  close_qty: "Qty retur ditutup",
  wrong_goods: "Barang salah dicatat",
  add_settlement: "Uang kembali dicatat",
  submit_loss: "Kerugian retur diajukan",
  decide_loss: "Keputusan kerugian retur",
};

/**
 * Jalankan satu aksi pada kasus retur. orders MR dihitung planner dari data
 * TERBARU (dibaca ulang di sini), DB menolak kalau berubah di tengah jalan.
 */
export const runReturnAction = async (
  ret: PoReturn,
  action: ReturnActionName,
  data: Record<string, any>,
  actor: ReturnActor,
): Promise<PoReturn> => {
  const mrAction = mrActionFor(ret, action, data);
  let ctx: ReturnPlanContext | null = null;
  let plan: ReturnMrPlan | null = null;
  if (mrAction && ret.mr_id) {
    ctx = await loadReturnPlanContext(ret.mr_id);
    const fresh = ctx.cases.find((c) => c.id === ret.id) || ret;
    if (fresh.version !== ret.version) {
      throw new Error(`Data retur ${ret.kode_retur} sudah berubah. Muat ulang halaman lalu coba lagi.`);
    }
    plan = planReturnMrOrders({
      orders: ctx.orders,
      pos: ctx.pos,
      cases: ctx.cases,
      target: {
        po_id: fresh.po_id,
        po_line_index: fresh.po_line_index,
        mr_order_index: fresh.mr_order_index,
        kode_retur: fresh.kode_retur,
        open: caseOpen(fresh),
      },
      action: mrAction,
      actor,
      now: new Date().toISOString(),
    });
  }

  const { data: result, error } = await supabase.rpc("po_return_action", {
    p_return_id: ret.id,
    p_version: ret.version,
    p_action: action,
    p_data: data,
    p_mr: ctx ? mrPayload(ctx, plan) : null,
  });
  if (error) throw new Error(cleanReturnError(error.message));
  const updated = result as PoReturn;
  await afterMrChange(ret.mr_id, !!plan?.changed);

  await log(actor, `po_return_${action}`, ret.po_id, ret.mr_id, `${ACTION_LOG[action]} - ${ret.kode_retur} (${ret.part_name})`, {
    return_id: ret.id,
    data: { ...data, attachments: undefined },
  });
  await notifyAfterAction(ret, updated, action, data, actor).catch((err) =>
    console.error("Gagal kirim notifikasi retur:", err),
  );
  return updated;
};

const notifyAfterAction = async (
  before: PoReturn,
  after: PoReturn,
  action: ReturnActionName,
  data: Record<string, any>,
  actor: ReturnActor,
) => {
  const docs = await fetchNotifyDocs(before.po_id);
  if (!docs) return;
  const link = returnLink(before.po_id, before.id);
  const res = { id: before.po_id, type: "purchase_order" as const };
  const tag = `${before.kode_retur} · ${before.part_name}`;
  const managers = () => getReturnManagerIds(docs.po.company_code);
  const requester = docs.mr?.userid;

  switch (action) {
    case "verify_report":
    case "reject_report":
      await notify(
        [requester],
        actor.id,
        "po_return_decision",
        action === "verify_report" ? "Laporan barang tidak sesuai diterima" : "Laporan barang tidak sesuai ditolak",
        action === "verify_report"
          ? `${actor.name} memverifikasi laporan Anda (${tag}). Barang akan diretur ke vendor.`
          : `${actor.name} menolak laporan Anda (${tag}): ${data.note || "-"}`,
        docs.mr ? `/material-request/${docs.mr.id}` : link,
        docs.mr ? { id: docs.mr.id, type: "material_request" } : res,
      );
      if (action === "verify_report") {
        await notify(await managers(), actor.id, "po_return_created", `Retur barang PO ${docs.po.kode_po}`, `Laporan requester ${tag} diverifikasi - tentukan tindak lanjutnya.`, link, res);
      }
      break;
    case "set_decision":
      await notify([requester, ...(await getGaIds(docs.po.company_code))], actor.id, "po_return_decision", `Retur ${before.kode_retur}: vendor kirim pengganti`, `${actor.name} mencatat vendor akan mengirim barang pengganti untuk ${before.part_name}.`, link, res);
      break;
    case "receive_replacement":
      await notify([requester, ...(await managers())], actor.id, "po_return_replacement_received", `Barang pengganti diterima - ${before.kode_retur}`, `${actor.name} menerima barang pengganti ${before.part_name}: ${Number(data.qty_ok) || 0} sesuai${Number(data.qty_wrong) ? `, ${data.qty_wrong} salah lagi` : ""}.`, link, res);
      break;
    case "request_accept":
      await notify([requester], actor.id, "po_return_accept_requested", "Persetujuan terima apa adanya", `${actor.name} menawarkan untuk menerima ${data.qty} ${before.uom || ""} ${data.convert ? data.to_name : before.part_name} apa adanya (${before.kode_retur}). Buka MR untuk menyetujui atau menolak.`, docs.mr ? `/material-request/${docs.mr.id}` : link, docs.mr ? { id: docs.mr.id, type: "material_request" } : res);
      break;
    case "decide_accept":
      await notify([before.pending_accept?.requested_by, ...(await managers())], actor.id, "po_return_accept_decided", data.approve ? `Terima apa adanya disetujui - ${before.kode_retur}` : `Terima apa adanya ditolak - ${before.kode_retur}`, `${actor.name} ${data.approve ? "menyetujui" : "menolak"} pengajuan terima apa adanya ${before.part_name}.${data.note ? ` Catatan: ${data.note}` : ""}`, link, res);
      break;
    case "close_qty":
      await notify([requester, ...(await managers())], actor.id, "po_return_qty_closed", `Qty retur ditutup - ${before.kode_retur}`, `${actor.name} menutup ${data.qty} ${before.uom || ""} ${before.part_name} (vendor tidak kirim). ${data.followup === "reorder" ? "Sisanya dipesan ulang dari MR." : "Qty dibatalkan dari MR."}`, link, res);
      break;
    case "add_settlement":
      await notify(await managers(), actor.id, "po_return_settlement", `Uang kembali dicatat - ${before.kode_retur}`, `${actor.name} mencatat ${formatCurrency(Number(data.amount) || 0)} untuk retur ${before.part_name}.`, link, res);
      break;
    case "submit_loss": {
      const { data: req } = await supabase
        .from("po_return_loss_requests")
        .select("approvals, amount")
        .eq("return_id", before.id)
        .eq("status", "pending")
        .maybeSingle();
      const approverIds = ((req?.approvals as any[]) || [])
        .filter((s) => s.type !== "Admin")
        .map((s) => s.userid);
      await notify(approverIds, actor.id, "po_return_loss_requested", `Persetujuan kerugian retur ${before.kode_retur}`, `${actor.name} mengajukan kerugian ${formatCurrency(Number(req?.amount) || 0)} untuk retur ${before.part_name} (PO ${docs.po.kode_po}).`, "/approval-validation#kerugian-retur", res);
      if (!approverIds.length) {
        await notify(await getAdminIds(), actor.id, "po_return_loss_ready_admin", `Kerugian retur ${before.kode_retur} siap disetujui`, `Pengajuan kerugian ${before.part_name} menunggu persetujuan final admin.`, "/approval-validation#kerugian-retur", res);
      }
      break;
    }
    case "decide_loss": {
      const { data: last } = await supabase
        .from("po_return_loss_requests")
        .select("approvals, status, amount, charged")
        .eq("return_id", before.id)
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!last) break;
      if (last.status === "pending") {
        const steps = (last.approvals as any[]) || [];
        const ready = steps.filter((s) => s.type !== "Admin").every((s) => s.status === "approved");
        if (ready) {
          await notify(await getAdminIds(), actor.id, "po_return_loss_ready_admin", `Kerugian retur ${before.kode_retur} siap disetujui`, `Semua approver sudah menyetujui kerugian ${before.part_name} - menunggu persetujuan final admin.`, "/approval-validation#kerugian-retur", res);
        }
      } else {
        await notify([requester, ...(await managers())], actor.id, "po_return_loss_decided", last.status === "approved" ? `Kerugian retur ${before.kode_retur} disetujui` : `Kerugian retur ${before.kode_retur} ditolak`, last.status === "approved" ? `Kerugian ${formatCurrency(Number(last.charged) || 0)} dibebankan ke cost center (${before.part_name}).` : `Pengajuan kerugian ${before.part_name} ditolak: ${data.note || "-"}`, link, res);
      }
      break;
    }
    default:
      break;
  }

  if (before.status !== "Selesai" && after.status === "Selesai") {
    await notify([requester, ...(await managers())], actor.id, "po_return_done", `Retur ${before.kode_retur} selesai`, `Retur ${before.part_name} (PO ${docs.po.kode_po}) sudah selesai.`, link, res);
  }
};

/** Cost center pilihan beban kerugian (company PO). */
export const fetchLossCostCenters = async (
  companyCode: string | null | undefined,
): Promise<{ id: number; name: string; code: string | null; current_budget: number; company_code: string }[]> => {
  let query = supabase
    .from("cost_centers")
    .select("id, name, code, current_budget, company_code, is_active")
    .order("name", { ascending: true });
  if (companyCode && companyCode !== "LOURDES") query = query.eq("company_code", companyCode);
  const { data, error } = await query;
  if (error) return [];
  return ((data as any[]) || []).filter((c) => c.is_active !== false);
};
