// src/services/pettyCashDeklarasiService.ts
//
// "Deklarasi" Petty Cash - tabel `petty_cash_deklarasi`, tahap SETELAH
// sebuah Sub-Voucher (petty_cash_sub_voucher, tarikan dana parsial - lihat
// services/pettyCashSubVoucherService.ts) ditarik. Di sini requester
// melaporkan pemakaian RIIL dana yang sudah dicairkan lewat tarikan itu -
// item disalin dari Voucher asalnya tapi qty/unit_price/note per baris
// BOLEH disesuaikan ke pemakaian riil (beda dari createVoucherFromPengajuan
// yang snapshot apa adanya) - satu Sub-Voucher paling banyak punya SATU
// Deklarasi aktif; yang ditolak boleh diajukan ulang, dan total Deklarasi
// tidak boleh melebihi nominal tarikan (dijaga index parsial & trigger di
// supabase/migrations/0009_petty_cash_pengembalian.sql).
//
// Jalur approval Deklarasi TERPISAH dari jalur approval Voucher-nya -
// diambil dari Template Approval ber-approval_type "Approval Deklarasi"
// (lihat resolvePcAutoTemplate, services/pcApprovalTemplateService.ts).
//
// created_by/updated_by/created_at/updated_at di-set otomatis oleh trigger DB
// dari auth.uid() (lihat supabase/migrations/0004_petty_cash.sql (asal: petty_cash_deklarasi_setup.sql)).

import {
  assertPcApprovalUpdated,
  fetchMyPcTurnIds,
  getPcApproverIdentity,
} from "@/services/pcApproverService";
import { createClient } from "@/lib/supabase/client";
import {
  Attachment,
  PettyCashDeklarasi,
  PettyCashPengajuanItem,
} from "@/type";
import { PC_APPROVAL_TYPE_DEKLARASI } from "@/type/enum";
import { resolvePcAutoTemplate } from "@/services/pcApprovalTemplateService";
import {
  advanceApproval,
  buildEditAndApproveUpdate,
  stampPcApprovalPath,
  rejectApproval,
  hasFinanceApprover,
} from "@/lib/pcApprovalFlow";
import { generateRandomId } from "@/lib/utils";
import { sumMoney } from "@/lib/money";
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

// Sama seperti deptAbbreviations di pettyCashVoucherService.ts - disamakan
// supaya format kode konsisten se-aplikasi.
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

// Budget nested lewat Voucher (Deklarasi sendiri tidak punya budget_id -
// budget dipotong di tahap sub-voucher, lihat komentar PettyCashSubVoucher,
// type/index.ts) - dipakai nampilin Budget yang menanggung dokumen ini,
// GANTI cost center MR/PO (dead field, tidak pernah dipakai di alur baru
// petty cash - lihat PcDocumentInfoPanel.tsx).
const VOUCHER_WITH_PENGAJUAN =
  "petty_cash_voucher(kode_voucher, total_amount, pengajuan_id, budget_name_snapshot, budget_allocations, petty_cash_pengajuan(kode_pengajuan, pengguna_budget_nama, pengguna_budget_department, is_eskalasi), petty_cash_budget(name, current_budget)), petty_cash_sub_voucher(kode_sub_voucher, amount)";

/**
 * Generate Kode Deklarasi Petty Cash yang unik per company.
 * Format: {COMPANY}/PC-DKL/{BULAN_ROMAWI}/{TAHUN}/{DEPT}/{URUTAN}
 */
