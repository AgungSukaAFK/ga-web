// src/services/purchaseOrderService.ts

import { createClient } from "@/lib/supabase/client";
import { computePoFinancials } from "@/lib/po-calc";
import { wibDayStart, wibDayEnd } from "@/lib/utils";
import { deriveReceiveDrivenStatus } from "@/lib/requesterReceipt";
import {
  PoForBreakdown,
  PoQtyBreakdownEntry,
  buildPoQtyBreakdown,
  getOrderRemainingQty,
} from "@/lib/poBreakdown";
import {
  RETURN_EPS,
  cleanReturnError,
  hasReturnLedger,
  openReturnByRow,
  poLineLedger,
  resolveRowReceiveStatus,
  roundQty,
} from "@/lib/poReturn";
import {
  Approval,
  Barang,
  MaterialRequest,
  MrConversionRecord,
  Order,
  PurchaseOrderDetail,
  PurchaseOrderPayload,
  PurchaseOrderListItem,
  Attachment,
  POItem,
  PoClosedRemainder,
  PoReturn,
  PoReturnReason,
  ReceiveRecord,
  ReceiveRecordItem,
} from "@/type";
import {
  normalizeMrOrders,
  updateMrItemStatus,
  recalculateMrStatus,
  recalculateMrLevel,
  findMrOrderIndexForPo,
  matchPoLinesToMrOrders,
} from "./mrService";
import {
  PAYMENT_VALIDATOR_USER_ID,
  MR_ITEM_STATUSES,
  isPaymentValidatorApproval,
  getApprovedReceiverStep,
  isPoPaid,
  INACTIVE_DOC_STATUS_FILTER,
  PO_STATUS_PENDING_RECEIVE,
  PO_STATUS_PARTIAL_RECEIVE,
  PO_STATUS_FULL_RECEIVED,
} from "@/type/enum";

const supabase = createClient();

const toRoman = (num: number): string => {
  const romanMap: { [key: string]: string } = {
    "1": "I",
    "2": "II",
    "3": "III",
    "4": "IV",
    "5": "V",
    "6": "VI",
    "7": "VII",
    "8": "VIII",
    "9": "IX",
    "10": "X",
    "11": "XI",
    "12": "XII",
  };
  return romanMap[String(num)] || "";
};

export const fetchPurchaseOrders = async (
  page: number,
  limit: number,
  searchQuery: string | null,
  company_code: string | null,
  statusFilter: string | null,
  minPrice: string | null,
  maxPrice: string | null,
  startDate: string | null,
  endDate: string | null,
  paymentFilter: string | null,
  paymentTermFilter: string | null,
) => {
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  // REVISI: Tambahkan vendor_details ke select
  let query = supabase.from("purchase_orders").select(
    `
      id, kode_po, status, total_price, created_at, company_code, approvals, vendor_details, items, is_asset,
      users_with_profiles!user_id (nama),
      material_requests!mr_id (
        kode_mr,
        users_with_profiles!userid (nama)
      )
    `,
    { count: "exact" },
  );

  if (searchQuery) {
    // 1. Cari MR ID yang cocok terlebih dahulu
    const { data: matchingMRs } = await supabase
      .from("material_requests")
      .select("id")
      .ilike("kode_mr", `%${searchQuery}%`);

    const matchingMrIds = matchingMRs ? matchingMRs.map((mr) => mr.id) : [];

    // 2. Bungkus search term
    const searchTerm = `"%${searchQuery}%"`;

    // 3. Bangun string filter .or()
    // REVISI: Tambahkan pencarian ke vendor_details (JSONB)
    let orFilter = `kode_po.ilike.${searchTerm},status.ilike.${searchTerm}`;

    // Tambahkan pencarian Nama Vendor & Kode Vendor di dalam JSONB
    orFilter += `,vendor_details->>nama_vendor.ilike.${searchTerm}`;
    orFilter += `,vendor_details->>kode_vendor.ilike.${searchTerm}`;

    if (matchingMrIds.length > 0) {
      orFilter += `,mr_id.in.(${matchingMrIds.join(",")})`;
    }

    query = query.or(orFilter);
  }

  // ... (Sisa kode filter sama seperti sebelumnya)
  if (statusFilter) {
    query = query.eq("status", statusFilter);
  }
  if (minPrice) {
    query = query.gte("total_price", Number(minPrice));
  }
  if (maxPrice) {
    query = query.lte("total_price", Number(maxPrice));
  }
  if (startDate) {
    query = query.gte("created_at", wibDayStart(startDate));
  }
  if (endDate) {
    query = query.lte("created_at", wibDayEnd(endDate));
  }

  const paymentApprovalObject = `[{"userid": "${PAYMENT_VALIDATOR_USER_ID}", "status": "approved"}]`;
  if (paymentFilter === "paid") {
    query = query.contains("approvals", paymentApprovalObject);
  } else if (paymentFilter === "unpaid") {
    query = query.not("approvals", "cs", paymentApprovalObject);
  }

  if (paymentTermFilter) {
    query = query.ilike("payment_term", `%${paymentTermFilter}%`);
  }

  if (company_code && company_code !== "LOURDES") {
    query = query.eq("company_code", company_code);
  }

  const {
    data: rawData,
    error,
    count,
  } = await query.order("created_at", { ascending: false }).range(from, to);

  if (error) {
    console.error("Error fetching purchase orders:", error);
    throw error;
  }

  const data =
    rawData?.map((po: any) => ({
      ...po,
      users_with_profiles: Array.isArray(po.users_with_profiles)
        ? (po.users_with_profiles[0] ?? null)
        : po.users_with_profiles,
      material_requests: Array.isArray(po.material_requests)
        ? po.material_requests[0]
          ? {
              ...po.material_requests[0],
              users_with_profiles: Array.isArray(
                po.material_requests[0].users_with_profiles,
              )
                ? (po.material_requests[0].users_with_profiles[0] ?? null)
                : po.material_requests[0].users_with_profiles,
            }
          : null
        : po.material_requests
          ? {
              ...po.material_requests,
              users_with_profiles: Array.isArray(
                po.material_requests.users_with_profiles,
              )
                ? (po.material_requests.users_with_profiles[0] ?? null)
                : po.material_requests.users_with_profiles,
            }
          : null,
    })) || [];

  return { data: data as PurchaseOrderListItem[], count };
};

