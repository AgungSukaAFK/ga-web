"use client";

import { useEffect, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Info, Loader2, Undo2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { Attachment, PoReturnReason } from "@/type";
import { RETURN_EPS, reasonNeedsDesc, roundQty } from "@/lib/poReturn";
import { createLateReturn, reportMismatch } from "@/services/poReturnService";
import { ReturnPhotoField } from "./ReturnPhotoField";
import { ReturnReasonPicker } from "./ReturnBadges";

export interface NewReturnCandidate {
  key: string;
  label: string;
  poId: number;
  kodePo: string;
  mrId: number | null;
  lineIndex: number;
  orderIndex?: number;
  /** Batas qty (sudah diterima & belum dikonfirmasi requester). */
  max: number;
  uom: string;
}

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");

/**
 * Retur susulan (GA / requester vendor Site / admin, dari detail PO) atau
 * laporan "Tidak Sesuai" (requester, dari detail MR - belum ada efek qty
 * sampai GA verifikasi).
 */
export function NewReturnDialog({
  open,
  onOpenChange,
  kind,
  candidates,
  defaultKey,
  actor,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: "late" | "report";
  candidates: NewReturnCandidate[];
  defaultKey?: string;
  actor: { id: string; name: string };
  onDone: () => Promise<void> | void;
}) {
  const [key, setKey] = useState("");
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<PoReturnReason | "">("");
  const [desc, setDesc] = useState("");
  const [note, setNote] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKey(defaultKey || candidates[0]?.key || "");
    setQty("");
    setReason("");
    setDesc("");
    setNote("");
    setAttachments([]);
  }, [open]);

  const c = candidates.find((x) => x.key === key);
  const q = Number(String(qty).replace(",", ".")) || 0;

  const submit = async () => {
    if (!c) return toast.error("Pilih barang yang diretur.");
    if (q <= RETURN_EPS) return toast.error("Qty harus lebih dari 0.");
    if (q > c.max + RETURN_EPS) return toast.error(`Qty maksimal ${fmt(c.max)} ${c.uom}.`);
    if (!reason) return toast.error("Pilih alasan.");
    if (reasonNeedsDesc(reason) && !desc.trim()) return toast.error("Isi barang yang sebenarnya datang.");
    if (!attachments.length) return toast.error("Unggah minimal 1 foto bukti.");
    setBusy(true);
    try {
      const input = {
        lineIndex: c.lineIndex,
        qty: roundQty(q),
        reason,
        received_item_desc: desc,
        note,
        attachments,
      };
      if (kind === "late") {
        await createLateReturn({ id: c.poId, mr_id: c.mrId }, input, actor);
        toast.success("Retur susulan dibuat - item MR jadi \"Retur ke Vendor\".");
      } else {
        await reportMismatch(
          { ...input, poId: c.poId, mrId: c.mrId as number, orderIndex: c.orderIndex as number },
          actor,
        );
        toast.success("Laporan terkirim ke GA untuk diverifikasi.");
      }
      onOpenChange(false);
      await onDone();
    } catch (err: any) {
      toast.error("Gagal menyimpan", { description: err?.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="sm:max-w-lg max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{kind === "late" ? "Retur Susulan" : "Laporkan Barang Tidak Sesuai"}</DialogTitle>
          <DialogDescription>
            {kind === "late"
              ? "Untuk barang yang terlanjur dicatat diterima tapi ternyata salah / rusak / beda spesifikasi."
              : "Barang yang Anda terima tidak sesuai permintaan? Laporkan ke GA - qty-nya diretur ke vendor setelah diverifikasi."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {candidates.length > 1 ? (
            <div className="space-y-1.5">
              <Label>Barang</Label>
              <Select value={key} onValueChange={setKey}>
                <SelectTrigger>
                  <SelectValue placeholder="Pilih barang" />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((x) => (
                    <SelectItem key={x.key} value={x.key}>
                      {x.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            c && (
              <p className="rounded-md border px-3 py-2 text-sm">
                <span className="font-medium">{c.label}</span>
              </p>
            )
          )}

          <div className="space-y-1.5">
            <Label htmlFor="nr-qty">Qty tidak sesuai</Label>
            <div className="flex items-center gap-2">
              <Input
                id="nr-qty"
                type="number"
                inputMode="decimal"
                step="any"
                min={0}
                max={c?.max}
                className="w-32"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
              <span className="text-sm text-muted-foreground">{c?.uom}</span>
              {c && (
                <button
                  type="button"
                  className="text-xs text-primary underline-offset-2 hover:underline"
                  onClick={() => setQty(String(roundQty(c.max)))}
                >
                  maks {fmt(c.max)}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Alasan *</Label>
            <ReturnReasonPicker value={reason} onChange={setReason} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="nr-desc">Barang yang sebenarnya datang{reasonNeedsDesc(reason) ? " *" : ""}</Label>
            <Input
              id="nr-desc"
              placeholder="mis. merek / tipe / ukuran yang datang"
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="nr-note">Catatan</Label>
            <Textarea id="nr-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          <ReturnPhotoField
            required
            value={attachments}
            onChange={setAttachments}
            pathPrefix={`po-returns/${c?.poId || "po"}`}
          />

          {kind === "late" && c && q > 0 && (
            <p className="flex items-start gap-1.5 rounded-md bg-muted/70 p-2.5 text-xs text-muted-foreground">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {fmt(q)} {c.uom} dikeluarkan dari &quot;diterima&quot; PO {c.kodePo} dan menjadi utang vendor. PO akan
              menjadi Partial Receive sampai retur selesai.
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Batal
          </Button>
          <Button onClick={submit} disabled={busy || !candidates.length} className="bg-rose-600 hover:bg-rose-700 text-white">
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Undo2 className="mr-2 h-4 w-4" />}
            {kind === "late" ? "Buat Retur" : "Kirim Laporan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
