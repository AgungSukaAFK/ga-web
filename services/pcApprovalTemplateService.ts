// src/services/pcApprovalTemplateService.ts
//
// Template approval KHUSUS Petty Cash (tabel `pc_approval_templates`,
// terpisah total dari `approval_templates` milik MR/PO). Dipakai dari 2
// tempat:
//  1. Halaman kelola template (/petty-cash/template-approval, GA/Admin only)
//  2. Dropdown pilih template saat GA/Finance memvalidasi pengajuan Petty
//     Cash (app/(With Sidebar)/petty-cash/[id]/page.tsx) - fetchPcTemplateList
//     & fetchPcTemplateById JANGAN diubah shape return-nya, dipakai di sana.
//
// created_by/updated_by/created_at/updated_at di-set otomatis oleh trigger DB
// dari auth.uid() (lihat supabase/migrations/0003_petty_cash_master.sql (asal: pc_approval_templates_access_setup.sql)) -
// jangan dikirim dari sini. RLS yang membatasi insert/update/delete cuma
// admin & departemen GA; select juga terbuka untuk Finance (dipakai alur
// validasi di atas).

import { createClient } from "@/lib/supabase/client";
import { PcApprovalCandidate, PcApprovalLevel, PcApprovalType } from "@/type";
import {
  PC_APPROVAL_TYPE_DEKLARASI,
  PC_APPROVAL_TYPE_PENGAJUAN,
} from "@/type/enum";
import { hasFinanceApprover } from "@/lib/pcApprovalFlow";

const supabase = createClient();

// Baris approver di jalur persetujuan - SENGAJA tidak punya field `type`
// (beda dari Approval milik MR/PO) karena alur approval Petty Cash cuma
// sekuensial approve/reject biasa, tidak ada percabangan logic per jenis
// approval (lihat handleApprove di petty-cash/[id]/page.tsx). `level` juga
// bukan percabangan logic - murni label peran (Dicek/Disetujui/Dijalankan
// Oleh) utk tampilan & kolom tanda tangan cetak.
// Step grup (approval by departemen / approver alternatif): `alternatives`
// berisi kandidat ATAU-nya, `userid` kosong - lihat buildPcStep,
// lib/pcApprovalFlow.ts.
export interface PcApprover {
  userid: string;
  nama: string;
  department: string;
  role: string;
  level?: PcApprovalLevel | null;
  status: "pending" | "approved" | "rejected";
  processed_at?: string | null;
  alternatives?: PcApprovalCandidate[] | null;
}

// Kombinasi departemen + site/lokasi + perusahaan yang bikin template ini
// otomatis diterapkan begitu user submit Input Pengajuan (lihat
// resolvePcAutoTemplate) - beda dari AutoRule milik MR/PO yang butuh
// document_type juga, karena Petty Cash cuma satu jenis dokumen. Konsisten
// dengan pola resolveAutoBudget (services/pettyCashBudgetService.ts) - dua
// requester beda site/company yang kebetulan sama departemennya SEHARUSNYA
// bisa punya jalur approval auto yang berbeda. Satu kombinasi
// department+site+company_code cuma boleh punya SATU template auto AKTIF per
// tipe approval (partial unique index di pc_approval_template_auto_rules).
export interface PcAutoRule {
  department: string;
  site: string | null;
  company_code: string | null;
}

/**
 * Kelompok auto-terapkan versi form (checkbox): satu perusahaan + beberapa
 * departemen + beberapa site. Di DB tetap satu baris per kombinasi.
 */
export interface PcAutoRuleGroup {
  company_code: string;
  departments: string[];
  sites: string[];
}

/**
 * Baris rule -> kelompok form. Departemen digabung hanya kalau perusahaan &
 * daftar site-nya PERSIS sama, jadi tidak ada kombinasi yang bertambah atau
 * hilang saat dijabarkan lagi oleh expandPcAutoRuleGroups.
 */