// Status MR yang boleh dibuatkan PO: sudah disetujui ("Waiting PO") atau
// sedang berjalan - status sesudahnya tetap boleh selama masih ada qty item
// yang belum ter-cover (mis. PO lamanya di-reject). Status pra-PO (lihat
// MR_PRE_PO_STATUSES, lib/approvalOverride.ts) & Full Received tidak boleh:
// budget MR baru dipotong saat masuk Waiting PO (handle_mr_budget_deduction).
export const PO_ELIGIBLE_MR_STATUSES = [
  "Waiting PO",
  "On Process",
  PO_STATUS_PENDING_RECEIVE,
  PO_STATUS_PARTIAL_RECEIVE,
];

const MR_PO_INELIGIBLE_STATUS_REASONS: Record<string, string> = {
  "Pending Validation": "MR belum divalidasi GA",
  "On Hold": "MR sedang di-hold",
  "Pending Approval": "Approval MR belum selesai",
  Rejected: "MR ditolak",
  Cancelled: "MR dibatalkan",
  [PO_STATUS_FULL_RECEIVED]: "MR sudah selesai (Full Received)",
};

export interface PoPickerMaterialRequest {
  id: number;
  kode_mr: string;
  remarks: string;
  department: string;
  status: string;
  cost_estimation: string | number | null;
  created_at: string;
  // null = bisa dibuatkan PO; selain itu syarat yang belum terpenuhi.
  ineligible_reason: string | null;
}

// Daftar MR untuk dialog "Cari MR untuk PO" (CreatePOModal) & "Kaitkan
// Material Request" (purchase-order/create/page.tsx). MR yang belum memenuhi
// syarat tetap dikembalikan (dengan `ineligible_reason`) supaya Purchasing
// tahu kenapa MR yang dicari belum bisa dipilih - urutannya yang eligible
// dulu. MR berstatus eligible & lainnya di-query terpisah supaya MR baru yang
// masih Pending Approval tidak menggeser MR Waiting PO keluar dari limit.
export const fetchMrsForPoPicker = async (
  companyCode: string | null | undefined,
  searchQuery?: string,
  limit: number = 50,
): Promise<PoPickerMaterialRequest[]> => {
  // Scope company disamakan dengan Riwayat MR (fetchMaterialRequests di
  // services/mrService.ts): LOURDES lihat semua, GMI/GIS lihat company
  // sendiri + LOURDES, lainnya company sendiri.
  const companyScope =
    !companyCode || companyCode === "LOURDES"
      ? null
      : ["GMI", "GIS"].includes(companyCode)
        ? [companyCode, "LOURDES"]
        : [companyCode];
  const eligibleStatusList = `(${PO_ELIGIBLE_MR_STATUSES.map((s) => `"${s}"`).join(",")})`;

  const buildQuery = (eligibleStatus: boolean) => {
    let query = supabase
      .from("material_requests")
      .select(
        "id, kode_mr, remarks, department, status, cost_estimation, created_at, orders",
      );

    query = eligibleStatus
      ? query.in("status", PO_ELIGIBLE_MR_STATUSES)
      : query.not("status", "in", eligibleStatusList);

    if (companyScope) query = query.in("company_code", companyScope);

    if (searchQuery?.trim()) {
      const searchTerm = `"%${searchQuery.trim()}%"`;
      query = query.or(
        `kode_mr.ilike.${searchTerm},remarks.ilike.${searchTerm},department.ilike.${searchTerm}`,
      );
    }

    return query
      .order("created_at", { ascending: false })
      .limit(eligibleStatus ? limit : 20);
  };

  const [eligibleResult, otherResult] = await Promise.all([
    buildQuery(true),
    buildQuery(false),
  ]);
  const error = eligibleResult.error || otherResult.error;
  if (error) {
    console.error("Error fetching material requests for PO:", error);
    throw error;
  }
  const eligibleStatusMrs = eligibleResult.data || [];

  // Status sudah eligible -> cek masih ada item yang qty-nya belum ter-cover
  // (aturan yang sama dengan checkbox item di halaman Buat PO).
  const posByMr = new Map<number, PoForBreakdown[]>();
  if (eligibleStatusMrs.length > 0) {
    const { data: pos, error: posError } = await supabase
      .from("purchase_orders")
      .select("id, kode_po, status, items, closed_remainder, return_ledger, mr_id")
      .in(
        "mr_id",
        eligibleStatusMrs.map((mr) => mr.id),
      )
      .not("status", "in", INACTIVE_DOC_STATUS_FILTER);
    if (posError) {
      console.error("Error fetching PO breakdown for MR picker:", posError);
      throw posError;
    }
    for (const po of pos || []) {
      posByMr.set(po.mr_id, [...(posByMr.get(po.mr_id) || []), po]);
    }
  }

  const getQtyIneligibleReason = (mr: { id: number; orders: any }) => {
    const rawOrders = Array.isArray(mr.orders) ? mr.orders : [];
    const activeOrders = normalizeMrOrders(rawOrders).filter(
      (o) => o.status !== "Cancelled" && o.status !== "Replaced",
    );
    if (activeOrders.length === 0) return "Semua item MR sudah dibatalkan";
    const breakdown = buildPoQtyBreakdown(posByMr.get(mr.id) || [], rawOrders);
    return activeOrders.some((o) => getOrderRemainingQty(o, breakdown) > 0)
      ? null
      : "Semua item sudah ter-PO / terpenuhi dari Stok GA";
  };

  const toPickerItem = (
    { orders, ...mr }: (typeof eligibleStatusMrs)[number],
    ineligible_reason: string | null,
  ): PoPickerMaterialRequest => ({ ...mr, ineligible_reason });

  const eligible: PoPickerMaterialRequest[] = [];
  const ineligible: PoPickerMaterialRequest[] = [];
  for (const mr of eligibleStatusMrs) {
    const reason = getQtyIneligibleReason(mr);
    (reason ? ineligible : eligible).push(toPickerItem(mr, reason));
  }
  for (const mr of otherResult.data || []) {
    ineligible.push(
      toPickerItem(
        mr,
        MR_PO_INELIGIBLE_STATUS_REASONS[mr.status] ||
          `Status MR "${mr.status}" tidak bisa dibuatkan PO`,
      ),
    );
  }
  ineligible.sort((a, b) => b.created_at.localeCompare(a.created_at));

  return [...eligible, ...ineligible];
};

export const fetchMaterialRequestById = async (mrId: number) => {
  // Pastikan createClient dipanggil jika belum ada di scope global file ini
  const supabase = createClient();

  const { data, error } = await supabase
    .from("material_requests")
    .select(
      `
      *, 
      users_with_profiles!userid(nama),
      cost_centers (
        id,
        name,
        code,
        current_budget
      )
    `,
    )
    .eq("id", mrId)
    .single();

  if (error) throw error;

  // --- PERUBAHAN DISINI: Normalisasi Data ---
  if (data && data.orders) {
    data.orders = normalizeMrOrders(data.orders as any[]);
  }

  return data;
};

