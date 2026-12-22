// src/components/petty-cash/PcBudgetWarning.tsx
//
// Peringatan RINGAN (tidak memblok apa pun) kalau nominal sebuah dokumen
// Petty Cash melebihi sisa budget departemen saat ini. Budget baru dipotong
// saat Tarik Dana (RPC create_petty_cash_sub_voucher, 0027) - di sana baru
// ditolak keras. Pengajuan/Voucher sendiri tetap boleh dikirim & disetujui;
// peringatan ini supaya requester & approver tahu lebih awal.
//
// Dipakai di form Input Pengajuan, PcDocumentInfoPanel (detail + dialog
// approval). Nominal yang dibandingkan ditentukan pcBudgetCheckAmount.

import { AlertTriangle } from "lucide-react";
import { formatCurrency } from "@/lib/utils";
import { roundMoney, sumMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

type CheckableDoc = {
  status?: string | null;
  total_amount?: number | null;
  closed_remainder?: unknown;
  petty_cash_sub_voucher?: { amount: number; status: string }[] | null;
};

/**
 * Nominal yang masih akan memotong budget, atau null kalau dokumen ini tidak
 * perlu dicek (sudah selesai/ditolak/dibatalkan, atau datanya tidak cukup):
 * - Pengajuan "In Approval": total pengajuan (setelah approve, pengecekan
 *   pindah ke Voucher-nya).
 * - Voucher "In Approval": total Voucher (belum ada tarikan).
 * - Voucher "Approved": sisa yang belum ditarik (total - tarikan yang tidak
 *   dibatalkan). Kalau sub-voucher tidak ikut di-join -> null, supaya tidak
 *   salah memperingatkan nominal yang budget-nya sudah terpotong.
 */
export function pcBudgetCheckAmount(
  kind: "pengajuan" | "voucher",
  doc: CheckableDoc | null | undefined,
): number | null {
  if (!doc || doc.total_amount == null) return null;
  if (doc.status === "In Approval") return Number(doc.total_amount);
  if (kind === "voucher" && doc.status === "Approved" && !doc.closed_remainder) {
    if (!doc.petty_cash_sub_voucher) return null;
    const drawn = sumMoney(
      doc.petty_cash_sub_voucher
        .filter((sv) => sv.status !== "Dibatalkan")
        .map((sv) => sv.amount),
    );
    return sumMoney([doc.total_amount, -drawn]);
  }
  return null;
}

export function PcBudgetWarning({
  amount,
  budgetRemaining,
  budgetName,
  amountLabel = "Total pengajuan",
  className,
}: {
  amount: number | null | undefined;
  budgetRemaining: number | null | undefined;
  budgetName?: string | null;
  amountLabel?: string;
  className?: string;
}) {
  if (amount == null || budgetRemaining == null) return null;
  const need = roundMoney(amount);
  const remaining = roundMoney(budgetRemaining);
  if (need <= remaining) return null;
  const shortfall = sumMoney([need, -remaining]);

  return (
    <div
      role="alert"
      className={cn(
        "flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
        className,
      )}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">Budget tidak mencukupi</p>
        <p className="text-xs">
          {amountLabel} {formatCurrency(need)} melebihi sisa budget
          {budgetName ? ` ${budgetName}` : ""} ({formatCurrency(remaining)}),
          kurang {formatCurrency(shortfall)}. Dokumen tetap bisa diproses, tapi
          Tarik Dana hanya bisa sebatas sisa budget sampai budget ditambah
          GA/Admin.
        </p>
      </div>
    </div>
  );
}
