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
import {
  PcBudgetAllocation,
  PettyCashBudget,
  PettyCashBudgetHistory,
  Profile,
} from "@/type";
import { fetchAllRows } from "@/lib/supabase/fetch-all-rows";
import { roundMoney, sumMoney } from "@/lib/money";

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
 * Budget aktif, opsional dibatasi satu company. Pilihan budget di approval
 * (PcBudgetAllocationEditor) sengaja lintas company, jadi tanpa filter.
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

export const fetchBudgetById = async (
  budgetId: number,
): Promise<PettyCashBudget | null> => {
  const { data, error } = await supabase
    .from("petty_cash_budget")
    .select("*")
    .eq("id", budgetId)
    .maybeSingle();
  if (error) throw error;
  return data as unknown as PettyCashBudget | null;
};

export const fetchBudgetsByIds = async (
  ids: number[],
): Promise<PettyCashBudget[]> => {
  if (ids.length === 0) return [];
  const { data, error } = await supabase
    .from("petty_cash_budget")
    .select("*")
    .in("id", ids);
  if (error) throw error;
  return (data ?? []) as unknown as PettyCashBudget[];
};

/** Jatah, pemakaian (tarikan), & saldo satu budget di sebuah Voucher. */
export interface VoucherBudgetStatus {
  budget_id: number;
  name: string;
  allocated: number;
  used: number;
  current_budget: number;
}

export const fetchVoucherBudgetStatus = async (
  voucherId: number,
): Promise<VoucherBudgetStatus[]> => {
  const { data, error } = await supabase.rpc("pc_voucher_budget_status", {
    p_voucher_id: voucherId,
  });
  if (error) throw error;
  return ((data ?? []) as VoucherBudgetStatus[]).map((r) => ({
    ...r,
    allocated: Number(r.allocated),
    used: Number(r.used),
    current_budget: Number(r.current_budget),
  }));
};

/**
 * Admin mengganti/membagi budget Pengajuan/Voucher di status apa pun. Dana
 * yang sudah ditarik ikut dipindah antar budget (admin_set_petty_cash_budget,
 * 0036_petty_cash_multi_budget.sql).
 */
export const adminSetDocumentBudget = async (
  docType: "pengajuan" | "voucher",
  id: number,
  allocations: { budget_id: number; amount: number }[],
  reason: string,
): Promise<void> => {
  const { error } = await supabase.rpc("admin_set_petty_cash_budget", {
    p_doc_type: docType,
    p_id: id,
    p_allocations: allocations,
    p_reason: reason,
  });
  if (error) throw error;
};

/** Dokumen berjalan yang MASIH akan memotong sebuah budget (lihat fetchBudgetCommitments). */
export interface BudgetCommitment {
  docType: "pengajuan" | "voucher";
  id: number;
  kode: string;
  status: string;
  requesterName: string | null;
  createdAt: string;
  // Nominal yang belum memotong budget: total Pengajuan/Voucher In Approval,
  // atau sisa belum ditarik Voucher Approved.
  amount: number;
}

/**
 * "Komitmen" sebuah budget - Pengajuan/Voucher yang belum memotong budget
 * tapi kemungkinan besar akan memotongnya saat Tarik Dana. Dipakai dialog
 * Info Budget di approval (PcBudgetInfoDialog.tsx) supaya approver bisa
 * menganalisa apakah sisa budget masih cukup utk semua yang sedang antre.
 *  - Pengajuan In Approval, atau Approved yang belum punya Voucher aktif
 *    (kalau sudah, nominalnya dihitung lewat Voucher-nya - Voucher boleh
 *    pakai budget lain kalau diganti approver Voucher).
 *  - Voucher In Approval (total) / Approved (sisa belum ditarik, 0 kalau
 *    sisanya sudah ditutup).
 * Budget baru benar-benar dipotong saat Tarik Dana
 * (create_petty_cash_sub_voucher), jadi tarikan yang sudah dibuat TIDAK
 * dihitung lagi di sini. Dokumen multi budget dihitung sebesar jatah budget
 * ini saja.
 */
export const fetchBudgetCommitments = async (
  budgetId: number,
): Promise<BudgetCommitment[]> => {
  // Budget ini sbg budget utama, atau salah satu di pembagian dokumen.
  const usesBudget = `budget_id.eq.${budgetId},budget_allocations.cs."[{\\"budget_id\\":${budgetId}}]"`;
  const shareOf = (doc: {
    total_amount: number;
    budget_allocations?: PcBudgetAllocation[] | null;
  }) =>
    Number(
      doc.budget_allocations
        ? doc.budget_allocations.find((a) => a.budget_id === budgetId)?.amount
        : doc.total_amount,
    ) || 0;

  const [pengajuanRes, voucherRes] = await Promise.all([
    supabase
      .from("petty_cash_pengajuan")
      .select(
        "id, kode_pengajuan, status, total_amount, budget_allocations, created_at, users_with_profiles:profiles!user_id(nama), petty_cash_voucher(id, status)",
      )
      .or(usesBudget)
      .in("status", ["In Approval", "Approved"]),
    supabase
      .from("petty_cash_voucher")
      .select(
        "id, kode_voucher, status, total_amount, budget_allocations, closed_remainder, created_at, users_with_profiles:profiles!user_id(nama), petty_cash_sub_voucher(amount, status)",
      )
      .or(usesBudget)
      .in("status", ["In Approval", "Approved"]),
  ]);
  if (pengajuanRes.error) throw pengajuanRes.error;
  if (voucherRes.error) throw voucherRes.error;

  const result: BudgetCommitment[] = [];

  for (const pj of (pengajuanRes.data ?? []) as any[]) {
    const vouchers: { status: string }[] = Array.isArray(pj.petty_cash_voucher)
      ? pj.petty_cash_voucher
      : pj.petty_cash_voucher
        ? [pj.petty_cash_voucher]
        : [];
    const hasActiveVoucher = vouchers.some(
      (v) => v.status !== "Rejected" && v.status !== "Dibatalkan",
    );
    if (pj.status === "Approved" && hasActiveVoucher) continue;
    result.push({
      docType: "pengajuan",
      id: pj.id,
      kode: pj.kode_pengajuan,
      status: pj.status,
      requesterName: pj.users_with_profiles?.nama ?? null,
      createdAt: pj.created_at,
      amount: shareOf(pj),
    });
  }

  const vouchers = (voucherRes.data ?? []) as any[];
  const splitUsed = new Map(
    await Promise.all(
      vouchers
        .filter(
          (v) =>
            v.status === "Approved" && v.budget_allocations && !v.closed_remainder,
        )
        .map(async (v): Promise<[number, number]> => [
          v.id,
          (await fetchVoucherBudgetStatus(v.id)).find(
            (s) => s.budget_id === budgetId,
          )?.used ?? 0,
        ]),
    ),
  );

  for (const v of vouchers) {
    let amount = shareOf(v);
    if (v.status === "Approved") {
      if (v.closed_remainder) continue;
      const drawn = v.budget_allocations
        ? roundMoney(splitUsed.get(v.id))
        : sumMoney(
            ((v.petty_cash_sub_voucher ?? []) as {
              amount: number;
              status: string;
            }[])
              .filter((sv) => sv.status !== "Dibatalkan")
              .map((sv) => Number(sv.amount)),
          );
      amount = sumMoney([amount, -drawn]);
    }
    if (amount <= 0) continue;
    result.push({
      docType: "voucher",
      id: v.id,
      kode: v.kode_voucher,
      status: v.status,
      requesterName: v.users_with_profiles?.nama ?? null,
      createdAt: v.created_at,
      amount,
    });
  }

  return result.sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
};
