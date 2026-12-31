// src/services/pettyCashPengajuanService.ts
//
// "Input Pengajuan" Petty Cash - alur berbasis item (tabel
// `petty_cash_pengajuan`). created_by/updated_by/created_at/updated_at
// di-set otomatis oleh trigger DB dari auth.uid() (lihat
// supabase/migrations/0004_petty_cash.sql (asal: petty_cash_pengajuan_setup.sql)).

import { sortDocsNewestFirst } from "@/lib/pcChain";
import {
  assertPcApprovalUpdated,
  fetchMyPcTurnIds,
  getPcApproverIdentity,
} from "@/services/pcApproverService";
import { createClient } from "@/lib/supabase/client";
import {
  Attachment,
  PettyCashPengajuan,
  PettyCashPengajuanItem,
  PettyCashPengajuanWithChain,
  PcDocType,
} from "@/type";
import { resolvePcAutoTemplate } from "@/services/pcApprovalTemplateService";
import { resolveAutoBudget } from "@/services/pettyCashBudgetService";
import { getBudgetYear } from "@/lib/pcBudgetPeriod";
import { getEarliestNeededDate, getWeekOfMonth } from "@/lib/weekOfMonth";
import {
  getPcBudgetName,
  PcBudgetRow,
  toPcBudgetColumns,
  validatePcBudgetRows,
} from "@/lib/pcBudget";
import { fetchPendingSubVouchers } from "@/services/pettyCashSubVoucherService";
import {
  advanceApproval,
  buildEditAndApproveUpdate,
  stampPcApprovalPath,
  rejectApproval,
} from "@/lib/pcApprovalFlow";
import { generateRandomId } from "@/lib/utils";
import { sumMoney } from "@/lib/money";
import { canEscalatePettyCash } from "@/lib/constants/departments";
import {
  notifyOnPcApproval,
  notifyOnPcSubmitted,
} from "@/lib/notifications/client";

const supabase = createClient();

const toRoman = (num: number): string => {
  const roman = [
    "",
    "I",
    "II",
    "III",
    "IV",
    "V",
    "VI",
    "VII",
    "VIII",
    "IX",
    "X",
    "XI",
    "XII",
  ];
  return roman[num] || num.toString();
};

// Sama seperti deptAbbreviations di mrService.ts - disamakan supaya format
// kode konsisten se-aplikasi.
const deptAbbreviations: { [key: string]: string } = {
  "General Affair": "GA",
  "HRGA-HSE": "HRGA-HSE",
  "Human Resource": "HR",
  "Human Resources": "HR",
  Marketing: "MKT",
  Produksi: "PROD",
  K3: "HSE",
  Finance: "FIN",
  IT: "IT",
  Logistik: "LOG",
  Purchasing: "PUR",
  Warehouse: "WH",
  Service: "SVC",
  "General Manager": "GM",
  "Executive Manager": "EM",
  "Boards of Director": "BOD",
};

/**
 * Generate Kode Pengajuan Petty Cash (item-based) yang unik per company.
 * Format: {COMPANY}/PC-PJN/{BULAN_ROMAWI}/{TAHUN}/{DEPT}/{URUTAN}
 */
export const generatePengajuanCode = async (
  company_code: string,
  department: string,
): Promise<string> => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentYearYY = currentYear.toString().slice(-2);
  const currentMonthRoman = toRoman(now.getMonth() + 1);

  const deptIdentifier = department
    ? deptAbbreviations[department] || department.substring(0, 3).toUpperCase()
    : "GA";

  const prefix = company_code || "GMI";

  const { data: last, error } = await supabase
    .from("petty_cash_pengajuan")
    .select("kode_pengajuan")
    .eq("company_code", prefix)
    // Tahun dibaca dari kodenya, BUKAN created_at: created_at UTC, jadi dokumen
    // 1 Jan jam 00.00-07.00 WIB masih "tahun lalu" & nomornya bentrok terus.
    .like("kode_pengajuan", `${prefix}/PC-PJN/%/${currentYearYY}/%`)
    // created_at, BUKAN id - id sekarang random (lihat generateRandomId,
    // lib/utils.ts), jadi tidak lagi berurutan sesuai waktu dibuat.
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== "PGRST116") {
    console.error("Error fetching last pengajuan of the year:", error);
    throw new Error("Gagal men-generate Kode Pengajuan.");
  }

  let nextNumber = 1;
  if (last) {
    try {
      const parts = last.kode_pengajuan.split("/");
      const lastNumberStr = parts[parts.length - 1];
      if (lastNumberStr) nextNumber = parseInt(lastNumberStr, 10) + 1;
    } catch (e) {
      console.error("Error parsing last pengajuan code:", e);
    }
  }

  return `${prefix}/PC-PJN/${currentMonthRoman}/${currentYearYY}/${deptIdentifier}/${nextNumber}`;
};

