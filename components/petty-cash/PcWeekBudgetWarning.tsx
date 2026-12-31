// src/components/petty-cash/PcWeekBudgetWarning.tsx
//
// Peringatan RINGAN (tidak memblok) kalau budget mingguan di minggu tujuan
// sebuah Pengajuan sudah habis / tidak cukup. Yang dihitung: tarikan di minggu
// itu + Pengajuan/Voucher lain yang juga butuh dana di minggu itu. Penolakan
// kerasnya baru di Tarik Dana (0037_petty_cash_budget_tahunan.sql).
// Dipakai form Input Pengajuan & PcDocumentInfoPanel (approver).

"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import {
  BudgetWeekOutlook,
  formatWeekRange,
  getDrawDate,
  getWeekStart,
} from "@/lib/pcBudgetPeriod";
import { sumMoney } from "@/lib/money";
import { formatCurrency } from "@/lib/utils";
import {
  BudgetDocRef,
  fetchBudgetWeekOutlooks,
} from "@/services/pettyCashBudgetService";

/** Kondisi mingguan beberapa budget. `outlooks` null selama dimuat. */
export function useBudgetWeekOutlooks(
  budgetIds: number[],
  date: string | null | undefined,
  exclude?: BudgetDocRef,
): { outlooks: Map<number, BudgetWeekOutlook> | null; failed: boolean } {
  const [state, setState] = useState<{
    outlooks: Map<number, BudgetWeekOutlook> | null;
    failed: boolean;
  }>({ outlooks: null, failed: false });
  const weekStart = date ? getWeekStart(date) : null;
  const idsKey = budgetIds.join(",");
  const docType = exclude?.docType;
  const docId = exclude?.id;

  useEffect(() => {
    setState({ outlooks: null, failed: false });
    if (!idsKey || !weekStart) return;
    let active = true;
    fetchBudgetWeekOutlooks(
      idsKey.split(",").map(Number),
      weekStart,
      docType && docId ? { docType, id: docId } : undefined,
    )
      .then((outlooks) => active && setState({ outlooks, failed: false }))
      .catch(() => active && setState({ outlooks: null, failed: true }));
    return () => {
      active = false;
    };
  }, [idsKey, weekStart, docType, docId]);

  return state;
}

export function useBudgetWeekOutlook(
  budgetId: number | null | undefined,
  date: string | null | undefined,
  exclude?: BudgetDocRef,
): { outlook: BudgetWeekOutlook | null; failed: boolean } {
  const { outlooks, failed } = useBudgetWeekOutlooks(
    budgetId ? [budgetId] : [],
    date,
    exclude,
  );
  return { outlook: outlooks?.get(budgetId ?? 0) ?? null, failed };
}

export function PcWeekBudgetWarning({
  amount,
  outlook,
}: {
  amount: number;
  outlook: BudgetWeekOutlook | null;
}) {
  if (!outlook) return null;
  const { limit, drawn, queued, queuedCount, available } = outlook;
  const isEmpty = available <= 0;
  if (!isEmpty && amount <= available) return null;

  return (
    <div
      role="alert"
      className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300"
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0 space-y-1">
        <p className="font-medium">
          Budget minggu {formatWeekRange(outlook.week)}{" "}
          {isEmpty ? "sudah habis" : "tidak cukup"}
        </p>
        <p className="text-xs">
          Budget {formatCurrency(limit)}, sudah ditarik {formatCurrency(drawn)},
          dipesan {queuedCount} dokumen lain {formatCurrency(queued)}. Tersisa{" "}
          {formatCurrency(Math.max(0, available))}
          {amount > 0 &&
            `, kurang ${formatCurrency(sumMoney([amount, -Math.max(0, available)]))}`}
          .
        </p>
        <p className="text-xs">
          Dokumen tetap bisa diproses, tapi Tarik Dana bisa ditolak di minggu
          itu. Pertimbangkan minggu lain, tarik bertahap, atau minta approver
          menambah budget lain.
        </p>
      </div>
    </div>
  );
}

/** Versi untuk dokumen yang sudah ada (approver & halaman detail). */
export function PcDocWeekBudgetWarning({
  doc,
  budgetId,
  neededDate,
  amount,
}: {
  doc: BudgetDocRef;
  budgetId: number;
  neededDate: string;
  amount: number;
}) {
  const { outlook } = useBudgetWeekOutlook(
    budgetId,
    getDrawDate(neededDate),
    doc,
  );
  return <PcWeekBudgetWarning amount={amount} outlook={outlook} />;
}
