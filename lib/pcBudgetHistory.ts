// src/lib/pcBudgetHistory.ts
//
// Pemetaan riwayat Budget Petty Cash (petty_cash_budget_history) ke
// BudgetHistoryEntry milik components/budget-history-dialog.tsx - dipakai
// halaman Budgeting (GA/Admin) & dialog Info Budget di approval
// (components/petty-cash/PcBudgetInfoDialog.tsx).

import type {
  BudgetHistoryEntry,
  BudgetHistoryKind,
} from "@/components/budget-history-dialog";
import {
  fetchBudgetHistory,
  fetchBudgetHistorySubVoucherRefs,
} from "@/services/pettyCashBudgetService";
import { PettyCashBudgetHistory } from "@/type";

// ref_type -> jenis di dialog riwayat. "adjustment" dengan ref_id =
// selisih edit paksa admin atas Sub-Voucher (admin_force_update_sub_voucher),
// bukan top-up manual GA/Admin - lihat komentar PettyCashBudgetHistory.
function pcHistoryKind(item: PettyCashBudgetHistory): BudgetHistoryKind {
  switch (item.ref_type) {
    case "initial":
      return "initial";
    case "deduction":
      return "deduction";
    case "refund":
      return "refund";
    case "pengembalian":
      return "pengembalian";
    case "deactivate":
      return "status";
    default:
      if (item.ref_type === "adjustment" && item.ref_id) return "correction";
      if (item.change_amount > 0) return "topup";
      if (item.change_amount < 0) return "reduction";
      return "adjustment";
  }
}

export async function loadPcBudgetHistory(
  budgetId: number,
): Promise<BudgetHistoryEntry[]> {
  const rows = await fetchBudgetHistory(budgetId);
  const subVoucherIds = rows
    .filter((r) => r.ref_id && r.ref_type !== "initial")
    .map((r) => r.ref_id as number);
  // Info dokumen cuma pelengkap - kalau gagal, riwayat tetap tampil.
  const refs = new Map(
    (
      await fetchBudgetHistorySubVoucherRefs(subVoucherIds).catch(() => [])
    ).map((r) => [r.id, r]),
  );

  return rows.map((item) => {
    const kind = pcHistoryKind(item);
    const sv = item.ref_id ? refs.get(item.ref_id) : undefined;
    let reference: BudgetHistoryEntry["reference"] = null;
    if (sv) {
      const voucher = sv.petty_cash_voucher;
      reference = {
        label: sv.kode_sub_voucher,
        href: `/petty-cash/sub-voucher/${sv.id}`,
        detail: [
          voucher?.petty_cash_pengajuan?.kode_pengajuan ?? voucher?.kode_voucher,
          voucher?.profiles?.nama && `Pengaju: ${voucher.profiles.nama}`,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    } else if (item.ref_id) {
      // Sub-Voucher sudah dihapus admin (baris "refund") - kodenya masih
      // ada di deskripsi.
      const kode = item.description.match(/Sub-Voucher (\S+)/)?.[1];
      if (kode) reference = { label: kode, detail: "Dokumen sudah dihapus" };
    }

    return {
      id: item.id,
      createdAt: item.created_at,
      kind,
      description: item.description,
      actor: item.profiles?.nama
        ? { name: item.profiles.nama, department: item.profiles.department }
        : null,
      reference,
      change: Number(item.change_amount),
      before: Number(item.previous_budget),
      after: Number(item.new_budget),
    };
  });
}