export interface CreatePengajuanPayload {
  company_code: string;
  department: string;
  // Paling cepat minggu depan. week_of_month dihitung dari sini
  // (lib/weekOfMonth.ts).
  needed_date: string;
  // Snapshot profiles.lokasi requester PAS submit - sama perlakuannya
  // dengan company/department yang juga dikirim dari form, bukan di-join
  // ulang belakangan.
  site: string | null;
  // Pengguna Budget (lihat komentar pengguna_budget_* di PettyCashPengajuan,
  // type/index.ts) - requester sendiri pun tetap dikirim (dari profilnya)
  // supaya kolom ini selalu terisi utk dokumen baru.
  pengguna_budget: { id: string; nama: string; department: string | null };
  // Eskalasi (lihat PettyCashPengajuan.is_eskalasi) - cuma boleh true utk
  // GA/admin (dijaga trigger DB). Wajib true kalau requester GA/admin masih
  // punya tarikan yang belum dideklarasikan (requiresEskalasi di bawah).
  is_eskalasi: boolean;
  notes: string;
  items: PettyCashPengajuanItem[];
  attachments: { url: string; name: string }[];
}

export interface PengajuanEligibility {
  eligible: boolean;
  reasons: string[];
  // Kode tarikan yang belum dideklarasikan (syarat no. 3 di bawah).
  pendingSubVoucherKodes: string[];
  // GA/admin yang masih punya tarikan belum dideklarasikan tetap eligible,
  // tapi Pengajuan-nya WAJIB ditandai Eskalasi.
  requiresEskalasi: boolean;
}

/**
 * Cek kelayakan `userId` membuat Pengajuan baru - dipanggil dari halaman
 * "Pengajuan Saya" & Input Pengajuan SEBELUM requester mulai mengisi form,
 * supaya alasannya ketahuan lebih awal (bukan baru muncul sebagai error
 * setelah form diisi penuh dan disubmit). `createPettyCashPengajuan` di
 * bawah memanggil ini lagi sebagai jaring pengaman terakhir (race condition
 * antara requester buka form & submit, atau requester akses form langsung
 * lewat URL tanpa lewat pengecekan di halaman Pengajuan Saya).
 *
 * 3 syarat wajib:
 * 1. Departemen requester harus punya Template Approval "Approval Pengajuan"
 *    aktif (resolvePcAutoTemplate) - tanpa ini dokumen tidak akan punya
 *    jalur approval sama sekali.
 * 2. Departemen (+ site) requester harus punya Budget Petty Cash aktif
 *    (resolveAutoBudget) - dulu ini TIDAK memblokir submit (budget_id boleh
 *    null, baru memblokir nanti pas pembuatan sub-voucher), sekarang
 *    diwajibkan dari awal supaya requester tidak mengajukan sesuatu yang
 *    dananya tidak akan pernah bisa dicairkan.
 * 3. Requester tidak sedang punya Sub-Voucher (tarikan dana) yang belum
 *    dideklarasikan - satu siklus pencairan dana harus dituntaskan dulu
 *    (Deklarasi) sebelum boleh mengajukan Pengajuan baru. Ini termasuk
 *    tarikan yang masih "Menunggu Pembayaran" Finance (belum tentu sudah
 *    "Selesai") - lihat fetchPendingSubVouchers,
 *    services/pettyCashSubVoucherService.ts.
 *    PENGECUALIAN (`canEscalate`, lihat canEscalatePettyCash): departemen
 *    GA & role admin tetap boleh, Pengajuan-nya otomatis jadi Eskalasi
 *    (requiresEskalasi) - utk kebutuhan mendesak yang tidak bisa menunggu.
 */
