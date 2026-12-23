"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, Clock, Flag, HandCoins, Repeat, Undo2 } from "lucide-react";
import { Order, PoReturn, PoReturnLossRequest, Profile } from "@/type";
import { MR_ITEM_STATUSES } from "@/type/enum";
import {
  acceptedByRow,
  caseOpen,
  caseQtyForDisplay,
  isReturnActive,
  returnActorFlags,
  returnRoom,
  roundQty,
  RETURN_EPS,
} from "@/lib/poReturn";
import {
  EMPTY_RETURN_BUNDLE,
  PoReturnBundle,
  ReturnPlanContext,
  fetchReturnsForMr,
  loadReturnPlanContext,
  poLinesForMrRow,
  returnLink,
} from "@/services/poReturnService";
import { cn, formatCurrency } from "@/lib/utils";
import { ReturnStatusBadge } from "./ReturnBadges";
import { ReturnActionDialog } from "./ReturnActionDialog";
import { NewReturnCandidate, NewReturnDialog } from "./NewReturnDialog";

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");
const fmtDay = (d?: string | null) =>
  d ? new Date(d).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }) : "";

// ==========================================
// DATA
// ==========================================

export interface MrReturnData {
  bundle: PoReturnBundle;
  ctx: ReturnPlanContext | null;
  loading: boolean;
  reload: () => Promise<void>;
}

/** Kasus retur + konteks planner (PO aktif & orders terbaru) milik satu MR. */
export function useMrReturnData(mrId: number | null, refreshKey?: unknown): MrReturnData {
  const [bundle, setBundle] = useState<PoReturnBundle>(EMPTY_RETURN_BUNDLE);
  const [ctx, setCtx] = useState<ReturnPlanContext | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!mrId) return;
    setLoading(true);
    try {
      const [b, c] = await Promise.all([
        fetchReturnsForMr(mrId),
        loadReturnPlanContext(mrId).catch(() => null),
      ]);
      setBundle(b);
      setCtx(c);
    } finally {
      setLoading(false);
    }
  }, [mrId]);

  useEffect(() => {
    reload();
  }, [reload, refreshKey]);

  return { bundle, ctx, loading, reload };
}

/** Status baris yang boleh dilaporkan requester (§6.3). */
const REPORTABLE_ROW_STATUSES: string[] = [
  MR_ITEM_STATUSES.DITERIMA_GA,
  MR_ITEM_STATUSES.ON_DELIVERY,
  MR_ITEM_STATUSES.PENDING_BAST,
  MR_ITEM_STATUSES.RETUR_VENDOR,
];

/**
 * Kandidat "Laporkan Tidak Sesuai" untuk satu baris MR: baris PO yang
 * memasok baris itu, qty maks = min(diterima di baris PO, ruang_r baris MR)
 * dikurangi laporan yang masih menunggu verifikasi.
 */
export const reportCandidatesForRow = (
  ctx: ReturnPlanContext | null,
  cases: PoReturn[],
  orderIndex: number,
): NewReturnCandidate[] => {
  if (!ctx) return [];
  const order = ctx.orders[orderIndex];
  if (!order || !REPORTABLE_ROW_STATUSES.includes(order.status || "")) return [];
  const accepted = acceptedByRow(ctx.orders, ctx.pos).get(orderIndex) || 0;
  const pendingReports = cases
    .filter((c) => !c.verified && c.status !== "Dibatalkan" && c.mr_order_index === orderIndex)
    .reduce((sum, c) => sum + (Number(c.reported_qty) || 0), 0);
  const room = roundQty(returnRoom(order, accepted) - pendingReports);
  if (room <= RETURN_EPS) return [];
  const out: NewReturnCandidate[] = [];
  for (const { po, lineIndex, accepted: a, name } of poLinesForMrRow(ctx, orderIndex)) {
    const max = roundQty(Math.min(a, room));
    if (max <= RETURN_EPS) continue;
    const uom = po.items?.[lineIndex]?.uom || order.uom || "";
    out.push({
      key: `${po.id}:${lineIndex}`,
      label: `${name} · ${po.kode_po} · bisa dilaporkan ${fmt(max)} ${uom}`,
      poId: po.id,
      kodePo: po.kode_po,
      mrId: ctx.mr?.id ?? null,
      lineIndex,
      orderIndex,
      max,
      uom,
    });
  }
  return out;
};

// ==========================================
// KETERANGAN PER BARIS
// ==========================================

