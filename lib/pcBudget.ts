// src/lib/pcBudget.ts
//
// Budget Petty Cash yang menanggung sebuah dokumen (Pengajuan/Voucher).
//
// Biasanya satu budget (`budget_id`). Kalau approver/admin membaginya ke
// beberapa budget, `budget_allocations` berisi jatah tiap budget, urut dari
// budget utama (0036_petty_cash_multi_budget.sql).
//
// Budget bisa dihapus permanen oleh admin (admin_delete_petty_cash_budget,
// 0035_petty_cash_budget_delete.sql) - budget_id dokumen lalu jadi null &
// relasi petty_cash_budget kosong, tapi namanya sudah di-snapshot ke
// `budget_name_snapshot` (dan `name` di budget_allocations) supaya histori
// dokumen tetap terbaca.

import { formatCurrency } from "@/lib/utils";
import { roundMoney, sumMoney } from "@/lib/money";
import type { PcBudgetAllocation } from "@/type";

export interface PcBudgetRef {
  petty_cash_budget?: { name: string; current_budget?: number } | null;
  budget_name_snapshot?: string | null;
  budget_allocations?: PcBudgetAllocation[] | null;
}

/** Pembagian budget dokumen, atau null kalau cuma ditanggung satu budget. */
export const getPcBudgetSplit = (
  doc: PcBudgetRef | null | undefined,
): PcBudgetAllocation[] | null =>
  (doc?.budget_allocations?.length ?? 0) > 1 ? doc!.budget_allocations! : null;

/** Nama budget utk TAMPILAN - dokumen multi budget disertai nominalnya. */
export const getPcBudgetName = (
  doc: PcBudgetRef | null | undefined,
): string | null => {
  const split = getPcBudgetSplit(doc);
  if (split)
    return split.map((a) => `${a.name} ${formatCurrency(a.amount)}`).join(" + ");
  if (doc?.petty_cash_budget?.name) return doc.petty_cash_budget.name;
  if (doc?.budget_name_snapshot) return `${doc.budget_name_snapshot} (dihapus)`;
  return null;
};

/**
 * Sisa budget dokumen. Null kalau multi budget: relasinya cuma memuat budget
 * utama, sisanya tampil per budget lewat PcBudgetSplitInfo.
 */
export const getPcBudgetRemaining = (
  doc: PcBudgetRef | null | undefined,
): number | null =>
  getPcBudgetSplit(doc) ? null : (doc?.petty_cash_budget?.current_budget ?? null);

/**
 * Saldo yang masih bisa dipakai: di luar tarikan yang menunggu dibayar
 * (saldonya baru dipotong saat dibayar, 0040).
 */
export const getAvailableBudget = (budget: {
  current_budget: number;
  reserved_budget?: number;
}): number =>
  sumMoney([budget.current_budget, -(Number(budget.reserved_budget) || 0)]);

// ==========================================
// Form pembagian budget (PcBudgetAllocationEditor)
// ==========================================

/** Budget mencakup departemen dokumen - diutamakan saat memilih budget. */
export const isSameDepartment = (
  budget: { departments?: string[] | null },
  department: string | null | undefined,
): boolean => !!department && (budget.departments ?? []).includes(department);

export interface PcBudgetRow {
  budget_id: number | null;
  amount: number;
}

/** Nilai awal form dari dokumen yang ada. */
export const buildPcBudgetRows = (doc: {
  budget_id?: number | null;
  budget_allocations?: PcBudgetAllocation[] | null;
  total: number;
}): PcBudgetRow[] =>
  getPcBudgetSplit(doc)?.map((a) => ({
    budget_id: a.budget_id,
    amount: Number(a.amount),
  })) ?? [{ budget_id: doc.budget_id ?? null, amount: doc.total }];

/**
 * Bagi `total` otomatis: budget utama dulu, lalu budget tambahan berurutan,
 * masing-masing sebatas yang tersedia (`balanceOf` = sisa budget MINGGUAN).
 * Kekurangan yang tidak tertutup tetap di budget utama - ditarik bertahap di
 * minggu berikutnya.
 */
export const splitPcBudget = (
  rows: PcBudgetRow[],
  total: number,
  balanceOf: (budgetId: number) => number,
): PcBudgetRow[] => {
  let left = roundMoney(total);
  const amounts = rows.map((row) => {
    const amount = row.budget_id
      ? Math.min(left, Math.max(0, roundMoney(balanceOf(row.budget_id))))
      : 0;
    left = sumMoney([left, -amount]);
    return amount;
  });
  return rows.map((row, i) => ({
    ...row,
    amount: i === 0 ? sumMoney([amounts[0], left]) : amounts[i],
  }));
};

/** Pesan error pembagian budget, null kalau valid. */
export const validatePcBudgetRows = (
  rows: PcBudgetRow[],
  total: number,
): string | null => {
  // Satu budget menanggung seluruh dokumen - boleh kosong utk dokumen yang
  // memang belum dipasangi budget (perilaku lama).
  if (rows.length <= 1) return null;
  if (rows.some((r) => !r.budget_id))
    return "Pilih budget untuk setiap baris, atau hapus baris yang tidak dipakai.";
  if (new Set(rows.map((r) => r.budget_id)).size !== rows.length)
    return "Budget yang sama tidak boleh dipilih dua kali.";
  if (rows.some((r) => !(r.amount > 0)))
    return "Nominal setiap budget harus lebih dari 0.";
  const diff = sumMoney([total, ...rows.map((r) => -r.amount)]);
  if (diff !== 0)
    return `Pembagian budget ${diff > 0 ? "kurang" : "lebih"} ${formatCurrency(Math.abs(diff))} dari total dokumen.`;
  return null;
};

/**
 * Kolom budget yang disimpan ke Pengajuan/Voucher. `name` diisi ulang trigger
 * DB (sync_petty_cash_budget_allocations).
 */
export const toPcBudgetColumns = (
  rows: PcBudgetRow[],
): {
  budget_id: number | null;
  budget_allocations: { budget_id: number; amount: number }[] | null;
} => ({
  budget_id: rows[0]?.budget_id ?? null,
  budget_allocations:
    rows.length > 1
      ? rows.map((r) => ({ budget_id: r.budget_id as number, amount: r.amount }))
      : null,
});
