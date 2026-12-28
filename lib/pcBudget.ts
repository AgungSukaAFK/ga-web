// src/lib/pcBudget.ts
//
// Nama Budget Petty Cash yang menanggung sebuah dokumen (Pengajuan/Voucher)
// untuk TAMPILAN. Budget bisa dihapus permanen oleh admin
// (admin_delete_petty_cash_budget, 0035_petty_cash_budget_delete.sql) -
// budget_id dokumen lalu jadi null & relasi petty_cash_budget kosong, tapi
// namanya sudah di-snapshot ke `budget_name_snapshot` supaya histori
// dokumen tetap terbaca.

export interface PcBudgetRef {
  petty_cash_budget?: { name: string } | null;
  budget_name_snapshot?: string | null;
}

export const getPcBudgetName = (
  doc: PcBudgetRef | null | undefined,
): string | null => {
  if (doc?.petty_cash_budget?.name) return doc.petty_cash_budget.name;
  if (doc?.budget_name_snapshot) return `${doc.budget_name_snapshot} (dihapus)`;
  return null;
};