export const checkPengajuanEligibility = async (
  userId: string,
  department: string,
  site: string | null,
  companyCode: string,
  canEscalate = false,
  neededDate?: string,
): Promise<PengajuanEligibility> => {
  const reasons: string[] = [];

  const [template, budget, pendingDeklarasi] = await Promise.all([
    resolvePcAutoTemplate(department, site, companyCode),
    resolveAutoBudget(department, site, companyCode, neededDate),
    fetchPendingSubVouchers(userId),
  ]);

  if (!template) {
    reasons.push(
      `Departemen "${department}" (site "${site ?? "-"}", perusahaan "${companyCode}") belum memiliki Template Approval Pengajuan yang aktif. Hubungi GA/Admin untuk mengaturnya terlebih dahulu.`,
    );
  }
  if (!budget) {
    reasons.push(
      `Departemen "${department}" (site "${site ?? "-"}", perusahaan "${companyCode}") belum memiliki Budget Petty Cash ${getBudgetYear(neededDate)} yang aktif. Hubungi GA/Admin untuk mengaturnya terlebih dahulu.`,
    );
  }
  const pendingSubVoucherKodes = pendingDeklarasi.map(
    (sv) => sv.kode_sub_voucher,
  );
  const requiresEskalasi = canEscalate && pendingSubVoucherKodes.length > 0;
  if (pendingSubVoucherKodes.length > 0 && !canEscalate) {
    reasons.push(
      `Anda masih memiliki ${pendingSubVoucherKodes.length} Sub-Voucher yang belum dideklarasikan (${pendingSubVoucherKodes.join(", ")}). Selesaikan Deklarasi-nya dulu sebelum membuat Pengajuan baru.`,
    );
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    pendingSubVoucherKodes,
    requiresEskalasi,
  };
};

/**
 * Membuat Input Pengajuan baru - approval path-nya diambil OTOMATIS dari
 * Template Approval Petty Cash yang auto-terapkan sesuai departemen (lihat
 * resolvePcAutoTemplate). Kalau departemen belum punya template auto-
 * terapkan, submission ditolak (bukan dibuat dengan approvals kosong/nyangkut
 * - belum ada halaman "Approval Pengajuan" untuk override manual).
 */
