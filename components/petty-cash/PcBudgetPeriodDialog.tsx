// src/components/petty-cash/PcBudgetPeriodDialog.tsx
//
// Rincian Budget Petty Cash tahunan -> bulanan -> mingguan beserta
// pemakaiannya (halaman Budgeting). Nominalnya dihitung dari budget tahunan,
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
} from "@/lib/pcBudgetPeriod";
import { sumMoney } from "@/lib/money";
import { toast } from "@/lib/toast";
import { cn, formatCurrency } from "@/lib/utils";
import { fetchBudgetWeekUsage } from "@/services/pettyCashBudgetService";
import { PettyCashBudget } from "@/type";
import { Loader2 } from "lucide-react";

type WeekUsage = { used: number; reserved: number };
const NO_USAGE: WeekUsage = { used: 0, reserved: 0 };

export function PcBudgetPeriodDialog({
  budget,
  onOpenChange,
}: {
  /** null = dialog tertutup. */
  budget: PettyCashBudget | null;
  onOpenChange: (open: boolean) => void;
}) {
  const [usage, setUsage] = useState<Map<string, WeekUsage> | null>(
    null,
  );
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

  const amountCells = (amount: number, used: WeekUsage | null) => {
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
            {budget && !usage && <Loader2 className="h-4 w-4 animate-spin" />}
          </DialogTitle>
          <DialogDescription>
            Budget tahunan {formatCurrency(budget?.initial_budget ?? 0)} dibagi
            rata 12 bulan, lalu dibagi jumlah minggu tiap bulan. Minggu dihitung
            Senin-Minggu dan masuk ke bulan tempat hari Seninnya. Tarik Dana
            ditolak kalau melewati budget mingguan. Terpakai = sudah dibayar
            Finance, dicatat di minggu dananya ditarik.
          </DialogDescription>
        </DialogHeader>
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
                    usage && {
                      used: sumMoney(
                        m.weeks.map((w) => usage.get(w.start)?.used ?? 0),
                      ),
                      reserved: sumMoney(
                        m.weeks.map((w) => usage.get(w.start)?.reserved ?? 0),
                      ),
                    },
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
                      usage && (usage.get(w.start) ?? NO_USAGE),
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
