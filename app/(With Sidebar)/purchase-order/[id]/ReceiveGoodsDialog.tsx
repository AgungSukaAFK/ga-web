"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Loader2, Check, AlertTriangle, Undo2, ArrowLeft, Info } from "lucide-react";
import { POItem, PoReturnLedgerLine, PoReturnReason, ReceiveRecord } from "@/type";
import { ChecklistRejection } from "@/services/purchaseOrderService";
import { ChecklistFloor } from "@/services/poReturnService";
import { ReturnPhotoField } from "@/components/po-return/ReturnPhotoField";
import { ReturnReasonPicker } from "@/components/po-return/ReturnBadges";
import {
  PO_RETURN_REASON_LABELS,
  RETURN_EPS,
  poLineLedger,
  reasonNeedsDesc,
  roundQty,
} from "@/lib/poReturn";
import { cn } from "@/lib/utils";

interface ReceiveGoodsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: POItem[];
  receiveRecord?: ReceiveRecord | null;
  /** Qty retur per baris PO (purchase_orders.return_ledger). */
  returnLedger?: PoReturnLedgerLine[] | null;
  /** Batas bawah "Diterima sesuai" per index baris PO (konfirmasi requester). */
  floors?: Record<number, ChecklistFloor>;
  /** Untuk path upload foto bukti. */
  poId?: number;
  // Qty diterima per baris PO yang punya part_number, urutannya sama dengan
  // `items` - BUKAN per part_number, karena PO bisa punya part_number kembar
  // (barang sama diinput 2x) yang qty diterimanya berbeda.
  onSubmit: (receivedQtys: number[], rejections: ChecklistRejection[]) => Promise<void>;
  isSubmitting: boolean;
}

interface Row {
  key: number;
  lineIndex: number; // index di `items`
  part_number: string;
  name: string;
  uom: string;
  ordered_qty: number;
  prevAccepted: number;
  returning: number; // Ro
  closed: number; // T + Rc
  returnClosed: number; // Rc
  capacity: number; // O - T - Rc - Ro
  floor: number;
  confirmed: number;
  received_qty: number;
  rejected_qty: number;
  reason: PoReturnReason | "";
  desc: string;
  note: string;
  attachments: ChecklistRejection["attachments"];
}

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");

const parseQty = (raw: string) => {
  const n = Number(String(raw).replace(",", "."));
  return Number.isFinite(n) ? Math.max(0, n) : 0;
};

