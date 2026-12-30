// src/services/pettyCashVoucherService.ts
//
// "Pengajuan Voucher" Petty Cash - tabel `petty_cash_voucher`, tahap
// SETELAH sebuah Input Pengajuan (petty_cash_pengajuan,
// pettyCashPengajuanService.ts) selesai di-approve. Satu Voucher = SNAPSHOT
// persis dari satu Pengajuan berstatus "Approved" (item/qty/harga/catatan/
// lampiran di-copy apa adanya, requester tidak bisa mengubahnya di sini) -
// satu Pengajuan paling banyak punya SATU Voucher aktif; kalau ditolak,
// requester boleh mengajukan ulang dari Pengajuan yang sama (unique index
// parsial, lihat supabase/migrations/0010_petty_cash_voucher_ulang.sql).
//
// Jalur approval Voucher TERPISAH dari jalur approval Pengajuan-nya -
// diambil dari Template Approval ber-approval_type "Approval Voucher" (lihat
// resolvePcAutoTemplate, services/pcApprovalTemplateService.ts).
//
// Satu-satunya isian requester di sini: METODE PENCAIRAN (Transfer/Cash/
// Overbook + rekening utk Transfer, lihat lib/pcPayment.ts) - approver
// Voucher boleh menggantinya lewat "Edit & Setujui", GA/Finance/admin lewat
// updateVoucherPaymentMethod.
//
// created_by/updated_by/created_at/updated_at di-set otomatis oleh trigger DB
// dari auth.uid() (lihat supabase/migrations/0004_petty_cash.sql (asal: petty_cash_voucher_setup.sql)).

import {
  assertPcApprovalUpdated,
  fetchMyPcTurnIds,
  getPcApproverIdentity,
} from "@/services/pcApproverService";
import { createClient } from "@/lib/supabase/client";
import {
  Attachment,
  BankAccount,
  PcPaymentInfo,
  PettyCashPengajuan,
  PettyCashPengajuanItem,
  PettyCashVoucher,
  PettyCashVoucherWithChain,
} from "@/type";
import { PC_APPROVAL_TYPE_VOUCHER } from "@/type/enum";
import { resolvePcAutoTemplate } from "@/services/pcApprovalTemplateService";
import {
  advanceApproval,
  buildEditAndApproveUpdate,
  stampPcApprovalPath,
  rejectApproval,
} from "@/lib/pcApprovalFlow";
import { generateRandomId } from "@/lib/utils";
import { sumMoney } from "@/lib/money";
import { getActiveDoc } from "@/lib/pcChain";
import {
  normalizePcPayment,
  pickPcPayment,
  validatePcPayment,
} from "@/lib/pcPayment";
import {
  notifyOnPcApproval,
  notifyOnPcSubmitted,
} from "@/lib/notifications/client";

import {
  getPcBudgetName,
  PcBudgetRow,
  toPcBudgetColumns,
  validatePcBudgetRows,
} from "@/lib/pcBudget";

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

// Sama seperti deptAbbreviations di pettyCashPengajuanService.ts -
// disamakan supaya format kode konsisten se-aplikasi.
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
 * Generate Kode Voucher Petty Cash yang unik per company.
 * Format: {COMPANY}/PC-VCR/{BULAN_ROMAWI}/{TAHUN}/{DEPT}/{URUTAN}
 */
