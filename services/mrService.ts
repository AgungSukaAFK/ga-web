// src/services/mrService.ts

import { createClient } from "@/lib/supabase/client";
import { MaterialRequest, Order, Attachment, Profile, DeliveryType } from "@/type";
import { removeAttachmentVps } from "./storageService";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import {
  PO_STATUS_PENDING_RECEIVE,
  PO_STATUS_PARTIAL_RECEIVE,
  PO_STATUS_FULL_RECEIVED,
  DOC_STATUS_CANCELLED,
} from "@/type/enum";
import {
  PO_RECEIPT_COLUMNS,
  ReceiptActor,
  ReceiptEntryInput,
  ReceiptPlan,
  ReceiptPo,
  planRemoveReceiptAttachment,
  planRequesterReceipt,
} from "@/lib/requesterReceipt";
import { PO_TRACKING_COLUMNS, TrackingPo } from "@/lib/mrTracking";

const supabase = createClient();

// --- HELPER: Normalisasi Data Item MR (Agar status aman) ---
export const normalizeMrOrders = (orders: any[]): Order[] => {
  if (!Array.isArray(orders)) return [];

  return orders.map((item) => ({
    ...item,
    // Inject default value jika field tidak ada
    status: item.status || "Pending",
    po_refs: Array.isArray(item.po_refs) ? item.po_refs : [],
    status_note: item.status_note || "",
  }));
};
// -----------------------------------------------------------

// Peta untuk singkatan departemen (untuk user HO)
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
  Legal: "LGL",
};

// Peta singkatan lokasi (untuk user Non-HO)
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

// Singkatan departemen (dipakai sebagai IDENTIFIER kode_mr untuk user Head Office)
export const getDeptAbbreviation = (department: string): string =>
  deptAbbreviations[department] || department;

/**
 * Menghitung ulang kode_mr ketika departemen diubah.
 *
 * IDENTIFIER (bagian ke-5 kode_mr) hanya berbasis departemen untuk MR Head Office.
 * Fungsi ini HANYA menulis ulang identifier bila kode saat ini memang berbasis
 * departemen (identifier == singkatan departemen lama). Untuk MR berbasis lokasi
 * (site/non-HO) kode dibiarkan apa adanya.
 *
 * SEQ tidak diubah: nomor urut unik per company per tahun (lihat generateMRCode),
 * jadi mengganti identifier saja tetap menjaga keunikan kode_mr.
 *
 * @returns kode_mr baru, atau `null` bila kode tidak perlu diubah.
 */
export const rebuildKodeMrForDepartment = (
  kodeMr: string,
  oldDepartment: string,
  newDepartment: string,
): string | null => {
  const parts = kodeMr.split("/");
  if (parts.length < 6) return null; // format tak dikenali

  const oldAbbr = getDeptAbbreviation(oldDepartment);
  const newAbbr = getDeptAbbreviation(newDepartment);
  if (newAbbr === oldAbbr) return null; // singkatan sama, tak ada perubahan

  // Hanya tulis ulang bila kode memang berbasis departemen (MR Head Office).
  if (parts[4] !== oldAbbr) return null;

  parts[4] = newAbbr;
  return parts.join("/");
};

export const getActiveUserProfile = async (): Promise<Profile | null> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("User tidak ditemukan.");

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("nama, role, department, lokasi, company")
    .eq("id", user.id)
    .single();

  if (error) throw new Error("Gagal mengambil profil user: " + error.message);
  return profile as Profile | null;
};

export const uploadAttachment = async (
  file: File,
  kode_mr: string,
): Promise<Attachment> => {
  const filePath = `${kode_mr.replace(/\//g, "-")}/${Date.now()}_${file.name}`;
  const result = await uploadAttachmentDirect(file, filePath);
  if (!result.success) throw new Error(result.message);
  return { url: result.url, name: file.name };
};

// url = full public URL hasil uploadAttachment (VPS) ATAU path relatif lama (Cloud).
export const removeAttachment = async (url: string): Promise<void> => {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    const result = await removeAttachmentVps(url);
    if (!result.success) throw new Error(result.message);
    return;
  }
  const { error } = await supabase.storage.from("mr").remove([url]);
  if (error) throw error;
};

