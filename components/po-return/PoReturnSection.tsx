"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  MoreHorizontal,
  Undo2,
} from "lucide-react";
import {
  Approval,
  POItem,
  PoClosedRemainder,
  PoReturn,
  PoReturnEvent,
  PoReturnLedgerLine,
  PoReturnLossRequest,
  PoReturnSettlement,
  Profile,
  ReceiveRecord,
} from "@/type";
import {
  PO_RETURN_EVENT_LABELS,
  PO_RETURN_SOURCE_LABELS,
  ReturnActorFlags,
  SETTLEMENT_KIND_LABELS,
  caseOpen,
  caseUnsettled,
  caseValue,
  caseWrongAtHand,
  isReturnActive,
  nextReturnStep,
  poLineLedger,
  returnActorFlags,
  roundQty,
  RETURN_EPS,
} from "@/lib/poReturn";
import { fetchReturnsForPo, groupByReturn, PoReturnBundle, EMPTY_RETURN_BUNDLE } from "@/services/poReturnService";
import { formatCurrency, cn } from "@/lib/utils";
import { ReturnReasonBadge, ReturnStatusBadge } from "./ReturnBadges";
import { ReturnAttachmentStrip } from "./ReturnPhotoField";
import { ReturnActionDialog, ReturnDialogMode } from "./ReturnActionDialog";
import { NewReturnCandidate, NewReturnDialog } from "./NewReturnDialog";

export interface ReturnSectionPo {
  id: number;
  kode_po: string;
  mr_id: number | null;
  status: string;
  company_code?: string | null;
  items: POItem[] | null;
  approvals?: Approval[] | null;
  receive_record?: ReceiveRecord | null;
  closed_remainder?: PoClosedRemainder | null;
  return_ledger?: PoReturnLedgerLine[] | null;
  vendor_details?: { tipe_vendor?: string | null } | null;
}

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");
const fmtDate = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "-";
const ageOf = (from: string, to?: string | null) => {
  const days = Math.floor((new Date(to || Date.now()).getTime() - new Date(from).getTime()) / 86400000);
  return days <= 0 ? "hari ini" : `${days} hari`;
};

interface ActionItem {
  mode: ReturnDialogMode;
  label: string;
}

/** Aksi yang tersedia untuk user ini pada satu kasus (cermin hak RPC). */
export const availableReturnActions = (
  c: PoReturn,
  flags: ReturnActorFlags,
  pendingLoss: PoReturnLossRequest | null,
  hasSettlements: boolean,
): ActionItem[] => {
  if (c.status === "Dibatalkan") return [];
  const open = caseOpen(c);
  const gnow = caseWrongAtHand(c);
  const out: ActionItem[] = [];
  if (!c.verified) {
    if (flags.canReceive) {
      out.push({ mode: "verify_report", label: "Verifikasi laporan" });
      out.push({ mode: "reject_report", label: "Tolak laporan" });
    }
    return out;
  }
  if (open > RETURN_EPS && flags.canManage && !c.decision) out.push({ mode: "decision", label: "Tentukan keputusan" });
  if (open > RETURN_EPS && flags.canReceive) out.push({ mode: "receive_replacement", label: "Terima barang pengganti" });
  if (open > RETURN_EPS && gnow > RETURN_EPS && flags.canManage && !c.pending_accept)
    out.push({ mode: "request_accept", label: "Ajukan terima apa adanya" });
  if (c.pending_accept && (flags.isRequester || flags.isAdmin))
    out.push({ mode: "decide_accept", label: "Putuskan terima apa adanya" });
  if (open > RETURN_EPS && flags.canManage) out.push({ mode: "close_qty", label: "Tutup qty (vendor tidak kirim)" });
  if (gnow > RETURN_EPS && flags.canWrong) out.push({ mode: "wrong_goods", label: "Catat barang salah" });
  const closedLeft = Number(c.value_closed) - Number(c.settled_tutup);
  const potLeft = caseValue(c, Number(c.qty_accepted_as_is) || 0) - Number(c.settled_potongan);
  if (flags.canManage && (closedLeft > 0.001 || potLeft > 0.001))
    out.push({ mode: "add_settlement", label: Number(c.loss_charged) > 0 ? "Catat pemulihan / uang kembali" : "Catat uang kembali" });
  if (flags.canManage && !pendingLoss && caseUnsettled(c) > 0.001)
    out.push({ mode: "submit_loss", label: "Ajukan kerugian" });
  if (pendingLoss) out.push({ mode: "review_loss", label: "Tinjau kerugian" });
  const untouched =
    !Number(c.qty_replaced) &&
    !Number(c.qty_accepted_as_is) &&
    !Number(c.qty_closed) &&
    !Number(c.wrong_returned) &&
    !Number(c.wrong_kept) &&
    !c.pending_accept &&
    !hasSettlements &&
    !pendingLoss;
  if (untouched && (flags.canReceive || c.created_by === flags.userId))
    out.push({ mode: "cancel", label: "Batalkan retur (salah input)" });
  return out;
};

