// src/services/pettyCashBudgetService.ts
//
// "Budgeting" Petty Cash (GA/Admin only, tabel `petty_cash_budget` +
// `petty_cash_budget_history`, lihat supabase/migrations/0004_petty_cash.sql (asal: petty_cash_budget_setup.sql) &
// supabase/migrations/0004_petty_cash.sql (asal: petty_cash_budget_site_setup.sql) & supabase/migrations/0004_petty_cash.sql (asal: petty_cash_budget_company_setup.sql)) -
// pool budget per company yang mencakup SATU ATAU LEBIH departemen & site, AUTO-terisi ke Pengajuan
// baru sesuai departemen & site & company requester (resolveAutoBudget,
// mirip resolvePcAutoTemplate di services/pcApprovalTemplateService.ts -
// cuma kuncinya tiga kolom di sini), approver Pengajuan boleh ganti.
//
// CRUD/top-up/history/activate-nya SENGAJA dibuat identik dengan
// services/costCenterService.ts (cost center milik MR/PO) supaya
// konsisten, meski tabelnya terpisah - lihat komentar PettyCashBudget di
// type/index.ts untuk alasannya. fetchBudgets juga ikut pola
// fetchCostCenters (paginasi + search + filter company, LOURDES bebas
// lihat semua company, GMI/GIS dikunci ke company sendiri).

import { orIlikePattern } from "@/lib/supabase/search-filter";
import { createClient } from "@/lib/supabase/client";
import { PettyCashBudget, PettyCashBudgetHistory, Profile } from "@/type";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { sumMoney } from "@/lib/money";

const supabase = createClient();

export const fetchBudgets = async (
  page: number,
  limit: number,
  searchQuery: string | null,
  companyFilter: string | null,
  adminProfile: Profile | null,
  sort?: { column: string; ascending: boolean },
): Promise<{ data: PettyCashBudget[]; count: number }> => {
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  let query = supabase
    .from("petty_cash_budget")
    .select("*", { count: "exact" });

  if (searchQuery) {
    const search = orIlikePattern(searchQuery);
    query = query.or(
      `name.ilike.${search},department.ilike.${search},site.ilike.${search}`,
    );
  }

  if (companyFilter) {
    query = query.eq("company_code", companyFilter);
  }

  // Filter berdasarkan perusahaan admin, kecuali admin LOURDES (sama pola
  // dengan fetchCostCenters, services/costCenterService.ts).
  if (adminProfile && adminProfile.company !== "LOURDES") {
    query = query.eq("company_code", adminProfile.company);
  }

  const { data, error, count } = await query
    .order(sort?.column ?? "department", {
      ascending: sort?.ascending ?? true,
      nullsFirst: false,
    })
    .order("id", { ascending: true }) // urutan stabil antar halaman
    .range(from, to);

  if (error) throw error;
  return {
    data: (data ?? []) as unknown as PettyCashBudget[],
    count: count || 0,
  };
};

/**
 * Dipakai combobox pilih budget (Input Pengajuan otomatis / Edit & Setujui
 * approver) - `companyCode` opsional membatasi pilihan ke company dokumen
 * yang sedang diedit (approver tidak boleh salah pasang budget company
 * lain), kalau tidak diisi kembalikan semua budget aktif apa pun company-nya.
 */
export const fetchActiveBudgets = async (
  companyCode?: string | null,
): Promise<PettyCashBudget[]> => {
  let query = supabase
    .from("petty_cash_budget")
    .select("*")
    .eq("is_active", true);
  if (companyCode) query = query.eq("company_code", companyCode);

  const { data, error } = await query.order("department", {
    ascending: true,
  });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashBudget[];
};

/**
 * Budget aktif yang mencakup departemen+site+company requester - dipakai
 * auto-isi budget_id saat createPettyCashPengajuan
 * (services/pettyCashPengajuanService.ts). Satu budget boleh mencakup
 * beberapa departemen & site (kolom array `departments`/`sites`); cocok
 * kalau departemen requester ada di `departments` DAN site-nya ada di
 * `sites` - requester tanpa site cocok ke budget yang `sites`-nya kosong.
 * Trigger DB check_petty_cash_budget_scope menjamin maksimal satu budget
 * aktif per kombinasi. Null kalau belum ada (GA/Admin belum setup).
 */
