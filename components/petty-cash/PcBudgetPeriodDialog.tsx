// src/components/petty-cash/PcBudgetPeriodDialog.tsx
//
// Detail Budget Petty Cash (halaman Budgeting): cakupan, saldo, & rincian
// tahunan -> bulanan -> mingguan beserta pemakaiannya. Nominalnya dihitung dari budget tahunan,
// lihat lib/pcBudgetPeriod.ts.

"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  buildBudgetMonths,
  formatBudgetMonth,
  formatWeekRange,
  getJakartaToday,
  getWeekStart,
  sumWeekUsage,
  WeekUsageMap,
} from "@/lib/pcBudgetPeriod";
import { sumMoney } from "@/lib/money";
import { toast } from "@/lib/toast";
import { cn, formatCurrency } from "@/lib/utils";
import { fetchBudgetWeekUsage } from "@/services/pettyCashBudgetService";
import { PettyCashBudget } from "@/type";
import { Loader2 } from "lucide-react";

export function PcBudgetPeriodDialog({
  budget,
  onOpenChange,
}: {
  /** null = dialog tertutup. */
  budget: PettyCashBudget | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [usage, setUsage] = useState<WeekUsageMap | null>(null);
  const budgetId = budget?.id ?? null;

  useEffect(() => {
    setUsage(null);
    if (!budgetId) return;
    let active = true;
    fetchBudgetWeekUsage([budgetId])
      .then(
        (rows) =>
          active && setUsage(new Map(rows.map((r) => [r.week_start, r]))),
      )
      .catch((error: any) => {
        if (active)
          toast.error("Gagal memuat pemakaian budget", {
            description: error.message,
          });
      });
    return () => {
      active = false;
    };
  }, [budgetId]);

  const months = budget
    ? buildBudgetMonths(Number(budget.initial_budget), budget.year)
    : [];
  const currentWeek = getWeekStart(getJakartaToday());

  const amountCells = (amount: number, used: { used: number; reserved: number } | null) => {
    const left = used && sumMoney([amount, -used.used, -used.reserved]);
    return (
      <>
        <TableCell className="text-right tabular-nums">
          {formatCurrency(amount)}
        </TableCell>
        <TableCell className="text-right tabular-nums">
          {used ? formatCurrency(used.used) : "-"}
        </TableCell>
        <TableCell className="text-right tabular-nums">
          {used ? formatCurrency(used.reserved) : "-"}
        </TableCell>
        <TableCell
          className={cn(
            "text-right tabular-nums",
            left != null && left < 0 && "text-destructive",
          )}
        >
          {left == null ? "-" : formatCurrency(left)}
        </TableCell>
      </>
    );
  };

  return (
    <Dialog open={!!budget} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {budget?.name} {budget?.year}
            {budget?.is_active === false && (
              <Badge variant="secondary">Nonaktif</Badge>
            )}
            {budget && !usage && <Loader2 className="h-4 w-4 animate-spin" />}
          </DialogTitle>
          <DialogDescription>
            {budget?.company_code ?? "-"} · Departemen:{" "}
            {budget?.departments?.join(", ") || "-"} · Site:{" "}
            {budget?.sites?.join(", ") || "Tanpa site"}
          </DialogDescription>
        </DialogHeader>
        {budget && (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Budget Tahunan", value: budget.initial_budget },
              {
                label: "Terpakai",
                value: sumMoney([budget.initial_budget, -budget.current_budget]),
              },
              { label: "Menunggu Bayar", value: budget.reserved_budget ?? 0 },
              { label: "Sisa Budget", value: budget.current_budget },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border p-3">
                <dt className="text-xs text-muted-foreground">{s.label}</dt>
                <dd className="font-semibold tabular-nums">
                  {formatCurrency(s.value)}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <p className="text-xs text-muted-foreground">
          Terpakai = sudah dibayar Finance, dicatat di minggu dananya ditarik.
          Sisa Budget di atas belum dikurangi yang menunggu bayar, sisa per
          bulan & minggu di bawah sudah. Minggu dihitung Senin-Minggu dan masuk
          ke bulan tempat hari Seninnya.
        </p>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Periode</TableHead>
                <TableHead className="text-right">Budget</TableHead>
                <TableHead className="text-right">Terpakai</TableHead>
                <TableHead className="text-right">Menunggu Bayar</TableHead>
                <TableHead className="text-right">Sisa</TableHead>
              </TableRow>
            </TableHeader>
            {months.map((m) => (
              <TableBody key={m.month} className="border-b">
                <TableRow className="bg-muted/50 font-semibold">
                  <TableCell>
                    {formatBudgetMonth(m.month)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">
                      ({m.weeks.length} minggu)
                    </span>
                  </TableCell>
                  {amountCells(
                    m.amount,
                    usage && sumWeekUsage(usage, m.weeks.map((w) => w.start)),
                  )}
                </TableRow>
                {m.weeks.map((w) => (
                  <TableRow
                    key={w.start}
                    className={cn(w.start === currentWeek && "bg-primary/5")}
                  >
                    <TableCell className="pl-6 text-sm">
                      Minggu ke-{w.no}{" "}
                      <span className="text-xs text-muted-foreground">
                        ({formatWeekRange(w)})
                      </span>
                      {w.start === currentWeek && (
                        <Badge variant="outline" className="ml-2">
                          Minggu ini
                        </Badge>
                      )}
                    </TableCell>
                    {amountCells(
                      w.amount,
                      usage && sumWeekUsage(usage, [w.start]),
                    )}
                  </TableRow>
                ))}
              </TableBody>
            ))}
          </Table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