/** Ganti segmen bulan & tahun kode_po ({CO}/PO[/AST]/{BULAN}/{YY}/...). */
const withPoCodePeriod = (kodePo: string, date: Date): string => {
  const parts = kodePo.split("/");
  const poIdx = parts.indexOf("PO");
  if (poIdx === -1) return kodePo;
  const monthIdx = parts[poIdx + 1] === "AST" ? poIdx + 2 : poIdx + 1;
  if (parts.length < monthIdx + 4) return kodePo; // format tak dikenali
  parts[monthIdx] = toRoman(date.getMonth() + 1);
  parts[monthIdx + 1] = String(date.getFullYear()).slice(-2);
  return parts.join("/");
};

export const generatePoCode = async (
  company_code: string,
  lokasi: string,
  identifierOverride?: string,
): Promise<string> => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentYearYY = currentYear.toString().slice(-2);
  const currentMonthRoman = toRoman(now.getMonth() + 1);

  const prefix = company_code || "GMI";

  // FIX 1: Filter nomor PO terakhir berdasarkan company_code
  const { data: lastPo, error } = await supabase
    .from("purchase_orders")
    .select("kode_po")
    .eq("company_code", prefix)
    // Tahun dibaca dari kodenya (bukan created_at yang UTC). "%" pertama juga
    // mencakup segmen "AST" (PO Aset).
    .like("kode_po", `${prefix}/PO/%/${currentYearYY}/%`)
    .order("id", { ascending: false })
    .limit(1)
    .single();

  if (error && error.code !== "PGRST116") throw error;

  let nextNumber = 1;
  if (lastPo) {
    try {
      const lastNum = parseInt(lastPo.kode_po.split("/").pop() || "0");
      nextNumber = isNaN(lastNum) ? 1 : lastNum + 1;
    } catch (e) {
      console.error("Gagal parse kode PO terakhir:", e);
    }
  }

  const lokasiAbbreviations: { [key: string]: string } = {
    "Tanjung Enim": "TE",
    Balikpapan: "BPN",
    "Site BA": "BA",
    "Site TAL": "TAL",
    "Site MIP": "MIP",
    "Site MIFA": "MFA",
    "Site BIB": "BIB",
    "Site AMI": "AMI",
    "Site Tabang": "TBG",
    "GIS BPN": "GISBPN",
    "Site Manado": "MND",
    "Site DIZA": "DIZ",
    "Site PIK": "PIK",
    "Site BGE": "BGE",
    "Head Office": "HO",
  };

  // identifierOverride dipakai saat PO ditautkan ke MR - segmen lokasi PO
  // harus PERSIS sama dengan yang ada di kode_mr (lihat pemanggil di
  // purchase-order/create/page.tsx), bukan dihitung ulang dari tujuan_site
  // via lokasiAbbreviations di sini, karena generateMRCode di mrService.ts
  // punya branching khusus (pakai deptAbbreviations) saat tujuan_site MR-nya
  // "Head Office" - kalau dihitung ulang di sini hasilnya bisa beda ("HO")
  // dari yang sebenarnya tertulis di kode_mr (kode departemen).
  const identifier =
    identifierOverride || lokasiAbbreviations[lokasi] || lokasi;

  return `${prefix}/PO/${currentMonthRoman}/${currentYearYY}/${identifier}/${nextNumber}`;
};

// Inti hitungan qty ter-PO ada di lib/poBreakdown.ts (murni).
export type { PoQtyBreakdownEntry, PoForBreakdown } from "@/lib/poBreakdown";
export { buildPoQtyBreakdown, getOrderRemainingQty } from "@/lib/poBreakdown";

// Ringkasan qty per part_number dari semua PO (selain yang Rejected) yang
// terhubung ke satu MR (1 PO cuma bisa merujuk 1 mr_id, jadi cukup query by
// mr_id). Dipakai utk mengecek qty MR item yang terpenuhi kumulatif dari
// >1 PO (pembelian parsial), baik oleh createPurchaseOrder maupun oleh UI
// pengelolaan status item di halaman detail MR.
//
// Selain matching otomatis by part_number, ikut merge `manual_po_links` yang
// tersimpan di tiap item Order MR (utk kasus barang disubstitusi pas beli,
// jadi part_number PO-nya beda dari part_number MR asli - lihat
// addManualPoLink di mrService.ts).
export const fetchPoQtyBreakdownForMr = async (
  mrId: number,
): Promise<Record<string, PoQtyBreakdownEntry[]>> => {
  const [posResult, mrResult] = await Promise.all([
    supabase
      .from("purchase_orders")
      .select("id, kode_po, status, items, closed_remainder, return_ledger")
      .eq("mr_id", mrId)
      .not("status", "in", INACTIVE_DOC_STATUS_FILTER),
    supabase
      .from("material_requests")
      .select("orders")
      .eq("id", mrId)
      .single(),
  ]);

  const { data, error } = posResult;
  if (error || !data) return {};

  return buildPoQtyBreakdown(data, (mrResult.data?.orders as any[]) || []);
};

// Daftar PO milik satu MR (dipakai utk picker "link manual ke PO").
export const fetchPosForMr = async (
  mrId: number,
): Promise<{ id: number; kode_po: string; status: string; is_asset: boolean }[]> => {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select("id, kode_po, status, is_asset")
    .eq("mr_id", mrId)
    .not("status", "in", INACTIVE_DOC_STATUS_FILTER)
    .order("id", { ascending: false });

  if (error || !data) return [];
  return data;
};

export interface PoForConversion {
  id: number;
  kode_po: string;
  status: string;
  items: POItem[];
  receive_record: ReceiveRecord | null;
  discount: number | null;
  postage: number | null;
  tax: number | null;
  tax_included: boolean | null;
  ppn_rate: number | null;
  pph_rate: number | null;
  total_price: number;
}

// Cari PO (punya MR ini, selain Rejected) yang item-nya masih pakai
// `partNumber` yang diberikan - dipakai fitur "Konversi Barang" di
// mr-management/edit/[id]/page.tsx utk menemukan PO mana saja yang perlu
// ditawarkan ikut dikonversi atau tetap pakai identitas lama.
export const fetchPosForMrItemPartNumber = async (
  mrId: number,
  partNumber: string,
): Promise<PoForConversion[]> => {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select(
      "id, kode_po, status, items, receive_record, discount, postage, tax, tax_included, ppn_rate, pph_rate, total_price",
    )
    .eq("mr_id", mrId)
    .not("status", "in", INACTIVE_DOC_STATUS_FILTER);

  if (error || !data) return [];

  return (data as PoForConversion[]).filter((po) =>
    (po.items || []).some((item) => item.part_number === partNumber),
  );
};