export const createPettyCashPengajuan = async (
  payload: CreatePengajuanPayload,
  userId: string,
): Promise<PettyCashPengajuan> => {
  if (payload.items.length === 0) {
    throw new Error("Minimal harus ada 1 barang di pengajuan.");
  }
  if (payload.needed_date < getEarliestNeededDate()) {
    throw new Error(
      "Tanggal Dibutuhkan paling cepat minggu depan - minggu ini dan yang sudah lewat tidak bisa dipilih.",
    );
  }

  const { data: requester, error: requesterError } = await supabase
    .from("profiles")
    .select("role, department")
    .eq("id", userId)
    .single();
  if (requesterError) throw requesterError;
  const canEscalate = canEscalatePettyCash(requester);

  const eligibility = await checkPengajuanEligibility(
    userId,
    payload.department,
    payload.site,
    payload.company_code,
    canEscalate,
    payload.needed_date,
  );
  if (!eligibility.eligible) {
    throw new Error(eligibility.reasons.join(" "));
  }
  if (payload.is_eskalasi && !canEscalate) {
    throw new Error(
      "Hanya user departemen GA atau role Admin yang boleh menandai Pengajuan sebagai Eskalasi.",
    );
  }
  if (eligibility.requiresEskalasi && !payload.is_eskalasi) {
    throw new Error(
      `Anda masih memiliki tarikan yang belum dideklarasikan (${eligibility.pendingSubVoucherKodes.join(", ")}) - Pengajuan ini wajib ditandai Eskalasi.`,
    );
  }

  const template = await resolvePcAutoTemplate(
    payload.department,
    payload.site,
    payload.company_code,
  );
  if (!template) {
    throw new Error(
      `Belum ada Template Approval untuk departemen "${payload.department}", site "${payload.site ?? "-"}", perusahaan "${payload.company_code}". Hubungi GA/Admin untuk mengatur Template Approval terlebih dahulu.`,
    );
  }

  // Auto-isi Budget sesuai departemen & site (mirip resolvePcAutoTemplate di
  // atas, cuma kuncinya dua kolom) - wajib ada, lihat checkPengajuanEligibility
  // di atas utk kenapa (beda dari perilaku lama yang membolehkan budget_id
  // null sampai tahap pembuatan sub-voucher).
  const budget = await resolveAutoBudget(
    payload.department,
    payload.site,
    payload.company_code,
    payload.needed_date,
  );
  if (!budget) {
    throw new Error(
      `Departemen "${payload.department}" belum memiliki Budget Petty Cash yang aktif. Hubungi GA/Admin untuk mengatur Budget terlebih dahulu.`,
    );
  }

  const totalAmount = sumMoney(payload.items.map((i) => i.subtotal));

  let attempts = 0;
  const maxAttempts = 5;
  let currentCode = await generatePengajuanCode(
    payload.company_code,
    payload.department,
  );
  let currentId = generateRandomId();

  while (attempts < maxAttempts) {
    const dbPayload = {
      id: currentId,
      kode_pengajuan: currentCode,
      user_id: userId,
      company_code: payload.company_code,
      department: payload.department,
      budget_id: budget.id,
      pengguna_budget_id: payload.pengguna_budget.id,
      pengguna_budget_nama: payload.pengguna_budget.nama,
      pengguna_budget_department: payload.pengguna_budget.department,
      is_eskalasi: payload.is_eskalasi,
      needed_date: payload.needed_date,
      week_of_month: getWeekOfMonth(payload.needed_date),
      site: payload.site,
      notes: payload.notes,
      items: payload.items,
      total_amount: totalAmount,
      attachments: payload.attachments,
      status: "In Approval",
      approvals: stampPcApprovalPath(template.approval_path, payload.company_code),
      discussions: [],
      revisions: [],
    };

    const { data, error } = await supabase
      .from("petty_cash_pengajuan")
      .insert([dbPayload])
      .select()
      .single();

    if (error) {
      if (
        error.code === "23505" &&
        (error.message.includes("kode_pengajuan") ||
          error.message.includes("petty_cash_pengajuan_pkey"))
      ) {
        attempts++;
        if (attempts >= maxAttempts) {
          throw new Error(
            "Sistem sedang sibuk dan terjadi bentrok nomor pengajuan. Silakan coba submit ulang.",
          );
        }
        if (error.message.includes("kode_pengajuan")) {
          currentCode = await generatePengajuanCode(
            payload.company_code,
            payload.department,
          );
        }
        if (error.message.includes("petty_cash_pengajuan_pkey")) {
          currentId = generateRandomId();
        }
        continue;
      }
      throw error;
    }

    const created = data as unknown as PettyCashPengajuan;
    notifyOnPcSubmitted({
      actorId: userId,
      docType: "pengajuan",
      docId: created.id,
      kode: created.kode_pengajuan,
      firstApprover: created.approvals?.[0],
    });
    return created;
  }

  throw new Error("Gagal membuat pengajuan setelah beberapa percobaan.");
};

export const fetchMyPengajuan = async (
  userId: string,
): Promise<PettyCashPengajuan[]> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select("*, petty_cash_budget(name, current_budget)")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashPengajuan[];
};

