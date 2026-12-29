// src/lib/pcApprovalFlow.ts
//
// Logic approval sekuensial yang dipakai bareng oleh Approval Pengajuan,
// Approval Voucher, dan (nanti) Approval Deklarasi Petty Cash - ketiganya
// punya bentuk `approvals` yang identik: array approver yang SEMUA mulai
// berstatus "pending" saat dokumen dibuat (approval_path template di-copy
// apa adanya, lihat createPettyCashPengajuan di pettyCashPengajuanService.ts).
// "Giliran" seseorang ditentukan saat baca, bukan disimpan - lihat
// isMyApprovalTurn.
//
// Diekstrak dari idiom yang sudah dipakai duluan di
// app/(With Sidebar)/petty-cash/[id]/page.tsx (myApprovalIndex/isMyTurn) -
// RLS UPDATE policy tabel-tabel ini (lihat
// supabase/migrations/0004_petty_cash.sql (asal: petty_cash_pengajuan_approval_setup.sql)) cuma menjamin "kamu ADA
// di approvals dengan status pending", BUKAN "sekarang giliran kamu" (semua
// approver mulai pending) - jadi urutan tetap wajib dicek di app lewat fungsi
// di sini sebelum mengizinkan approve/reject.

import { PcApprovalCandidate, PcApprovalLevel, PcPaymentInfo } from "@/type";
import { PC_APPROVAL_LEVEL_OPTIONS } from "@/type/enum";
import { FINANCE_DEPARTMENT } from "@/lib/constants/departments";

/**
 * Jalur approval memuat minimal 1 approver departemen Finance - WAJIB utk
 * Template "Approval Deklarasi" (lihat check_pc_approval_template_finance,
 * supabase/migrations/0015_petty_cash_revisi.sql). Step grup dihitung
 * Finance hanya kalau SEMUA kandidatnya Finance - `department` step grup
 * diisi departemen bersama kandidatnya (buildPcStep), jadi cukup cek itu.
 */
export const hasFinanceApprover = (
  approvals: { department?: string | null }[] | null | undefined,
): boolean =>
  (approvals ?? []).some((a) => a.department === FINANCE_DEPARTMENT);

export interface PcApprovalStep {
  userid: string;
  nama?: string;
  department?: string;
  role?: string;
  status: "pending" | "approved" | "rejected";
  processed_at?: string | null;
  alternatives?: PcApprovalCandidate[] | null;
}

// ==========================================
// STEP GRUP (approval by departemen + approver alternatif)
// ==========================================
// Satu step boleh berisi beberapa kandidat (user dan/atau departemen) dengan
// logika ATAU - cukup satu yang approve. Step lama (tanpa `alternatives`)
// tetap step satu orang biasa. Aturan "siapa boleh mengambil" HARUS sama
// dengan pc_step_is_for_user di DB
// (supabase/migrations/0030_petty_cash_approval_group_budget_multi.sql).

/** Identitas user yang mau approve - cukup `id` utk step satu orang. */
export interface PcApproverIdentity {
  id: string;
  nama?: string | null;
  department?: string | null;
  role?: string | null;
  company?: string | null;
  is_active?: boolean | null;
}

type ApproverLike = string | PcApproverIdentity;
const toIdentity = (who: ApproverLike): PcApproverIdentity =>
  typeof who === "string" ? { id: who } : who;

/** Role yang boleh mengambil approval step by departemen. */
export const PC_DEPARTMENT_APPROVER_ROLES = ["approver", "admin"];

export const isPcGroupStep = (step: {
  alternatives?: PcApprovalCandidate[] | null;
}): boolean => (step.alternatives?.length ?? 0) > 0;

/** Kandidat sebuah step - step lama satu orang jadi satu kandidat user. */
export const getPcStepCandidates = (step: {
  userid: string;
  nama?: string;
  department?: string;
  role?: string;
  alternatives?: PcApprovalCandidate[] | null;
}): PcApprovalCandidate[] =>
  isPcGroupStep(step)
    ? (step.alternatives as PcApprovalCandidate[])
    : step.userid
      ? [
          {
            kind: "user",
            userid: step.userid,
            nama: step.nama ?? "",
            department: step.department ?? "",
            role: step.role ?? "",
          },
        ]
      : [];