// Hitung ulang tax/pph/total_price PO dari `items` (dipakai setelah item-nya
// diubah harga lewat fitur "Konversi Barang") - mirror rumus di
// purchase-order/edit/[id]/page.tsx (subtotal -> DPP -> PPN -> PPH -> grand
// total). `ppn_rate` null berarti mode tax manual (nominal `tax` dibiarkan
// apa adanya, tidak dihitung ulang dari persentase).
export const recomputePoFinancials = (
  po: Pick<
    PoForConversion,
    "items" | "discount" | "postage" | "tax" | "tax_included" | "ppn_rate" | "pph_rate"
  >,
): { tax: number; pph_amount: number; total_price: number } => {
  // Rumus tunggal ada di lib/po-calc.ts (sama persis dgn form create/edit).
  const { tax, pph_amount, total_price } = computePoFinancials({
    items: po.items,
    discount: po.discount,
    postage: po.postage,
    taxIncluded: po.tax_included,
    ppnRate: po.ppn_rate,
    manualTax: po.tax,
    pphRate: po.pph_rate,
  });

  return { tax, pph_amount, total_price };
};

export const createPurchaseOrder = async (
  poData: Omit<
    PurchaseOrderPayload,
    | "status"
    | "approvals"
    | "mr_id"
    | "user_id"
    | "company_code"
    | "vendor_details"
  > & { vendor_details: PurchaseOrderPayload["vendor_details"] },
  mr_id: number | null,
  user_id: string,
  company_code: string,
) => {
  // Status PO Asset ditentukan manual oleh purchasing lewat checkbox "Ini
  // adalah PO Aset" saat bikin PO (poData.is_asset), bukan lagi auto-derive
  // dari is_asset item (data master Barang).
  const payload = {
    ...poData,
    mr_id,
    user_id,
    company_code,
    status: "Pending Validation" as const,
    approvals: [],
    is_asset: !!poData.is_asset,
  };

  // FIX BUG DUPLIKAT NOMOR: payload.kode_po di titik ini masih cuma PREVIEW
  // dari generatePoCode (dihitung read-then-write, bisa bentrok kalau ada
  // user LAIN dari lokasi berbeda submit bersamaan - lihat
  // supabase/migrations/0003_petty_cash_master.sql (asal: document_number_counters_setup.sql)). Nomor FINAL yang benar-
  // benar dipakai direbut atomic di sini lewat next_document_number() (row
  // lock Postgres) SEBELUM insert pertama, supaya tidak pernah collide walau
  // segmen lokasinya beda.
  // Bulan & tahun di kode ikut diperbarui: form bisa dibuka 31 Des tapi baru
  // disubmit 1 Jan, sedangkan nomor urutnya diambil dari counter tahun submit.
  const submitDate = new Date();
  const currentYear = submitDate.getFullYear();
  payload.kode_po = withPoCodePeriod(payload.kode_po, submitDate);
  const claimNextPoNumber = async () => {
    const { data: seq, error: seqError } = await supabase.rpc(
      "next_document_number",
      { p_doc_type: "PO", p_company_code: company_code, p_year: currentYear },
    );
    if (seqError) throw seqError;
    const parts = payload.kode_po.split("/");
    parts[parts.length - 1] = String(seq);
    payload.kode_po = parts.join("/");
  };
  await claimNextPoNumber();

  let newPo;
  let attempts = 0;
  const maxAttempts = 5;

  // FIX 2: Mekanisme Auto-Retry (jaring pengaman langka - insert normalnya
  // sudah dijamin unik lewat next_document_number di atas)
  while (attempts < maxAttempts) {
    const { data, error } = await supabase
      .from("purchase_orders")
      .insert([payload])
      .select()
      .single();

    if (error) {
      // 23505 adalah kode error PostgreSQL untuk duplikasi data (Unique Constraint)
      if (error.code === "23505" && error.message.includes("kode_po")) {
        attempts++;
        if (attempts >= maxAttempts) {
          throw new Error(
            "Sistem sedang sibuk dan terjadi bentrok nomor PO. Silakan coba submit ulang.",
          );
        }

        await claimNextPoNumber();
        continue;
      }
      throw error;
    }

    newPo = data;
    break; // Berhasil insert, keluar dari loop
  }

  // 2. Update Harga Barang (Last Purchase Price)
  if (poData.items && poData.items.length > 0) {
    const updatePricePromises = poData.items.map(async (item) => {
      if (item.barang_id && item.price > 0) {
        return supabase
          .from("barang")
          .update({ last_purchase_price: item.price })
          .eq("id", item.barang_id);
      }
    });

    try {
      await Promise.all(updatePricePromises);
    } catch (err) {
      console.error("Gagal update harga master barang:", err);
    }
  }

  // 3. UPDATE STATUS ITEM DI MR TERKAIT
  // Sequential (bukan Promise.all): updateMrItemStatus baca-ubah-tulis seluruh
  // array `orders` per panggilan, jadi kalau dijalankan paralel untuk item-item
  // dari PO yang sama, update bisa saling menimpa (lost update).
  if (mr_id && newPo && poData.items && poData.items.length > 0) {
    const { data: mrBeforeUpdate } = await supabase
      .from("material_requests")
      .select("orders")
      .eq("id", mr_id)
      .single();
    const originalOrders = normalizeMrOrders(
      (mrBeforeUpdate?.orders as any[]) || [],
    );

    // Sudah termasuk newPo (baru saja di-insert di atas), jadi kalau item
    // ini sebelumnya juga sempat di-order parsial lewat PO lain, qty-nya
    // di sini sudah kumulatif dari semua PO terkait.
    const poBreakdown = await fetchPoQtyBreakdownForMr(mr_id);

    // Kalau MR-nya punya baris duplikat (part_number sama diminta 2x
    // terpisah - lihat komentar findMrOrderIndex di mrService.ts),
    // `claimedIndices` memastikan tiap poItem (termasuk yang part_number-nya
    // sama) kebagian baris `orders` yang BEDA - bukan nubruk terus ke baris
    // pertama sehingga baris duplikatnya gak pernah ke-stamp status/po_refs
    // sama sekali (bug nyata yang pernah kejadian).
    const claimedIndices = new Set<number>();

    for (const poItem of poData.items) {
      if (!poItem.part_number) continue;
      // Utamakan baris kembar yang belum punya PO - jangan nyasar ke baris
      // pertama yang sudah di-PO-kan lewat PO lain (lihat
      // findMrOrderIndexForPo).
      const orderIndex = findMrOrderIndexForPo(
        originalOrders,
        poItem.part_number,
        newPo.kode_po,
        claimedIndices,
      );
      if (orderIndex === -1) continue;
      claimedIndices.add(orderIndex);
      const originalOrder = originalOrders[orderIndex];
      const cumulativeQty = (poBreakdown[poItem.part_number] || []).reduce(
        (sum, entry) => sum + (entry.qty || 0),
        0,
      );
      // Status item MR SELALU "Processing" begitu masuk PO (baik qty-nya
      // baru terpenuhi sebagian maupun sudah penuh - "PO Created" sebagai
      // status terpisah sudah tidak dipakai lagi). Sinyal "qty sudah penuh
      // ke-cover PO" dipindah ke `level` (Open 3A) di bawah - itu yang
      // dipakai recalculateMrStatus buat nentuin item ini sudah "linked".
      const isQtyFulfilled =
        !!originalOrder && cumulativeQty >= Number(originalOrder.qty);
      // Level Open 3A cuma dipasang begitu qty terpenuhi penuh - dan jangan
      // timpa kalau item ini sudah ditandai "Open 3B" (payment issue) secara
      // manual.
      const nextLevel =
        isQtyFulfilled && originalOrder?.level !== "Open 3B"
          ? "Open 3A"
          : undefined;
      try {
        await updateMrItemStatus(
          mr_id,
          poItem.part_number,
          {
            status: "Processing",
            level: nextLevel,
            poRef: newPo.kode_po,
          },
          user_id,
          orderIndex,
        );
      } catch (err) {
        console.error(
          `Gagal update status item MR untuk Part ${poItem.part_number}:`,
          err,
        );
      }
    }
  }

  // 4. HITUNG ULANG STATUS & LEVEL MR DARI AGREGAT ITEM
  if (mr_id) {
    await recalculateMrStatus(mr_id);
    await recalculateMrLevel(mr_id);
  }

  return newPo;
};

