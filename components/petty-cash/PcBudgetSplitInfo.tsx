// src/components/petty-cash/PcBudgetSplitInfo.tsx
//
// Rincian dokumen yang ditanggung lebih dari satu budget: jatah, yang sudah
// ditarik, & saldo tiap budget. Dipakai PcDocumentInfoPanel, menggantikan
// PcBudgetWarning yang cuma bisa membandingkan satu budget. Peringatannya
// sama-sama RINGAN, tidak memblok apa pun.

"use client";

import { useEffect, useState } from "react";
import {
  BudgetDocRef,
  fetchBudgetsByIds,
  fetchVoucherBudgetStatus,
} from "@/services/pettyCashBudgetService";
import { roundMoney, sumMoney } from "@/lib/money";
import { cn, formatCurrency } from "@/lib/utils";
import { getAvailableBudget } from "@/lib/pcBudget";
import { PcBudgetAllocation } from "@/type";
import { formatWeekRange, getDrawDate } from "@/lib/pcBudgetPeriod";
import { useBudgetWeekOutlooks } from "./PcWeekBudgetWarning";
import { AlertTriangle } from "lucide-react";

export function PcBudgetSplitInfo({
  allocations,
  voucherId,
  checkBalance,
  neededDate,
  doc,
}: {
  allocations: PcBudgetAllocation[];
  /** Diisi utk Voucher - menampilkan berapa yang sudah ditarik per budget. */
  voucherId?: number;
  /** false = dokumen tidak akan menarik dana lagi, saldo tidak dicek. */
  checkBalance: boolean;
  neededDate?: string | null;
  /** Dokumen ini - tidak dihitung sbg antrean minggu tujuannya. */
  doc?: BudgetDocRef;
}) {
  const [status, setStatus] = useState<
    Map<number, { balance: number; free: number; used: number }>
  >(new Map());
  const ids = allocations.map((a) => a.budget_id).join(",");

  useEffect(() => {
    let active = true;
    const load = voucherId
      ? fetchVoucherBudgetStatus(voucherId).then((rows) =>
          rows.map(
            (r) =>
              [
                r.budget_id,
                {
                  balance: r.current_budget,
                  free: sumMoney([r.current_budget, -r.reserved]),
                  used: r.used,
                },
              ] as const,
          ),
        )
      : fetchBudgetsByIds(ids.split(",").map(Number)).then((rows) =>
          rows.map(
            (b) =>
              [
                b.id,
                {
                  balance: Number(b.current_budget),
                  free: getAvailableBudget(b),
                  used: 0,
                },
              ] as const,
          ),
        );
    // Saldo cuma pelengkap - kalau gagal, pembagiannya tetap tampil.
    load
      .then((entries) => active && setStatus(new Map(entries)))
      .catch(() => active && setStatus(new Map()));
    return () => {
      active = false;
    };
  }, [ids, voucherId]);

  // Yang dipakai adalah budget MINGGUAN tiap budget di minggu tujuan.
  const { outlooks } = useBudgetWeekOutlooks(
    checkBalance ? allocations.map((a) => a.budget_id) : [],
    neededDate ? getDrawDate(neededDate) : null,
    doc,
  );

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">
        Pembagian Budget ({allocations.length} budget)
      </p>
      <ul className="divide-y rounded-md border">
        {allocations.map((a, i) => {
          const s = status.get(a.budget_id);
          const pending = s
            ? Math.max(0, sumMoney([a.amount, -s.used]))
            : roundMoney(a.amount);
          const outlook = outlooks?.get(a.budget_id);
          const weekLeft = outlook ? Math.max(0, outlook.available) : null;
          const available = s ? Math.min(s.free, weekLeft ?? s.free) : 0;
          const short = checkBalance && !!s && pending > roundMoney(available);
          return (
            <li
              key={a.budget_id}
              className="flex items-start justify-between gap-3 px-3 py-2 text-sm"
            >
              <div className="min-w-0">
                <p className="font-medium break-words">
                  {a.name}
                  <span className="ml-2 text-xs font-normal text-muted-foreground">
                    {i === 0 ? "Utama" : "Tambahan"}
                  </span>
                </p>
                {s && (
                  <p
                    className={cn(
                      "flex items-center gap-1 text-xs",
                      short
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-muted-foreground",
                    )}
                  >
                    {short && <AlertTriangle className="h-3 w-3 shrink-0" />}
                    {weekLeft != null &&
                      outlook &&
                      `Sisa minggu ${formatWeekRange(outlook.week)} ${formatCurrency(weekLeft)} · `}
                    Saldo tahunan {formatCurrency(s.balance)}
                    {s.used > 0 && ` · sudah ditarik ${formatCurrency(s.used)}`}
                    {short &&
                      ` · kurang ${formatCurrency(sumMoney([pending, -available]))}`}
                  </p>
                )}
              </div>
              <span className="shrink-0 font-semibold tabular-nums">
                {formatCurrency(a.amount)}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