export const groupPcAutoRules = (rules: PcAutoRule[]): PcAutoRuleGroup[] => {
  const sitesByDept = new Map<string, PcAutoRuleGroup>();
  for (const r of rules) {
    const company_code = r.company_code ?? "";
    const key = JSON.stringify([company_code, r.department]);
    const entry = sitesByDept.get(key) ?? {
      company_code,
      departments: [r.department],
      sites: [],
    };
    if (r.site && !entry.sites.includes(r.site)) entry.sites.push(r.site);
    sitesByDept.set(key, entry);
  }

  const groups = new Map<string, PcAutoRuleGroup>();
  for (const entry of sitesByDept.values()) {
    const sites = [...entry.sites].sort();
    const key = JSON.stringify([entry.company_code, sites]);
    const group = groups.get(key);
    if (group) group.departments.push(...entry.departments);
    else groups.set(key, { ...entry, sites });
  }
  return [...groups.values()];
};

/** Kelompok form -> satu rule per kombinasi, kombinasi berulang dibuang. */
export const expandPcAutoRuleGroups = (
  groups: PcAutoRuleGroup[],
): PcAutoRule[] => {
  const rules = new Map<string, PcAutoRule>();
  for (const { company_code, departments, sites } of groups)
    for (const department of departments)
      for (const site of sites)
        rules.set(JSON.stringify([company_code, department, site]), {
          department,
          site,
          company_code,
        });
  return [...rules.values()];
};

export interface PcApprovalTemplate {
  id: number;
  template_name: string;
  description: string | null;
  // Tahap alur Petty Cash yang dilayani template ini - lihat komentar
  // PcApprovalType di type/index.ts. Wajib diisi (bukan opsional) supaya
  // auto-terapkan (lihat resolvePcAutoTemplate) & tampilan daftar template
  // selalu bisa membedakan Pengajuan/Voucher/Deklarasi.
  approval_type: PcApprovalType;
  approval_path: PcApprover[];
  auto_rules: PcAutoRule[];
  // Nonaktif = tidak dipasang ke dokumen baru & kombinasi auto-terapkannya
  // boleh dipakai template lain (0031_pc_approval_template_active.sql).
  is_active: boolean;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  created_by_profile?: { nama: string | null } | null;
  updated_by_profile?: { nama: string | null } | null;
}

export type PcTemplateFormInput = {
  template_name: string;
  description: string;
  approval_type: PcApprovalType;
  approval_path: PcApprover[];
  auto_rules: PcAutoRule[];
};

const SELECT_WITH_PROFILES = `
  *,
  created_by_profile:profiles!pc_approval_templates_created_by_fkey (nama),
  updated_by_profile:profiles!pc_approval_templates_updated_by_fkey (nama),
  auto_rules:pc_approval_template_auto_rules (department, site, company_code)
`;

/** Dipakai halaman kelola template (/petty-cash/template-approval). */
export const fetchPcTemplates = async (): Promise<PcApprovalTemplate[]> => {
  const { data, error } = await supabase
    .from("pc_approval_templates")
    .select(SELECT_WITH_PROFILES)
    .order("template_name", { ascending: true });

  if (error) throw error;
  return (data ?? []) as unknown as PcApprovalTemplate[];
};

/**
 * Simpan baris auto_rules sebuah template - hapus semua rule lama punya
 * template ini dulu, baru insert ulang dari array baru (sama seperti
 * saveAutoRules milik MR/PO di approvalTemplateService.ts).
 *
 * `approval_type` didenormalisasi ke tiap baris rule (diambil dari
 * approval_type template-nya sendiri) supaya constraint unique di DB bisa
 * per (department, approval_type) - satu departemen boleh punya auto-rule
 * beda utk tiap tahap (Pengajuan/Voucher/Deklarasi), bukan cuma satu total.
 */