/**
 * Sama seperti fetchMyPengajuan, tapi tiap Pengajuan diikuti SELURUH
 * turunannya (Voucher -> Sub-Voucher -> Deklarasi) lewat nested select -
 * dipakai halaman "Pengajuan Saya" (pusat dokumen) supaya modal detail bisa
 * menampilkan rantai lengkap tanpa query terpisah per dokumen. Lihat
 * komentar PettyCashPengajuanWithChain (type/index.ts) utk kenapa tipe ini
 * beda dari petty_cash_voucher?: {id}[] di fetchMyPengajuan biasa.
 */
export const fetchMyPengajuanWithChain = async (
  userId: string,
): Promise<PettyCashPengajuanWithChain[]> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select(
      `*, petty_cash_budget(name, current_budget),
       petty_cash_pembatalan(*, processed_by_profile:profiles!processed_by(nama)),
       petty_cash_voucher(*, petty_cash_budget(name, current_budget),
         petty_cash_sub_voucher(*, petty_cash_deklarasi(*)))`,
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashPengajuanWithChain[];
};

export const PENGAJUAN_LIST_SELECT =
  "*, users_with_profiles:profiles!user_id(nama, email), petty_cash_budget(name, current_budget), petty_cash_pembatalan(id, status, reason, created_at)";

/**
 * Semua Pengajuan lintas user/departemen - dipakai halaman Management Petty
 * Cash (admin only, lihat petty_cash_pengajuan_update_admin di
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_management_setup.sql)). Beda dari fetchMyPengajuan
 * yang difilter `user_id`.
 */
export const fetchAllPengajuan = async (): Promise<PettyCashPengajuan[]> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select(PENGAJUAN_LIST_SELECT)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashPengajuan[];
};

export interface AdminForceEditPengajuan {
  needed_date: string;
  week_of_month: number | null;
  site: string | null;
  company_code: string;
  department: string;
  budget_id: number | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
}

/**
 * "Edit Paksa" (admin only) - beda dari editAndApprovePengajuanStep,
 * fungsi ini BISA dipanggil di status apa pun (tidak perlu giliran
 * approval) & bisa mengubah company_code/department/budget_id sekaligus -
 * dijamin admin only di dalam RPC (admin_force_update_pengajuan, lihat
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql)), bukan cuma di
 * client. total_amount SELALU dihitung ulang dari `items` di server (bukan
 * dipercaya dari sini). Tidak menyentuh status/approvals/revisions - itu
 * tetap lewat adminUpdatePengajuan/panel override yang sudah ada.
 */
export const adminForceUpdatePengajuan = async (
  id: number,
  edits: AdminForceEditPengajuan,
  reason: string,
): Promise<PettyCashPengajuan> => {
  const { data, error } = await supabase.rpc("admin_force_update_pengajuan", {
    p_id: id,
    p_needed_date: edits.needed_date,
    p_week_of_month: edits.week_of_month,
    p_site: edits.site,
    p_company_code: edits.company_code,
    p_department: edits.department,
    p_budget_id: edits.budget_id,
    p_notes: edits.notes,
    p_items: edits.items,
    p_attachments: edits.attachments,
    p_reason: reason,
  });

  if (error) throw error;
  return data as unknown as PettyCashPengajuan;
};

/**
 * Ikut join Voucher -> Sub-Voucher (tarikan dana) supaya cetak Input
 * Pengajuan bisa menampilkan ringkasan saldo & riwayat penarikan (lihat
 * buildPcPenarikanSummary, lib/pcChain.ts).
 */
export const fetchPengajuanById = async (
  id: number,
): Promise<PettyCashPengajuan> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select(
      `*, users_with_profiles:profiles!user_id(nama, email), petty_cash_budget(name, current_budget),
       petty_cash_pembatalan(*, processed_by_profile:profiles!processed_by(nama)),
       petty_cash_voucher(id, kode_voucher, status, created_at, needed_date, total_amount, budget_id, budget_name_snapshot, budget_allocations,
         petty_cash_budget(name, current_budget),
         petty_cash_sub_voucher(id, kode_sub_voucher, amount, status, created_at))`,
    )
    .eq("id", id)
    .single();

  if (error) throw error;
  return data as unknown as PettyCashPengajuan;
};

export interface PcRelatedDoc {
  type: PcDocType;
  id: number;
  kode: string;
  status: string;
}