export const generateVoucherCode = async (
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
    .from("petty_cash_voucher")
    .select("kode_voucher")
    .eq("company_code", prefix)
    // Tahun dibaca dari kodenya, BUKAN created_at: created_at UTC, jadi dokumen
    // 1 Jan jam 00.00-07.00 WIB masih "tahun lalu" & nomornya bentrok terus.
    .like("kode_voucher", `${prefix}/PC-VCR/%/${currentYearYY}/%`)
    // created_at, BUKAN id - id sekarang random (lihat generateRandomId,
    // lib/utils.ts), jadi tidak lagi berurutan sesuai waktu dibuat.
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== "PGRST116") {
    console.error("Error fetching last voucher of the year:", error);
    throw new Error("Gagal men-generate Kode Voucher.");
  }

  let nextNumber = 1;
  if (last) {
    try {
      const parts = last.kode_voucher.split("/");
      const lastNumberStr = parts[parts.length - 1];
      if (lastNumberStr) nextNumber = parseInt(lastNumberStr, 10) + 1;
    } catch (e) {
      console.error("Error parsing last voucher code:", e);
    }
  }

  return `${prefix}/PC-VCR/${currentMonthRoman}/${currentYearYY}/${deptIdentifier}/${nextNumber}`;
};

/**
 * Pengajuan milik `userId` yang sudah "Approved" dan BELUM punya Voucher
 * aktif (belum pernah dibuatkan, atau Voucher-nya ditolak) - inilah daftar
 * yang boleh dipilih requester di halaman Pengajuan Voucher.
 * `petty_cash_voucher(...)` di-embed lewat FK pengajuan_id supaya bisa
 * difilter tanpa query terpisah, sekaligus jadi riwayat Voucher yang ditolak.
 */
export const fetchApprovedPengajuanForVoucher = async (
  userId: string,
): Promise<PettyCashPengajuan[]> => {
  const { data, error } = await supabase
    .from("petty_cash_pengajuan")
    .select("*, petty_cash_voucher(id, kode_voucher, status, created_at)")
    .eq("user_id", userId)
    .eq("status", "Approved")
    .order("created_at", { ascending: false });

  if (error) throw error;
  const rows = (data ?? []) as unknown as PettyCashPengajuan[];
  return rows.filter((row) => !getActiveDoc(row.petty_cash_voucher));
};

/**
 * Voucher milik `userId` - dipakai halaman Pengajuan Voucher ("Voucher
 * Saya"), termasuk join sub-voucher (progress tarikan) & budget (batas
 * tarikan) supaya tabel & dialog "Tarik Dana" di halaman itu tidak perlu
 * query terpisah.
 */
export const fetchMyVouchers = async (
  userId: string,
): Promise<PettyCashVoucherWithChain[]> => {
  const { data, error } = await supabase
    .from("petty_cash_voucher")
    .select(
      `*, petty_cash_pengajuan(kode_pengajuan, is_eskalasi, petty_cash_pembatalan(id, status)),
       petty_cash_sub_voucher(id, kode_sub_voucher, amount, items, status, paid_at, created_at,
         petty_cash_deklarasi(id, kode_deklarasi, status, created_at)),
       petty_cash_budget(name, current_budget)`,
    )
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .order("created_at", {
      referencedTable: "petty_cash_sub_voucher",
      ascending: true,
    });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashVoucherWithChain[];
};

export const VOUCHER_LIST_SELECT =
  "*, users_with_profiles:profiles!user_id(nama, email), petty_cash_pengajuan(kode_pengajuan, is_eskalasi), petty_cash_budget(name, current_budget)";

/**
 * Semua Voucher lintas user/departemen - dipakai halaman Management Petty
 * Cash (admin only, lihat petty_cash_voucher_update_admin di
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_management_setup.sql)).
 */
export const fetchAllVouchers = async (): Promise<PettyCashVoucher[]> => {
  const { data, error } = await supabase
    .from("petty_cash_voucher")
    .select(VOUCHER_LIST_SELECT)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashVoucher[];
};

export interface AdminForceEditVoucher {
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
 * "Edit Paksa" (admin only) - sama pola dengan adminForceUpdatePengajuan
 * (services/pettyCashPengajuanService.ts), lihat komentar di sana. Dijamin
 * admin only di dalam RPC (admin_force_update_voucher, lihat
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql)).
 */
