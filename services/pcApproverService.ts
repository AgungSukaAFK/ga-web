// src/services/pcApproverService.ts
//
// Pendukung step approval GRUP Petty Cash (approval by departemen + approver
// alternatif, lihat lib/pcApprovalFlow.ts):
//  - getPcApproverIdentity: identitas lengkap user (dept/role/company) yang
//    dibutuhkan isMyApprovalTurn/advanceApproval utk mencocokkan kandidat
//    departemen, sekaligus nama yang dicatat ke step saat diproses.
//  - fetchMyPcTurnIds: id dokumen yang SEDANG giliran user login - lewat RPC
//    pc_my_turn_doc_ids karena step by departemen tidak bisa dicari pakai
//    containment jsonb biasa.
//  - assertPcApprovalUpdated: approval memakai compare-and-swap pada kolom
//    `approvals` (lihat pemanggil di services/pettyCash*Service.ts) - dua
//    orang di step grup yang sama bisa menekan Setujui bersamaan, yang kedua
//    harus gagal, bukan menimpa diam-diam.

import { createClient } from "@/lib/supabase/client";
import { PcApproverIdentity } from "@/lib/pcApprovalFlow";

const supabase = createClient();

export type PcTurnDocType = "pengajuan" | "voucher" | "deklarasi";

export const getPcApproverIdentity = async (
  userId: string,
): Promise<PcApproverIdentity> => {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, nama, department, role, company, is_active")
    .eq("id", userId)
    .single();
  if (error) throw error;
  return data as PcApproverIdentity;
};

export const fetchMyPcTurnIds = async (
  docType: PcTurnDocType,
): Promise<number[]> => {
  const { data, error } = await supabase.rpc("pc_my_turn_doc_ids", {
    p_doc_type: docType,
  });
  if (error) throw error;
  return ((data ?? []) as (number | { pc_my_turn_doc_ids: number })[]).map(
    (row) => (typeof row === "number" ? row : row.pc_my_turn_doc_ids),
  );
};

export const PC_APPROVAL_CONFLICT_MESSAGE =
  "Dokumen ini baru saja diproses orang lain. Muat ulang halaman untuk melihat status terbaru.";

/** Lempar error kalau update compare-and-swap tidak mengenai baris mana pun. */
export const assertPcApprovalUpdated = (rows: unknown[] | null) => {
  if (!rows || rows.length === 0) throw new Error(PC_APPROVAL_CONFLICT_MESSAGE);
};