export const generateMRCode = async (
  department: string,
  lokasi: string,
  company_code: string = "GMI", // Default fallback, pastikan frontend mengirim parameter ini
): Promise<string> => {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentYearYY = currentYear.toString().slice(-2);
  const currentMonthRoman = toRoman(now.getMonth() + 1);

  // Scan semua MR tahun ini untuk cari MAX seq — order by id tidak cukup
  // karena MR hasil konversi punya id lama tapi seq tinggi
  const { data: allMrs, error } = await supabase
    .from("material_requests")
    .select("kode_mr")
    .eq("company_code", company_code)
    .gte("created_at", `${currentYear}-01-01T00:00:00Z`)
    .lt("created_at", `${currentYear + 1}-01-01T00:00:00Z`);

  if (error) {
    console.error("Error fetching MRs of the year:", error);
    throw new Error("Gagal men-generate Kode MR.");
  }

  let nextNumber = 1;
  if (allMrs && allMrs.length > 0) {
    let maxSeq = 0;
    for (const { kode_mr } of allMrs) {
      const seq = parseInt(kode_mr.split("/").pop() ?? "0", 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
    nextNumber = maxSeq + 1;
  }

  const identifier =
    lokasi === "Head Office"
      ? deptAbbreviations[department] || department
      : lokasiAbbreviations[lokasi] || lokasi;

  // FIX 2: Gunakan company_code, bukan hardcode "GMI"
  return `${company_code}/MR/${currentMonthRoman}/${currentYearYY}/${identifier}/${nextNumber}`;
};

export const createMaterialRequest = async (
  formData: Omit<
    MaterialRequest,
    "id" | "created_at" | "approvals" | "userid" | "company_code"
  >,
  userId: string,
  company_code: string,
): Promise<MaterialRequest> => {
  const { cost_center, ...restOfData } = formData as any;
  const fixedPriority = calculatePriority(formData.due_date);

  const payload = {
    ...restOfData,
    cost_center_id: formData.cost_center_id,
    userid: userId,
    company_code: company_code,
    prioritas: fixedPriority,
    status: "Pending Validation" as const,
    approvals: [],
    // Pertahankan catatan awal (kalau ada) yang sudah ditulis requester di
    // panel diskusi draft SEBELUM MR ini disimpan (lihat DiscussionPanel di
    // material-request/buat/page.tsx) - jangan ditimpa jadi array kosong.
    discussions: Array.isArray(restOfData.discussions)
      ? restOfData.discussions
      : [],
  };

  // FIX BUG DUPLIKAT NOMOR: nomor urut di payload.kode_mr di titik ini
  // masih cuma PREVIEW dari generateMRCode (dihitung read-then-write, bisa
  // bentrok kalau ada user LAIN dari departemen/lokasi berbeda submit
  // bersamaan - lihat supabase/migrations/0003_petty_cash_master.sql (asal: document_number_counters_setup.sql)). Nomor
  // FINAL yang benar-benar dipakai direbut atomic di sini lewat fungsi
  // next_document_number() (row lock Postgres) SEBELUM insert pertama,
  // supaya tidak pernah collide walau segmen departemen/lokasinya beda.
  const currentYear = new Date().getFullYear();
  const claimNextMrNumber = async () => {
    const { data: seq, error: seqError } = await supabase.rpc(
      "next_document_number",
      { p_doc_type: "MR", p_company_code: company_code, p_year: currentYear },
    );
    if (seqError) throw seqError;
    const parts = payload.kode_mr.split("/");
    parts[parts.length - 1] = String(seq);
    payload.kode_mr = parts.join("/");
  };
  await claimNextMrNumber();

  // FIX 3: Mekanisme Auto-Retry (jaring pengaman langka - insert normalnya
  // sudah dijamin unik lewat next_document_number di atas)
  let attempts = 0;
  const maxAttempts = 5;

  while (attempts < maxAttempts) {
    const { data, error } = await supabase
      .from("material_requests")
      .insert([payload])
      .select()
      .single();

    if (error) {
      // 23505 adalah kode error PostgreSQL untuk duplikasi data (Unique Constraint)
      if (error.code === "23505" && error.message.includes("kode_mr")) {
        attempts++;
        if (attempts >= maxAttempts) {
          throw new Error(
            "Sistem sedang sibuk dan terjadi bentrok nomor MR. Silakan coba submit ulang.",
          );
        }

        await claimNextMrNumber();
        continue; // Ulangi proses insert dengan kode baru
      }

      console.error("Error creating MR:", error);
      if (error.code === "42703") {
        throw new Error(
          "Kolom 'cost_center_id' tidak ditemukan. Jalankan migrasi database.",
        );
      }
      throw error;
    }

    return data as MaterialRequest;
  }

  throw new Error("Gagal membuat MR.");
};

// --- FUNGSI DELETE MR ---
export const deleteMaterialRequest = async (mrId: number) => {
  const supabase = createClient();
  const { error } = await supabase
    .from("material_requests")
    .delete()
    .eq("id", mrId);

  if (error) throw new Error(error.message);
  return true;
};

// --- FUNGSI UPDATE STATUS ITEM ---
// Cari index baris `orders` yang paling tepat utk 1 part_number. Perlu
// disambiguasi karena satu MR BISA punya >1 baris dengan part_number yang
// SAMA (barang yang sama diminta 2x secara terpisah - legal, bukan data
// anomali/rusak) - kalau cuma dicari pakai `findIndex` murni by part_number,
// baris duplikat ke-2/dst TIDAK PERNAH ke-reach (selalu ke-resolve ke
// kemunculan PERTAMA), jadi update yang sebenarnya dimaksud utk baris
// duplikat malah salah sasaran nimpa baris pertama yang sudah benar (bug
// nyata yang pernah kejadian - lihat MR GMI/MR/VI/26/TE/435, part_number
// GA-TLS-0179-10mm/12mm/13mm masing2 double).
//
// `preferredIndex` (index yang sudah diketahui pemanggil - dari posisi row
// di UI yang diklik, atau dari loop pemanggil yang iterasi `orders` itu
// sendiri) diprioritaskan dulu asal masih cocok part_number-nya (atau memang
// item ini tidak punya part_number sama sekali - kasus data anomali/legacy,
// satu2nya cara nemuin itemnya ya lewat posisinya) DAN belum "diklaim"
// pemanggil lain di batch yang sama (`claimed` - dipakai pemanggil yang loop
// BANYAK item eksternal sekaligus, mis. createPurchaseOrder/
// submitReceiveRecord di purchaseOrderService.ts, supaya tiap item eksternal
// dgn part_number sama tetap kebagian baris `orders` yang BEDA, bukan nubruk
// ke baris yang sama berkali-kali). Baru kalau preferredIndex gak dikasih/gak
// valid, fallback cari kemunculan part_number pertama yang belum diklaim.
export const findMrOrderIndex = (
  orders: { part_number?: string | null }[],
  partNumber: string | null | undefined,
  preferredIndex?: number,
  claimed?: Set<number>,
): number => {
  if (
    preferredIndex !== undefined &&
    orders[preferredIndex] &&
    (!partNumber || orders[preferredIndex].part_number === partNumber) &&
    !claimed?.has(preferredIndex)
  ) {
    return preferredIndex;
  }
  if (!partNumber) return -1;
  for (let i = 0; i < orders.length; i++) {
    if (orders[i]?.part_number === partNumber && !claimed?.has(i)) {
      return i;
    }
  }
  return -1;
};

const CLOSED_ORDER_STATUSES = ["Completed", "Cancelled", "Replaced"];

// Versi findMrOrderIndex utk mencocokkan baris PO ke baris MR saat MR punya
// part_number kembar. Klaim berurutan saja tidak cukup: kalau baris kembar
// pertama sudah di-PO-kan lewat PO lain, baris PO ini bisa nyasar ke baris
// pertama itu (dan ikut menandainya diterima/selesai), sementara baris yang
// benar tidak pernah bergerak. Urutan pilihan:
//  1. baris yang sudah tercatat milik PO ini (`po_refs` berisi `kodePo`),
//  2. baris yang belum punya PO sama sekali dan belum ditutup,
//  3. kemunculan part_number pertama yang belum diklaim (perilaku lama),
//  4. baris yang part_number LAMA-nya cocok (PO yang tidak ikut "Konversi
//     Barang").
export const findMrOrderIndexForPo = (
  orders: {
    part_number?: string | null;
    po_refs?: string[] | null;
    status?: string | null;
    conversion_history?: { from_part_number?: string | null }[] | null;
  }[],
  partNumber: string | null | undefined,
  kodePo: string | null | undefined,
  claimed: Set<number>,
): number => {
  if (!partNumber) return -1;
  const isFree = (i: number) => !claimed.has(i);
  const isSamePart = (o: (typeof orders)[number]) => o?.part_number === partNumber;
  const refs = (o: (typeof orders)[number]) =>
    Array.isArray(o?.po_refs) ? o.po_refs : [];

  if (kodePo) {
    const own = orders.findIndex(
      (o, i) => isFree(i) && isSamePart(o) && refs(o).includes(kodePo),
    );
    if (own !== -1) return own;
  }
  const fresh = orders.findIndex(
    (o, i) =>
      isFree(i) &&
      isSamePart(o) &&
      refs(o).length === 0 &&
      !CLOSED_ORDER_STATUSES.includes(o?.status || ""),
  );
  if (fresh !== -1) return fresh;
  const first = findMrOrderIndex(orders, partNumber, undefined, claimed);
  if (first !== -1) return first;
  return orders.findIndex(
    (o, i) =>
      isFree(i) &&
      (o?.conversion_history || []).some((c) => c?.from_part_number === partNumber),
  );
};

// Pasangkan setiap baris PO (urutan `partNumbers`) ke index baris MR - tiap
// baris PO kebagian baris MR yang berbeda selama masih ada. Kalau PO punya
// part_number kembar tapi MR-nya cuma 1 baris, baris PO sisanya ikut ke baris
// MR yang sama (qty-nya tetap dihitung, bukan hilang). -1 = tidak terhubung.
export const matchPoLinesToMrOrders = (
  orders: Parameters<typeof findMrOrderIndexForPo>[0],
  partNumbers: (string | null | undefined)[],
  kodePo: string | null | undefined,
): number[] => {
  const claimed = new Set<number>();
  return partNumbers.map((partNumber) => {
    const index = findMrOrderIndexForPo(orders, partNumber, kodePo, claimed);
    if (index !== -1) {
      claimed.add(index);
      return index;
    }
    return findMrOrderIndexForPo(orders, partNumber, kodePo, new Set());
  });
};

export const updateMrItemStatus = async (
  mrId: number,
  partNumber: string | null | undefined,
  updates: {
    status?: string;
    level?: string;
    poRef?: string;
    note?: string;
  },
  userId: string,
  // Index row yang dimaksud (kalau pemanggil tau) - lihat findMrOrderIndex di
  // atas. Diprioritaskan di atas pencarian by part_number kalau masih cocok,
  // supaya item dgn part_number duplikat tetap ke-update di baris yang benar
  // (bukan cuma dipakai sebagai fallback item tanpa part_number seperti
  // sebelumnya).
  fallbackIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk update item.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, fallbackIndex);

  if (itemIndex === -1) {
    return { success: false, message: "Item not found" };
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };

  if (updates.status) itemToUpdate.status = updates.status;
  if (updates.level) itemToUpdate.level = updates.level;
  if (updates.poRef) {
    const currentRefs = Array.isArray(itemToUpdate.po_refs)
      ? itemToUpdate.po_refs
      : [];
    if (!currentRefs.includes(updates.poRef)) {
      itemToUpdate.po_refs = [...currentRefs, updates.poRef];
    }
  }
  if (updates.note !== undefined) itemToUpdate.status_note = updates.note;

  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal update status item: " + updateError.message);

  return { success: true };
};

// Upload bukti BAST utk SATU item MR (bukan seluruh PO). Item harus sudah
// "On Delivery" (GA sudah kirim ke requester) - atau "Pending BAST" utk data
// lama - sebelum requester bisa upload di sini. Menandai item itu
// "Completed" - dipakai untuk laporan BAST, TIDAK
// mengubah status PO (status akhir PO cukup "Full Received", ditentukan oleh
// checklist receiver lewat submitReceiveRecord di purchaseOrderService.ts).
export const uploadBastForMrItem = async (
  mrId: number,
  partNumber: string,
  attachments: Attachment[],
  userId: string,
  // Client yang dipakai bisa di-override (mis. admin/service-role client) -
  // dipakai oleh alur konfirmasi via scan QR publik
  // (services/goodsReceiptService.ts), yang jalan tanpa sesi user browser
  // biasa jadi gak bisa pakai client anon bawaan (material_requests gak
  // punya RLS anon).
  client: ReturnType<typeof createClient> = createClient(),
  // Lihat komentar preferredIndex di addManualPoLink. Ditaruh setelah
  // `client` (bukan sebelumnya) supaya urutan positional argument call site
  // lama yang override `client` (mis. goodsReceiptService.ts) tidak berubah.
  preferredIndex?: number,
) => {
  const supabase = client;

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk upload bukti penerimaan.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, preferredIndex);

  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  const existingAttachments = Array.isArray(itemToUpdate.bast_attachments)
    ? itemToUpdate.bast_attachments
    : [];
  itemToUpdate.bast_attachments = [...existingAttachments, ...attachments];
  itemToUpdate.status = "Completed";
  itemToUpdate.level = "Close";
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error(
      "Gagal simpan bukti penerimaan item: " + updateError.message,
    );

  await recalculateMrStatus(mrId, supabase);
  await recalculateMrLevel(mrId, supabase);

  return { success: true };
};

