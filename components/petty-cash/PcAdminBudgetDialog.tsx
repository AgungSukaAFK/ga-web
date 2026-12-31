// src/components/petty-cash/PcAdminBudgetDialog.tsx
//
// "Ubah Budget" (admin only) - mengganti/membagi budget Pengajuan/Voucher
// kapan saja, status apa pun, tanpa giliran approval. Voucher yang dananya
// sudah ditarik: potongannya ikut dipindah ke budget baru oleh RPC
// admin_set_petty_cash_budget (0036_petty_cash_multi_budget.sql).

"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PcBudgetAllocationEditor } from "@/components/petty-cash/PcBudgetAllocationEditor";
import {
  adminSetDocumentBudget,
  fetchVoucherBudgetStatus,
} from "@/services/pettyCashBudgetService";
import { buildPcBudgetRows, PcBudgetRow, validatePcBudgetRows } from "@/lib/pcBudget";
import { toast } from "@/lib/toast";
import { PcBudgetAllocation } from "@/type";
import { Loader2, Wallet } from "lucide-react";

export interface PcAdminBudgetDoc {
  docType: "pengajuan" | "voucher";
  id: number;
  kode: string;
  companyCode: string;
  department: string;
  neededDate: string | Date;
  total: number;
  budget_id: number | null;
  budget_allocations?: PcBudgetAllocation[] | null;
}

export function PcAdminBudgetDialog({
  open,
  onOpenChange,
  doc,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc: PcAdminBudgetDoc;
  onSaved: () => Promise<void> | void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Wallet className="h-5 w-5 text-primary" /> Ubah Budget (Admin)
          </DialogTitle>
          <DialogDescription>
            {doc.kode} - berlaku di status apa pun. Dana yang sudah ditarik ikut
            dipindah dari budget lama ke budget baru.
          </DialogDescription>
        </DialogHeader>
        {/* Di-mount per buka, supaya form selalu mulai dari data terbaru. */}
        {open && (
          <BudgetForm doc={doc} onClose={() => onOpenChange(false)} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function BudgetForm({
  doc,
  onClose,
  onSaved,
}: {
  doc: PcAdminBudgetDoc;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}) {
  const [rows, setRows] = useState<PcBudgetRow[]>(() => buildPcBudgetRows(doc));
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [used, setUsed] = useState<Record<number, number>>({});

  useEffect(() => {
    if (doc.docType !== "voucher") return;
    fetchVoucherBudgetStatus(doc.id)
      .then((status) =>
        setUsed(Object.fromEntries(status.map((s) => [s.budget_id, s.used]))),
      )
      .catch(() => setUsed({}));
  }, [doc.docType, doc.id]);

  const handleSave = async () => {
    if (!rows[0]?.budget_id) return toast.error("Pilih budget dulu.");
    const error = validatePcBudgetRows(rows, doc.total);
    if (error) return toast.error(error);
    setSaving(true);
    try {
      await adminSetDocumentBudget(
        doc.docType,
        doc.id,
        rows.map((r) => ({
          budget_id: r.budget_id as number,
          amount: rows.length > 1 ? r.amount : doc.total,
        })),
        reason.trim(),
      );
      toast.success(`Budget ${doc.kode} berhasil diubah.`);
      onClose();
      await onSaved();
    } catch (err: any) {
      toast.error("Gagal mengubah budget", { description: err.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="space-y-4">
        <PcBudgetAllocationEditor
          value={rows}
          onChange={setRows}
          total={doc.total}
          companyCode={doc.companyCode}
          department={doc.department}
          neededDate={String(doc.neededDate).slice(0, 10)}
          doc={doc}
          alreadyUsed={used}
          disabled={saving}
        />
        <div className="space-y-2">
          <Label htmlFor="pc-admin-budget-reason">
            Alasan <span className="text-destructive">*</span>
          </Label>
          <Textarea
            id="pc-admin-budget-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Contoh: budget utama tidak cukup, kekurangannya dibebankan ke budget lain..."
            rows={2}
            disabled={saving}
          />
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          Batal
        </Button>
        <Button onClick={handleSave} disabled={saving || !reason.trim()}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Simpan Budget
        </Button>
      </DialogFooter>
    </>
  );
}