/**
 * Semua dokumen dari satu rantai Pengajuan (Pengajuan, Voucher, Sub-Voucher,
 * Deklarasi), urut dari yang paling lama per tahap - dipakai shortcut
 * "Dokumen Terkait" (components/petty-cash/PcRelatedDocs.tsx).
 */
export const fetchPcRelatedDocs = async (
  pengajuanId: number,
): Promise<PcRelatedDoc[]> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select(
      `id, kode_pengajuan, status,
       petty_cash_voucher(id, kode_voucher, status, created_at,
         petty_cash_sub_voucher(id, kode_sub_voucher, status, created_at,
           petty_cash_deklarasi(id, kode_deklarasi, status, created_at)))`,
    )
    .eq("id", pengajuanId)
    .single();
  if (error) throw error;

  type Row = { id: number; status: string; created_at: string };
  type Deklarasi = Row & { kode_deklarasi: string };
  type SubVoucher = Row & {
    kode_sub_voucher: string;
    petty_cash_deklarasi: Deklarasi | Deklarasi[] | null;
  };
  type Voucher = Row & {
    kode_voucher: string;
    petty_cash_sub_voucher: SubVoucher | SubVoucher[] | null;
  };
  const chain = data as unknown as {
    id: number;
    kode_pengajuan: string;
    status: string;
    petty_cash_voucher: Voucher | Voucher[] | null;
  };

  const vouchers = sortDocsNewestFirst(chain.petty_cash_voucher).reverse();
  const subVouchers = vouchers.flatMap((v) =>
    sortDocsNewestFirst(v.petty_cash_sub_voucher).reverse(),
  );
  const deklarasi = subVouchers.flatMap((sv) =>
    sortDocsNewestFirst(sv.petty_cash_deklarasi).reverse(),
  );

  return [
    {
      type: "pengajuan",
      id: chain.id,
      kode: chain.kode_pengajuan,
      status: chain.status,
    },
    ...vouchers.map((v) => ({
      type: "voucher" as const,
      id: v.id,
      kode: v.kode_voucher,
      status: v.status,
    })),
    ...subVouchers.map((sv) => ({
      type: "sub_voucher" as const,
      id: sv.id,
      kode: sv.kode_sub_voucher,
      status: sv.status,
    })),
    ...deklarasi.map((d) => ({
      type: "deklarasi" as const,
      id: d.id,
      kode: d.kode_deklarasi,
      status: d.status,
    })),
  ];
};

/**
 * Antrian approval Pengajuan milik user login - id dokumen yang SEDANG
 * gilirannya diambil dari RPC pc_my_turn_doc_ids (ikut menghitung step grup
 * by departemen / approver alternatif, lihat services/pcApproverService.ts).
 */
export const fetchPengajuanApprovalQueue = async (
  _userId: string,
): Promise<PettyCashPengajuan[]> => {
  const ids = await fetchMyPcTurnIds("pengajuan");
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select(
      "*, users_with_profiles:profiles!user_id(nama, email), petty_cash_budget(name, current_budget)",
    )
    .eq("status", "In Approval")
    .in("id", ids)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const rows = (data ?? []) as unknown as PettyCashPengajuan[];
  return rows;
};

/**
 * Approve step approval milik `userId` di sebuah Pengajuan. Kalau dia
 * approver terakhir, status dokumen naik jadi "Approved" - status inilah
 * yang jadi syarat sebuah Pengajuan boleh di-voucher-kan (lihat
 * fetchApprovedPengajuanForVoucher, services/pettyCashVoucherService.ts).
 */