// GA kirim barang yang sudah diterima (status "Diterima GA") ke requester -
// bisa banyak barang sekaligus dalam 1 pengiriman (beda dgn uploadBastForMrItem
// yg baca-ubah-tulis per item, di sini semua item diupdate dalam SATU
// read-modify-write karena memang 1 form/1 pengiriman fisik). Tiap barang
// nyimpen qty terkirimnya sendiri, tapi info ekspedisi/resi/catatan/lampiran
// dibagi bareng (1 pengiriman yg sama).
export const sendItemsToRequester = async (
  mrId: number,
  // `index` = posisi baris di `orders` (lihat findMrOrderIndex) supaya baris
  // dgn part_number kembar tidak nyasar ke baris pertama.
  items: { partNumber: string; qtySent: number; index?: number }[],
  delivery: {
    delivery_type: DeliveryType;
    courier?: string;
    tracking_number?: string;
    note?: string;
    attachments: Attachment[];
  },
  userId: string,
) => {
  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk kirim barang.");
  }

  const currentOrders = mr.orders as any[];
  const sentAt = new Date().toISOString();

  const claimed = new Set<number>();
  for (const { partNumber, qtySent, index } of items) {
    const itemIndex = findMrOrderIndex(currentOrders, partNumber, index, claimed);
    if (itemIndex === -1) continue;
    claimed.add(itemIndex);

    const itemToUpdate = { ...currentOrders[itemIndex] };
    itemToUpdate.status = "On Delivery";
    itemToUpdate.delivery_info = {
      ...delivery,
      qty_sent: qtySent,
      sent_at: sentAt,
      sent_by: userId,
    };
    itemToUpdate.updated_by = userId;
    itemToUpdate.updated_at = sentAt;
    currentOrders[itemIndex] = itemToUpdate;
  }

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal simpan info pengiriman: " + updateError.message);

  await recalculateMrStatus(mrId);
  await recalculateMrLevel(mrId);

  return { success: true };
};