const savePcAutoRules = async (
  templateId: number,
  approvalType: PcApprovalType,
  autoRules: PcAutoRule[],
) => {
  const { error: deleteError } = await supabase
    .from("pc_approval_template_auto_rules")
    .delete()
    .eq("template_id", templateId);
  if (deleteError) throw deleteError;

  if (autoRules.length === 0) return;

  const { error: insertError } = await supabase
    .from("pc_approval_template_auto_rules")
    .insert(
      autoRules.map((rule) => ({
        template_id: templateId,
        department: rule.department,
        site: rule.site,
        company_code: rule.company_code,
        approval_type: approvalType,
      })),
    );
  if (insertError) {
    if (insertError.code === "23505")
      throw new Error(
        "Ada kombinasi departemen+site+perusahaan yang sudah punya template auto-terapkan lain untuk tipe approval ini. Kosongkan dulu setting auto-terapkan di template tersebut.",
      );
    throw insertError;
  }
};

/**
 * Cari template yang auto-terapkan untuk kombinasi departemen + site/lokasi
 * + perusahaan tertentu - dipanggil saat submit Input Pengajuan/Voucher/
 * Deklarasi. Lewat RPC (security definer) supaya requester biasa tidak
 * perlu akses baca langsung ke pc_approval_templates /
 * pc_approval_template_auto_rules. Null kalau kombinasinya belum ada
 * rule-nya. `site` boleh null (disamakan dgn resolveAutoBudget - RPC-nya
 * pakai IS NOT DISTINCT FROM supaya requester tanpa site tetap ke-match ke
 * rule yang site-nya juga belum diisi).
 *
 * `approvalType` default "Approval Pengajuan" karena caller paling awal
 * (createPettyCashPengajuan, pettyCashPengajuanService.ts) memang khusus
 * tahap Input Pengajuan - caller Voucher/Deklarasi (pettyCashVoucherService/
 * pettyCashDeklarasiService.ts) panggil dengan approvalType yang sesuai.
 */
export const resolvePcAutoTemplate = async (
  department: string,
  site: string | null,
  companyCode: string,
  approvalType: PcApprovalType = PC_APPROVAL_TYPE_PENGAJUAN,
): Promise<{ id: number; template_name: string; approval_path: PcApprover[] } | null> => {
  const { data, error } = await supabase.rpc("resolve_pc_auto_template", {
    p_department: department,
    p_site: site,
    p_company_code: companyCode,
    p_approval_type: approvalType,
  });

  if (error) throw error;
  const row = data?.[0];
  if (!row) return null;
  return {
    id: row.template_id,
    template_name: row.template_name,
    approval_path: (row.approval_path ?? []) as PcApprover[],
  };
};

/**
 * Dipakai dropdown pilih template saat validasi Petty Cash (GA/Finance) -
 * JANGAN diubah shape return-nya, lihat komentar di atas file ini.
 */
export const fetchPcTemplateList = async () => {
  const { data, error } = await supabase
    .from("pc_approval_templates")
    .select("id, template_name, description")
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data;
};

/** Dipakai saat template dipilih & diterapkan ke sebuah pengajuan Petty Cash. */
export const fetchPcTemplateById = async (id: number) => {
  const { data, error } = await supabase
    .from("pc_approval_templates")
    .select("*")
    .eq("id", id)
    .single();

  if (error) throw error;
  return data;
};

/**
 * Validasi aturan bisnis template sebelum simpan - dicek ulang trigger DB
 * check_pc_approval_template_finance (supabase/migrations/0015_petty_cash_revisi.sql).
 */
const assertPcTemplateRules = (payload: PcTemplateFormInput) => {
  if (
    payload.approval_type === PC_APPROVAL_TYPE_DEKLARASI &&
    !hasFinanceApprover(payload.approval_path)
  ) {
    throw new Error(
      'Template "Approval Deklarasi" wajib memiliki minimal 1 approver dari departemen Finance.',
    );
  }
};

/**
 * Tolak SEBELUM ada yang tersimpan kalau kombinasi auto-terapkan sudah
 * dipakai template lain, sambil menyebut template & kombinasinya. Unique
 * index DB tetap jadi penjaga terakhir (lihat savePcAutoRules). Template
 * nonaktif tidak ikut dihitung.
 */