export const candidateKey = (c: PcApprovalCandidate): string =>
  c.kind === "user" ? `user:${c.userid}` : `department:${c.department}`;

export const describePcCandidate = (c: PcApprovalCandidate): string =>
  c.kind === "user" ? c.nama || "(tanpa nama)" : `Dept. ${c.department}`;

/** Label kandidat step grup, mis. "Dept. Finance / Budi". */
export const describePcCandidates = (
  candidates: PcApprovalCandidate[],
): string => candidates.map(describePcCandidate).join(" / ");

/**
 * Bentuk satu step dari daftar kandidat. Tepat satu kandidat user = step
 * lama biasa (tanpa `alternatives`) supaya kompatibel dgn semua tampilan.
 * Step grup: `userid` kosong, `nama` = label kandidat, `department` =
 * departemen bersama semua kandidat (kosong kalau campuran - lihat
 * hasFinanceApprover).
 */
export const buildPcStep = (
  candidates: PcApprovalCandidate[],
  level: PcApprovalLevel | null | undefined,
): {
  userid: string;
  nama: string;
  department: string;
  role: string;
  level: PcApprovalLevel | null;
  status: "pending";
  alternatives?: PcApprovalCandidate[];
} => {
  if (candidates.length === 1 && candidates[0].kind === "user") {
    const c = candidates[0];
    return {
      userid: c.userid,
      nama: c.nama,
      department: c.department,
      role: c.role,
      level: level ?? null,
      status: "pending",
    };
  }
  const depts = [...new Set(candidates.map((c) => c.department))];
  return {
    userid: "",
    nama: describePcCandidates(candidates),
    department: depts.length === 1 ? depts[0] : "",
    role: "",
    level: level ?? null,
    status: "pending",
    alternatives: candidates,
  };
};

/**
 * Salin approval_path template ke dokumen baru: kandidat departemen dikunci
 * ke company dokumen (approver dept hanya dari perusahaan yang sama).
 */
export const stampPcApprovalPath = <T extends PcApprovalStep>(
  path: T[],
  companyCode: string | null | undefined,
): T[] =>
  path.map((step) =>
    isPcGroupStep(step)
      ? {
          ...step,
          alternatives: step.alternatives!.map((c) =>
            c.kind === "department"
              ? { ...c, company_code: companyCode ?? null }
              : c,
          ),
        }
      : step,
  );

const candidateMatches = (
  c: PcApprovalCandidate,
  me: PcApproverIdentity,
): boolean => {
  if (c.kind === "user") return c.userid === me.id;
  return (
    !!me.department &&
    me.department === c.department &&
    PC_DEPARTMENT_APPROVER_ROLES.includes(me.role ?? "") &&
    me.is_active !== false &&
    (!c.company_code || c.company_code === me.company)
  );
};

/**
 * Apakah `who` tercantum di step ini (sebagai orangnya, atau salah satu
 * kandidat grup). Kandidat departemen hanya bisa dicocokkan kalau `who`
 * berupa identitas lengkap (department/role/company).
 */
export const isPcStepForUser = (
  step: Pick<PcApprovalStep, "userid" | "alternatives">,
  who: ApproverLike,
): boolean => {
  const me = toIdentity(who);
  if (!me.id) return false;
  if (step.userid && step.userid === me.id) return true;
  return (step.alternatives ?? []).some((c) => candidateMatches(c, me));
};

/** `who` tercantum di salah satu step jalur approval ini (status apa pun). */
export const isOnPcApprovalPath = (
  approvals: Pick<PcApprovalStep, "userid" | "alternatives">[] | null | undefined,
  who: ApproverLike,
): boolean => (approvals ?? []).some((s) => isPcStepForUser(s, who));