// Edit info pengiriman yang sudah dikirim (GA approver, selama barangnya
// masih berstatus "On Delivery" - belum dikonfirmasi diterima requester).
// Dipanggil dari dialog yang sama dengan sendItemsToRequester, jadi selain
// qty/info kirim, daftar barangnya sendiri juga bisa diubah:
//  - `selectedItems`: barang yang tetap/baru masuk pengiriman ini - qty &
//    info kirimnya ditulis ulang. Barang yang BARU ditambah (sebelumnya
//    "Diterima GA", belum pernah dikirim) ikut ditandai "On Delivery".
//  - `removedPartNumbers`: barang yang dikeluarkan dari pengiriman ini -
//    dikembalikan ke "Diterima GA" (delivery_info dihapus), sama seperti
//    pola revert di removeBastForMrItem saat bukti dicabut.
// `sent_at`/`sent_by` (pengiriman pertama kali) dipertahankan apa adanya utk
// barang yang sudah ada di grup ini sebelumnya - hanya `edited_at`/`edited_by`
// yang diisi, supaya jejak pengiriman awal tidak hilang.
export const editItemsDeliveryToRequester = async (
  mrId: number,
  originalSentAt: string,
  selectedItems: { partNumber: string; qtySent: number; index?: number }[],
  removedItems: { partNumber: string; index?: number }[],
  delivery: {
    delivery_type: DeliveryType;
    courier?: string;
    tracking_number?: string;
    note?: string;
    newAttachments: Attachment[];
  },
  userId: string,
) => {
  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk edit info pengiriman.");
  }

  const currentOrders = mr.orders as any[];
  const editedAt = new Date().toISOString();

  const claimed = new Set<number>();
  for (const { partNumber, qtySent, index } of selectedItems) {
    const itemIndex = findMrOrderIndex(currentOrders, partNumber, index, claimed);
    if (itemIndex === -1) continue;
    claimed.add(itemIndex);

    const itemToUpdate = { ...currentOrders[itemIndex] };
    const wasInGroup = itemToUpdate.delivery_info?.sent_at === originalSentAt;
    // Barang lain yang lagi "On Delivery" tapi bukan bagian pengiriman yang
    // sedang diedit (grup lain) - jangan ikut disentuh.
    if (itemToUpdate.status === "On Delivery" && !wasInGroup) continue;
    if (itemToUpdate.status !== "On Delivery" && itemToUpdate.status !== "Diterima GA")
      continue;

    const existingAttachments = wasInGroup
      ? itemToUpdate.delivery_info?.attachments ?? []
      : [];
    itemToUpdate.status = "On Delivery";
    itemToUpdate.delivery_info = {
      delivery_type: delivery.delivery_type,
      courier: delivery.courier,
      tracking_number: delivery.tracking_number,
      note: delivery.note,
      qty_sent: qtySent,
      attachments: [...existingAttachments, ...delivery.newAttachments],
      sent_at: wasInGroup ? itemToUpdate.delivery_info.sent_at : editedAt,
      sent_by: wasInGroup ? itemToUpdate.delivery_info.sent_by : userId,
      edited_at: editedAt,
      edited_by: userId,
    };
    itemToUpdate.updated_by = userId;
    itemToUpdate.updated_at = editedAt;
    currentOrders[itemIndex] = itemToUpdate;
  }

  for (const { partNumber, index } of removedItems) {
    const itemIndex = findMrOrderIndex(currentOrders, partNumber, index, claimed);
    if (itemIndex === -1) continue;
    claimed.add(itemIndex);

    const itemToUpdate = { ...currentOrders[itemIndex] };
    if (
      itemToUpdate.status !== "On Delivery" ||
      itemToUpdate.delivery_info?.sent_at !== originalSentAt
    )
      continue;

    itemToUpdate.status = "Diterima GA";
    delete itemToUpdate.delivery_info;
    itemToUpdate.updated_by = userId;
    itemToUpdate.updated_at = editedAt;
    currentOrders[itemIndex] = itemToUpdate;
  }

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal simpan perubahan info pengiriman: " + updateError.message);

  await recalculateMrStatus(mrId);
  await recalculateMrLevel(mrId);

  return { success: true };
};

export const fetchReceiptPosForMr = async (
  mrId: number,
  client: ReturnType<typeof createClient> = createClient(),
): Promise<ReceiptPo[]> => {
  const { data, error } = await client
    .from("purchase_orders")
    .select(PO_RECEIPT_COLUMNS)
    .eq("mr_id", mrId)
    .order("id", { ascending: true });
  if (error) throw new Error("Gagal mengambil data PO milik MR ini.");
  return (data as unknown as ReceiptPo[]) || [];
};

export const fetchTrackingPosForMr = async (
  mrId: number,
  client: ReturnType<typeof createClient> = createClient(),
): Promise<TrackingPo[]> => {
  const { data, error } = await client
    .from("purchase_orders")
    .select(PO_TRACKING_COLUMNS)
    .eq("mr_id", mrId)
    .order("id", { ascending: true });
  if (error) throw new Error("Gagal mengambil data PO milik MR ini.");
  return (data as unknown as TrackingPo[]) || [];
};

// Simpan MR + PO dalam satu transaksi (lihat 0023_requester_receipt.sql).
// Kalau dokumennya berubah sejak dibaca, rencananya dihitung ulang dari data
// terbaru, jadi validasi qty selalu memakai kondisi paling baru.
const commitReceiptPlan = async <T extends Pick<ReceiptPlan, "orders" | "poUpdates">>(
  mrId: number,
  client: ReturnType<typeof createClient>,
  buildPlan: (orders: Order[], pos: ReceiptPo[]) => T,
): Promise<T> => {
  const MAX_ATTEMPTS = 3;
  for (let attempt = 1; ; attempt++) {
    const [{ data: mr, error: mrError }, pos] = await Promise.all([
      client.from("material_requests").select("orders").eq("id", mrId).single(),
      fetchReceiptPosForMr(mrId, client),
    ]);
    if (mrError || !mr) throw new Error("Gagal mengambil data MR terbaru.");

    const plan = buildPlan(normalizeMrOrders(mr.orders as any[]), pos);
    const { error } = await client.rpc("apply_requester_receipt", {
      p_mr_id: mrId,
      p_expected_orders: mr.orders,
      p_orders: plan.orders,
      p_pos: plan.poUpdates,
    });
    if (!error) {
      await recalculateMrStatus(mrId, client);
      await recalculateMrLevel(mrId, client);
      return plan;
    }
    if (error.code === "PGRST202") {
      throw new Error(
        "Fitur ini belum aktif di database (migrasi 0023 belum dijalankan).",
      );
    }
    if (!error.message.includes("DOC_CHANGED")) throw new Error(error.message);
    if (attempt === MAX_ATTEMPTS) {
      throw new Error(
        "Data MR/PO sedang diubah orang lain. Muat ulang halaman lalu coba lagi.",
      );
    }
  }
};

// Requester mengonfirmasi barang yang sudah sampai - lihat
// lib/requesterReceipt.ts. Dipakai halaman MR & scan QR BAST (via `client`
// service-role, karena halaman publik tidak punya sesi Supabase).
export const confirmRequesterReceipt = async ({
  mrId,
  entries,
  actor,
  via,
  preferPoId,
  client = createClient(),
}: {
  mrId: number;
  entries: ReceiptEntryInput[];
  actor: ReceiptActor;
  via: "requester" | "scan_qr";
  preferPoId?: number;
  client?: ReturnType<typeof createClient>;
}): Promise<ReceiptPlan> =>
  commitReceiptPlan(mrId, client, (orders, pos) =>
    planRequesterReceipt({
      orders,
      pos,
      entries,
      actor,
      via,
      preferPoId,
      now: new Date().toISOString(),
    }),
  );

