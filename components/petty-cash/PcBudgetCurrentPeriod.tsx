// src/components/petty-cash/PcBudgetCurrentPeriod.tsx
//
// Ringkasan bulan & minggu yang sedang berjalan sebuah Budget Petty Cash -
// tampil di bawah tiap baris tabel Budgeting. Rincian setahun penuh ada di
// PcBudgetPeriodDialog.

import {
  buildBudgetMonths,
  formatBudgetMonth,
  formatWeekRange,
  getBudgetYear,
  getJakartaToday,
  getWeekStart,
  sumWeekUsage,
  WeekUsageMap,
} from "@/lib/pcBudgetPeriod";
import { sumMoney } from "@/lib/money";
import { cn, formatCurrency } from "@/lib/utils";
import { PettyCashBudget } from "@/type";

function PeriodLine({
  label,
  hint,
  amount,
  usage,
}: {
  label: string;
  hint: string;
  amount: number;
  /** null = belum/gagal dimuat. */
  usage: { used: number; reserved: number } | null;
}) {
  const left = usage && sumMoney([amount, -usage.used, -usage.reserved]);
  const items = [
    { label: "Budget", value: amount },
    { label: "Terpakai", value: usage?.used },
    { label: "Menunggu bayar", value: usage?.reserved },
    { label: "Sisa", value: left },
  ];
  return (
    <div className="space-y-1">
      <p className="text-xs font-medium">
        {label} <span className="font-normal text-muted-foreground">{hint}</span>
      </p>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {items.map((item) => (
          <div key={item.label} className="flex gap-1.5">
            <dt className="text-muted-foreground">{item.label}</dt>
            <dd
              className={cn(
                "font-medium tabular-nums",
                item.label === "Sisa" && left != null && left < 0 && "text-destructive",
              )}
            >
              {item.value == null ? "-" : formatCurrency(item.value)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PcBudgetCurrentPeriod({
  budget,
  usage,
}: {
  budget: PettyCashBudget;
  /** undefined = belum/gagal dimuat. */
  usage: WeekUsageMap | undefined;
}) {
  const today = getJakartaToday();
  const months = buildBudgetMonths(Number(budget.initial_budget), budget.year);
  const weekStart = getWeekStart(today);
  const month = months.find((m) => m.weeks.some((w) => w.start === weekStart));
  const week = month?.weeks.find((w) => w.start === weekStart);

  if (!month || !week) {
    return (
      <p className="text-xs text-muted-foreground">
        {formatCurrency(months[0].amount)} per bulan. Budget {budget.year}{" "}
        {budget.year > getBudgetYear(today) ? "belum berjalan" : "sudah lewat"}.
      </p>
    );
  }
  return (
    <div className="flex flex-wrap gap-x-12 gap-y-3">
      <PeriodLine
        label={`Bulan ini: ${formatBudgetMonth(month.month)}`}
        hint={`(${month.weeks.length} minggu)`}
        amount={month.amount}
        usage={
          usage ? sumWeekUsage(usage, month.weeks.map((w) => w.start)) : null
        }
      />
      <PeriodLine
        label={`Minggu ini: ke-${week.no}`}
        hint={`(${formatWeekRange(week)})`}
        amount={week.amount}
        usage={usage ? sumWeekUsage(usage, [week.start]) : null}
      />
    </div>
  );
}
