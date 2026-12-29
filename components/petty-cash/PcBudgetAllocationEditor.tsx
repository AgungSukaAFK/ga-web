// src/components/petty-cash/PcBudgetAllocationEditor.tsx
//
// Pilih budget yang menanggung sebuah Pengajuan/Voucher: ganti budget, atau
// tambah budget lain kalau budget utamanya kurang (boleh lintas company).
// Dipakai "Edit & Setujui" (PcEditAndApproveDialog) & admin
// (PcAdminBudgetDialog). Satu budget = otomatis menanggung seluruh total;
// lebih dari satu = nominal tiap budget diisi, jumlahnya harus = total.

"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Label } from "@/components/ui/label";
import {
  SearchableSelect,
  SearchableSelectContent,
  SearchableSelectItem,
  SearchableSelectTrigger,
  SearchableSelectValue,
} from "@/components/ui/searchable-select";
import { fetchActiveBudgets, fetchBudgetsByIds } from "@/services/pettyCashBudgetService";
import { PcBudgetRow, splitPcBudget, validatePcBudgetRows } from "@/lib/pcBudget";
import { roundMoney } from "@/lib/money";
import { toast } from "@/lib/toast";
import { cn, formatCurrency } from "@/lib/utils";
import { PettyCashBudget } from "@/type";
import { AlertTriangle, Plus, Wand2, X } from "lucide-react";

interface PcBudgetAllocationEditorProps {
  value: PcBudgetRow[];
  onChange: (rows: PcBudgetRow[]) => void;
  /** Total dokumen yang harus tertutup (ikut berubah saat barang diedit). */
  total: number;
  /** Company dokumen - budget-nya ditampilkan paling atas. */
  companyCode: string;
  /**
   * Saldo yang akan kembali ke tiap budget kalau pembagiannya diganti (admin,
   * Voucher yang sudah ditarik) - supaya peringatan saldonya tidak keliru.
   */
  alreadyUsed?: Record<number, number>;
  disabled?: boolean;
}

