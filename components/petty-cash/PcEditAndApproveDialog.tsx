// src/components/petty-cash/PcEditAndApproveDialog.tsx
//
// Dialog "Edit & Setujui" - approver bisa mengedit SELURUH field yang bisa
// diedit sebuah dokumen Petty Cash (Pengajuan/Voucher/Deklarasi) SEBELUM
// approve step dia sendiri. Versi sebelum edit otomatis dicatat sebagai
// entri baru di `revisions[]` oleh service pemanggil (lihat
// editAndApprove*Step di services/pettyCash*Service.ts, yang membangun
// patch-nya lewat buildEditAndApproveUpdate, lib/pcApprovalFlow.ts) - dialog
// ini sendiri cuma mengumpulkan nilai baru & memanggil `onSubmit`.
//
// Khusus Voucher (`paymentVoucherId` diisi): approver juga bisa mengganti
// Metode Pencairan (mis. Transfer -> Overbook), rekening pilihan = rekening
// tersimpan pemohon (fetchVoucherOwnerBankAccounts) atau isi manual.

"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { FileDropzone } from "@/components/file-dropzone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  RichMentionEditor,
  RichMentionEditorHandle,
} from "@/components/rich-mention-editor";
import { parseRichValue, stringifyRichContent } from "@/lib/rich-content";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import {
  PcItemsEditor,
  hasUnresolvedCoa,
} from "@/components/petty-cash/PcItemsEditor";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import {
  getAttachmentSizeError,
  getUploadErrorMessage,
} from "@/lib/attachments";
import {
  Attachment,
  BankAccount,
  PcPaymentInfo,
  PcBudgetAllocation,
  PettyCashPengajuanItem,
} from "@/type";
import { getLocalDateString } from "@/lib/utils";
import { sumMoney } from "@/lib/money";
import {
  buildPcBudgetRows,
  PcBudgetRow,
  validatePcBudgetRows,
} from "@/lib/pcBudget";
import { PcBudgetAllocationEditor } from "@/components/petty-cash/PcBudgetAllocationEditor";
import { fetchVoucherOwnerBankAccounts } from "@/services/pettyCashVoucherService";
import { EMPTY_PC_PAYMENT, validatePcPayment } from "@/lib/pcPayment";
import { PcPaymentMethodField } from "@/components/petty-cash/PcPaymentMethodField";
import { Loader2, X, PencilLine } from "lucide-react";

const WEEK_OPTIONS = [1, 2, 3, 4, 5];

export interface PcEditAndApproveEdits {
  needed_date?: string;
  week_of_month?: number | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
  // Cuma terisi kalau showBudget=true (Pengajuan/Voucher) - lihat
  // EditPengajuanEdits.budgets, services/pettyCashPengajuanService.ts.
  budgets?: PcBudgetRow[];
  // Cuma terisi utk Voucher (paymentVoucherId diisi).
  payment?: PcPaymentInfo;
}

interface PcEditAndApproveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  docLabel: string; // "Pengajuan" | "Voucher" | "Deklarasi"
  kode: string;
  companyCode: string; // dipakai nentuin coaMode/lockedCoa sama seperti saat dokumen dibuat
  showNeededDate?: boolean; // false utk Deklarasi (tidak punya needed_date)
  // true utk Pengajuan & Voucher - approver boleh ganti Budget atau
  // menambah budget lain. Deklarasi tidak punya budget sendiri.
  showBudget?: boolean;
  // Id Voucher - diisi HANYA utk docLabel "Voucher", menampilkan field
  // Metode Pencairan (rekening dimuat dari pemilik Voucher ini).
  paymentVoucherId?: number;
  initial: {
    needed_date?: string | Date;
    week_of_month?: number | null;
    notes: string | null;
    items: PettyCashPengajuanItem[];
    attachments: Attachment[];
    budget_id?: number | null;
    budget_allocations?: PcBudgetAllocation[] | null;
    payment?: PcPaymentInfo;
  };
  onSubmit: (edits: PcEditAndApproveEdits) => Promise<void> | void;
}