export const fetchPurchaseOrderById = async (
  id: number,
): Promise<PurchaseOrderDetail | null> => {
  const { data, error } = await supabase
    .from("purchase_orders")
    .select(
      `
      *, 
      material_requests!mr_id (
        *, 
        users_with_profiles!userid (nama),
        cost_centers!cost_center_id (name) 
      ), 
      users_with_profiles!user_id (nama, email)
    `,
    )
    .eq("id", id)
    .single();

  if (error) {
    console.error("Error fetching PO details:", error);
    throw error;
  }

  const transformedData = {
    ...data,
    users_with_profiles: Array.isArray(data.users_with_profiles)
      ? (data.users_with_profiles[0] ?? null)
      : data.users_with_profiles,
    material_requests: Array.isArray(data.material_requests)
      ? data.material_requests[0]
        ? {
            ...data.material_requests[0],
            users_with_profiles: Array.isArray(
              data.material_requests[0].users_with_profiles,
            )
              ? (data.material_requests[0].users_with_profiles[0] ?? null)
              : data.material_requests[0].users_with_profiles,
          }
        : null
      : data.material_requests
        ? {
            ...data.material_requests,
            users_with_profiles: Array.isArray(
              data.material_requests.users_with_profiles,
            )
              ? (data.material_requests.users_with_profiles[0] ?? null)
              : data.material_requests.users_with_profiles,
          }
        : null,
  };

  return transformedData as PurchaseOrderDetail;
};

export const updatePurchaseOrder = async (
  id: number,
  poData: Partial<PurchaseOrderPayload>,
) => {
  const { data, error } = await supabase
    .from("purchase_orders")
    .update(poData)
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export const searchBarang = async (
  query: string,
  limit = 10,
): Promise<Barang[]> => {
  if (!query) return [];

  const { data, error } = await supabase
    .from("barang")
    .select("*, last_purchase_price")
    .or(`part_number.ilike."%${query}%",part_name.ilike."%${query}%"`)
    .limit(limit);

  if (error) {
    console.error("Error searching barang:", error);
    return [];
  }
  return data;
};

/** Ambil barang master berdasarkan id, urutan hasil mengikuti urutan `ids`. */
export const fetchBarangByIds = async (ids: number[]): Promise<Barang[]> => {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];

  const { data, error } = await supabase
    .from("barang")
    .select("*, last_purchase_price")
    .in("id", unique);

  if (error) {
    console.error("Error fetching barang by ids:", error);
    return [];
  }
  const byId = new Map((data as Barang[]).map((b) => [b.id, b]));
  return unique.map((id) => byId.get(id)).filter((b): b is Barang => !!b);
};

// Ambil flag is_asset utk sekumpulan barang_id sekaligus (dipakai saat
// mapping item MR -> item PO, karena Order MR tidak menyimpan is_asset-nya
// sendiri, cuma barang_id).
export const fetchBarangAssetFlags = async (
  barangIds: number[],
): Promise<Record<number, boolean>> => {
  const uniqueIds = [...new Set(barangIds)].filter((id) => !!id);
  if (uniqueIds.length === 0) return {};

  const { data, error } = await supabase
    .from("barang")
    .select("id, is_asset")
    .in("id", uniqueIds);

  if (error) {
    console.error("Error fetching barang asset flags:", error);
    return {};
  }

  return Object.fromEntries(data.map((b) => [b.id, !!b.is_asset]));
};

export const validatePurchaseOrder = async (
  id: number,
  approvals: Approval[],
) => {
  const { data, error } = await supabase
    .from("purchase_orders")
    .update({ approvals, status: "Pending Approval" })
    .eq("id", id)
    .select()
    .single();

  if (error) throw error;
  return data;
};

export { deriveReceiveDrivenStatus } from "@/lib/requesterReceipt";

/**
 * Payment Validator baru approve (via approval turn, edit DP/BP di luar
 * turn, atau override admin - semuanya titik "pembayaran baru lunas") -
 * barang mulai dikirim vendor. Naikkan level item yang di-cover PO ini ke
 * "Open 4" + tandai status "Dikirim Vendor" biar jelas beda sama
 * "Processing" biasa (yang ambigu - bisa berarti "belum di-PO-kan sama
 * sekali" ATAU "sudah di-PO-kan tapi belum dibayar"). Item yang sudah
 * lebih maju (level Open 5/Close, atau status sudah lewat Processing -
 * dari PO lain yang juga meng-cover part_number yang sama) dilewati,
 * tidak dimundurkan.
 */
