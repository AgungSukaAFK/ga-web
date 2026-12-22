// lib/constants/mr.ts

import { ComboboxData } from "@/components/combobox";

/** Pilihan kategori Material Request (dipakai Buat MR & Template MR). */
export const MR_KATEGORI_OPTIONS: ComboboxData = [
  { label: "New Item", value: "New Item" },
  { label: "Replace Item", value: "Replace Item" },
  { label: "Fix & Repair", value: "Fix & Repair" },
  { label: "Upgrade", value: "Upgrade" },
];

/** Kategori MR yang wajib menyertakan lampiran saat diajukan. */
export const WAJIB_LAMPIRAN_KATEGORI = ["Replace Item", "Fix & Repair", "Upgrade"];

/**
 * Role yang boleh membuat MR. Approver sengaja tidak termasuk supaya tidak
 * ada MR yang di-approve oleh pembuatnya sendiri. Harus sama dengan policy
 * insert `material_requests` di 0033_mr_insert_role.sql.
 */
export const MR_CREATOR_ROLES = ["requester", "admin"];

export const canCreateMr = (role?: string | null) =>
  !!role && MR_CREATOR_ROLES.includes(role);