/** Isi identitas pemroses ke step (step grup: userid/nama/dept/role). */
const stampProcessor = <T extends PcApprovalStep>(
  step: T,
  me: PcApproverIdentity,
  status: "approved" | "rejected",
): T => ({
  ...step,
  ...(isPcGroupStep(step)
    ? {
        userid: me.id,
        nama: me.nama ?? step.nama ?? "",
        department: me.department ?? step.department ?? "",
        role: me.role ?? step.role ?? "",
      }
    : {}),
  status,
  processed_at: new Date().toISOString(),
});

/**
 * Level approver ke-`index` (lihat PcApprovalLevel, type/index.ts). Jalur
 * lama dari sebelum fitur level ada tidak punya `level` - fallback-nya
 * approver terakhir "Disetujui Oleh", sisanya "Dicek Oleh".
 */
export const getPcApprovalLevel = (
  approvals: { level?: PcApprovalLevel | null }[],
  index: number,
): PcApprovalLevel =>
  approvals[index]?.level ??
  (index === approvals.length - 1 ? "Disetujui Oleh" : "Dicek Oleh");

/**
 * Index baris pertama yang levelnya MUNDUR dari baris sebelumnya (mis.
 * "Dicek Oleh" setelah "Disetujui Oleh"), -1 kalau urutannya sudah benar.
 * Approval tetap sekuensial per baris - level cuma label, jadi urutannya
 * harus sejalan supaya kolom tanda tangan cetak tidak loncat-loncat.
 */
export const findPcLevelOrderError = (
  approvals: { level?: PcApprovalLevel | null }[],
): number => {
  let prev = 0;
  for (let i = 0; i < approvals.length; i++) {
    const rank = PC_APPROVAL_LEVEL_OPTIONS.indexOf(
      getPcApprovalLevel(approvals, i),
    );
    if (rank < prev) return i;
    prev = rank;
  }
  return -1;
};

/**
 * Index step approval milik `who` yang statusnya masih pending, -1 kalau
 * tidak ada. Kirim identitas lengkap (bukan cuma id) supaya step by
 * departemen ikut terhitung.
 */
export const getMyPendingApprovalIndex = <T extends PcApprovalStep>(
  approvals: T[] | null | undefined,
  who: ApproverLike,
): number =>
  (approvals ?? []).findIndex(
    (a) => a.status === "pending" && isPcStepForUser(a, who),
  );

/**
 * Apakah sekarang giliran `who` approve/reject - step-nya pending DAN
 * semua step sebelumnya sudah approved.
 */
export const isMyApprovalTurn = <T extends PcApprovalStep>(
  approvals: T[] | null | undefined,
  who: ApproverLike,
): boolean => {
  const myIndex = getMyPendingApprovalIndex(approvals, who);
  if (myIndex === -1) return false;
  return (approvals ?? [])
    .slice(0, myIndex)
    .every((a) => a.status === "approved");
};

export interface AdvanceApprovalResult<T extends PcApprovalStep> {
  approvals: T[];
  isLastApprover: boolean;
  nextApprover: T | null;
}

/**
 * Tandai step approval `userId` jadi "approved". Return null kalau bukan
 * gilirannya (dipanggil dari luar, panggil isMyApprovalTurn dulu buat
 * validasi sebelum proses/tampilkan tombol).
 */
export const advanceApproval = <T extends PcApprovalStep>(
  approvals: T[],
  who: ApproverLike,
): AdvanceApprovalResult<T> | null => {
  const myIndex = getMyPendingApprovalIndex(approvals, who);
  if (myIndex === -1 || !isMyApprovalTurn(approvals, who)) return null;

  const updated = [...approvals];
  updated[myIndex] = stampProcessor(
    updated[myIndex],
    toIdentity(who),
    "approved",
  );

  const isLastApprover = myIndex === updated.length - 1;
  return {
    approvals: updated,
    isLastApprover,
    nextApprover: isLastApprover ? null : updated[myIndex + 1],
  };
};

/**
 * Tandai step approval `userId` jadi "rejected". Return null kalau bukan
 * gilirannya.
 */