// Hapus satu lampiran BAST dari item MR (kebalikan dari uploadBastForMrItem).
// `bast_attachments` per-item adalah SATU-SATUNYA sumber data BAST di
// seluruh app (list item MR, MR Management, tabel referensi barang di PO,
// dan "Lampiran BAST" di PO semuanya baca field yang sama) - jadi hapus di
// sini otomatis kepropagasi ke semua tempat itu tanpa perlu sinkronisasi
// manual. Kalau ini lampiran TERAKHIR utk item ini, item dikembalikan ke
// "On Delivery" (bukti sudah gak ada lagi, gak valid lagi disebut selesai)
// - status/level MR ikut dihitung ulang biar konsisten.
export const removeBastForMrItem = async (
  mrId: number,
  partNumber: string | null | undefined,
  attachmentUrl: string,
  userId: string,
  // Lihat komentar preferredIndex di addManualPoLink.
  preferredIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk hapus bukti penerimaan.");
  }

  const currentOrders = mr.orders as any[];
  // Part kembar: tanpa index, cari baris yang benar-benar memegang lampiran ini.
  const holderIndex = currentOrders.findIndex(
    (order) =>
      (!partNumber || order.part_number === partNumber) &&
      (order.bast_attachments || []).some(
        (a: Attachment) => a.url === attachmentUrl,
      ),
  );
  const itemIndex =
    preferredIndex !== undefined
      ? findMrOrderIndex(currentOrders, partNumber, preferredIndex)
      : holderIndex !== -1
        ? holderIndex
        : findMrOrderIndex(currentOrders, partNumber);

  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  // Satu file bisa dipakai beberapa barang sekaligus - file fisiknya baru boleh
  // dihapus kalau tidak ada barang lain yang masih memakainya.
  const removeFileIfUnused = () => {
    const usedElsewhere = currentOrders.some(
      (order, i) =>
        i !== itemIndex &&
        (order.bast_attachments || []).some(
          (a: Attachment) => a.url === attachmentUrl,
        ),
    );
    if (usedElsewhere) return;
    removeAttachment(attachmentUrl).catch((err) =>
      console.error("removeBastForMrItem: gagal hapus file fisik", err),
    );
  };

  // Item dari konfirmasi requester: qty di item & PO ikut dibatalkan.
  if (currentOrders[itemIndex].requester_receipts?.length) {
    await commitReceiptPlan(mrId, supabase, (orders, pos) =>
      planRemoveReceiptAttachment({
        orders,
        pos,
        index: itemIndex,
        attachmentUrl,
        actor: { id: userId },
        now: new Date().toISOString(),
      }),
    );
    removeFileIfUnused();
    return { success: true };
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  const existingAttachments: Attachment[] = Array.isArray(
    itemToUpdate.bast_attachments,
  )
    ? itemToUpdate.bast_attachments
    : [];
  const remainingAttachments = existingAttachments.filter(
    (a) => a.url !== attachmentUrl,
  );
  itemToUpdate.bast_attachments = remainingAttachments;

  if (remainingAttachments.length === 0 && itemToUpdate.status === "Completed") {
    itemToUpdate.status = "On Delivery";
    itemToUpdate.level = "Open 5";
  }
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error(
      "Gagal hapus bukti penerimaan item: " + updateError.message,
    );

  // Best-effort hapus file fisik di storage - sama seperti pola hapus
  // lampiran lain di app ini (tidak nge-block kalau gagal).
  removeFileIfUnused();

  await recalculateMrStatus(mrId);
  await recalculateMrLevel(mrId);

  return { success: true };
};

// Link manual satu item MR ke sebuah PO (dengan qty) - dipakai kalau barang
// yang dibeli disubstitusi pas belanja sehingga part_number-nya beda dari
// permintaan MR asli, jadi matching otomatis by part_number gagal detect.
// Cuma nyimpen link-nya di sini; pemanggil bertanggung jawab menghitung
// ulang status item (pending/processing, + level Open 3A kalau qty sudah
// penuh) dari qty kumulatif terbaru (lihat fetchPoQtyBreakdownForMr) lalu
// panggil updateMrItemStatus.
// Catat qty item MR yang dipenuhi langsung dari Stok GA (bukan lewat PO) -
// mirror persis addManualPoLink di bawah, cuma target field-nya
// stock_fulfillments. Caller (material-request/[id]/page.tsx) yang
// menentukan apakah setelah ini item sudah fully covered dan perlu
// dipanggilkan updateMrItemStatus({status:"Completed", level:"Close"}) -
// fungsi ini murni append record, tidak mengubah status/level.
export const addStockFulfillment = async (
  mrId: number,
  partNumber: string | null | undefined,
  entry: {
    ga_stock_id: number;
    qty: number;
    fulfilled_at: string;
    fulfilled_by: string;
  },
  userId: string,
  fallbackIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk catat pemakaian stok GA.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, fallbackIndex);
  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  const existingFulfillments = Array.isArray(itemToUpdate.stock_fulfillments)
    ? itemToUpdate.stock_fulfillments
    : [];
  itemToUpdate.stock_fulfillments = [...existingFulfillments, entry];
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error(
      "Gagal simpan pemakaian stok GA: " + updateError.message,
    );

  return { success: true };
};

export const addManualPoLink = async (
  mrId: number,
  partNumber: string,
  kodePo: string,
  qty: number,
  userId: string,
  // Index row yang dimaksud (kalau pemanggil tau posisinya di UI) - lihat
  // findMrOrderIndex, dipakai supaya item dgn part_number duplikat tetap
  // ke-link di baris yang benar.
  preferredIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk link PO.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, preferredIndex);
  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  const existingLinks = Array.isArray(itemToUpdate.manual_po_links)
    ? itemToUpdate.manual_po_links
    : [];
  itemToUpdate.manual_po_links = [
    ...existingLinks.filter((l: any) => l.kode_po !== kodePo),
    { kode_po: kodePo, qty },
  ];
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal simpan link PO manual: " + updateError.message);

  return { success: true };
};

export const removeManualPoLink = async (
  mrId: number,
  partNumber: string,
  kodePo: string,
  userId: string,
  // Lihat komentar preferredIndex di addManualPoLink.
  preferredIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk hapus link PO.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, preferredIndex);
  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  itemToUpdate.manual_po_links = (itemToUpdate.manual_po_links || []).filter(
    (l: any) => l.kode_po !== kodePo,
  );
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal hapus link PO manual: " + updateError.message);

  return { success: true };
};