export function PcEditAndApproveDialog({
  open,
  onOpenChange,
  docLabel,
  kode,
  companyCode,
  showNeededDate = true,
  showBudget = false,
  paymentVoucherId,
  initial,
  onSubmit,
}: PcEditAndApproveDialogProps) {
  const showPayment = paymentVoucherId != null;
  const isLourdes = companyCode === "LOURDES";
  const [neededDate, setNeededDate] = useState(
    initial.needed_date
      ? new Date(initial.needed_date).toISOString().split("T")[0]
      : getLocalDateString(),
  );
  const [weekOfMonth, setWeekOfMonth] = useState<number | null>(
    initial.week_of_month ?? null,
  );
  const [notes, setNotes] = useState(initial.notes ?? "");
  const notesEditorRef = useRef<RichMentionEditorHandle>(null);
  const [items, setItems] = useState<PettyCashPengajuanItem[]>(initial.items);
  const [attachments, setAttachments] = useState<Attachment[]>(
    initial.attachments ?? [],
  );
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const totalAmount = sumMoney(items.map((i) => i.subtotal));
  const [budgets, setBudgets] = useState<PcBudgetRow[]>(() =>
    buildPcBudgetRows({ ...initial, total: totalAmount }),
  );
  const [payment, setPayment] = useState<PcPaymentInfo>(
    initial.payment ?? EMPTY_PC_PAYMENT,
  );
  const [ownerAccounts, setOwnerAccounts] = useState<BankAccount[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);

  useEffect(() => {
    if (!open || paymentVoucherId == null) return;
    setLoadingAccounts(true);
    fetchVoucherOwnerBankAccounts(paymentVoucherId)
      .then(setOwnerAccounts)
      .catch(() => setOwnerAccounts([]))
      .finally(() => setLoadingAccounts(false));
  }, [open, paymentVoucherId]);

  const handleFileUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const sizeError = getAttachmentSizeError(file);
    if (sizeError) {
      return toast.error("Ukuran file terlalu besar", {
        description: sizeError,
      });
    }
    setUploading(true);
    try {
      const fileExt = file.name.split(".").pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`;
      const filePath = `petty-cash-edit-approve/${fileName}`;
      const result = await uploadAttachmentDirect(file, filePath);
      if (!result.success) throw new Error(result.message);
      setAttachments((prev) => [...prev, { url: result.url, name: file.name }]);
    } catch (error: any) {
      toast.error("Gagal mengunggah file", {
        description: getUploadErrorMessage(error),
      });
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (items.length === 0) return toast.error("Minimal harus ada 1 barang.");
    if (items.some((it) => !it.part_name.trim()))
      return toast.error("Nama barang wajib diisi untuk semua baris.");
    if (items.some((it) => !it.qty || it.qty <= 0))
      return toast.error("Qty setiap barang wajib diisi dan lebih dari 0.");
    if (hasUnresolvedCoa(items))
      return toast.error("Setiap barang wajib punya company (GMI/GIS).");
    // Bukti Deklarasi wajib - tidak boleh dikosongkan. Deklarasi lama yang
    // memang tanpa bukti tetap bisa diproses.
    if (
      docLabel === "Deklarasi" &&
      attachments.length === 0 &&
      (initial.attachments ?? []).length > 0
    )
      return toast.error("Bukti struk/nota wajib dilampirkan.");
    if (showBudget) {
      const budgetError = validatePcBudgetRows(budgets, totalAmount);
      if (budgetError) return toast.error(budgetError);
    }
    if (showPayment) {
      const paymentError = validatePcPayment(payment);
      if (paymentError) return toast.error(paymentError);
    }

    setSubmitting(true);
    try {
      await onSubmit({
        needed_date: showNeededDate ? neededDate : undefined,
        week_of_month: showNeededDate ? weekOfMonth : initial.week_of_month,
        notes: notes.trim() || null,
        items,
        attachments,
        budgets: showBudget ? budgets : undefined,
        payment: showPayment ? payment : undefined,
      });
      onOpenChange(false);
    } catch (error: any) {
      toast.error("Gagal menyimpan & menyetujui", {
        description: error.message,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilLine className="h-5 w-5 text-primary" />
            Edit & Setujui {docLabel}
          </DialogTitle>
          <DialogDescription>
            {kode} - perubahan di sini akan dicatat sebagai revisi baru dan
            langsung menyetujui giliran approval Anda.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {showNeededDate && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Tanggal Dibutuhkan</Label>
                <Input
                  type="date"
                  value={neededDate}
                  onChange={(e) => setNeededDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Minggu ke-</Label>
                <SearchableSelect
                  value={weekOfMonth ? String(weekOfMonth) : ""}
                  onValueChange={(val) => setWeekOfMonth(Number(val))}
                >
                  <SearchableSelectTrigger>
                    <SearchableSelectValue placeholder="Pilih minggu" />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    {WEEK_OPTIONS.map((w) => (
                      <SearchableSelectItem key={w} value={String(w)}>
                        Minggu ke-{w}
                      </SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label>Catatan</Label>
            <RichMentionEditor
              ref={notesEditorRef}
              initialContent={parseRichValue(notes)}
              onChange={() =>
                setNotes(
                  notesEditorRef.current?.isEmpty()
                    ? ""
                    : stringifyRichContent(
                        notesEditorRef.current?.getJSON() ?? { type: "doc" },
                      ),
                )
              }
            />
          </div>

          {showPayment && (
            <PcPaymentMethodField
              value={payment}
              onChange={setPayment}
              accounts={ownerAccounts}
              loadingAccounts={loadingAccounts}
              allowManualAccount
              disabled={submitting}
              hint="Pilihan pemohon saat Buat Voucher - ganti kalau pencairannya harus lewat cara lain."
            />
          )}

          <div className="space-y-2">
            <Label>Daftar Barang</Label>
            <PcItemsEditor
              initialItems={items}
              onChange={setItems}
              coaMode={isLourdes ? "choose" : "locked"}
              lockedCoa={isLourdes ? null : (companyCode as "GMI" | "GIS")}
              coaSearchFilter={isLourdes ? null : (companyCode as "GMI" | "GIS")}
            />
          </div>

          {/* Setelah Daftar Barang: total yang dibagi ikut barangnya. */}
          {showBudget && (
            <PcBudgetAllocationEditor
              value={budgets}
              onChange={setBudgets}
              total={totalAmount}
              companyCode={companyCode}
              disabled={submitting}
            />
          )}

          <div className="space-y-2">
            <Label>Lampiran</Label>
            <FileDropzone
              camera
              id="edit-approve-file-upload"
              onFiles={handleFileUpload}
              loading={uploading}
            />
            {attachments.length > 0 && (
              <div className="grid gap-2 pt-1">
                {attachments.map((file, index) => (
                  <div
                    key={index}
                    className="flex items-center justify-between p-2 bg-background border rounded-md text-sm"
                  >
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary hover:underline truncate max-w-[85%]"
                    >
                      {file.name}
                    </a>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:text-destructive/80"
                      onClick={() =>
                        setAttachments((prev) =>
                          prev.filter((_, i) => i !== index),
                        )
                      }
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Batal
          </Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Simpan & Setujui
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
