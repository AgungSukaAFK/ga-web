"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Check,
  Info,
  Loader2,
  PackageCheck,
  RefreshCcw,
  Search,
  Undo2,
  X,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  Approval,
  Attachment,
  Barang,
  PoReturn,
  PoReturnLedgerLine,
  PoReturnLossRequest,
  POItem,
  ReceiveRecord,
} from "@/type";
import {
  ReturnActorFlags,
  caseOpen,
  caseUnsettled,
  caseValue,
  caseWrongAtHand,
  ledgerLine,
  roundQty,
  RETURN_EPS,
  SETTLEMENT_KIND_LABELS,
} from "@/lib/poReturn";
import { formatCurrency, cn } from "@/lib/utils";
import { ReturnPhotoField, ReturnAttachmentStrip } from "./ReturnPhotoField";
import { ReturnActionName, fetchLossCostCenters, runReturnAction } from "@/services/poReturnService";
import { searchBarang } from "@/services/purchaseOrderService";

export type ReturnDialogMode =
  | "verify_report"
  | "reject_report"
  | "decision"
  | "receive_replacement"
  | "request_accept"
  | "decide_accept"
  | "close_qty"
  | "wrong_goods"
  | "add_settlement"
  | "submit_loss"
  | "review_loss"
  | "cancel";

export interface ReturnDialogPo {
  id: number;
  kode_po: string;
  company_code?: string | null;
  approvals?: Approval[] | null;
  items: POItem[] | null;
  receive_record?: ReceiveRecord | null;
  return_ledger?: PoReturnLedgerLine[] | null;
}

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");
const parseQty = (raw: string) => {
  const n = Number(String(raw).replace(",", "."));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};
const today = () => new Date().toISOString().slice(0, 10);

const TITLES: Record<ReturnDialogMode, string> = {
  verify_report: "Verifikasi Laporan Requester",
  reject_report: "Tolak Laporan Requester",
  decision: "Tentukan Keputusan Retur",
  receive_replacement: "Terima Barang Pengganti",
  request_accept: "Ajukan Terima Apa Adanya",
  decide_accept: "Putuskan Terima Apa Adanya",
  close_qty: "Tutup Qty Retur",
  wrong_goods: "Catat Barang Salah",
  add_settlement: "Catat Uang Kembali",
  submit_loss: "Ajukan Kerugian",
  review_loss: "Tinjau Kerugian",
  cancel: "Batalkan Retur",
};

function QtyField({
  id,
  label,
  value,
  onChange,
  max,
  uom,
  hint,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  max?: number;
  uom?: string | null;
  hint?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="decimal"
          step="any"
          min={0}
          max={max}
          className="w-32"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <span className="text-sm text-muted-foreground">{uom}</span>
        {max != null && (
          <button
            type="button"
            className="text-xs text-primary underline-offset-2 hover:underline"
            onClick={() => onChange(String(roundQty(max)))}
          >
            maks {fmt(max)}
          </button>
        )}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function ChoiceCard({
  active,
  onClick,
  icon,
  title,
  desc,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  title: string;
  desc: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        active ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50",
      )}
    >
      <span className={cn("mt-0.5", active ? "text-primary" : "text-muted-foreground")}>{icon}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{desc}</span>
      </span>
    </button>
  );
}

function Preview({ children, tone = "info" }: { children: React.ReactNode; tone?: "info" | "warn" }) {
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-md p-2.5 text-xs",
        tone === "warn"
          ? "bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
          : "bg-muted/70 text-muted-foreground",
      )}
    >
      {tone === "warn" ? (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      )}
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