// Menghitung ulang status MR dari agregat status item-itemnya (best-effort,
// tidak throw). Mengabaikan status pra-persetujuan (Pending Validation, On
// Hold, Pending Approval, Rejected, Cancelled) agar tidak "menghidupkan kembali" MR
// yang belum/sudah tidak diproses.
//
// Status MR seputar penerimaan barang disamakan dengan penamaan status PO
// (PO_STATUS_PENDING_RECEIVE/PARTIAL_RECEIVE/FULL_RECEIVED) - "Pending BAST"
// sebagai status MR (bukan status per-item) & "Completed" SUDAH TIDAK
// DIPAKAI LAGI. "Pending BAST" tetap ada sebagai status PER-ITEM
// (MR_ITEM_STATUSES.PENDING_BAST, lihat type/index.ts) - itu tidak berubah.
export const recalculateMrStatus = async (
  mrId: number,
  client: ReturnType<typeof createClient> = createClient(),
): Promise<void> => {
  const supabase = client;
  try {
    const { data: mr, error } = await supabase
      .from("material_requests")
      .select("orders, status")
      .eq("id", mrId)
      .single();

    if (error || !mr) {
      console.error("recalculateMrStatus: gagal fetch MR", error);
      return;
    }

    const PRE_PO_STATUSES = [
      "Pending Validation",
      "On Hold",
      "Pending Approval",
      "Rejected",
      DOC_STATUS_CANCELLED,
    ];
    if (PRE_PO_STATUSES.includes(mr.status)) return;

    const orders = normalizeMrOrders(mr.orders as any[]);
    const relevantItems = orders.filter((i) => i.status !== "Cancelled");
    if (relevantItems.length === 0) return;

    // "Linked" = qty item ini sudah PENUH ke-cover oleh PO (tidak perlu
    // di-PO-kan lagi oleh Purchasing). Dulu ini dicek lewat status "PO
    // Created", tapi status itu sudah dilebur ke "Processing" (item yang
    // baru SEBAGIAN ke-cover PO juga "Processing", jadi status doang tidak
    // cukup buat bedain). Sinyal "penuh ke-cover" sekarang di `level` -
    // "Open 3A" ke atas cuma dipasang begitu qty benar-benar terpenuhi
    // (lihat purchaseOrderService.ts & syncItemStatusFromBreakdown di
    // material-request/[id]/page.tsx).
    const LINKED_LEVELS = new Set([
      "Open 3A",
      "Open 3B",
      "Open 4",
      "Open 5",
      "Close",
    ]);
    const allLinked = relevantItems.every(
      (i) =>
        i.status === "Pending BAST" ||
        i.status === "Completed" ||
        (!!i.level && LINKED_LEVELS.has(i.level)),
    );

    // Selama masih "Waiting PO", baru pindah ke "On Process" begitu SEMUA
    // item sudah ke-cover PO (qty terpenuhi). Kalau masih ada item yang
    // belum di-PO-kan / qty-nya kurang, tetap "Waiting PO" - jangan ikut
    // dihitung ke status lain (Pending Receive/On Process/Full Received) dulu.
    if (mr.status === "Waiting PO") {
      if (allLinked) {
        const { error: updateError } = await supabase
          .from("material_requests")
          .update({ status: "On Process" })
          .eq("id", mrId);
        if (updateError)
          console.error("recalculateMrStatus: gagal update", updateError);
      }
      return;
    }

    // allLinked = semua item non-cancelled sudah ke-cover PO (lihat definisi
    // di atas). Begitu ada item yang BAST-nya sudah diupload ("Completed")
    // tapi belum semua, MR "Partial Receive" - baru "Full Received" kalau
    // SEMUA item sudah "Completed".
    const allCompleted = relevantItems.every((i) => i.status === "Completed");
    const someCompleted = relevantItems.some(
      (i) => i.status === "Completed" || !!i.requester_receipts?.length,
    );
    const newStatus = allCompleted
      ? PO_STATUS_FULL_RECEIVED
      : allLinked
        ? someCompleted
          ? PO_STATUS_PARTIAL_RECEIVE
          : PO_STATUS_PENDING_RECEIVE
        : "On Process";

    if (newStatus !== mr.status) {
      const updatePayload: Record<string, any> = { status: newStatus };
      // Stempel "umur MR" (dari created_at sampai sini) sekali aja pas
      // transisi PERTAMA kali jadi Full Received - lihat formatAge di
      // lib/utils.ts.
      if (newStatus === PO_STATUS_FULL_RECEIVED) {
        updatePayload.full_received_at = new Date().toISOString();
      }
      const { error: updateError } = await supabase
        .from("material_requests")
        .update(updatePayload)
        .eq("id", mrId);
      if (updateError)
        console.error("recalculateMrStatus: gagal update", updateError);
    }
  } catch (err) {
    console.error("recalculateMrStatus: unexpected error", err);
  }
};

// Level MR (OPEN/CLOSE) dihitung murni dari agregat level item-itemnya -
// beda dari `status` (approval/dokumen). Selama ada item non-cancelled yang
// levelnya belum "Close", MR dianggap "OPEN". Baru "CLOSE" kalau semua item
// sudah "Close" (BAST-nya sudah diupload semua).
export const recalculateMrLevel = async (
  mrId: number,
  client: ReturnType<typeof createClient> = createClient(),
): Promise<void> => {
  const supabase = client;
  try {
    const { data: mr, error } = await supabase
      .from("material_requests")
      .select("orders, level")
      .eq("id", mrId)
      .single();

    if (error || !mr) {
      console.error("recalculateMrLevel: gagal fetch MR", error);
      return;
    }

    const orders = normalizeMrOrders(mr.orders as any[]);
    const relevantItems = orders.filter(
      (i) => i.status !== "Cancelled" && i.status !== "Replaced",
    );
    if (relevantItems.length === 0) return;

    const allClosed = relevantItems.every((i) => i.level === "Close");
    const newLevel = allClosed ? "CLOSE" : "OPEN";

    if (newLevel !== mr.level) {
      const { error: updateError } = await supabase
        .from("material_requests")
        .update({ level: newLevel })
        .eq("id", mrId);
      if (updateError)
        console.error("recalculateMrLevel: gagal update", updateError);
    }
  } catch (err) {
    console.error("recalculateMrLevel: unexpected error", err);
  }
};

// Toggle manual "Payment Issue" (Open 3A <-> Open 3B) utk satu item MR.
// Cuma bermakna selama item ada di level Open 3A/3B (sudah ada PO, belum
// diapprove Payment Validator) - dipanggil oleh approver dari halaman detail
// MR.
export const setItemPaymentIssue = async (
  mrId: number,
  partNumber: string,
  hasIssue: boolean,
  userId: string,
  note?: string,
  // Lihat komentar preferredIndex di addManualPoLink.
  preferredIndex?: number,
) => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("orders")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) {
    throw new Error("Gagal mengambil data MR untuk tandai payment issue.");
  }

  const currentOrders = mr.orders as any[];
  const itemIndex = findMrOrderIndex(currentOrders, partNumber, preferredIndex);
  if (itemIndex === -1) {
    throw new Error("Item tidak ditemukan di MR ini.");
  }

  const itemToUpdate = { ...currentOrders[itemIndex] };
  itemToUpdate.level = hasIssue ? "Open 3B" : "Open 3A";
  itemToUpdate.payment_issue_note = hasIssue ? note || "" : "";
  itemToUpdate.updated_by = userId;
  itemToUpdate.updated_at = new Date().toISOString();

  currentOrders[itemIndex] = itemToUpdate;

  const { error: updateError } = await supabase
    .from("material_requests")
    .update({ orders: currentOrders })
    .eq("id", mrId);

  if (updateError)
    throw new Error("Gagal simpan payment issue: " + updateError.message);

  return { success: true };
};