const assertNoAutoRuleConflict = async (
  payload: Pick<PcTemplateFormInput, "approval_type" | "auto_rules">,
  templateId?: number,
) => {
  if (payload.auto_rules.length === 0) return;
  let query = supabase
    .from("pc_approval_template_auto_rules")
    .select(
      "department, site, company_code, template:pc_approval_templates (template_name, is_active)",
    )
    .eq("approval_type", payload.approval_type);
  if (templateId !== undefined) query = query.neq("template_id", templateId);
  const { data, error } = await query;
  if (error) throw error;

  const keyOf = (r: PcAutoRule) =>
    JSON.stringify([r.department, r.site, r.company_code]);
  const wanted = new Set(payload.auto_rules.map(keyOf));
  const conflicts = (
    (data ?? []) as unknown as (PcAutoRule & {
      template: { template_name: string; is_active: boolean } | null;
    })[]
  ).filter((r) => r.template?.is_active !== false && wanted.has(keyOf(r)));
  if (conflicts.length === 0) return;

  const shown = conflicts
    .slice(0, 3)
    .map(
      (r) =>
        `${r.department} - ${r.site} - ${r.company_code} (template "${r.template?.template_name ?? "lain"}")`,
    )
    .join("; ");
  const more = conflicts.length > 3 ? `; +${conflicts.length - 3} lagi` : "";
  throw new Error(
    `Kombinasi auto-terapkan sudah dipakai template lain: ${shown}${more}. Hapus centangnya di salah satu template, atau nonaktifkan template tersebut.`,
  );
};

export const createPcTemplate = async (payload: PcTemplateFormInput) => {
  assertPcTemplateRules(payload);
  await assertNoAutoRuleConflict(payload);
  const { auto_rules, ...templateFields } = payload;
  const { data, error } = await supabase
    .from("pc_approval_templates")
    .insert([templateFields])
    .select(SELECT_WITH_PROFILES)
    .single();

  if (error) {
    if (error.code === "23505")
      throw new Error("Nama template sudah dipakai. Gunakan nama lain.");
    throw error;
  }

  if (auto_rules.length > 0) {
    await savePcAutoRules(data.id, payload.approval_type, auto_rules);
  }
  return data as unknown as PcApprovalTemplate;
};

export const updatePcTemplate = async (
  id: number,
  payload: PcTemplateFormInput,
  isActive: boolean,
) => {
  assertPcTemplateRules(payload);
  // Template nonaktif boleh beririsan - dicek saat diaktifkan lagi.
  if (isActive) await assertNoAutoRuleConflict(payload, id);
  const { auto_rules, ...templateFields } = payload;
  const { data, error } = await supabase
    .from("pc_approval_templates")
    .update(templateFields)
    .eq("id", id)
    .select(SELECT_WITH_PROFILES)
    .single();

  if (error) {
    if (error.code === "23505")
      throw new Error("Nama template sudah dipakai. Gunakan nama lain.");
    throw error;
  }

  await savePcAutoRules(id, payload.approval_type, auto_rules);
  return data as unknown as PcApprovalTemplate;
};

/**
 * Aktifkan/nonaktifkan template. Dokumen yang sudah berjalan tidak berubah
 * (jalur approval-nya sudah disalin saat dibuat).
 */
export const setPcTemplateActive = async (
  template: PcApprovalTemplate,
  isActive: boolean,
) => {
  if (isActive) await assertNoAutoRuleConflict(template, template.id);
  const { error } = await supabase
    .from("pc_approval_templates")
    .update({ is_active: isActive })
    .eq("id", template.id)
    .select("id")
    .single();
  if (error) {
    if (error.code === "23505")
      throw new Error(
        "Kombinasi auto-terapkan template ini sudah dipakai template aktif lain. Muat ulang halaman, lalu nonaktifkan template tersebut dulu.",
      );
    throw error;
  }
};

export const deletePcTemplate = async (id: number) => {
  const { error } = await supabase
    .from("pc_approval_templates")
    .delete()
    .eq("id", id);

  if (error) throw error;
};