export const rejectApproval = <T extends PcApprovalStep>(
  approvals: T[],
  who: ApproverLike,
): T[] | null => {
  const myIndex = getMyPendingApprovalIndex(approvals, who);
  if (myIndex === -1 || !isMyApprovalTurn(approvals, who)) return null;

  const updated = [...approvals];
  updated[myIndex] = stampProcessor(
    updated[myIndex],
    toIdentity(who),
    "rejected",
  );
  return updated;
};

// ==========================================
// "EDIT & SETUJUI" - approver boleh mengedit seluruh field yang bisa diedit
// (items/needed_date/week_of_month/notes/attachments) SEKALIGUS approve step
// dia, dengan versi SEBELUM edit dicatat ke `revisions[]` supaya bisa
// dibandingkan lagi nanti (lihat PcDocumentRevision, type/index.ts).
// Digenerik-kan sama seperti PcApprovalStep di atas (tidak import tipe dari
// type/index.ts) supaya dipakai bareng oleh ketiga tahap Pengajuan/
// Voucher/Deklarasi tanpa perlu union/casting tipe item & attachment
// masing-masing - tiap service (pettyCashPengajuanService.ts dkk) yang
// menyuplai tipe konkretnya lewat generic TItem/TAttachment saat memanggil.
// ==========================================

export interface PcEditableFields<TItem = unknown, TAttachment = unknown> {
  needed_date?: string | Date;
  week_of_month?: number | null;
  notes: string | null;
  items: TItem[];
  attachments: TAttachment[];
  // Metode pencairan - cuma Voucher yang punya & bisa diedit approver.
  payment?: PcPaymentInfo;
  // Nama budget sebelum diedit - cuma Pengajuan/Voucher.
  budget?: string | null;
}

export interface PcRevisionEntry<TItem = unknown, TAttachment = unknown> {
  revised_by: string;
  revised_by_name: string;
  revised_at: string;
  snapshot: PcEditableFields<TItem, TAttachment>;
}

export interface EditAndApproveResult<
  T extends PcApprovalStep,
  TItem = unknown,
  TAttachment = unknown,
> {
  approvals: T[];
  isLastApprover: boolean;
  nextApprover: T | null;
  status: "Approved" | "In Approval";
  revisions: PcRevisionEntry<TItem, TAttachment>[];
}

/**
 * Bangun patch update siap dikirim ke `.update()` utk "Edit & Setujui" -
 * null kalau bukan giliran `userId`. `current` adalah nilai field-field
 * yang bisa diedit SEBELUM diubah (buat disnapshot ke revisions), `edits`
 * adalah nilai baru yang mau diterapkan. Caller (services/pettyCash*
 * Service.ts) yang tetap bertanggung jawab menulis `edits` itu sendiri ke
 * kolom-kolom terkait plus menghitung ulang total_amount - fungsi ini cuma
 * ngurus bagian approval + revision history-nya.
 */
export const buildEditAndApproveUpdate = <
  T extends PcApprovalStep,
  TItem = unknown,
  TAttachment = unknown,
>(
  current: { approvals: T[]; revisions?: PcRevisionEntry<TItem, TAttachment>[] | null } & PcEditableFields<
    TItem,
    TAttachment
  >,
  who: ApproverLike,
  userName: string,
): EditAndApproveResult<T, TItem, TAttachment> | null => {
  const advanced = advanceApproval(current.approvals, who);
  if (!advanced) return null;

  const previousVersion: PcRevisionEntry<TItem, TAttachment> = {
    revised_by: toIdentity(who).id,
    revised_by_name: userName,
    revised_at: new Date().toISOString(),
    snapshot: {
      needed_date: current.needed_date,
      week_of_month: current.week_of_month,
      notes: current.notes,
      items: current.items,
      attachments: current.attachments,
      ...(current.payment ? { payment: current.payment } : {}),
      ...(current.budget ? { budget: current.budget } : {}),
    },
  };

  return {
    approvals: advanced.approvals,
    isLastApprover: advanced.isLastApprover,
    nextApprover: advanced.nextApprover,
    status: advanced.isLastApprover ? "Approved" : "In Approval",
    revisions: [...(current.revisions ?? []), previousVersion],
  };
};