/** Keterangan retur di bawah nama barang (tabel item MR). */
export function MrRowReturnNote({
  order,
  orderIndex,
  cases,
  kodePoById,
}: {
  order: Order;
  orderIndex: number;
  cases: PoReturn[];
  kodePoById: Map<number, string>;
}) {
  const mine = cases.filter((c) => c.mr_order_index === orderIndex && c.status !== "Dibatalkan");
  const live = mine.filter((c) => isReturnActive(c.status));
  const doneCount = mine.length - live.length;
  const history = order.substitution_history || [];
  if (!live.length && !order.split_from && !history.length && !doneCount) return null;
  const uom = order.uom || "";

  return (
    <div className="mt-1.5 space-y-1 text-xs">
      {order.split_from && (
        <div className="flex flex-wrap items-center gap-1.5 text-sky-700 dark:text-sky-300">
          <Badge
            variant="outline"
            className="border-sky-200 bg-sky-50 px-1.5 py-0 text-[10px] font-medium text-sky-700 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
          >
            <Repeat className="mr-1 h-2.5 w-2.5" /> Pengganti
          </Badge>
          <span>
            menggantikan {order.split_from.name} ({fmt(Number(order.split_from.qty))} {uom}) ·{" "}
            <span className="font-mono">{order.split_from.kode_retur}</span>
          </span>
        </div>
      )}
      {history.map((h, i) => (
        <div key={i} className="flex items-start gap-1 text-sky-700 dark:text-sky-300">
          <Repeat className="mt-0.5 h-3 w-3 shrink-0" />
          <span>
            Semula {h.from_name}, diterima {h.to_name} sebagai pengganti ({fmt(Number(h.qty))} {uom}) ·{" "}
            <span className="font-mono">{h.kode_retur}</span>
          </span>
        </div>
      ))}
      {live.map((c) => {
        const open = caseOpen(c);
        return (
          <Link
            key={c.id}
            href={returnLink(c.po_id, c.id)}
            className="group flex flex-wrap items-center gap-1 text-rose-700 hover:underline dark:text-rose-300"
          >
            <Undo2 className="h-3 w-3 shrink-0" />
            {c.verified ? (
              <span>
                Retur {fmt(open > RETURN_EPS ? open : caseQtyForDisplay(c))} {uom}
              </span>
            ) : (
              <span>Dilaporkan {fmt(caseQtyForDisplay(c))} {uom}</span>
            )}
            <span className="text-muted-foreground">·</span>
            <span className="font-mono">{c.kode_retur}</span>
            <span className="text-muted-foreground">·</span>
            <span>{c.status}</span>
            {kodePoById.get(c.po_id) && (
              <span className="text-muted-foreground">({kodePoById.get(c.po_id)})</span>
            )}
            <ArrowRight className="h-3 w-3 opacity-60 transition-transform group-hover:translate-x-0.5" />
          </Link>
        );
      })}
      {doneCount > 0 && !live.length && (
        <div className="text-muted-foreground">Ada riwayat retur ({doneCount}) - sudah selesai.</div>
      )}
    </div>
  );
}

// ==========================================
// PANEL (banner + keputusan requester + dialog laporan)
// ==========================================