export const generateDeklarasiCode = async (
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
    .from("petty_cash_deklarasi")
    .select("kode_deklarasi")
    .eq("company_code", prefix)
    // Tahun dibaca dari kodenya, BUKAN created_at: created_at UTC, jadi dokumen
    // 1 Jan jam 00.00-07.00 WIB masih "tahun lalu" & nomornya bentrok terus.
    .like("kode_deklarasi", `${prefix}/PC-DKL/%/${currentYearYY}/%`)
    // created_at, BUKAN id - id sekarang random (lihat generateRandomId,
    // lib/utils.ts), jadi tidak lagi berurutan sesuai waktu dibuat.
    .order("created_at", { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== "PGRST116") {
    console.error("Error fetching last deklarasi of the year:", error);
    throw new Error("Gagal men-generate Kode Deklarasi.");
  }

  let nextNumber = 1;
  if (last) {
    try {
      const parts = last.kode_deklarasi.split("/");
      const lastNumberStr = parts[parts.length - 1];
      if (lastNumberStr) nextNumber = parseInt(lastNumberStr, 10) + 1;
    } catch (e) {
      console.error("Error parsing last deklarasi code:", e);
    }
  }

  return `${prefix}/PC-DKL/${currentMonthRoman}/${currentYearYY}/${deptIdentifier}/${nextNumber}`;
};

export const fetchMyDeklarasi = async (
  userId: string,
): Promise<PettyCashDeklarasi[]> => {
  const { data, error } = await supabase
    .from("petty_cash_deklarasi")
    .select(`*, ${VOUCHER_WITH_PENGAJUAN}`)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashDeklarasi[];
};

/**
 * Satu Deklarasi by id - dipakai halaman detail + cetak
 * (petty-cash/deklarasi/[id]/page.tsx), sama pola dengan fetchPengajuanById/
 * fetchVoucherById di service sebelahnya.
 */
export const fetchDeklarasiById = async (
  id: number,
): Promise<PettyCashDeklarasi> => {
  const { data, error } = await supabase
    .from("petty_cash_deklarasi")
    .select(
      `*, users_with_profiles:profiles!user_id(nama, email), ${VOUCHER_WITH_PENGAJUAN}`,
    )
    .eq("id", id)
    .single();

  if (error) throw error;
  return data as unknown as PettyCashDeklarasi;
};

export const DEKLARASI_LIST_SELECT = `*, users_with_profiles:profiles!user_id(nama, email), ${VOUCHER_WITH_PENGAJUAN}`;

/**
 * Semua Deklarasi lintas user/departemen - dipakai halaman Management Petty
 * Cash (admin only, lihat petty_cash_deklarasi_update_admin di
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_management_setup.sql)).
 */
export const fetchAllDeklarasi = async (): Promise<PettyCashDeklarasi[]> => {
  const { data, error } = await supabase
    .from("petty_cash_deklarasi")
    .select(DEKLARASI_LIST_SELECT)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as unknown as PettyCashDeklarasi[];
};

export interface AdminForceEditDeklarasi {
  company_code: string;
  department: string;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
}

/**
 * "Edit Paksa" (admin only) - sama pola dengan adminForceUpdatePengajuan
 * (services/pettyCashPengajuanService.ts). Deklarasi tidak punya
 * needed_date/week_of_month/budget_id sendiri (lihat komentar
 * PettyCashDeklarasi, type/index.ts) jadi tidak ada di sini - week_of_month/
 * site tetap ikut nilai yang disalin dari Voucher asalnya, sengaja tidak
 * diedit lewat sini juga (konsisten dgn EditDeklarasiEdits di atas). Dijamin
 * admin only di dalam RPC (admin_force_update_deklarasi, lihat
 * supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql)).
 */
export const adminForceUpdateDeklarasi = async (
  id: number,
  edits: AdminForceEditDeklarasi,
  reason: string,
): Promise<PettyCashDeklarasi> => {
  const { data, error } = await supabase.rpc(
    "admin_force_update_deklarasi",
    {
      p_id: id,
      p_company_code: edits.company_code,
      p_department: edits.department,
      p_notes: edits.notes,
      p_items: edits.items,
      p_attachments: edits.attachments,
      p_reason: reason,
    },
  );

  if (error) throw error;
  return data as unknown as PettyCashDeklarasi;
};

export interface CreateDeklarasiPayload {
  sub_voucher_id: number;
  voucher_id: number;
  company_code: string;
  department: string;
  // Disalin dari Voucher asalnya - lihat komentar week_of_month/site di
  // PettyCashDeklarasi (type/index.ts).
  week_of_month: number | null;
  site: string | null;
  notes: string;
  items: PettyCashPengajuanItem[];
  total_amount: number;
  attachments: Attachment[];
}

/**
 * Buat Deklarasi baru dari sebuah Sub-Voucher (tarikan dana parsial) - item
 * disalin dari Voucher asalnya, tapi qty/unit_price/note per baris boleh
 * sudah disesuaikan requester ke pemakaian riil (lihat komentar di atas
 * file ini). Jalur approval-nya diambil dari Template Approval
 * ber-approval_type "Approval Deklarasi" untuk departemen yang sama. Begitu
 * Deklarasi ini disetujui, trigger DB
 * (supabase/migrations/0004_petty_cash.sql (asal: petty_cash_voucher_deklarasi_complete_setup.sql)) yang cek apakah SEMUA
 * sub-voucher Voucher induknya sudah tuntas dideklarasikan.
 */
export const createDeklarasiFromSubVoucher = async (
  payload: CreateDeklarasiPayload,
  userId: string,
): Promise<PettyCashDeklarasi> => {
  if (payload.items.length === 0) {
    throw new Error("Minimal harus ada 1 barang di deklarasi.");
  }
  // Dijaga juga oleh trigger check_petty_cash_deklarasi_bukti
  // (supabase/migrations/0032_pc_bukti_wajib.sql).
  if (payload.attachments.length === 0) {
    throw new Error("Bukti struk/nota wajib dilampirkan.");
  }

  const template = await resolvePcAutoTemplate(
    payload.department,
    payload.site,
    payload.company_code,
    PC_APPROVAL_TYPE_DEKLARASI,
  );
  if (!template) {
    throw new Error(
      `Belum ada Template Approval "Approval Deklarasi" untuk departemen "${payload.department}", site "${payload.site ?? "-"}", perusahaan "${payload.company_code}". Hubungi GA/Admin untuk mengatur Template Approval terlebih dahulu.`,
    );
  }
  // Approval Deklarasi wajib dicek minimal 1 orang Finance (lihat
  // hasFinanceApprover, lib/pcApprovalFlow.ts) - template lama yang belum
  // memenuhi ditolak di sini dgn pesan jelas, bukan error trigger DB.
  if (!hasFinanceApprover(template.approval_path)) {
    throw new Error(
      `Template Approval Deklarasi "${template.template_name}" belum memiliki approver dari departemen Finance (wajib minimal 1). Hubungi GA/Admin untuk melengkapinya.`,
    );
  }

  let attempts = 0;
  const maxAttempts = 5;
  let currentCode = await generateDeklarasiCode(
    payload.company_code,
    payload.department,
  );
  let currentId = generateRandomId();

  while (attempts < maxAttempts) {
    const dbPayload = {
      id: currentId,
      kode_deklarasi: currentCode,
      sub_voucher_id: payload.sub_voucher_id,
      voucher_id: payload.voucher_id,
      user_id: userId,
      company_code: payload.company_code,
      department: payload.department,
      week_of_month: payload.week_of_month,
      site: payload.site,
      notes: payload.notes,
      items: payload.items,
      total_amount: payload.total_amount,
      attachments: payload.attachments,
      status: "In Approval",
      approvals: stampPcApprovalPath(template.approval_path, payload.company_code),
      discussions: [],
      revisions: [],
    };

    const { data, error } = await supabase
      .from("petty_cash_deklarasi")
      .insert([dbPayload])
      .select()
      .single();

    if (error) {
      if (
        error.code === "23505" &&
        error.message.includes("petty_cash_deklarasi_sub_voucher_active_key")
      ) {
        throw new Error(
          "Sub-Voucher ini sudah punya Deklarasi yang sedang diproses atau sudah disetujui.",
        );
      }
      if (
        error.code === "23505" &&
        (error.message.includes("kode_deklarasi") ||
          error.message.includes("petty_cash_deklarasi_pkey"))
      ) {
        attempts++;
        if (attempts >= maxAttempts) {
          throw new Error(
            "Sistem sedang sibuk dan terjadi bentrok nomor deklarasi. Silakan coba submit ulang.",
          );
        }
        if (error.message.includes("kode_deklarasi")) {
          currentCode = await generateDeklarasiCode(
            payload.company_code,
            payload.department,
          );
        }
        if (error.message.includes("petty_cash_deklarasi_pkey")) {
          currentId = generateRandomId();
        }
        continue;
      }
      throw error;
    }

    const created = data as unknown as PettyCashDeklarasi;
    notifyOnPcSubmitted({
      actorId: userId,
      docType: "deklarasi",
      docId: created.id,
      kode: created.kode_deklarasi,
      firstApprover: created.approvals?.[0],
    });
    return created;
  }

  throw new Error("Gagal membuat deklarasi setelah beberapa percobaan.");
};

/**
 * Antrian approval Deklarasi milik `userId` - lihat komentar
 * fetchPengajuanApprovalQueue (pettyCashPengajuanService.ts).
 */
export const fetchDeklarasiApprovalQueue = async (
  _userId: string,
): Promise<PettyCashDeklarasi[]> => {
  const ids = await fetchMyPcTurnIds("deklarasi");
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("petty_cash_deklarasi")
    .select(
      `*, users_with_profiles:profiles!user_id(nama, email), ${VOUCHER_WITH_PENGAJUAN}`,
    )
    .eq("status", "In Approval")
    .in("id", ids)
    .order("created_at", { ascending: true });

  if (error) throw error;
  const rows = (data ?? []) as unknown as PettyCashDeklarasi[];
  return rows;
};

export const approveDeklarasiStep = async (
  deklarasi: Pick<
    PettyCashDeklarasi,
    "id" | "approvals" | "kode_deklarasi" | "user_id"
  >,
  userId: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = advanceApproval(deklarasi.approvals, me);
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  const { data: updated, error } = await supabase
    .from("petty_cash_deklarasi")
    .update({
      status: result.isLastApprover ? "Approved" : "In Approval",
      approvals: result.approvals,
      updated_at: new Date().toISOString(),
    })
    .eq("id", deklarasi.id)
    .eq("approvals", JSON.stringify(deklarasi.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "deklarasi",
    docId: deklarasi.id,
    kode: deklarasi.kode_deklarasi,
    creatorId: deklarasi.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};

export const rejectDeklarasiStep = async (
  deklarasi: Pick<
    PettyCashDeklarasi,
    "id" | "approvals" | "discussions" | "kode_deklarasi" | "user_id"
  >,
  userId: string,
  userName: string,
  reason: string,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const updatedApprovals = rejectApproval(deklarasi.approvals, me);
  if (!updatedApprovals)
    throw new Error("Bukan giliran Anda untuk menolak dokumen ini.");

  const newDiscussion = {
    user_id: userId,
    user_name: userName,
    message: `[PENOLAKAN] Alasan: ${reason}`,
    timestamp: new Date().toISOString(),
  };

  const { data: updated, error } = await supabase
    .from("petty_cash_deklarasi")
    .update({
      status: "Rejected",
      approvals: updatedApprovals,
      discussions: [...(deklarasi.discussions || []), newDiscussion],
      updated_at: new Date().toISOString(),
    })
    .eq("id", deklarasi.id)
    .eq("approvals", JSON.stringify(deklarasi.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "deklarasi",
    docId: deklarasi.id,
    kode: deklarasi.kode_deklarasi,
    creatorId: deklarasi.user_id,
    decision: "rejected",
  });
};

export interface EditDeklarasiEdits {
  // Deklarasi tidak punya needed_date sendiri (lihat komentar di
  // PettyCashDeklarasi, type/index.ts) - week_of_month/site tetap ikut
  // dokumen (disalin dari Voucher), tidak diedit lewat sini.
  notes: string | null;
  items: PettyCashPengajuanItem[];
  attachments: Attachment[];
}

/**
 * "Edit & Setujui" - approver Deklarasi mengedit item/catatan/lampiran
 * SEKALIGUS approve step dia sendiri. Sama pola dengan
 * editAndApprovePengajuanStep (pettyCashPengajuanService.ts) - lihat
 * komentar di sana.
 */
export const editAndApproveDeklarasiStep = async (
  deklarasi: Pick<
    PettyCashDeklarasi,
    | "id"
    | "approvals"
    | "revisions"
    | "notes"
    | "items"
    | "attachments"
    | "kode_deklarasi"
    | "user_id"
  >,
  userId: string,
  userName: string,
  edits: EditDeklarasiEdits,
): Promise<void> => {
  const me = await getPcApproverIdentity(userId);
  const result = buildEditAndApproveUpdate(deklarasi, me, userName);
  if (!result) throw new Error("Bukan giliran Anda untuk approve dokumen ini.");

  const totalAmount = sumMoney(edits.items.map((i) => i.subtotal));

  const { data: updated, error } = await supabase
    .from("petty_cash_deklarasi")
    .update({
      status: result.status,
      approvals: result.approvals,
      revisions: result.revisions,
      notes: edits.notes,
      items: edits.items,
      attachments: edits.attachments,
      total_amount: totalAmount,
      updated_at: new Date().toISOString(),
    })
    .eq("id", deklarasi.id)
    .eq("approvals", JSON.stringify(deklarasi.approvals))
    .select("id");

  if (error) throw error;
  assertPcApprovalUpdated(updated);
  notifyOnPcApproval({
    actorId: userId,
    docType: "deklarasi",
    docId: deklarasi.id,
    kode: deklarasi.kode_deklarasi,
    creatorId: deklarasi.user_id,
    nextApprover: result.nextApprover,
    decision: "approved",
  });
};