export const resolveAutoBudget = async (
  department: string,
  site: string | null,
  companyCode: string,
): Promise<PettyCashBudget | null> => {
  let query = supabase
    .from("petty_cash_budget")
    .select("*")
    .contains("departments", [department])
    .eq("company_code", companyCode)
    .eq("is_active", true);
  query = site ? query.contains("sites", [site]) : query.eq("sites", "{}");

  const { data, error } = await query.limit(1).maybeSingle();

  if (error) throw error;
  return data as unknown as PettyCashBudget | null;
};

/** SELURUH riwayat satu budget (lewat batas 1000 baris Supabase). */
export const fetchBudgetHistory = async (
  budgetId: number,
): Promise<PettyCashBudgetHistory[]> =>
  fetchAllRows<PettyCashBudgetHistory>(() =>
    supabase
      .from("petty_cash_budget_history")
      .select("*, profiles:profiles!user_id(nama, department)")
      .eq("budget_id", budgetId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false }),
  );

/** Info dokumen di balik ref_id riwayat budget (= petty_cash_sub_voucher.id). */
export interface BudgetHistorySubVoucherRef {
  id: number;
  kode_sub_voucher: string;
  status: string;
  petty_cash_voucher: {
    kode_voucher: string;
    profiles: { nama: string | null } | null;
    petty_cash_pengajuan: { kode_pengajuan: string } | null;
  } | null;
}

/**
 * Dipakai dialog riwayat budget untuk menampilkan Sub-Voucher/Pengajuan &
 * pengaju di balik baris "deduction"/"adjustment". ref_id tidak punya FK
 * (sub-voucher yang sudah dihapus admin tetap tercatat di riwayat), jadi
 * diambil terpisah per batch, bukan lewat embed.
 */
export const fetchBudgetHistorySubVoucherRefs = async (
  subVoucherIds: number[],
): Promise<BudgetHistorySubVoucherRef[]> => {
  const ids = [...new Set(subVoucherIds)];
  const result: BudgetHistorySubVoucherRef[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await supabase
      .from("petty_cash_sub_voucher")
      .select(
        `id, kode_sub_voucher, status,
         petty_cash_voucher(kode_voucher, profiles!user_id(nama),
           petty_cash_pengajuan(kode_pengajuan))`,
      )
      .in("id", ids.slice(i, i + 200));
    if (error) throw error;
    result.push(...((data ?? []) as unknown as BudgetHistorySubVoucherRef[]));
  }
  return result;
};

export const createBudget = async (
  input: {
    name: string;
    departments: string[];
    sites: string[];
    company_code: string;
    initial_budget: number;
  },
  adminUserId: string,
): Promise<PettyCashBudget> => {
  const { data: newBudget, error } = await supabase
    .from("petty_cash_budget")
    .insert({
      name: input.name,
      // `department` NOT NULL - trigger DB menimpanya dgn gabungan
      // `departments`, ini cuma supaya insert lolos constraint.
      department: input.departments.join(", "),
      departments: input.departments,
      sites: input.sites,
      company_code: input.company_code,
      initial_budget: input.initial_budget,
      current_budget: input.initial_budget,
    })
    .select()
    .single();

  if (error) throw error;

  await supabase.from("petty_cash_budget_history").insert({
    budget_id: newBudget.id,
    ref_type: "initial",
    user_id: adminUserId,
    change_amount: newBudget.current_budget,
    previous_budget: 0,
    new_budget: newBudget.current_budget,
    description: "Budget awal dibuat oleh GA/Admin",
  });

  return newBudget as unknown as PettyCashBudget;
};

/**
 * Ubah cakupan (departemen/site) budget - tidak mengubah dokumen yang sudah
 * memakai budget ini, cuma auto-isi Pengajuan berikutnya. Dicatat ke
 * riwayat budget dgn perubahan nominal 0.
 */