export function MrReturnPanel({
  data,
  profile,
  userId,
  mrRequesterId,
  reportRow,
  onReportRowChange,
  onChanged,
  className,
}: {
  data: MrReturnData;
  profile: Profile | null;
  userId: string | null;
  mrRequesterId: string | null | undefined;
  /** Baris MR yang sedang dilaporkan (null = dialog tertutup). */
  reportRow: number | null;
  onReportRowChange: (row: number | null) => void;
  onChanged: () => Promise<void> | void;
  className?: string;
}) {
  const { bundle, ctx } = data;
  const [decide, setDecide] = useState<PoReturn | null>(null);

  const flags = useMemo(
    () =>
      returnActorFlags(profile, {
        userId,
        mrRequesterId,
        isSiteVendor: false,
        approvals: null,
      }),
    [profile, userId, mrRequesterId],
  );
  const actor = { id: userId || "", name: profile?.nama || profile?.email || "Pengguna" };

  const kodePo = useMemo(() => new Map((ctx?.pos || []).map((p) => [p.id, p.kode_po])), [ctx]);
  const active = bundle.cases.filter((c) => isReturnActive(c.status));
  const awaitingMe = active.filter(
    (c) => c.status === "Menunggu Persetujuan Requester" && c.pending_accept && (flags.isRequester || flags.isAdmin),
  );
  const others = active.filter((c) => !awaitingMe.includes(c));

  const approvedLosses = bundle.lossRequests.filter(
    (l) => l.status === "approved" && Number(l.charged) > 0,
  );
  const pendingLosses = bundle.lossRequests.filter((l) => l.status === "pending");
  const lossByCc = new Map<string, { amount: number; last: string | null }>();
  for (const l of approvedLosses) {
    const name = l.cost_centers?.name || `CC #${l.cost_center_id}`;
    const cur = lossByCc.get(name) || { amount: 0, last: null };
    cur.amount += Number(l.charged) || 0;
    if (!cur.last || (l.decided_at && l.decided_at > cur.last)) cur.last = l.decided_at;
    lossByCc.set(name, cur);
  }

  const candidates = useMemo(
    () => (reportRow == null ? [] : reportCandidatesForRow(ctx, bundle.cases, reportRow)),
    [ctx, bundle.cases, reportRow],
  );

  const afterChange = async () => {
    await data.reload();
    await onChanged();
  };

  const decidePo = decide ? ctx?.pos.find((p) => p.id === decide.po_id) : undefined;
  const show = awaitingMe.length > 0 || others.length > 0 || lossByCc.size > 0 || pendingLosses.length > 0;

  return (
    <>
      {show && (
        <div className={cn("space-y-3", className)}>
          {awaitingMe.map((c) => {
            const pa = c.pending_accept!;
            return (
              <div
                key={c.id}
                className="flex flex-col gap-3 rounded-lg border border-violet-200 bg-violet-50 p-4 dark:border-violet-800 dark:bg-violet-950/30 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="text-sm">
                  <p className="font-semibold text-violet-900 dark:text-violet-100">Keputusan Anda dibutuhkan</p>
                  <p className="text-violet-800 dark:text-violet-200">
                    {pa.requested_by_name} mengajukan agar Anda menerima {fmt(Number(pa.qty))} {c.uom || ""}{" "}
                    {pa.convert ? (
                      <>
                        <b>{pa.to_name}</b> sebagai pengganti <b>{c.part_name}</b>
                      </>
                    ) : (
                      <>
                        <b>{c.part_name}</b> apa adanya (tidak sesuai permintaan)
                      </>
                    )}
                    .
                  </p>
                  {pa.note && <p className="text-xs text-violet-700 dark:text-violet-300">Catatan: {pa.note}</p>}
                  <p className="mt-0.5 font-mono text-xs text-violet-700/80 dark:text-violet-300/80">{c.kode_retur}</p>
                </div>
                <Button
                  size="sm"
                  className="shrink-0 bg-violet-600 text-white hover:bg-violet-700"
                  onClick={() => setDecide(c)}
                  disabled={!ctx}
                >
                  Tinjau & Putuskan
                </Button>
              </div>
            );
          })}

          {(others.length > 0 || lossByCc.size > 0 || pendingLosses.length > 0) && (
            <div className="rounded-lg border border-rose-200 bg-rose-50/70 p-4 dark:border-rose-900 dark:bg-rose-950/20">
              {others.length > 0 && (
                <>
                  <p className="flex items-center gap-2 text-sm font-semibold text-rose-900 dark:text-rose-100">
                    <Undo2 className="h-4 w-4" />
                    {others.length} barang sedang diretur ke vendor
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    {others.map((c) => {
                      const open = caseOpen(c);
                      return (
                        <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          <ReturnStatusBadge status={c.status} />
                          <span className="font-medium">{c.part_name}</span>
                          <span className="text-muted-foreground">
                            {c.verified
                              ? open > RETURN_EPS
                                ? `${fmt(open)} ${c.uom || ""} masih ditunggu`
                                : `${fmt(caseQtyForDisplay(c))} ${c.uom || ""} diretur`
                              : `${fmt(caseQtyForDisplay(c))} ${c.uom || ""} dilaporkan`}
                          </span>
                          <Link
                            href={returnLink(c.po_id, c.id)}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            {c.kode_retur}
                            {kodePo.get(c.po_id) ? ` · ${kodePo.get(c.po_id)}` : ""} <ArrowRight className="h-3 w-3" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              {(lossByCc.size > 0 || pendingLosses.length > 0) && (
                <div className={cn("space-y-1 text-sm", others.length > 0 && "mt-3 border-t border-rose-200 pt-3 dark:border-rose-900")}>
                  {[...lossByCc.entries()].map(([cc, v]) => (
                    <p key={cc} className="flex items-start gap-2 text-red-800 dark:text-red-300">
                      <HandCoins className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Kerugian retur {formatCurrency(v.amount)} dibebankan ke <b>{cc}</b>
                        {v.last ? ` (disetujui ${fmtDay(v.last)})` : ""}.
                      </span>
                    </p>
                  ))}
                  {pendingLosses.map((l: PoReturnLossRequest) => (
                    <p key={l.id} className="flex items-start gap-2 text-violet-800 dark:text-violet-300">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>
                        Pengajuan kerugian {formatCurrency(Number(l.amount))} ke{" "}
                        {l.cost_centers?.name || `CC #${l.cost_center_id}`} menunggu persetujuan.
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {decide && decidePo && (
        <ReturnActionDialog
          open={!!decide}
          onOpenChange={(v) => !v && setDecide(null)}
          mode="decide_accept"
          ret={decide}
          po={{ ...decidePo, items: decidePo.items || null }}
          flags={flags}
          actor={actor}
          pendingLoss={null}
          onDone={afterChange}
        />
      )}

      <NewReturnDialog
        open={reportRow != null}
        onOpenChange={(v) => !v && onReportRowChange(null)}
        kind="report"
        candidates={candidates}
        actor={actor}
        onDone={afterChange}
      />
    </>
  );
}

/** Tombol kecil "Laporkan tidak sesuai" di kolom status baris MR. */
export function ReportMismatchButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="h-6 px-1.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800 dark:text-rose-300 dark:hover:bg-rose-950/40"
      onClick={onClick}
      title="Barang yang Anda terima tidak sesuai permintaan?"
    >
      <Flag className="mr-1 h-3 w-3" /> Laporkan tidak sesuai
    </Button>
  );
}