// Baris item MR yang belum pernah ke-link ke PO mana pun dan masih "Pending".
// Kalau baris ini dipasangkan ke baris PO (matchPoLinesToMrOrders), berarti
// ini baris kembar dari data lama yang terlewat saat PO dibuat.
const isUnlinkedPendingOrder = (order: Order | undefined) =>
  !!order &&
  (!order.status || order.status === MR_ITEM_STATUSES.PENDING) &&
  !(Array.isArray(order.po_refs) && order.po_refs.length > 0);

export const markPoItemsShippedByVendor = async (
  mrId: number,
  poItems: POItem[],
  userId: string,
  // Dipakai buat mencocokkan baris PO ke baris MR yang benar kalau MR punya
  // part_number kembar (lihat findMrOrderIndexForPo).
  kodePo?: string,
) => {
  const { data: mrRow } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();
  const orders = normalizeMrOrders((mrRow?.orders as any[]) || []);
  const lines = poItems.filter((item) => !!item.part_number);
  const orderIndices = matchPoLinesToMrOrders(
    orders,
    lines.map((item) => item.part_number),
    kodePo,
  );
  const handled = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const item = lines[i];
    const orderIndex = orderIndices[i];
    if (orderIndex === -1 || handled.has(orderIndex)) continue;
    handled.add(orderIndex);
    const order = orders[orderIndex];
    // Lihat isUnlinkedPendingOrder - baris kembar lama yang belum ke-link.
    const isUnlinkedLegacy = !!kodePo && isUnlinkedPendingOrder(order);
    if (
      !order ||
      order.level === "Open 5" ||
      order.level === "Close" ||
      (order.status !== MR_ITEM_STATUSES.PROCESSING && !isUnlinkedLegacy)
    ) {
      continue;
    }
    try {
      await updateMrItemStatus(
        mrId,
        item.part_number,
        {
          level: "Open 4",
          status: MR_ITEM_STATUSES.SHIPPED_BY_VENDOR,
          poRef: isUnlinkedLegacy ? kodePo : undefined,
        },
        userId,
        orderIndex,
      );
    } catch (err) {
      console.error(
        `Gagal update status item MR (Dikirim Vendor) untuk Part ${item.part_number}:`,
        err,
      );
    }
  }
  await recalculateMrLevel(mrId);
};

/**
 * Payload tambahan buat stempel "umur PO" (full_received_at) - dipanggil di
 * SEMUA titik yang nulis status PO hasil deriveReceiveDrivenStatus (di sini
 * & purchase-order/[id]/page.tsx), biar konsisten. Cuma nyetel field itu pas
 * transisi PERTAMA kali ke Full Received - lihat formatAge di lib/utils.ts.
 */
export const getFullReceivedStamp = (
  oldStatus: string | null | undefined,
  newStatus: string,
): { full_received_at?: string } =>
  newStatus === PO_STATUS_FULL_RECEIVED && oldStatus !== PO_STATUS_FULL_RECEIVED
    ? { full_received_at: new Date().toISOString() }
    : {};

// Total qty yang SUDAH diterima GA per BARIS item MR (index di `orders`),
// dijumlah dari `receive_record` semua PO (selain Rejected & selain
// `excludePoId`) yang terhubung ke MR ini. Dipakai submitReceiveRecord buat
// nentuin item MR "Diterima GA" berdasarkan qty GABUNGAN dari SEMUA PO-nya -
// bukan cuma qty di 1 PO - soalnya 1 item MR bisa dipecah ke >1 PO.
//
// Sengaja per baris, BUKAN per part_number: MR bisa punya part_number kembar
// (barang sama diinput 2x). Kalau dijumlah per part_number, qty yang diterima
// utk baris pertama ikut terhitung sebagai milik baris kembarnya, sehingga
// baris kembar itu ikut dianggap "sudah diterima semua". Tiap baris
// receive_record dicocokkan ke baris MR lewat findMrOrderIndexForPo, yang
// juga menangani part_number LAMA (PO yang tidak ikut "Konversi Barang").
export const fetchReceivedQtyByOrderIndex = async (
  mrId: number,
  orders: Order[],
  excludePoId?: number,
): Promise<Map<number, number>> => {
  let query = supabase
    .from("purchase_orders")
    .select("id, kode_po, receive_record")
    .eq("mr_id", mrId)
    .not("status", "in", INACTIVE_DOC_STATUS_FILTER)
    .order("id", { ascending: true });
  if (excludePoId) query = query.neq("id", excludePoId);

  const { data, error } = await query;
  const totals = new Map<number, number>();
  if (error || !data) return totals;

  for (const po of data) {
    const record = po.receive_record as ReceiveRecord | null;
    const recordItems = (record?.items || []).filter((i) => !!i.part_number);
    const indices = matchPoLinesToMrOrders(
      orders,
      recordItems.map((i) => i.part_number),
      po.kode_po,
    );
    recordItems.forEach((item, i) => {
      const index = indices[i];
      if (index === -1) return;
      totals.set(index, (totals.get(index) || 0) + (Number(item.received_qty) || 0));
    });
  }
  return totals;
};

/** Barang ditolak di checklist penerimaan -> kasus retur baru (lib/poReturn.ts). */
export interface ChecklistRejection {
  /** Index baris di `po.items`. */
  lineIndex: number;
  qty: number;
  reason: PoReturnReason;
  received_item_desc: string;
  note: string;
  attachments: Attachment[];
}

/**
 * Submit/edit checklist penerimaan barang (Receiver) - dipakai baik dari
 * step approval "Receiver" maupun tombol GA Receive manual (disatukan,
 * lihat supabase/migrations/0002_mr_po.sql (asal: po_receive_record_setup.sql)). Menimpa `receive_record` PO ini
 * (bukan log bertumpuk - "sampai terpenuhi" berarti diedit di tempat),
 * menandai item MR "Diterima GA" kalau qty gabungan dari SEMUA PO terkait
 * (bukan cuma PO ini) udah cukup, kalau belum tetap "Processing", lalu set
 * status PO lewat deriveReceiveDrivenStatus.
 */