const STEP_TO_MODE: Record<string, ReturnDialogMode> = {
  verify_report: "verify_report",
  decide: "decision",
  receive_replacement: "receive_replacement",
  decide_accept: "decide_accept",
  settlement: "add_settlement",
  wrong_goods: "wrong_goods",
  review_loss: "review_loss",
};

function ProgressRow({
  label,
  segments,
  text,
}: {
  label: string;
  segments: { value: number; className: string }[];
  text: React.ReactNode;
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  return (
    <div className="grid grid-cols-[96px_1fr] items-center gap-2 text-xs">
      <span className="text-muted-foreground">{label}</span>
      <div className="space-y-1">
        <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
          {total > 0 &&
            segments.map((s, i) =>
              s.value > 0 ? (
                <div key={i} className={s.className} style={{ width: `${(s.value / total) * 100}%` }} />
              ) : null,
            )}
        </div>
        <div>{text}</div>
      </div>
    </div>
  );
}

export function ReturnCaseCard({
  c,
  events,
  settlements,
  lossRequests,
  flags,
  highlight,
  onAction,
}: {
  c: PoReturn;
  events: PoReturnEvent[];
  settlements: PoReturnSettlement[];
  lossRequests: PoReturnLossRequest[];
  flags: ReturnActorFlags;
  highlight?: boolean;
  onAction: (mode: ReturnDialogMode, c: PoReturn) => void;
}) {
  const [showTimeline, setShowTimeline] = useState(false);
  const pendingLoss = lossRequests.find((l) => l.status === "pending") || null;
  const myLossTurn =
    !!pendingLoss &&
    ((pendingLoss.approvals || []).some(
      (s) => s.type !== "Admin" && s.userid === flags.userId && s.status === "pending",
    ) ||
      (flags.isAdmin && (pendingLoss.approvals || []).some((s) => s.type === "Admin" && s.status === "pending")));
  const next = nextReturnStep(c, flags, myLossTurn);
  const actions = availableReturnActions(c, flags, pendingLoss, settlements.length > 0);
  const primaryMode = next?.canAct ? STEP_TO_MODE[next.action] : undefined;
  const primary = primaryMode ? actions.find((a) => a.mode === primaryMode) : undefined;
  const others = actions.filter((a) => a !== primary);

  const R = Number(c.qty_rejected) || 0;
  const open = caseOpen(c);
  const gnow = caseWrongAtHand(c);
  const uom = c.uom || "";
  const qtyShown = c.verified ? R : Number(c.reported_qty) || 0;
  const hasMoney = Number(c.value_closed) > 0 || Number(c.settled_potongan) > 0 || !!pendingLoss;

  return (
    <div
      id={`retur-${c.id}`}
      className={cn(
        "scroll-mt-24 rounded-lg border bg-card p-4 transition-shadow",
        isReturnActive(c.status) ? "border-l-4 border-l-rose-400" : "opacity-90",
        highlight && "ring-2 ring-primary",
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{c.kode_retur}</span>
            <ReturnReasonBadge reason={c.reason} />
            <span className="text-xs text-muted-foreground">
              {PO_RETURN_SOURCE_LABELS[c.source]} · {ageOf(c.created_at, c.closed_at)}
            </span>
          </div>
          <p className="mt-1 font-semibold">
            {c.part_name}{" "}
            <span className="font-normal text-muted-foreground">
              · {fmt(qtyShown)} {uom} {c.verified ? "ditolak" : "dilaporkan"}
            </span>
          </p>
          {c.received_item_desc && (
            <p className="text-sm text-muted-foreground">Yang datang: {c.received_item_desc}</p>
          )}
          {c.note && <p className="text-xs text-muted-foreground">Catatan: {c.note}</p>}
          {c.cancel_reason && (
            <p className="text-xs text-muted-foreground">Alasan dibatalkan: {c.cancel_reason}</p>
          )}
        </div>
        <ReturnStatusBadge status={c.status} />
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          {c.verified && (
            <ProgressRow
              label="Qty"
              segments={[
                { value: Number(c.qty_replaced), className: "bg-emerald-500" },
                { value: Number(c.qty_accepted_as_is), className: "bg-sky-500" },
                { value: Number(c.qty_closed), className: "bg-slate-400" },
                { value: open, className: "bg-rose-400" },
              ]}
              text={
                <>
                  {fmt(R)} ditolak
                  {Number(c.qty_replaced) > 0 && ` · ${fmt(Number(c.qty_replaced))} diganti`}
                  {Number(c.qty_accepted_as_is) > 0 && ` · ${fmt(Number(c.qty_accepted_as_is))} diterima apa adanya`}
                  {Number(c.qty_closed) > 0 && ` · ${fmt(Number(c.qty_closed))} ditutup`}
                  {open > RETURN_EPS && (
                    <span className="font-medium text-rose-600 dark:text-rose-400"> · {fmt(open)} {uom} masih ditunggu</span>
                  )}
                </>
              }
            />
          )}
          {Number(c.wrong_in) > 0 && c.verified && (
            <ProgressRow
              label="Barang salah"
              segments={[
                { value: Number(c.wrong_returned), className: "bg-emerald-500" },
                { value: Number(c.wrong_kept), className: "bg-slate-400" },
                { value: Number(c.qty_accepted_as_is), className: "bg-sky-500" },
                { value: gnow, className: "bg-amber-400" },
              ]}
              text={
                <>
                  {fmt(Number(c.wrong_in))} masuk
                  {Number(c.wrong_returned) > 0 && ` · ${fmt(Number(c.wrong_returned))} dikembalikan ke vendor`}
                  {Number(c.wrong_kept) > 0 && ` · ${fmt(Number(c.wrong_kept))} tidak dikembalikan`}
                  {gnow > RETURN_EPS && (
                    <span className="font-medium text-amber-600 dark:text-amber-400"> · {fmt(gnow)} masih di tangan</span>
                  )}
                </>
              }
            />
          )}
          {hasMoney && (
            <ProgressRow
              label="Uang"
              segments={[
                { value: Number(c.settled_tutup), className: "bg-emerald-500" },
                { value: Number(c.loss_charged), className: "bg-red-500" },
                { value: Math.max(0, caseUnsettled(c)), className: "bg-amber-400" },
              ]}
              text={
                <>
                  {formatCurrency(Number(c.value_closed))} ditutup · {formatCurrency(Number(c.settled_tutup))} kembali
                  {Number(c.loss_charged) > 0 && (
                    <span className="text-red-600"> · kerugian {formatCurrency(Number(c.loss_charged))}</span>
                  )}
                  {caseUnsettled(c) > 0.001 && (
                    <span className="font-medium text-amber-600"> · {formatCurrency(caseUnsettled(c))} belum beres</span>
                  )}
                  {Number(c.settled_potongan) > 0 && ` · potongan ${formatCurrency(Number(c.settled_potongan))}`}
                  {pendingLoss && <span className="text-violet-600"> · kerugian menunggu approval</span>}
                </>
              }
            />
          )}
          {c.pending_accept && (
            <div className="rounded-md bg-violet-50 px-3 py-2 text-xs text-violet-800 dark:bg-violet-950/30 dark:text-violet-200">
              Menunggu requester: terima {fmt(Number(c.pending_accept.qty))} {uom}{" "}
              {c.pending_accept.convert
                ? `${c.pending_accept.to_name} sebagai pengganti ${c.part_name}`
                : "apa adanya"}{" "}
              (diajukan {c.pending_accept.requested_by_name})
            </div>
          )}
        </div>
        <ReturnAttachmentStrip attachments={c.attachments} />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <button
          type="button"
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setShowTimeline((v) => !v)}
          aria-expanded={showTimeline}
        >
          {showTimeline ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          Riwayat ({events.length})
        </button>
        <div className="flex items-center gap-2">
          {next && !next.canAct && (
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <Clock className="h-3 w-3" /> {next.waitingFor}
            </span>
          )}
          {primary && (
            <Button size="sm" onClick={() => onAction(primary.mode, c)}>
              {next?.label || primary.label}
            </Button>
          )}
          {others.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline" aria-label="Aksi lain">
                  <MoreHorizontal className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {others.map((a) => (
                  <DropdownMenuItem
                    key={a.mode}
                    onClick={() => onAction(a.mode, c)}
                    className={a.mode === "cancel" || a.mode === "reject_report" ? "text-destructive" : undefined}
                  >
                    {a.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      {showTimeline && (
        <ol className="mt-3 space-y-2 border-l pl-4">
          {events.map((e) => (
            <li key={e.id} className="relative text-xs">
              <span className="absolute -left-[21px] top-1 h-2 w-2 rounded-full bg-primary/60" />
              <div className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-medium">{PO_RETURN_EVENT_LABELS[e.type] || e.type}</span>
                {e.qty != null && Number(e.qty) > 0 && (
                  <span>
                    {fmt(Number(e.qty))} {uom}
                  </span>
                )}
                {e.amount != null && Number(e.amount) > 0 && <span>{formatCurrency(Number(e.amount))}</span>}
                <span className="text-muted-foreground">
                  {e.actor_name || "-"} · {fmtDate(e.created_at)}
                </span>
              </div>
              {e.type === "settlement" && e.payload?.kind && (
                <div className="text-muted-foreground">{SETTLEMENT_KIND_LABELS[e.payload.kind] || e.payload.kind}</div>
              )}
              {e.type === "qty_closed" && e.payload?.followup && (
                <div className="text-muted-foreground">
                  {e.payload.followup === "reorder" ? "Dipesan ulang dari MR" : "Dibatalkan dari MR"}
                </div>
              )}
              {e.note && <div className="text-muted-foreground">{e.note}</div>}
              {e.attachments?.length > 0 && (
                <div className="mt-1">
                  <ReturnAttachmentStrip attachments={e.attachments} size={36} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Kartu "Retur Barang" di detail PO (§6.2) + dialog retur susulan. */
export function PoReturnSection({
  po,
  profile,
  userId,
  mrRequesterId,
  mrCostCenterId,
  lateReturnOpen,
  onLateReturnOpenChange,
  refreshKey,
  onChanged,
  className,
}: {
  po: ReturnSectionPo;
  profile: Profile | null;
  userId: string | null;
  mrRequesterId?: string | null;
  mrCostCenterId?: number | null;
  lateReturnOpen: boolean;
  onLateReturnOpenChange: (open: boolean) => void;
  /** Ganti nilainya untuk memuat ulang data retur (mis. sesudah checklist). */
  refreshKey?: unknown;
  onChanged: () => Promise<void> | void;
  className?: string;
}) {
  const [bundle, setBundle] = useState<PoReturnBundle>(EMPTY_RETURN_BUNDLE);
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState<{ mode: ReturnDialogMode; c: PoReturn } | null>(null);
  const [focusId, setFocusId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setBundle(await fetchReturnsForPo(po.id));
    setLoading(false);
  }, [po.id]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useEffect(() => {
    const id = Number(new URLSearchParams(window.location.search).get("retur"));
    if (id) setFocusId(id);
  }, []);
  useEffect(() => {
    if (!focusId || loading) return;
    document.getElementById(`retur-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusId, loading]);

  const flags = useMemo(
    () =>
      returnActorFlags(profile, {
        userId,
        mrRequesterId,
        isSiteVendor: po.vendor_details?.tipe_vendor === "Site",
        approvals: po.approvals,
      }),
    [profile, userId, mrRequesterId, po.vendor_details, po.approvals],
  );

  const events = useMemo(() => groupByReturn(bundle.events), [bundle.events]);
  const settlements = useMemo(() => groupByReturn(bundle.settlements), [bundle.settlements]);
  const losses = useMemo(() => groupByReturn(bundle.lossRequests), [bundle.lossRequests]);

  const candidates: NewReturnCandidate[] = useMemo(
    () =>
      poLineLedger(po)
        .filter((l) => l.A > RETURN_EPS)
        .map((l) => ({
          key: String(l.lineIndex),
          label: `${l.part_name} (${l.part_number}) · diterima ${fmt(l.A)} ${l.uom || ""}`,
          poId: po.id,
          kodePo: po.kode_po,
          mrId: po.mr_id,
          lineIndex: l.lineIndex,
          max: l.A,
          uom: l.uom || "",
        })),
    [po],
  );

  const actor = { id: userId || "", name: profile?.nama || profile?.email || "Pengguna" };
  const afterChange = async () => {
    await load();
    await onChanged();
  };

  const active = bundle.cases.filter((c) => isReturnActive(c.status));
  const done = bundle.cases.filter((c) => !isReturnActive(c.status));
  const [showDone, setShowDone] = useState(false);

  const renderCard = (c: PoReturn) => (
    <ReturnCaseCard
      key={c.id}
      c={c}
      events={events.get(c.id) || []}
      settlements={settlements.get(c.id) || []}
      lossRequests={losses.get(c.id) || []}
      flags={flags}
      highlight={focusId === c.id}
      onAction={(mode, cc) => setDialog({ mode, c: cc })}
    />
  );

  return (
    <>
      {(bundle.cases.length > 0 || loading) && (
        <Card id="retur" className={cn("scroll-mt-24", className)}>
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <Undo2 className="h-4 w-4 text-rose-600" /> Retur Barang
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
              ) : (
                <span className="text-sm font-normal text-muted-foreground">
                  {active.length} berjalan · {done.length} selesai
                </span>
              )}
            </CardTitle>
          </CardHeader>
          {!loading && (
            <CardContent className="space-y-3">
              {active.map(renderCard)}
              {active.length === 0 && (
                <p className="text-sm text-muted-foreground">Tidak ada retur yang sedang berjalan.</p>
              )}
              {done.length > 0 && (
                <>
                  <button
                    type="button"
                    className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => setShowDone((v) => !v)}
                    aria-expanded={showDone}
                  >
                    {showDone ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
                    Retur selesai / dibatalkan ({done.length})
                  </button>
                  {showDone && done.map(renderCard)}
                </>
              )}
            </CardContent>
          )}
        </Card>
      )}

      {dialog && (
        <ReturnActionDialog
          open={!!dialog}
          onOpenChange={(v) => !v && setDialog(null)}
          mode={dialog.mode}
          ret={dialog.c}
          po={po}
          flags={flags}
          actor={actor}
          mrCostCenterId={mrCostCenterId}
          pendingLoss={(losses.get(dialog.c.id) || []).find((l) => l.status === "pending") || null}
          onDone={afterChange}
        />
      )}

      <NewReturnDialog
        open={lateReturnOpen}
        onOpenChange={onLateReturnOpenChange}
        kind="late"
        candidates={candidates}
        actor={actor}
        onDone={afterChange}
      />
    </>
  );
}