export const adminForceUpdateVoucher = async (
  id: number,
  edits: AdminForceEditVoucher,
  reason: string,
): Promise<PettyCashVoucher> => {
  const { data, error } = await supabase.rpc("admin_force_update_voucher", {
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
  return data as unknown as PettyCashVoucher;
};

export const fetchVoucherById = async (
  id: number,
): Promise<PettyCashVoucher> => {
  const { data, error } = await supabase
    .from("petty_cash_voucher")
    .select(
      `*, users_with_profiles:profiles!user_id(nama, email),
       petty_cash_pengajuan(kode_pengajuan, pengguna_budget_nama, pengguna_budget_department, is_eskalasi,
         petty_cash_pembatalan(id, status)),
       petty_cash_budget(name, current_budget),
       petty_cash_sub_voucher(id, kode_sub_voucher, amount, notes, status, created_at,
         payment_method, bank_name, bank_account_number, bank_account_holder_name,
         petty_cash_deklarasi(id, kode_deklarasi, status, created_at))`,
    )
    .eq("id", id)
    .single();

  if (error) throw error;
  return data as unknown as PettyCashVoucher;
};

/**
 * Buat Voucher baru dari sebuah Pengajuan yang sudah "Approved" - item,
 * nominal, catatan, dan lampiran di-snapshot APA ADANYA dari Pengajuan
 * asalnya (tidak bisa diedit di sini, lihat komentar di atas file ini).
 * Jalur approval-nya diambil dari Template Approval ber-approval_type
 * "Approval Voucher" untuk departemen yang sama. `payment` = metode
 * pencairan pilihan requester (wajib, rekening wajib kalau Transfer).
 */
export const createVoucherFromPengajuan = async (
  pengajuan: Pick<
    PettyCashPengajuan,
    | "id"
    | "company_code"
    | "department"
    | "budget_id"
    | "needed_date"
    | "week_of_month"
    | "site"
    | "notes"
    | "items"
    | "total_amount"
    | "attachments"
  >,
  userId: string,
  payment: PcPaymentInfo,
): Promise<PettyCashVoucher> => {
  const paymentError = validatePcPayment(payment);
  if (paymentError) throw new Error(paymentError);

  const template = await resolvePcAutoTemplate(
    pengajuan.department,
    pengajuan.site,
    pengajuan.company_code,
    PC_APPROVAL_TYPE_VOUCHER,
  );
  if (!template) {
    throw new Error(
      `Belum ada Template Approval "Approval Voucher" untuk departemen "${pengajuan.department}", site "${pengajuan.site ?? "-"}", perusahaan "${pengajuan.company_code}". Hubungi GA/Admin untuk mengatur Template Approval terlebih dahulu.`,
    );
  }

  let attempts = 0;
  const maxAttempts = 5;
  let currentCode = await generateVoucherCode(
    pengajuan.company_code,
    pengajuan.department,
  );
  let currentId = generateRandomId();

  while (attempts < maxAttempts) {
    const dbPayload = {
      id: currentId,
      kode_voucher: currentCode,
      pengajuan_id: pengajuan.id,
      user_id: userId,
      company_code: pengajuan.company_code,
      department: pengajuan.department,
      // budget_allocations ikut disalin dari Pengajuan oleh trigger DB
      // (sync_petty_cash_budget_allocations, 0036).
      budget_id: pengajuan.budget_id,
      needed_date: pengajuan.needed_date,
      week_of_month: pengajuan.week_of_month,
      site: pengajuan.site,
      notes: pengajuan.notes,
      items: pengajuan.items,
      total_amount: pengajuan.total_amount,
      attachments: pengajuan.attachments,
      ...normalizePcPayment(payment),
      status: "In Approval",
      approvals: stampPcApprovalPath(template.approval_path, pengajuan.company_code),
      discussions: [],
      revisions: [],
    };

    const { data, error } = await supabase
      .from("petty_cash_voucher")
      .insert([dbPayload])
      .select()
      .single();

    if (error) {
      if (
        error.code === "23505" &&
        error.message.includes("petty_cash_voucher_pengajuan_active_key")
      ) {
        throw new Error(
          "Pengajuan ini sudah punya Voucher yang sedang diproses atau sudah disetujui.",
        );
      }
      if (
        error.code === "23505" &&
        (error.message.includes("kode_voucher") ||
          error.message.includes("petty_cash_voucher_pkey"))
      ) {
        attempts++;
        if (attempts >= maxAttempts) {
          throw new Error(
            "Sistem sedang sibuk dan terjadi bentrok nomor voucher. Silakan coba submit ulang.",
          );
        }
        if (error.message.includes("kode_voucher")) {
          currentCode = await generateVoucherCode(
            pengajuan.company_code,
            pengajuan.department,
          );
        }
        if (error.message.includes("petty_cash_voucher_pkey")) {
          currentId = generateRandomId();
        }
        continue;
      }
      throw error;
    }

    const created = data as unknown as PettyCashVoucher;
    notifyOnPcSubmitted({
      actorId: userId,
      docType: "voucher",
      docId: created.id,
      kode: created.kode_voucher,
      firstApprover: created.approvals?.[0],
    });
    return created;
  }

  throw new Error("Gagal membuat voucher setelah beberapa percobaan.");
};

/**
 * Antrian approval Voucher milik `userId` - lihat komentar
 * fetchPengajuanApprovalQueue (pettyCashPengajuanService.ts).
 */
export const fetchVoucherApprovalQueue = async (
  _userId: string,
): Promise<PettyCashVoucher[]> => {
  const ids = await fetchMyPcTurnIds("voucher");
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("petty_cash_voucher")
    .select(
      "*, users_with_profiles:profiles!user_id(nama, email), petty_cash_pengajuan(kode_pengajuan, is_eskalasi), petty_cash_budget(name, current_budget)",
    )
    .eq("status", "In Approval")
    .in("id", ids)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const rows = (data ?? []) as unknown as PettyCashVoucher[];
  return rows;
};

export const approveVoucherStep = async (
  voucher: Pick<
    PettyCashVoucher,
    "id" | "approvals" | "kode_voucher" | "user_id"
  >,
  userId: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = advanceApproval(voucher.approvals, me);
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  const { data: updated, error } = await supabase
    .from("petty_cash_voucher")
    .update({
      status: result.isLastApprover ? "Approved" : "In Approval",
      approvals: result.approvals,
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucher.id)
    .eq("approvals", JSON.stringify(voucher.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "voucher",
    docId: voucher.id,
    kode: voucher.kode_voucher,
    creatorId: voucher.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};

export const rejectVoucherStep = async (
  voucher: Pick<
    PettyCashVoucher,
    "id" | "approvals" | "discussions" | "kode_voucher" | "user_id"
  >,
  userId: string,
  userName: string,
  reason: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const updatedApprovals = rejectApproval(voucher.approvals, me);
  if (!updatedApprovals)
    throw new Error("Bukan giliran Anda untuk menolak dokumen ini.");

  const newDiscussion = {
    user_id: userId,
    user_name: userName,
    message: `[PENOLAKAN] Alasan: ${reason}`,
    timestamp: new Date().toISOString(),
  };

  const { data: updated, error } = await supabase
    .from("petty_cash_voucher")
    .update({
      status: "Rejected",
      approvals: updatedApprovals,
      discussions: [...(voucher.discussions || []), newDiscussion],
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucher.id)
    .eq("approvals", JSON.stringify(voucher.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "voucher",
    docId: voucher.id,
    kode: voucher.kode_voucher,
    creatorId: voucher.user_id,
    decision: "rejected",
  });
};

export interface EditVoucherEdits {
  needed_date: string;
  week_of_month: number | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
  // undefined = metode pencairan tidak diubah.
  payment?: PcPaymentInfo;
  // undefined = budget tidak diubah. Lihat EditPengajuanEdits.budgets.
  budgets?: PcBudgetRow[];
}

/**
 * "Edit & Setujui" - approver Voucher mengedit seluruh field yang bisa
 * diedit SEKALIGUS approve step dia sendiri. Sama pola dengan
 * editAndApprovePengajuanStep (pettyCashPengajuanService.ts) - lihat
 * komentar di sana.
 */
export const editAndApproveVoucherStep = async (
  voucher: Pick<
    PettyCashVoucher,
    | "id"
    | "approvals"
    | "revisions"
    | "needed_date"
    | "week_of_month"
    | "notes"
    | "items"
    | "attachments"
    | "kode_voucher"
    | "user_id"
    | "payment_method"
    | "bank_name"
    | "bank_account_number"
    | "bank_account_holder_name"
    | "budget_allocations"
    | "budget_name_snapshot"
    | "petty_cash_budget"
  >,
  userId: string,
  userName: string,
  edits: EditVoucherEdits,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = buildEditAndApproveUpdate(
    {
      ...voucher,
      payment: pickPcPayment(voucher),
      budget: getPcBudgetName(voucher),
    },
    me,
    userName,
  );
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  if (edits.payment) {
    const paymentError = validatePcPayment(edits.payment);
    if (paymentError) throw new Error(paymentError);
  }

  const totalAmount = sumMoney(edits.items.map((i) => i.subtotal));
  if (edits.budgets) {
    const budgetError = validatePcBudgetRows(edits.budgets, totalAmount);
    if (budgetError) throw new Error(budgetError);
  }

  const { data: updated, error } = await supabase
    .from("petty_cash_voucher")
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
      ...(edits.payment ? normalizePcPayment(edits.payment) : {}),
      ...(edits.budgets ? toPcBudgetColumns(edits.budgets) : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", voucher.id)
    .eq("approvals", JSON.stringify(voucher.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "voucher",
    docId: voucher.id,
    kode: voucher.kode_voucher,
    creatorId: voucher.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};

/**
 * Ganti metode pencairan Voucher di luar "Edit & Setujui" - GA/Finance/
 * admin/approver Voucher, selama Voucher masih In Approval/Approved. Hak
 * akses dicek di RPC update_petty_cash_voucher_payment_method
 * (supabase/migrations/0015_petty_cash_revisi.sql), perubahannya dicatat
 * sbg entri diskusi Voucher.
 */
export const closeVoucherRemainder = async (
  id: number,
  reason: string,
): Promise<PettyCashVoucher> => {
  const { data, error } = await supabase.rpc(
    "close_petty_cash_voucher_remainder",
    { p_id: id, p_reason: reason },
  );
  if (error) throw error;
  return data as unknown as PettyCashVoucher;
};

export const updateVoucherPaymentMethod = async (
  voucherId: number,
  payment: PcPaymentInfo,
): Promise<PettyCashVoucher> => {
  const paymentError = validatePcPayment(payment);
  if (paymentError) throw new Error(paymentError);
  const normalized = normalizePcPayment(payment);

  const { data, error } = await supabase.rpc(
    "update_petty_cash_voucher_payment_method",
    {
      p_id: voucherId,
      p_payment_method: normalized.payment_method,
      p_bank_name: normalized.bank_name,
      p_bank_account_number: normalized.bank_account_number,
      p_bank_account_holder_name: normalized.bank_account_holder_name,
    },
  );
  if (error) throw error;
  return data as unknown as PettyCashVoucher;
};

/**
 * Rekening tersimpan milik PEMILIK Voucher - user_bank_accounts privat per
 * user, jadi approver/GA/Finance membacanya lewat RPC
 * get_petty_cash_voucher_bank_accounts (dicek hak aksesnya di sana).
 */
export const fetchVoucherOwnerBankAccounts = async (
  voucherId: number,
): Promise<BankAccount[]> => {
  const { data, error } = await supabase.rpc(
    "get_petty_cash_voucher_bank_accounts",
    { p_voucher_id: voucherId },
  );
  if (error) throw error;
  return (data ?? []) as BankAccount[];
};