// Modal checklist penerimaan barang - dipakai dari 2 tempat yang hasilnya
// harus konsisten: klik "Setujui" di step approval "Receiver", dan tombol
// "Terima Barang" manual (GA Receive). Default qty diterima = qty yang masih
// bisa datang; kalau `receiveRecord` sudah ada (mode edit), prefill dari situ.
// Kolom "Ditolak" membuat kasus retur (salah barang / rusak / spek beda) -
// lihat lib/poReturn.ts. Tanpa penolakan & tanpa retur, hasilnya sama
// persis dengan checklist lama.
export function ReceiveGoodsDialog({
  open,
  onOpenChange,
  items,
  receiveRecord,
  returnLedger,
  floors,
  poId,
  onSubmit,
  isSubmitting,
}: ReceiveGoodsDialogProps) {
  const [rows, setRows] = useState<Row[]>([]);
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [showErrors, setShowErrors] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep("form");
    setShowErrors(false);
    const ledger = poLineLedger({
      items,
      receive_record: receiveRecord,
      return_ledger: returnLedger,
    });
    setRows(
      ledger.map((line, key) => {
        const capacity = roundQty(Math.max(0, line.O - line.T - line.Rc - line.Ro));
        const floor = Math.min(floors?.[line.lineIndex]?.floor || 0, capacity);
        const hasRecord = line.recordIndex !== -1;
        return {
          key,
          lineIndex: line.lineIndex,
          part_number: line.part_number,
          name: line.part_name,
          uom: line.uom || "",
          ordered_qty: line.O,
          prevAccepted: line.A,
          returning: line.Ro,
          closed: roundQty(line.T + line.Rc),
          returnClosed: line.Rc,
          capacity,
          floor,
          confirmed: floors?.[line.lineIndex]?.confirmed || 0,
          received_qty: hasRecord ? Math.min(line.A, capacity) : capacity,
          rejected_qty: 0,
          reason: "",
          desc: "",
          note: "",
          attachments: [],
        };
      }),
    );
  }, [open]);

  const hasReturnData = rows.some((r) => r.returning > 0 || r.closed > 0);

  const update = (key: number, patch: Partial<Row>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const setReceived = (row: Row, raw: string) => {
    const value = parseQty(raw);
    const max = roundQty(row.capacity - row.rejected_qty);
    update(row.key, { received_qty: Math.min(value, Math.max(0, max)) });
  };

  const setRejected = (row: Row, raw: string) => {
    const value = parseQty(raw);
    const max = roundQty(row.capacity - row.received_qty);
    update(row.key, { rejected_qty: Math.min(value, Math.max(0, max)) });
  };

  const rejected = rows.filter((r) => r.rejected_qty > RETURN_EPS);

  // Batas bawah konfirmasi requester hanya dipakai kalau ada retur (PO
  // tanpa retur tetap seperti checklist lama).
  const floorOf = (row: Row) => (hasReturnData || row.rejected_qty > RETURN_EPS ? row.floor : 0);

  const rowErrors = (row: Row): string[] => {
    const errors: string[] = [];
    if (row.received_qty + RETURN_EPS < floorOf(row)) {
      errors.push(`Minimal ${fmt(row.floor)} - ${fmt(row.confirmed)} ${row.uom} sudah dikonfirmasi diterima requester.`);
    }
    if (row.rejected_qty > RETURN_EPS) {
      if (!row.reason) errors.push("Pilih alasan penolakan.");
      if (reasonNeedsDesc(row.reason) && !row.desc.trim()) errors.push("Isi barang yang sebenarnya datang.");
      if (!row.attachments.length) errors.push("Unggah minimal 1 foto bukti.");
    }
    return errors;
  };
  const invalid = rows.some((r) => rowErrors(r).length > 0);

  // Prediksi status PO - angka resmi dihitung database.
  const willBeFull = useMemo(
    () =>
      rows.every(
        (r) =>
          Math.abs(r.received_qty - (r.ordered_qty - r.returnClosed)) <= RETURN_EPS &&
          r.returning + r.rejected_qty <= RETURN_EPS,
      ),
    [rows],
  );

  const totalAccepted = roundQty(rows.reduce((s, r) => s + r.received_qty, 0));
  const totalRejected = roundQty(rejected.reduce((s, r) => s + r.rejected_qty, 0));

  const handlePrimary = async () => {
    if (invalid) {
      setShowErrors(true);
      return;
    }
    if (rejected.length && step === "form") {
      setStep("confirm");
      return;
    }
    await onSubmit(
      rows.map((r) => r.received_qty),
      rejected.map((r) => ({
        lineIndex: r.lineIndex,
        qty: r.rejected_qty,
        reason: r.reason as PoReturnReason,
        received_item_desc: r.desc,
        note: r.note,
        attachments: r.attachments,
      })),
    );
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !isSubmitting && onOpenChange(v)}>
      <DialogContent className="sm:max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {step === "confirm" ? "Konfirmasi Penerimaan & Retur" : "Checklist Penerimaan Barang"}
          </DialogTitle>
          <DialogDescription>
            {step === "confirm"
              ? "Periksa lagi barang yang ditolak - tiap baris menjadi satu kasus retur ke vendor."
              : "Isi qty yang diterima sesuai. Barang yang datang tapi salah / rusak / beda spesifikasi diisi di kolom Ditolak - otomatis dibuatkan retur ke vendor. Barang yang belum datang cukup tidak diisi (PO jadi Partial Receive dan checklist bisa diedit lagi)."}
          </DialogDescription>
        </DialogHeader>

        {step === "form" ? (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama Barang</TableHead>
                  <TableHead className="w-[80px] text-right">Qty PO</TableHead>
                  {hasReturnData && (
                    <>
                      <TableHead className="w-[90px] text-right">Sedang retur</TableHead>
                      <TableHead className="w-[80px] text-right">Ditutup</TableHead>
                    </>
                  )}
                  <TableHead className="w-[130px] text-right">Diterima sesuai</TableHead>
                  <TableHead className="w-[120px] text-right">Ditolak</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => {
                  const errors = showErrors ? rowErrors(row) : [];
                  const mismatch =
                    Math.abs(row.received_qty - row.capacity) > RETURN_EPS || row.rejected_qty > 0;
                  const expanded = row.rejected_qty > RETURN_EPS;
                  return (
                    <Fragment key={row.key}>
                      <TableRow
                        className={cn(
                          expanded
                            ? "bg-rose-50/70 dark:bg-rose-950/20"
                            : mismatch
                              ? "bg-amber-50 dark:bg-amber-950/30"
                              : "",
                          expanded && "border-b-0",
                        )}
                      >
                        <TableCell className="font-medium">
                          <div>{row.name}</div>
                          <div className="text-xs text-muted-foreground">{row.part_number}</div>
                        </TableCell>
                        <TableCell className="text-right">
                          {fmt(row.ordered_qty)} <span className="text-xs text-muted-foreground">{row.uom}</span>
                        </TableCell>
                        {hasReturnData && (
                          <>
                            <TableCell className="text-right">
                              {row.returning > 0 ? (
                                <span className="font-medium text-rose-600 dark:text-rose-400">{fmt(row.returning)}</span>
                              ) : (
                                <span className="text-muted-foreground">-</span>
                              )}
                            </TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              {row.closed > 0 ? fmt(row.closed) : "-"}
                            </TableCell>
                          </>
                        )}
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={floorOf(row)}
                            max={row.capacity}
                            step="any"
                            aria-label={`Qty diterima sesuai ${row.name}`}
                            className="ml-auto w-24 text-right"
                            value={row.received_qty}
                            onChange={(e) => setReceived(row, e.target.value)}
                          />
                          <div className="mt-0.5 text-[10px] text-muted-foreground">
                            maks {fmt(Math.max(0, row.capacity - row.rejected_qty))}
                            {floorOf(row) > 0 && ` · min ${fmt(floorOf(row))}`}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            aria-label={`Qty ditolak ${row.name}`}
                            className={cn(
                              "ml-auto w-20 text-right",
                              expanded && "border-rose-400 text-rose-700 dark:text-rose-300",
                            )}
                            value={row.rejected_qty || ""}
                            placeholder="0"
                            onChange={(e) => setRejected(row, e.target.value)}
                          />
                        </TableCell>
                      </TableRow>
                      {expanded && (
                        <TableRow className="bg-rose-50/70 hover:bg-rose-50/70 dark:bg-rose-950/20">
                          <TableCell colSpan={hasReturnData ? 6 : 4} className="pt-0">
                            <div className="grid gap-3 rounded-md border border-rose-200 bg-background p-3 dark:border-rose-900 md:grid-cols-2">
                              <div className="space-y-3">
                                <div className="space-y-1.5">
                                  <Label className="text-xs">Alasan ditolak *</Label>
                                  <ReturnReasonPicker
                                    value={row.reason}
                                    onChange={(reason) => update(row.key, { reason })}
                                  />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs" htmlFor={`desc-${row.key}`}>
                                    Barang yang sebenarnya datang{reasonNeedsDesc(row.reason) ? " *" : ""}
                                  </Label>
                                  <Input
                                    id={`desc-${row.key}`}
                                    placeholder="mis. Kabel NYM 2x1,5 (seharusnya 3x2,5)"
                                    value={row.desc}
                                    onChange={(e) => update(row.key, { desc: e.target.value })}
                                  />
                                </div>
                                <div className="space-y-1.5">
                                  <Label className="text-xs" htmlFor={`note-${row.key}`}>Catatan</Label>
                                  <Textarea
                                    id={`note-${row.key}`}
                                    rows={2}
                                    placeholder="Kondisi barang, info dari kurir, dll."
                                    value={row.note}
                                    onChange={(e) => update(row.key, { note: e.target.value })}
                                  />
                                </div>
                              </div>
                              <ReturnPhotoField
                                required
                                value={row.attachments}
                                onChange={(attachments) => update(row.key, { attachments })}
                                pathPrefix={`po-returns/${poId || "po"}`}
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      )}
                      {errors.length > 0 && (
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={hasReturnData ? 6 : 4} className="py-1.5">
                            <ul className="space-y-0.5 text-xs text-destructive">
                              {errors.map((e) => (
                                <li key={e} className="flex items-center gap-1.5">
                                  <AlertTriangle className="h-3 w-3" /> {e}
                                </li>
                              ))}
                            </ul>
                          </TableCell>
                        </TableRow>
                      )}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        ) : (
          <div className="space-y-2">
            {rejected.map((r) => (
              <div key={r.key} className="flex items-start gap-3 rounded-md border border-rose-200 bg-rose-50/60 p-3 text-sm dark:border-rose-900 dark:bg-rose-950/20">
                <Undo2 className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {r.name} · ditolak {fmt(r.rejected_qty)} {r.uom}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {PO_RETURN_REASON_LABELS[r.reason as PoReturnReason]}
                    {r.desc && ` · datang: ${r.desc}`} · {r.attachments.length} foto
                  </p>
                  <p className="mt-1 text-xs">
                    Diterima sesuai {fmt(r.received_qty)} {r.uom}. Qty ditolak tetap jadi utang vendor
                    sampai diganti, diterima apa adanya, atau ditutup.
                  </p>
                </div>
              </div>
            ))}
            <p className="flex items-start gap-1.5 rounded-md bg-muted/60 p-2.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Setelah disimpan, Purchasing / Finance / GA mendapat notifikasi untuk menentukan tindak lanjut
              (vendor kirim pengganti, terima apa adanya, atau tutup qty). Item di MR berstatus &quot;Retur ke
              Vendor&quot; selama menunggu.
            </p>
          </div>
        )}

        <div
          className={cn(
            "flex items-center gap-1.5 rounded-md px-3 py-2 text-xs",
            rejected.length
              ? "bg-rose-50 text-rose-700 dark:bg-rose-950/30 dark:text-rose-300"
              : willBeFull
                ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300"
                : "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-300",
          )}
        >
          {rejected.length ? (
            <Undo2 className="h-3.5 w-3.5" />
          ) : willBeFull ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          <span>
            {fmt(totalAccepted)} diterima sesuai
            {rejected.length > 0 &&
              ` · ${fmt(totalRejected)} ditolak → ${rejected.length} retur baru akan dibuat`}
            {` · PO ${willBeFull ? 'menjadi "Full Received"' : 'menjadi / tetap "Partial Receive"'}`}
          </span>
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          {step === "confirm" ? (
            <Button variant="outline" onClick={() => setStep("form")} disabled={isSubmitting}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Kembali
            </Button>
          ) : (
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
              Batal
            </Button>
          )}
          <Button
            onClick={handlePrimary}
            disabled={isSubmitting}
            className={rejected.length ? "bg-rose-600 hover:bg-rose-700 text-white" : undefined}
          >
            {isSubmitting ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : rejected.length ? (
              <Undo2 className="mr-2 h-4 w-4" />
            ) : (
              <Check className="mr-2 h-4 w-4" />
            )}
            {rejected.length
              ? step === "confirm"
                ? `Simpan & Buat ${rejected.length} Retur`
                : "Lanjut: Periksa Retur"
              : "Submit Penerimaan Barang"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