export const submitReceiveRecord = async (
  po: Pick<
    PurchaseOrderDetail,
    | "id"
    | "kode_po"
    | "mr_id"
    | "items"
    | "approvals"
    | "vendor_details"
    | "status"
  >,
  userId: string,
  userName: string,
  // Qty diterima per baris `po.items` yang punya part_number (urutan sama),
  // BUKAN per part_number - PO bisa punya part_number kembar.
  receivedQtys: number[],
  // Barang yang datang tapi ditolak (salah barang / rusak / spek beda) -
  // jadi kasus retur. Kosong + PO tanpa retur = alur lama persis.
  rejections: ChecklistRejection[] = [],
): Promise<ReceiveRecord> => {
  if (!po.mr_id) throw new Error("PO ini tidak terhubung ke MR.");
  const { data: closedRow } = await supabase
    .from("purchase_orders")
    .select("closed_remainder, return_ledger, status, items, receive_record")
    .eq("id", po.id)
    .single();
  if (closedRow?.closed_remainder) {
    throw new Error(
      "Sisa PO ini sudah ditutup admin - checklist penerimaan tidak bisa diubah lagi.",
    );
  }

  // Vendor tipe Site kirim langsung ke site tanpa lewat GA - jadi begitu
  // requester sendiri yang konfirmasi terima (checklist ini), item yang
  // qty-nya sudah penuh langsung "Pending BAST" (siap di-BAST), TIDAK
  // singgah di "Diterima GA" dulu (yang nunggu GA klik "Kirim ke Requester"
  // - langkah itu gak relevan buat vendor Site karena gak ada GA di tengah).
  // BUKAN "On Delivery" - barang sudah fisik ada di requester saat checklist
  // ini disubmit, jadi labelnya jangan "Dalam Pengiriman" (kebalikan dari
  // fakta), dan lagipula "On Delivery" tanpa `delivery_info` (yang cuma
  // diisi GA lewat sendItemsToRequester) bikin dialog "Detail Pengiriman"
  // nongol kosong.
  const isSiteVendor = po.vendor_details?.tipe_vendor === "Site";

  const items: ReceiveRecordItem[] = (po.items || [])
    .filter((item) => !!item.part_number)
    .map((item, i) => ({
      part_number: item.part_number,
      part_name: item.name,
      ordered_qty: item.qty,
      received_qty: Math.max(0, Number(receivedQtys[i]) || 0),
    }));
  const isFullMatch = items.every((i) => i.received_qty === i.ordered_qty);
  const viaReturnRpc =
    rejections.some((r) => Number(r.qty) > 0) ||
    hasReturnLedger({ return_ledger: closedRow?.return_ledger });

  const receiveRecord: ReceiveRecord = {
    items,
    is_full_match: isFullMatch,
    received_by: userId,
    received_by_name: userName,
    received_at: new Date().toISOString(),
  };

  const { data: mrRow } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", po.mr_id)
    .single();
  const orders = normalizeMrOrders((mrRow?.orders as any[]) || []);

  // Qty yang sudah diterima dari PO LAIN (belum termasuk submission ini,
  // yang baru ke-save ke DB di akhir fungsi) - dipakai buat cek qty
  // gabungan lintas PO, bukan cuma qty di PO ini (lihat 1 item MR bisa
  // dipecah ke >1 PO).
  const receivedFromOtherPos = await fetchReceivedQtyByOrderIndex(
    po.mr_id,
    orders,
    po.id,
  );

  // Sama seperti createPurchaseOrder - kalau `po.items` punya part_number
  // duplikat (barang yang sama diminta 2x terpisah di MR-nya), pastikan
  // masing2 kebagian baris `orders` yang BEDA supaya keduanya ikut maju
  // status penerimaannya, bukan cuma baris pertama yang ke-update berulang.
  // matchPoLinesToMrOrders mengutamakan baris yang memang milik PO ini
  // (`po_refs`), supaya tidak nyasar ke baris kembar yang di-PO-kan lewat PO
  // lain. Qty diterima dijumlah per baris MR (bukan per part_number), jadi
  // baris kembar yang barangnya belum datang tidak ikut dianggap diterima.
  const lineOrderIndices = matchPoLinesToMrOrders(
    orders,
    items.map((i) => i.part_number),
    po.kode_po,
  );
  const receivedThisPo = new Map<number, number>();
  items.forEach((item, i) => {
    const index = lineOrderIndices[i];
    if (index === -1) return;
    receivedThisPo.set(index, (receivedThisPo.get(index) || 0) + item.received_qty);
  });

  // Ada barang ditolak / PO sudah punya retur -> simpan lewat RPC (kasus retur
  // dibuat + qty divalidasi di bawah row lock, status PO dihitung DB). Baru
  // sesudah itu status item MR disesuaikan.
  let openReturnRows = new Map<number, number>();
  let savedRecord: ReceiveRecord | null = null;
  if (viaReturnRpc) {
    const partLineIndices = (po.items || [])
      .map((item, index) => ({ item, index }))
      .filter(({ item }) => !!item.part_number)
      .map(({ index }) => index);
    const ledgerPo = {
      items: (closedRow?.items as POItem[]) || po.items,
      receive_record: { ...receiveRecord },
      closed_remainder: null,
      return_ledger: closedRow?.return_ledger || null,
    };
    const lines = poLineLedger(ledgerPo);
    for (const rej of rejections) {
      const line = lines.find((l) => l.lineIndex === rej.lineIndex);
      const qty = roundQty(Number(rej.qty) || 0);
      if (!line || qty <= 0) continue;
      const room = roundQty(line.O - line.T - line.Rc - line.Ro - line.A);
      if (qty > room + RETURN_EPS) {
        throw new Error(
          `"${line.part_name}": diterima + ditolak melebihi qty PO yang masih bisa datang (maks. ditolak ${room}).`,
        );
      }
    }
    const { data: rpcData, error: rpcError } = await supabase.rpc("po_return_submit_checklist", {
      p_po_id: po.id,
      p_expected_status: closedRow?.status ?? po.status,
      p_receive_record: receiveRecord,
      p_rejections: rejections
        .filter((r) => Number(r.qty) > 0)
        .map((r) => {
          const recordPos = partLineIndices.indexOf(r.lineIndex);
          const orderIndex = recordPos === -1 ? -1 : lineOrderIndices[recordPos];
          return {
            po_line_index: r.lineIndex,
            mr_order_index: orderIndex === -1 ? null : orderIndex,
            qty: roundQty(Number(r.qty)),
            reason: r.reason,
            received_item_desc: r.received_item_desc?.trim() || null,
            note: r.note?.trim() || null,
            attachments: r.attachments,
          };
        }),
    });
    if (rpcError) throw new Error(cleanReturnError(rpcError.message));
    // is_full_match & status PO versi DB (memperhitungkan retur).
    savedRecord = ((rpcData as any)?.po?.receive_record as ReceiveRecord) || null;
    const { data: mrCases } = await supabase
      .from("po_returns")
      .select("*")
      .eq("mr_id", po.mr_id);
    openReturnRows = openReturnByRow((mrCases as PoReturn[]) || []);
  }
  const handledIndices = new Set<number>();
  for (let lineIndex = 0; lineIndex < items.length; lineIndex++) {
    const item = items[lineIndex];
    const orderIndex = lineOrderIndices[lineIndex];
    if (orderIndex === -1 || handledIndices.has(orderIndex)) continue;
    handledIndices.add(orderIndex);
    const order = orders[orderIndex];
    // Data lama: baris kembar kedua tidak pernah ke-link waktu PO dibuat
    // (masih "Pending", `po_refs` kosong) padahal barisnya ada di PO ini -
    // anggap ter-link sekarang supaya ikut diterima, bukan tertahan selamanya.
    const isUnlinkedLegacy = isUnlinkedPendingOrder(order);
    // Item yang belum linked ke PO ini (mis. sudah Cancelled/Completed dari
    // PO lain) dilewati supaya tidak ketimpa - sama seperti guard lama.
    // "PO Created" di sini cuma backward-compat buat data lama yang belum
    // sempat dimigrasikan ke "Processing" (lihat migrate-legacy-mr-po.mjs) -
    // item baru tidak akan pernah ditulis dengan status ini lagi.
    // "Dikirim Vendor" WAJIB ada di sini - itu status normal item begitu
    // Payment Validator approve (lihat markItemsShippedByVendor,
    // purchase-order/[id]/page.tsx), yaitu PERSIS status item saat checklist
    // receive ini disubmit pertama kali. Kalau ketinggalan, item-nya
    // di-skip terus (guard ini nolak), jadi klik "Terima Barang" jadi
    // no-op - status item gak pernah pindah ke "Diterima GA"/"On Delivery".
    if (
      !isUnlinkedLegacy &&
      (order?.status as string | undefined) !== "PO Created" &&
      order?.status !== MR_ITEM_STATUSES.SHIPPED_BY_VENDOR &&
      order?.status !== MR_ITEM_STATUSES.PROCESSING &&
      order?.status !== MR_ITEM_STATUSES.DITERIMA_GA &&
      order?.status !== MR_ITEM_STATUSES.PENDING_BAST &&
      order?.status !== MR_ITEM_STATUSES.RETUR_VENDOR
    ) {
      continue;
    }
    // Qty total yg diminta di item MR-nya (bukan cuma qty di PO ini) -
    // dibandingin ke qty gabungan yg sudah diterima dari SEMUA PO terkait,
    // termasuk submission ini.
    const totalRequestedQty = Number(order.qty) || item.ordered_qty;
    const cumulativeReceivedQty =
      (receivedFromOtherPos.get(orderIndex) || 0) +
      (receivedThisPo.get(orderIndex) || 0);
    const isItemFullyReceived = cumulativeReceivedQty >= totalRequestedQty;
    try {
      await updateMrItemStatus(
        po.mr_id,
        item.part_number,
        {
          // "Diterima GA" - GA baru terima dari vendor (qty GABUNGAN dari
          // semua PO terkait sudah cukup), BELUM dikirim ke requester. Kalau
          // item ini dipecah ke >1 PO dan baru sebagian yg datang, status
          // TETAP "Processing" sampai semua PO-nya selesai diterima. Baru
          // pindah ke "On Delivery" saat GA klik "Kirim ke Requester" (lihat
          // sendItemsToRequester, services/mrService.ts) - vendor Site loncat
          // langsung ke "Pending BAST" karena gak ada leg pengiriman GA itu.
          // Ada qty yang sedang diretur ke vendor -> "Retur Vendor"
          // (resolveRowReceiveStatus, lib/poReturn.ts).
          status: resolveRowReceiveStatus({
            fullyReceived: isItemFullyReceived,
            openReturn: openReturnRows.get(orderIndex) || 0,
            isSite: isSiteVendor,
          }),
          level: "Open 5",
          poRef: isUnlinkedLegacy ? po.kode_po : undefined,
        },
        userId,
        orderIndex,
      );
    } catch (err) {
      console.error(
        `Gagal update status item MR (receive) untuk Part ${item.part_number}:`,
        err,
      );
    }
  }

  await supabase
    .from("material_requests")
    .update({ level: "OPEN 5" })
    .eq("id", po.mr_id);
  await recalculateMrStatus(po.mr_id);
  await recalculateMrLevel(po.mr_id);

  // Jalur retur: receive_record & status PO sudah disimpan RPC di atas.
  if (viaReturnRpc) return savedRecord || receiveRecord;

  const hasPaymentValidatorStep = (po.approvals || []).some((a) =>
    isPaymentValidatorApproval(a),
  );
  const newStatus = deriveReceiveDrivenStatus(
    po.approvals,
    hasPaymentValidatorStep,
    isFullMatch,
    { receiveJustSubmitted: true },
  );

  const { error: poError } = await supabase
    .from("purchase_orders")
    .update({
      receive_record: receiveRecord,
      status: newStatus,
      ...getFullReceivedStamp(po.status, newStatus),
    })
    .eq("id", po.id);
  if (poError) throw poError;

  return receiveRecord;
};