export const approvePengajuanStep = async (
  pengajuan: Pick<
    PettyCashPengajuan,
    "id" | "approvals" | "kode_pengajuan" | "user_id"
  >,
  userId: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = advanceApproval(pengajuan.approvals, me);
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  const { data: updated, error } = await supabase
    .from("petty_cash_pengajuan")
    .update({
      status: result.isLastApprover ? "Approved" : "In Approval",
      approvals: result.approvals,
      updated_at: new Date().toISOString(),
    })
    .eq("id", pengajuan.id)
    .eq("approvals", JSON.stringify(pengajuan.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "pengajuan",
    docId: pengajuan.id,
    kode: pengajuan.kode_pengajuan,
    creatorId: pengajuan.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};

/**
 * Reject step approval milik `userId` di sebuah Pengajuan - dokumen langsung
 * "Rejected" (tidak lanjut ke approver berikutnya), alasan dicatat sebagai
 * entri diskusi.
 */
export const rejectPengajuanStep = async (
  pengajuan: Pick<
    PettyCashPengajuan,
    "id" | "approvals" | "discussions" | "kode_pengajuan" | "user_id"
  >,
  userId: string,
  userName: string,
  reason: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const updatedApprovals = rejectApproval(pengajuan.approvals, me);
  if (!updatedApprovals)
    throw new Error("Bukan giliran Anda untuk menolak dokumen ini.");

  const newDiscussion = {
    user_id: userId,
    user_name: userName,
    message: `[PENOLAKAN] Alasan: ${reason}`,
    timestamp: new Date().toISOString(),
  };

  const { data: updated, error } = await supabase
    .from("petty_cash_pengajuan")
    .update({
      status: "Rejected",
      approvals: updatedApprovals,
      discussions: [...(pengajuan.discussions || []), newDiscussion],
      updated_at: new Date().toISOString(),
    })
    .eq("id", pengajuan.id)
    .eq("approvals", JSON.stringify(pengajuan.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "pengajuan",
    docId: pengajuan.id,
    kode: pengajuan.kode_pengajuan,
    creatorId: pengajuan.user_id,
    decision: "rejected",
  });
};

export interface EditPengajuanEdits {
  needed_date: string;
  week_of_month: number | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
  // Budget yang menanggung Pengajuan ini - approver boleh ganti dari yang
  // auto-terisi, atau membaginya ke beberapa budget (lib/pcBudget.ts).
  // undefined = tidak diubah.
  budgets?: PcBudgetRow[];
}

/**
 * "Edit & Setujui" - approver mengedit seluruh field yang bisa diedit
 * SEKALIGUS approve step dia sendiri. Versi SEBELUM edit dicatat ke
 * `revisions[]` (lihat buildEditAndApproveUpdate, lib/pcApprovalFlow.ts)
 * supaya bisa dibandingkan lagi nanti - "versi asli" = revisions[0] kalau
 * dokumen ini belum pernah direvisi sebelumnya.
 */
export const editAndApprovePengajuanStep = async (
  pengajuan: Pick<
    PettyCashPengajuan,
    | "id"
    | "approvals"
    | "revisions"
    | "needed_date"
    | "week_of_month"
    | "notes"
    | "items"
    | "attachments"
    | "kode_pengajuan"
    | "user_id"
    | "budget_allocations"
    | "budget_name_snapshot"
    | "petty_cash_budget"
  >,
  userId: string,
  userName: string,
  edits: EditPengajuanEdits,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = buildEditAndApproveUpdate(
    { ...pengajuan, budget: getPcBudgetName(pengajuan) },
    me,
    userName,
  );
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  const totalAmount = sumMoney(edits.items.map((i) => i.subtotal));
  if (edits.budgets) {
    const budgetError = validatePcBudgetRows(edits.budgets, totalAmount);
    if (budgetError) throw new Error(budgetError);
  }

  const { data: updated, error } = await supabase
    .from("petty_cash_pengajuan")
    .update({
      status: result.status,
      approvals: result.approvals,
      revisions: result.revisions,
      needed_date: edits.needed_date,
      week_of_month: edits.week_of_month,
      notes: edits.notes,
      items: edits.items,
      attachments: edits.attachments,
      total_amount: totalAmount,
      ...(edits.budgets ? toPcBudgetColumns(edits.budgets) : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", pengajuan.id)
    .eq("approvals", JSON.stringify(pengajuan.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "pengajuan",
    docId: pengajuan.id,
    kode: pengajuan.kode_pengajuan,
    creatorId: pengajuan.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};