export function ReturnActionDialog({
  open,
  onOpenChange,
  mode: initialMode,
  ret,
  po,
  flags,
  actor,
  mrCostCenterId,
  pendingLoss,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ReturnDialogMode;
  ret: PoReturn;
  po: ReturnDialogPo;
  flags: ReturnActorFlags;
  actor: { id: string; name: string };
  mrCostCenterId?: number | null;
  pendingLoss?: PoReturnLossRequest | null;
  onDone: () => Promise<void> | void;
}) {
  const [mode, setMode] = useState<ReturnDialogMode>(initialMode);
  const [qty, setQty] = useState("");
  const [qtyWrong, setQtyWrong] = useState("");
  const [note, setNote] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [followup, setFollowup] = useState<"reorder" | "cancel" | "">("");
  const [wrongMode, setWrongMode] = useState<"returned" | "kept">("returned");
  const [at, setAt] = useState(today());
  const [kind, setKind] = useState<"refund" | "potong_tagihan" | "potongan">("refund");
  const [amount, setAmount] = useState(0);
  const [convert, setConvert] = useState(false);
  const [barangQuery, setBarangQuery] = useState("");
  const [barangResults, setBarangResults] = useState<Barang[]>([]);
  const [barang, setBarang] = useState<Barang | null>(null);
  const [costCenters, setCostCenters] = useState<
    { id: number; name: string; code: string | null; current_budget: number }[]
  >([]);
  const [costCenterId, setCostCenterId] = useState<string>("");
  const [decisionChoice, setDecisionChoice] = useState<"tukar" | "apa_adanya" | "tutup" | "">("");
  const [busy, setBusy] = useState(false);

  const open_ = caseOpen(ret);
  const gnow = caseWrongAtHand(ret);
  const unsettled = caseUnsettled(ret);
  const line = ledgerLine(po, ret.po_line_index);
  const uom = ret.uom || "";

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setNote("");
    setAttachments([]);
    setFollowup("");
    setWrongMode("returned");
    setAt(today());
    setAmount(0);
    setBarang(null);
    setBarangQuery("");
    setBarangResults([]);
    setDecisionChoice("");
    setQtyWrong("");
    const defaults: Partial<Record<ReturnDialogMode, number>> = {
      verify_report: Number(ret.reported_qty) || 0,
      receive_replacement: open_,
      request_accept: Math.min(open_, gnow),
      close_qty: open_,
      wrong_goods: gnow,
    };
    setQty(defaults[initialMode] != null ? String(roundQty(defaults[initialMode]!)) : "");
    setConvert(ret.reason === "salah_barang" || ret.reason === "spek_beda");
    // Sisa uang: refund kalau ada nilai ditutup yang belum beres, potongan
    // kalau ada qty diterima apa adanya, pemulihan kalau sudah jadi kerugian.
    const sa = Number(ret.qty_accepted_as_is) || 0;
    const closedLeft = roundQty(Number(ret.value_closed) - Number(ret.settled_tutup));
    setKind(closedLeft > 0.001 ? "refund" : sa > 0 ? "potongan" : "refund");
    if (initialMode === "submit_loss") {
      setCostCenterId(mrCostCenterId ? String(mrCostCenterId) : "");
      fetchLossCostCenters(po.company_code).then(setCostCenters);
    }
  }, [open, initialMode]);

  // Pencarian barang master untuk konversi A -> B.
  useEffect(() => {
    if (mode !== "request_accept" || !convert || barangQuery.trim().length < 2) {
      setBarangResults([]);
      return;
    }
    const t = setTimeout(() => {
      searchBarang(barangQuery.trim(), 8).then(setBarangResults);
    }, 300);
    return () => clearTimeout(t);
  }, [barangQuery, convert, mode]);

  const q = parseQty(qty);
  const settlementMax = useMemo(() => {
    if (kind === "potongan") {
      const v = caseValue(ret, Number(ret.qty_accepted_as_is) || 0);
      return Math.max(0, roundQty(v - Number(ret.settled_potongan)));
    }
    return Math.max(0, roundQty(Number(ret.value_closed) - Number(ret.settled_tutup)));
  }, [kind, ret]);

  const approverPreview = useMemo(() => {
    const seen = new Set<string>();
    return (po.approvals || [])
      .filter((a) => ["Mengetahui", "Menyetujui", "Payment Approval"].includes(a.type))
      .filter((a) => a.userid && a.userid !== "06122d13-9918-40ac-9034-41e849c5c3e2")
      .filter((a) => (seen.has(a.userid) ? false : (seen.add(a.userid), true)));
  }, [po.approvals]);

  const myLossStep = useMemo(() => {
    if (!pendingLoss) return null;
    const steps = pendingLoss.approvals || [];
    const mine = steps.findIndex((s) => s.type !== "Admin" && s.userid === actor.id && s.status === "pending");
    if (mine !== -1) return { index: mine, admin: false };
    if (flags.isAdmin) {
      const adminIdx = steps.findIndex((s) => s.type === "Admin" && s.status === "pending");
      if (adminIdx !== -1) return { index: adminIdx, admin: true };
    }
    return null;
  }, [pendingLoss, actor.id, flags.isAdmin]);
  const othersApproved = (pendingLoss?.approvals || [])
    .filter((s) => s.type !== "Admin")
    .every((s) => s.status === "approved");

  const run = async (action: ReturnActionName, data: Record<string, any>, success: string) => {
    setBusy(true);
    try {
      await runReturnAction(ret, action, data, actor);
      toast.success(success);
      onOpenChange(false);
      await onDone();
    } catch (err: any) {
      toast.error("Gagal menyimpan", { description: err?.message });
    } finally {
      setBusy(false);
    }
  };

  const requireNote = (label = "Catatan") => {
    if (!note.trim()) {
      toast.error(`${label} wajib diisi.`);
      return false;
    }
    return true;
  };
  const requireQty = (max: number) => {
    if (q <= RETURN_EPS) {
      toast.error("Qty harus lebih dari 0.");
      return false;
    }
    if (q > max + RETURN_EPS) {
      toast.error(`Qty maksimal ${fmt(max)} ${uom}.`);
      return false;
    }
    return true;
  };

  const submit = async () => {
    switch (mode) {
      case "verify_report": {
        const max = line ? line.A : Number(ret.reported_qty) || 0;
        if (!requireQty(max)) return;
        return run("verify_report", { qty: q, note, attachments }, "Laporan diverifikasi - barang masuk retur ke vendor.");
      }
      case "reject_report":
        if (!requireNote("Alasan penolakan")) return;
        return run("reject_report", { note, attachments }, "Laporan ditolak.");
      case "decision":
        if (decisionChoice === "apa_adanya") {
          setQty(String(roundQty(Math.min(open_, gnow))));
          return setMode("request_accept");
        }
        if (decisionChoice === "tutup") {
          setQty(String(roundQty(open_)));
          return setMode("close_qty");
        }
        if (decisionChoice !== "tukar") return toast.error("Pilih salah satu keputusan.");
        return run("set_decision", { note, attachments }, "Keputusan dicatat: vendor kirim pengganti.");
      case "receive_replacement": {
        const wrong = parseQty(qtyWrong);
        if (q + wrong <= RETURN_EPS) return toast.error("Isi qty barang pengganti yang datang.");
        if (q > open_ + RETURN_EPS) return toast.error(`Qty sesuai maksimal ${fmt(open_)} ${uom}.`);
        if (wrong > 0 && !attachments.length) return toast.error("Foto barang pengganti yang salah wajib diunggah.");
        return run(
          "receive_replacement",
          { qty_ok: q, qty_wrong: wrong, note, attachments },
          "Barang pengganti dicatat.",
        );
      }
      case "request_accept": {
        if (!requireQty(Math.min(open_, gnow))) return;
        if (convert && !barang) return toast.error("Pilih barang pengganti (B) dari master barang.");
        if (convert && !barang?.part_number) return toast.error("Barang pengganti belum punya part number.");
        return run(
          "request_accept",
          {
            qty: q,
            convert,
            to_barang_id: convert ? barang?.id : null,
            to_part_number: convert ? barang?.part_number : null,
            to_name: convert ? barang?.part_name || barang?.part_number : null,
            to_uom: convert ? barang?.uom || uom : null,
            note,
            attachments,
          },
          "Pengajuan dikirim ke requester untuk disetujui.",
        );
      }
      case "close_qty":
        if (!requireQty(open_)) return;
        if (!followup) return toast.error("Pilih tindak lanjut di MR: pesan ulang atau batalkan.");
        if (!requireNote("Alasan menutup qty")) return;
        return run("close_qty", { qty: q, followup, note, attachments }, "Qty retur ditutup.");
      case "wrong_goods":
        if (!requireQty(gnow)) return;
        if (!attachments.length) return toast.error("Bukti (serah terima / foto) wajib diunggah.");
        if (wrongMode === "kept" && !requireNote("Alasan barang tidak dikembalikan")) return;
        return run("wrong_goods", { mode: wrongMode, qty: q, at, note, attachments }, "Barang salah dicatat.");
      case "add_settlement":
        if (amount <= 0) return toast.error("Nominal harus lebih dari 0.");
        if (amount > settlementMax + 0.001)
          return toast.error(`Nominal maksimal ${formatCurrency(settlementMax)}.`);
        if (!attachments.length) return toast.error("Bukti uang kembali wajib diunggah.");
        return run("add_settlement", { kind, amount, paid_at: at, note, attachments }, "Uang kembali dicatat.");
      case "submit_loss":
        if (!costCenterId) return toast.error("Pilih cost center yang menanggung kerugian.");
        if (!requireNote("Alasan kerugian")) return;
        if (!attachments.length) return toast.error("Bukti komunikasi dengan vendor wajib diunggah.");
        return run(
          "submit_loss",
          { cost_center_id: Number(costCenterId), note, attachments },
          "Kerugian diajukan ke approver PO & admin.",
        );
      case "cancel":
        if (!requireNote("Alasan pembatalan")) return;
        return run("cancel", { note, attachments }, "Retur dibatalkan - qty kembali tercatat diterima.");
      default:
        return;
    }
  };

  const decideAccept = (approve: boolean) => {
    if ((!approve || !flags.isRequester) && !note.trim()) {
      return toast.error(flags.isRequester ? "Alasan penolakan wajib diisi." : "Admin wajib mengisi alasan.");
    }
    return run("decide_accept", { approve, note, attachments }, approve ? "Pengajuan disetujui." : "Pengajuan ditolak.");
  };

  const decideLoss = (approve: boolean) => {
    if (!myLossStep) return;
    if (!approve && !note.trim()) return toast.error("Catatan penolakan wajib diisi.");
    return run(
      "decide_loss",
      { approve, note, attachments, step_index: myLossStep.index },
      approve ? "Persetujuan kerugian disimpan." : "Kerugian ditolak.",
    );
  };

  const pa = ret.pending_accept;
  const wrongNow = parseQty(qtyWrong);
  const selectedCc = costCenters.find((c) => String(c.id) === costCenterId);

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{TITLES[mode]}</DialogTitle>
          <DialogDescription>
            {ret.kode_retur} · {ret.part_name} · PO {po.kode_po}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {mode === "verify_report" && (
            <>
              <Preview>
                <p>Requester melaporkan {fmt(Number(ret.reported_qty) || 0)} {uom} tidak sesuai.</p>
                {ret.received_item_desc && <p>Barang yang datang: {ret.received_item_desc}</p>}
                {ret.note && <p>Catatan: {ret.note}</p>}
              </Preview>
              <ReturnAttachmentStrip attachments={ret.attachments} size={56} />
              <QtyField
                id="rt-qty"
                label="Qty yang diretur ke vendor"
                value={qty}
                onChange={setQty}
                max={line?.A}
                uom={uom}
                hint="Qty ini dikeluarkan dari 'diterima' dan menjadi utang vendor."
              />
              {line && q > 0 && (
                <Preview>
                  Diterima baris ini {fmt(line.A)} <ArrowRight className="inline h-3 w-3" /> {fmt(Math.max(0, line.A - q))}{" "}
                  {uom} · item MR jadi &quot;Retur ke Vendor&quot;.
                </Preview>
              )}
            </>
          )}

          {mode === "decision" && (
            <div role="radiogroup" className="space-y-2">
              <ChoiceCard
                active={decisionChoice === "tukar"}
                onClick={() => setDecisionChoice("tukar")}
                icon={<RefreshCcw className="h-4 w-4" />}
                title="Vendor kirim pengganti"
                desc={`Item di MR tetap menunggu ${fmt(open_)} ${uom} barang pengganti dan tidak dibuatkan PO lain.`}
              />
              <ChoiceCard
                active={decisionChoice === "apa_adanya"}
                onClick={() => setDecisionChoice("apa_adanya")}
                icon={<PackageCheck className="h-4 w-4" />}
                title="Terima apa adanya"
                desc={
                  gnow > 0
                    ? "Barang yang datang dipakai (bisa dikonversi ke barang lain). Butuh persetujuan requester."
                    : "Tidak ada barang salah yang masih di tangan untuk diterima."
                }
                disabled={gnow <= RETURN_EPS || !!pa}
              />
              <ChoiceCard
                active={decisionChoice === "tutup"}
                onClick={() => setDecisionChoice("tutup")}
                icon={<Ban className="h-4 w-4" />}
                title="Tutup qty (vendor tidak kirim)"
                desc="Qty dikeluarkan dari PO: dipesan ulang dari MR yang sama atau dibatalkan. Uangnya dicatat sebagai refund atau kerugian."
              />
            </div>
          )}

          {mode === "receive_replacement" && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <QtyField id="rt-ok" label="Datang & sesuai" value={qty} onChange={setQty} max={open_} uom={uom} />
                <QtyField
                  id="rt-wrong"
                  label="Datang tapi salah lagi"
                  value={qtyWrong}
                  onChange={setQtyWrong}
                  uom={uom}
                />
              </div>
              {line && (
                <Preview>
                  Diterima baris ini {fmt(line.A)} <ArrowRight className="inline h-3 w-3" /> {fmt(line.A + q)} {uom} ·
                  retur tersisa {fmt(Math.max(0, open_ - q))} {uom}
                  {wrongNow > 0 && ` · ${fmt(wrongNow)} barang salah lagi dicatat di tangan GA`}
                </Preview>
              )}
            </>
          )}

          {mode === "request_accept" && (
            <>
              <QtyField
                id="rt-accept"
                label="Qty diterima apa adanya"
                value={qty}
                onChange={setQty}
                max={Math.min(open_, gnow)}
                uom={uom}
              />
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  checked={convert}
                  onChange={(e) => setConvert(e.target.checked)}
                />
                Barangnya beda - catat sebagai barang lain (konversi {ret.part_name} → barang B)
              </label>
              {convert && (
                <div className="space-y-2">
                  <Label htmlFor="rt-barang">Barang yang sebenarnya diterima (master barang)</Label>
                  {barang ? (
                    <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                      <span>
                        <span className="font-medium">{barang.part_name}</span>{" "}
                        <span className="text-muted-foreground">({barang.part_number})</span>
                      </span>
                      <Button size="sm" variant="ghost" onClick={() => setBarang(null)}>
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ) : (
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        id="rt-barang"
                        className="pl-8"
                        placeholder="Cari part number / nama barang..."
                        value={barangQuery}
                        onChange={(e) => setBarangQuery(e.target.value)}
                      />
                      {barangResults.length > 0 && (
                        <div className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-md border bg-popover shadow-md">
                          {barangResults.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              className="block w-full px-3 py-2 text-left text-sm hover:bg-muted"
                              onClick={() => {
                                setBarang(b);
                                setBarangResults([]);
                              }}
                            >
                              <span className="font-medium">{b.part_name}</span>{" "}
                              <span className="text-xs text-muted-foreground">
                                {b.part_number} · {b.uom}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Belum ada di master? Ajukan lewat &quot;Request New Item&quot; dulu.
                  </p>
                </div>
              )}
              {q > 0 && line && (
                <Preview>
                  {convert && barang ? (
                    <>
                      <p>
                        PO: {ret.part_name} {fmt(line.O)} → {ret.part_name} {fmt(Math.max(0, line.O - q))} +{" "}
                        {barang.part_name} {fmt(q)} (harga satuan sama, total PO tetap).
                      </p>
                      <p>MR: baris {ret.part_name} dipecah / diganti dengan {barang.part_name} {fmt(q)} {uom}.</p>
                    </>
                  ) : (
                    <p>
                      Diterima baris ini {fmt(line.A)} → {fmt(line.A + q)} {uom}. Selisih harga bisa dicatat
                      sebagai &quot;potongan harga&quot; setelah disetujui.
                    </p>
                  )}
                  <p>Menunggu persetujuan requester MR.</p>
                </Preview>
              )}
            </>
          )}

          {mode === "decide_accept" && pa && (
            <>
              <Preview>
                <p>
                  {pa.requested_by_name} menawarkan: terima {fmt(Number(pa.qty))} {uom}{" "}
                  {pa.convert ? `${pa.to_name} (${pa.to_part_number}) sebagai pengganti ${ret.part_name}` : `${ret.part_name} apa adanya`}.
                </p>
                {pa.note && <p>Catatan: {pa.note}</p>}
                {ret.received_item_desc && <p>Barang yang datang: {ret.received_item_desc}</p>}
              </Preview>
              <ReturnAttachmentStrip attachments={ret.attachments} size={56} />
              {!flags.isRequester && (
                <Preview tone="warn">Anda memutuskan atas nama requester - alasan wajib diisi.</Preview>
              )}
            </>
          )}

          {mode === "close_qty" && (
            <>
              <QtyField id="rt-close" label="Qty ditutup" value={qty} onChange={setQty} max={open_} uom={uom} />
              <div role="radiogroup" className="space-y-2">
                <Label>Tindak lanjut di MR</Label>
                <ChoiceCard
                  active={followup === "reorder"}
                  onClick={() => setFollowup("reorder")}
                  icon={<RefreshCcw className="h-4 w-4" />}
                  title="Pesan ulang dari MR yang sama"
                  desc={`Item MR kembali "Menunggu PO" untuk ${fmt(q)} ${uom} - Purchasing bisa membuat PO baru (vendor lain).`}
                />
                <ChoiceCard
                  active={followup === "cancel"}
                  onClick={() => setFollowup("cancel")}
                  icon={<Ban className="h-4 w-4" />}
                  title="Batalkan dari MR"
                  desc={`Qty item MR dikurangi ${fmt(q)} ${uom} dan budget estimasinya dikembalikan ke cost center.`}
                />
              </div>
              {q > 0 && (
                <Preview>
                  Nilai qty ditutup {formatCurrency(caseValue(ret, q))}. Setelah ini catat refund / potong tagihan
                  dari vendor, atau ajukan sebagai kerugian kalau tidak bisa kembali.
                </Preview>
              )}
            </>
          )}

          {mode === "wrong_goods" && (
            <>
              <div role="radiogroup" className="grid gap-2 sm:grid-cols-2">
                <ChoiceCard
                  active={wrongMode === "returned"}
                  onClick={() => setWrongMode("returned")}
                  icon={<Undo2 className="h-4 w-4" />}
                  title="Diserahkan ke vendor"
                  desc="Bukti serah terima / resi wajib."
                />
                <ChoiceCard
                  active={wrongMode === "kept"}
                  onClick={() => setWrongMode("kept")}
                  icon={<AlertTriangle className="h-4 w-4" />}
                  title="Tidak dikembalikan"
                  desc="Cukup dicatat - alasan & foto wajib."
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <QtyField id="rt-wrong-qty" label="Qty" value={qty} onChange={setQty} max={gnow} uom={uom} />
                <div className="space-y-1.5">
                  <Label htmlFor="rt-at">Tanggal</Label>
                  <Input id="rt-at" type="date" value={at} onChange={(e) => setAt(e.target.value)} />
                </div>
              </div>
            </>
          )}

          {mode === "add_settlement" && (
            <>
              <div className="space-y-1.5">
                <Label>Jenis</Label>
                <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(["refund", "potong_tagihan", "potongan"] as const).map((k) => (
                      <SelectItem key={k} value={k}>
                        {SETTLEMENT_KIND_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="rt-amount">Nominal</Label>
                  <CurrencyInput id="rt-amount" value={amount} onValueChange={setAmount} />
                  <button
                    type="button"
                    className="text-xs text-primary underline-offset-2 hover:underline"
                    onClick={() => setAmount(settlementMax)}
                  >
                    maks {formatCurrency(settlementMax)}
                  </button>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rt-paid">Tanggal</Label>
                  <Input id="rt-paid" type="date" value={at} onChange={(e) => setAt(e.target.value)} />
                </div>
              </div>
              {kind !== "potongan" && Number(ret.loss_charged) > 0 ? (
                <Preview>
                  Pemulihan: kerugian turun {formatCurrency(Math.min(amount, Number(ret.loss_charged)))} dan budget
                  cost center dikembalikan sebesar itu.
                </Preview>
              ) : kind === "potongan" ? (
                <Preview>Potongan harga untuk {fmt(Number(ret.qty_accepted_as_is))} {uom} yang diterima apa adanya.</Preview>
              ) : (
                <Preview>Sisa nilai qty ditutup yang belum kembali: {formatCurrency(Math.max(0, unsettled))}.</Preview>
              )}
            </>
          )}

          {mode === "submit_loss" && (
            <>
              <div className="rounded-md border p-3 text-sm">
                <div className="flex justify-between">
                  <span>Nilai qty ditutup</span>
                  <span>{formatCurrency(Number(ret.value_closed))}</span>
                </div>
                <div className="flex justify-between text-muted-foreground">
                  <span>Sudah kembali (refund / potong tagihan)</span>
                  <span>− {formatCurrency(Number(ret.settled_tutup))}</span>
                </div>
                {Number(ret.loss_charged) > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Kerugian sebelumnya</span>
                    <span>− {formatCurrency(Number(ret.loss_charged))}</span>
                  </div>
                )}
                <div className="mt-1 flex justify-between border-t pt-1 font-semibold">
                  <span>Kerugian diajukan</span>
                  <span className="text-red-600">{formatCurrency(Math.max(0, unsettled))}</span>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label>Cost center yang menanggung</Label>
                <Select value={costCenterId} onValueChange={setCostCenterId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pilih cost center" />
                  </SelectTrigger>
                  <SelectContent>
                    {costCenters.map((c) => (
                      <SelectItem key={c.id} value={String(c.id)}>
                        {c.name}
                        {c.code ? ` (${c.code})` : ""} · sisa {formatCurrency(c.current_budget)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedCc && Number(selectedCc.current_budget) - unsettled < 0 && (
                  <p className="text-xs text-amber-600">
                    Budget cost center ini akan minus {formatCurrency(Number(selectedCc.current_budget) - unsettled)}.
                  </p>
                )}
              </div>
              <Preview>
                <p>Disetujui paralel oleh approver PO, lalu admin (final):</p>
                <p>
                  {approverPreview.map((a) => `${a.nama} (${a.type})`).join(", ") || "tidak ada approver PO"} → Admin
                </p>
              </Preview>
            </>
          )}

          {mode === "review_loss" && pendingLoss && (
            <>
              <div className="rounded-md border p-3 text-sm">
                <div className="flex justify-between font-semibold">
                  <span>Kerugian diajukan</span>
                  <span className="text-red-600">{formatCurrency(Number(pendingLoss.amount))}</span>
                </div>
                <div className="text-xs text-muted-foreground">
                  Beban: {pendingLoss.cost_centers?.name || `CC #${pendingLoss.cost_center_id}`} · diajukan{" "}
                  {pendingLoss.created_by_name}
                </div>
                <p className="mt-2 text-xs">{pendingLoss.reason}</p>
                <div className="mt-2">
                  <ReturnAttachmentStrip attachments={pendingLoss.attachments} />
                </div>
              </div>
              <ul className="space-y-1 text-xs">
                {(pendingLoss.approvals || []).map((s, i) => (
                  <li key={i} className="flex items-center justify-between rounded border px-2 py-1">
                    <span>
                      {s.nama} <span className="text-muted-foreground">({s.type})</span>
                    </span>
                    <span
                      className={cn(
                        s.status === "approved" && "text-emerald-600",
                        s.status === "rejected" && "text-red-600",
                        s.status === "pending" && "text-muted-foreground",
                      )}
                    >
                      {s.status === "approved" ? "Setuju" : s.status === "rejected" ? "Tolak" : "Menunggu"}
                    </span>
                  </li>
                ))}
              </ul>
              {myLossStep?.admin && !othersApproved && (
                <Preview tone="warn">Persetujuan final terkunci sampai semua approver menyetujui.</Preview>
              )}
              {!myLossStep && <Preview>Bukan giliran Anda di pengajuan ini.</Preview>}
            </>
          )}

          {mode === "cancel" && (
            <Preview tone="warn">
              Hanya untuk salah input: {fmt(Number(ret.qty_rejected))} {uom} kembali tercatat diterima sesuai dan
              kasus ditandai Dibatalkan.
            </Preview>
          )}

          {mode !== "decision" || decisionChoice === "tukar" ? (
            <div className="space-y-1.5">
              <Label htmlFor="rt-note">
                {mode === "reject_report" || mode === "cancel" || mode === "close_qty" || mode === "submit_loss"
                  ? "Alasan *"
                  : mode === "wrong_goods" && wrongMode === "kept"
                    ? "Alasan tidak dikembalikan *"
                    : "Catatan"}
              </Label>
              <Textarea id="rt-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          ) : null}

          {(
            [
              "receive_replacement",
              "wrong_goods",
              "add_settlement",
              "submit_loss",
              "request_accept",
              "verify_report",
              "close_qty",
            ] as ReturnDialogMode[]
          ).includes(mode) && (
            <ReturnPhotoField
              value={attachments}
              onChange={setAttachments}
              pathPrefix={`po-returns/${po.id}`}
              acceptDocs={mode === "add_settlement" || mode === "submit_loss" || mode === "close_qty"}
              required={
                mode === "wrong_goods" ||
                mode === "add_settlement" ||
                mode === "submit_loss" ||
                (mode === "receive_replacement" && wrongNow > 0)
              }
              title={
                mode === "add_settlement"
                  ? "Bukti transfer / potong tagihan"
                  : mode === "submit_loss"
                    ? "Bukti komunikasi dengan vendor"
                    : mode === "wrong_goods"
                      ? "Bukti serah terima / foto"
                      : "Lampiran / foto"
              }
            />
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Batal
          </Button>
          {mode === "decide_accept" ? (
            <>
              <Button variant="destructive" onClick={() => decideAccept(false)} disabled={busy}>
                <X className="mr-2 h-4 w-4" /> Tolak
              </Button>
              <Button onClick={() => decideAccept(true)} disabled={busy}>
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                Terima
              </Button>
            </>
          ) : mode === "review_loss" ? (
            <>
              <Button variant="destructive" onClick={() => decideLoss(false)} disabled={busy || !myLossStep}>
                <X className="mr-2 h-4 w-4" /> Tolak
              </Button>
              <Button
                onClick={() => decideLoss(true)}
                disabled={busy || !myLossStep || (myLossStep.admin && !othersApproved)}
              >
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                {myLossStep?.admin ? "Setujui Final" : "Setujui"}
              </Button>
            </>
          ) : (
            <Button
              onClick={submit}
              disabled={busy}
              variant={mode === "cancel" || mode === "reject_report" ? "destructive" : "default"}
            >
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
              {mode === "decision" && decisionChoice !== "tukar" ? "Lanjut" : "Simpan"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