/**
 * Mengunggah file attachment (Invoice, BAST, dll) ke bucket 'po'.
 */
export const uploadPoAttachment = async (
  file: File,
  kode_po: string,
  type: "po" | "finance" | "bast" | "invoice",
): Promise<Attachment> => {
  // Ganti slash di kode_po dengan dash agar aman di URL
  const safeKode = kode_po.replace(/\//g, "-");
  const filePath = `${safeKode}/${Date.now()}_${file.name}`;

  // Upload ke bucket 'po' (Pastikan bucket ini ada di Supabase Storage)
  const { data, error } = await supabase.storage
    .from("po")
    .upload(filePath, file);

  if (error) throw error;

  return { url: data.path, name: file.name, type };
};

/**
 * Menambahkan attachment baru ke dalam list attachments PO yang sudah ada.
 */
export const addAttachmentToPo = async (
  poId: number,
  newAttachment: Attachment,
) => {
  // 1. Ambil data attachments saat ini
  const { data: po, error: fetchError } = await supabase
    .from("purchase_orders")
    .select("attachments")
    .eq("id", poId)
    .single();

  if (fetchError) throw fetchError;

  // 2. Gabungkan dengan attachment baru
  const currentAttachments = (po.attachments as Attachment[]) || [];
  const updatedAttachments = [...currentAttachments, newAttachment];

  // 3. Update database
  const { data, error } = await supabase
    .from("purchase_orders")
    .update({ attachments: updatedAttachments })
    .eq("id", poId)
    .select()
    .single();

  if (error) throw error;
  return data;
};