// --- FUNGSI FETCH MR BY ID (NORMALIZED) ---
export const fetchMaterialRequestById = async (mrId: number) => {
  const supabase = createClient();

  const { data, error } = await supabase
    .from("material_requests")
    .select(
      `
      *, 
      users_with_profiles!userid(nama, lokasi),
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

  // Normalisasi orders
  if (data && data.orders) {
    data.orders = normalizeMrOrders(data.orders as any[]);
  }

  return data;
};

export const fetchActiveCostCenters = async (company_code: string) => {
  // Hanya CC aktif yang boleh dipilih/difilter di halaman lain.
  const query = supabase
    .from("cost_centers")
    .select("id, name, code, current_budget")
    .eq("is_active", true);
  const { data, error } = await query.order("name", { ascending: true });
  if (error) {
    console.error("Error fetching cost centers:", error);
    throw error;
  }
  return data;
};

export const fetchMaterialRequests = async (
  page: number,
  limit: number,
  searchQuery: string,
  userCompany: string | null, // Context: Perusahaan User Login
  selectedCompanies: string[], // Filter: Checkbox yang dipilih user
  statusFilter: string | null,
  startDate: string | null,
  endDate: string | null,
) => {
  const supabase = createClient();
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  let query = supabase
    .from("material_requests")
    .select(
      `*, users_with_profiles:profiles!fk_material_requests_profiles (nama, email), cost_centers (name, code)`,
      { count: "exact" },
    );

  // --- LOGIKA VISIBILITAS & FILTER ---
  // 1. Tentukan Scope (Apa yang BOLEH dilihat user)
  let allowedScope: string[] = [];

  if (userCompany === "LOURDES") {
    // Lourdes boleh lihat semua (GMI, GIS, LOURDES, dll)
    // Kita tidak membatasi scope, kecuali user memilih spesifik di filter
    allowedScope = ["ALL"];
  } else if (["GMI", "GIS"].includes(userCompany || "")) {
    // GMI/GIS boleh lihat diri sendiri + LOURDES
    allowedScope = [userCompany!, "LOURDES"];
  } else {
    // Default: Hanya lihat diri sendiri
    allowedScope = userCompany ? [userCompany] : [];
  }

  // 2. Terapkan Filter Checkbox (Intersection dengan Scope)
  if (selectedCompanies.length > 0) {
    if (allowedScope.includes("ALL")) {
      // Jika user LOURDES, langsung pakai apa yang dipilih
      query = query.in("company_code", selectedCompanies);
    } else {
      // Jika user GMI/GIS, pastikan filter yang dipilih valid dalam scope mereka
      // Contoh: User GMI centang "GIS" (ilegal) -> filter ini akan diabaikan
      const validFilters = selectedCompanies.filter((c) =>
        allowedScope.includes(c),
      );

      if (validFilters.length > 0) {
        query = query.in("company_code", validFilters);
      } else {
        // User memilih sesuatu di luar hak aksesnya -> Return kosong
        // Hack: query ID -1 agar hasil kosong
        query = query.eq("id", -1);
      }
    }
  } else {
    // Jika tidak ada filter yang dipilih (Default State), tampilkan sesuai scope default
    if (!allowedScope.includes("ALL")) {
      query = query.in("company_code", allowedScope);
    }
  }
  // ----------------------------------------------

  if (searchQuery) {
    query = query.or(
      `kode_mr.ilike.%${searchQuery}%,remarks.ilike.%${searchQuery}%,department.ilike.%${searchQuery}%,status.ilike.%${searchQuery}%,kategori.ilike.%${searchQuery}%`,
    );
  }
  if (statusFilter && statusFilter !== "all") {
    query = query.eq("status", statusFilter);
  }
  if (startDate) {
    query = query.gte("created_at", startDate);
  }
  if (endDate) {
    query = query.lte("created_at", `${endDate}T23:59:59.999Z`);
  }

  const { data, error, count } = await query
    .order("created_at", { ascending: false })
    .range(from, to);

  if (error) {
    console.error("Error fetching MRs:", error);
    throw new Error(error.message);
  }

  const normalizedData = data?.map((mr) => ({
    ...mr,
    orders: normalizeMrOrders(mr.orders as any[]),
  }));

  return { data: normalizedData, count };
};

export const convertMrCompany = async (
  mrId: number,
  targetCompany: string,
  adminUserId: string,
  adminName: string,
): Promise<{ newKodeMr: string }> => {
  const supabase = createClient();

  const { data: mr, error: fetchError } = await supabase
    .from("material_requests")
    .select("id, kode_mr, company_code, discussions, created_at")
    .eq("id", mrId)
    .single();

  if (fetchError || !mr) throw new Error("MR tidak ditemukan.");
  if (mr.company_code === targetCompany)
    throw new Error("Company tujuan sama dengan company saat ini.");

  const oldKodeMr = mr.kode_mr;
  const oldCompany = mr.company_code;
  const baseDiscussions = Array.isArray(mr.discussions) ? mr.discussions : [];

  // Format kode_mr: {COMPANY}/MR/{MONTH_ROMAN}/{YEAR_YY}/{IDENTIFIER}/{SEQ}
  const oldParts = oldKodeMr.split("/");
  const monthRoman = oldParts[2];
  const yearYY = oldParts[3];
  const identifier = oldParts[4];
  const fullYear = 2000 + parseInt(yearYY, 10);

  const getLatestSeq = async (): Promise<number> => {
    const { data, error } = await supabase
      .from("material_requests")
      .select("kode_mr")
      .eq("company_code", targetCompany)
      .gte("created_at", `${fullYear}-01-01T00:00:00Z`)
      .lt("created_at", `${fullYear + 1}-01-01T00:00:00Z`);

    if (error) throw new Error("Gagal mengambil nomor urut: " + error.message);
    if (!data || data.length === 0) return 1;

    // Scan semua kode untuk cari MAX seq — order by id tidak cukup karena
    // MR hasil konversi punya id lama tapi seq tinggi
    let maxSeq = 0;
    for (const { kode_mr } of data) {
      const seq = parseInt(kode_mr.split("/").pop() ?? "0", 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
    return maxSeq + 1;
  };

  let currentKodeMr = `${targetCompany}/MR/${monthRoman}/${yearYY}/${identifier}/${await getLatestSeq()}`;
  let attempts = 0;
  const maxAttempts = 5;

  while (attempts < maxAttempts) {
    const { error: updateError } = await supabase
      .from("material_requests")
      .update({
        company_code: targetCompany,
        kode_mr: currentKodeMr,
        discussions: [
          ...baseDiscussions,
          {
            user_id: adminUserId,
            user_name: `[SISTEM] ${adminName}`,
            message: `MR dikonversi dari company **${oldCompany}** ke **${targetCompany}**.\nKode MR lama: ${oldKodeMr} → Kode MR baru: ${currentKodeMr}`,
            timestamp: new Date().toISOString(),
          },
        ],
      })
      .eq("id", mrId);

    if (!updateError) break;

    if (updateError.code === "23505" && updateError.message.includes("kode_mr")) {
      attempts++;
      if (attempts >= maxAttempts) {
        throw new Error("Sistem sedang sibuk dan terjadi bentrok nomor MR. Silakan coba lagi.");
      }
      const nextSeq = await getLatestSeq();
      currentKodeMr = `${targetCompany}/MR/${monthRoman}/${yearYY}/${identifier}/${nextSeq}`;
      continue;
    }

    throw new Error("Gagal mengupdate MR: " + updateError.message);
  }

  // Update company_code semua PO yang terhubung ke MR ini
  const { error: poError } = await supabase
    .from("purchase_orders")
    .update({ company_code: targetCompany })
    .eq("mr_id", mrId);

  if (poError) {
    console.warn("Gagal update company_code PO terkait:", poError.message);
  }

  return { newKodeMr: currentKodeMr };
};

// --- DETEKSI MR DUPLIKAT (barang sama, company & departemen sama, masih aktif) ---
export interface DuplicateMrItem {
  name: string;
  part_number: string | null;
  barang_id: number | null;
  qty: string;
  uom: string;
}

export interface DuplicateMrInfo {
  id: number;
  kode_mr: string;
  status: string;
  level: string;
  created_at: string;
  requester_name: string | null;
  matched_items: DuplicateMrItem[];
}

// Status "final" MR - dikecualikan dari deteksi duplikat karena barangnya
// sudah tidak lagi diproses. "Full Received" adalah status final saat ini
// (lihat PO_STATUS_FULL_RECEIVED & recalculateMrStatus); "Completed" status
// lama yang mungkin masih nempel di data lawas.
const DUPLICATE_CHECK_EXCLUDED_STATUSES = [
  "Completed",
  PO_STATUS_FULL_RECEIVED,
  "Rejected",
  DOC_STATUS_CANCELLED,
];

/**
 * Mencari MR yang masih aktif (status di luar
 * DUPLICATE_CHECK_EXCLUDED_STATUSES) dari company & departemen yang sama,
 * yang memiliki barang sama dengan order MR baru.
 * Pencocokan barang: utamakan barang_id, fallback ke part_number.
 * Bisa mengembalikan lebih dari satu MR.
 */
export const findActiveDuplicateMrs = async (
  companyCode: string,
  department: string,
  newOrders: Order[],
): Promise<DuplicateMrInfo[]> => {
  const supabase = createClient();

  const newBarangIds = new Set(
    newOrders
      .map((o) => o.barang_id)
      .filter((v): v is number => v != null),
  );
  const newPartNumbers = new Set(
    newOrders
      .map((o) => (o.part_number || "").trim().toLowerCase())
      .filter((v) => v !== ""),
  );

  if (newBarangIds.size === 0 && newPartNumbers.size === 0) return [];
  if (!companyCode || !department) return [];

  const { data, error } = await supabase
    .from("material_requests")
    .select(
      `id, kode_mr, status, level, created_at, orders, users_with_profiles:profiles!fk_material_requests_profiles (nama)`,
    )
    .eq("company_code", companyCode)
    .eq("department", department)
    .not(
      "status",
      "in",
      `(${DUPLICATE_CHECK_EXCLUDED_STATUSES.map((s) => `"${s}"`).join(",")})`,
    )
    .order("created_at", { ascending: false });

  if (error) {
    console.error("Error checking duplicate MRs:", error);
    return [];
  }

  const results: DuplicateMrInfo[] = [];

  for (const mr of data ?? []) {
    const orders = Array.isArray(mr.orders) ? (mr.orders as any[]) : [];
    const matched = orders.filter((item) => {
      const idMatch =
        item.barang_id != null && newBarangIds.has(item.barang_id);
      const pnMatch =
        item.part_number &&
        newPartNumbers.has(String(item.part_number).trim().toLowerCase());
      return idMatch || pnMatch;
    });

    if (matched.length > 0) {
      results.push({
        id: mr.id,
        kode_mr: mr.kode_mr,
        status: mr.status,
        level: mr.level,
        created_at: mr.created_at,
        requester_name: (mr as any).users_with_profiles?.nama ?? null,
        matched_items: matched.map((m) => ({
          name: m.name,
          part_number: m.part_number ?? null,
          barang_id: m.barang_id ?? null,
          qty: String(m.qty ?? ""),
          uom: m.uom ?? "",
        })),
      });
    }
  }

  return results;
};

export const calculatePriority = (
  dueDate: Date | string | undefined | null,
): string => {
  // 1. Validasi: Jika tanggal kosong/invalid, default ke P4 (paling santai)
  if (!dueDate) return "P4";

  const today = new Date();
  today.setHours(0, 0, 0, 0); // Reset jam hari ini ke 00:00

  const due = new Date(dueDate);
  due.setHours(0, 0, 0, 0); // Reset jam due date ke 00:00

  // 2. Validasi Tanggal: Jika format salah
  if (isNaN(due.getTime())) return "P4";

  // 3. Hitung Selisih Hari
  const diffTime = due.getTime() - today.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  // 4. LOGIKA BARU (Thresholds)
  // Handle tanggal masa lalu atau hari ini/besok/lusa (<= 2 hari)
  if (diffDays <= 2) return "P0";

  // 3 sampai 10 hari
  if (diffDays <= 10) return "P1";

  // 11 sampai 15 hari
  if (diffDays <= 15) return "P2";

  // 16 sampai 25 hari (Menggabungkan request P3=20 & P3=25)
  if (diffDays <= 25) return "P3";

  // Lebih dari 25 hari (misal 30 hari)
  return "P4";
};

// Kebalikan dari calculatePriority - dipakai form "Buat MR" & alur
// "Perbaiki & Submit Ulang" (material-request/[id]/page.tsx) yang sekarang
// minta Requester pilih Prioritas dulu, baru due_date digenerate otomatis
// dari situ (bukan requester isi tanggal lalu sistem hitung prioritas).
// Selalu pakai batas hari MAKSIMAL tiap tier supaya calculatePriority(hasil
// due_date-nya) balik lagi ke prioritas yang sama persis - P0=2, P1=10,
// P2=15, P3=25. P4 sengaja di-set 30 hari (bukan dibiarkan open-ended)
// sesuai ketentuan eksplisit dari user.
export const PRIORITY_MAX_DAYS: Record<"P0" | "P1" | "P2" | "P3" | "P4", number> = {
  P0: 2,
  P1: 10,
  P2: 15,
  P3: 25,
  P4: 30,
};

export const getDueDateFromPriority = (
  priority: "P0" | "P1" | "P2" | "P3" | "P4",
): Date => {
  const dueDate = new Date();
  dueDate.setHours(0, 0, 0, 0);
  dueDate.setDate(dueDate.getDate() + PRIORITY_MAX_DAYS[priority]);
  return dueDate;
};