export const updateBudgetScope = async (
  budget: Pick<PettyCashBudget, "id" | "departments" | "sites" | "current_budget">,
  departments: string[],
  sites: string[],
  adminUserId: string,
): Promise<void> => {
  const same = (a: string[], b: string[]) =>
    a.length === b.length && [...a].sort().join("|") === [...b].sort().join("|");
  if (same(budget.departments ?? [], departments) && same(budget.sites ?? [], sites))
    return;

  const { error } = await supabase
    .from("petty_cash_budget")
    .update({ departments, sites })
    .eq("id", budget.id);
  if (error) throw error;

  const { error: historyError } = await supabase
    .from("petty_cash_budget_history")
    .insert({
      budget_id: budget.id,
      ref_type: "adjustment",
      user_id: adminUserId,
      change_amount: 0,
      previous_budget: budget.current_budget,
      new_budget: budget.current_budget,
      description: `Cakupan diubah: departemen ${departments.join(", ")}; site ${sites.length ? sites.join(", ") : "tanpa site"}`,
    });
  if (historyError) throw historyError;
};

/** "Edit/Top-up" - GA/Admin ubah initial & current budget, wajib isi alasan. */
export const updateBudgetAmount = async (
  budgetId: number,
  newInitialBudget: number,
  newCurrentBudget: number,
  adminUserId: string,
  reason: string,
): Promise<void> => {
  const { data: oldData, error: fetchError } = await supabase
    .from("petty_cash_budget")
    .select("current_budget")
    .eq("id", budgetId)
    .single();
  if (fetchError) throw fetchError;

  const changeAmount = sumMoney([newCurrentBudget, -oldData.current_budget]);

  const { error: updateError } = await supabase
    .from("petty_cash_budget")
    .update({
      initial_budget: newInitialBudget,
      current_budget: newCurrentBudget,
    })
    .eq("id", budgetId);
  if (updateError) throw updateError;

  const { error: historyError } = await supabase
    .from("petty_cash_budget_history")
    .insert({
      budget_id: budgetId,
      ref_type: "adjustment",
      user_id: adminUserId,
      change_amount: changeAmount,
      previous_budget: oldData.current_budget,
      new_budget: newCurrentBudget,
      description: `Penyesuaian GA/Admin: ${reason}`,
    });
  if (historyError) throw historyError;
};

export const setBudgetActiveStatus = async (
  budgetId: number,
  isActive: boolean,
  adminUserId: string,
): Promise<void> => {
  const { data: oldData, error: fetchError } = await supabase
    .from("petty_cash_budget")
    .select("current_budget")
    .eq("id", budgetId)
    .single();
  if (fetchError) throw fetchError;

  const { error: updateError } = await supabase
    .from("petty_cash_budget")
    .update({ is_active: isActive })
    .eq("id", budgetId);
  if (updateError) throw updateError;

  await supabase.from("petty_cash_budget_history").insert({
    budget_id: budgetId,
    ref_type: "deactivate",
    user_id: adminUserId,
    change_amount: 0,
    previous_budget: oldData.current_budget,
    new_budget: oldData.current_budget,
    description: isActive
      ? "Budget diaktifkan oleh GA/Admin"
      : "Budget dinonaktifkan oleh GA/Admin",
  });
};

/**
 * Hapus PERMANEN budget (admin only) lewat RPC admin_delete_petty_cash_budget
 * (0035_petty_cash_budget_delete.sql). Ditolak selama budget masih dipakai
 * Pengajuan/Voucher yang belum selesai. Dokumen lama tetap menyimpan nama
 * budget di `budget_name_snapshot`; riwayat mutasi budget ikut terhapus,
 * jejaknya tercatat di petty_cash_admin_audit_log.
 */
export const deleteBudget = async (
  budgetId: number,
  reason: string,
): Promise<{
  pengajuan_terdampak: number;
  voucher_terdampak: number;
  riwayat_terhapus: number;
}> => {
  const { data, error } = await supabase.rpc("admin_delete_petty_cash_budget", {
    p_id: budgetId,
    p_reason: reason,
  });
  if (error) throw error;
  return data;
};