export function PcBudgetAllocationEditor({
  value,
  onChange,
  total,
  companyCode,
  alreadyUsed,
  disabled,
}: PcBudgetAllocationEditorProps) {
  const [budgets, setBudgets] = useState<PettyCashBudget[]>([]);
  // Budget terpasang yang sudah nonaktif tetap harus tampil di pilihan.
  const [initialIds] = useState(() =>
    value.flatMap((r) => (r.budget_id ? [r.budget_id] : [])),
  );

  useEffect(() => {
    let active = true;
    Promise.all([fetchActiveBudgets(), fetchBudgetsByIds(initialIds)])
      .then(([activeBudgets, current]) => {
        if (!active) return;
        const known = new Set(activeBudgets.map((b) => b.id));
        const rank = (b: PettyCashBudget) =>
          b.company_code === companyCode ? 0 : 1;
        setBudgets(
          [...activeBudgets, ...current.filter((b) => !known.has(b.id))].sort(
            (a, b) =>
              rank(a) - rank(b) ||
              (a.company_code ?? "").localeCompare(b.company_code ?? "") ||
              a.name.localeCompare(b.name),
          ),
        );
      })
      .catch((error: any) =>
        toast.error("Gagal memuat daftar budget", { description: error.message }),
      );
    return () => {
      active = false;
    };
  }, [companyCode, initialIds]);

  const byId = new Map(budgets.map((b) => [b.id, b]));
  const balanceOf = (id: number) =>
    Number(byId.get(id)?.current_budget ?? 0) + (alreadyUsed?.[id] ?? 0);

  const isSplit = value.length > 1;
  const amountOf = (row: PcBudgetRow) => (isSplit ? row.amount : total);
  const error = validatePcBudgetRows(value, total);

  const update = (index: number, patch: Partial<PcBudgetRow>) =>
    onChange(value.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const pickBudget = (index: number, budgetId: number) => {
    const next = value.map((r, i) =>
      i === index ? { ...r, budget_id: budgetId } : r,
    );
    // Begitu semua baris terisi budget, usulkan pembagiannya dari saldo.
    onChange(
      isSplit && !value[index].budget_id && next.every((r) => r.budget_id)
        ? splitPcBudget(next, total, balanceOf)
        : next,
    );
  };

  return (
    <div className="space-y-2">
      <Label>Budget</Label>
      <div className="space-y-3">
        {value.map((row, i) => {
          const taken = new Set(
            value.flatMap((r, j) => (j !== i && r.budget_id ? [r.budget_id] : [])),
          );
          const loaded = row.budget_id ? byId.has(row.budget_id) : false;
          const balance = row.budget_id ? balanceOf(row.budget_id) : 0;
          const short =
            loaded && roundMoney(amountOf(row)) > roundMoney(balance);
          return (
            <div key={i} className="space-y-1">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <SearchableSelect
                    value={row.budget_id ? String(row.budget_id) : ""}
                    onValueChange={(val) => pickBudget(i, Number(val))}
                    disabled={disabled}
                  >
                    <SearchableSelectTrigger
                      className="w-full"
                      aria-label={i === 0 ? "Budget utama" : `Budget tambahan ${i}`}
                    >
                      <SearchableSelectValue
                        placeholder={
                          i === 0 ? "Pilih budget..." : "Pilih budget tambahan..."
                        }
                      />
                    </SearchableSelectTrigger>
                    <SearchableSelectContent>
                      {budgets
                        .filter((b) => !taken.has(b.id))
                        .map((b) => (
                          <SearchableSelectItem key={b.id} value={String(b.id)}>
                            {b.name} ({b.company_code ?? "-"} · {b.department}
                            {b.site ? ` - ${b.site}` : ""}) - Sisa{" "}
                            {formatCurrency(b.current_budget)}
                          </SearchableSelectItem>
                        ))}
                    </SearchableSelectContent>
                  </SearchableSelect>
                </div>
                {isSplit && (
                  <div className="flex items-center gap-2">
                    <CurrencyInput
                      className="w-full sm:w-44"
                      value={row.amount}
                      onValueChange={(amount) => update(i, { amount })}
                      disabled={disabled}
                      aria-label={`Nominal budget ${i + 1}`}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-destructive hover:text-destructive"
                      onClick={() => onChange(value.filter((_, j) => j !== i))}
                      disabled={disabled}
                      aria-label={`Hapus budget ${i + 1}`}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {loaded && (
                <p
                  className={cn(
                    "flex items-center gap-1 text-xs",
                    short
                      ? "text-amber-700 dark:text-amber-400"
                      : "text-muted-foreground",
                  )}
                >
                  {short && <AlertTriangle className="h-3 w-3 shrink-0" />}
                  Saldo tersedia {formatCurrency(balance)}
                  {short &&
                    `, kurang ${formatCurrency(roundMoney(amountOf(row) - balance))}`}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            onChange([
              ...(isSplit ? value : [{ ...value[0], amount: total }]),
              { budget_id: null, amount: 0 },
            ])
          }
          disabled={disabled || !value[0]?.budget_id || value.some((r) => !r.budget_id)}
        >
          <Plus className="mr-1 h-4 w-4" /> Tambah Budget
        </Button>
        {isSplit && value.every((r) => r.budget_id) && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(splitPcBudget(value, total, balanceOf))}
            disabled={disabled}
          >
            <Wand2 className="mr-1 h-4 w-4" /> Bagi Otomatis
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">
          Total dokumen {formatCurrency(total)}
        </span>
      </div>

      {error ? (
        <p className="text-xs text-destructive">{error}</p>
      ) : (
        <p className="text-xs text-muted-foreground">
          Budget boleh diganti, atau ditambah dengan budget lain (termasuk
          company lain) kalau budget utamanya kurang.
        </p>
      )}
    </div>
  );
}
