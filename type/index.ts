// src/type/index.ts

export interface ApprovalAdminActor {
  userid: string;
  nama: string;
}

export interface Approval {
  type: string;
  status: "pending" | "approved" | "rejected";
  userid: string;
  nama: string;
  email: string;
  role: string;
  department: string;
  processed_at?: string | null;
  // Terisi kalau step ini diproses admin, bukan approver-nya (lihat
  // lib/approvalOverride.ts). Kosong = diproses approver sendiri.
  processed_by_admin?: ApprovalAdminActor | null;
  // Catatan opsional dari approver yang menolak. Hanya berarti selama status
  // "rejected" - baris yang direset admin bisa masih membawa catatan lama.
  rejection_note?: string | null;
}

// REVISI: Tambahkan field untuk integrasi Master Barang
export interface Order {
  // --- FIELD LAMA (JANGAN DIUBAH) ---
  name: string;
  qty: string; // Tetap string sesuai kode Anda
  uom: string;
  estimasi_harga: number;
  note: string;
  url: string;
  barang_id?: number | null;
  part_number?: string | null;

  // --- FIELD BARU (TRACKING) - Semuanya Optional (?) ---
  status?: MrItemStatus; // Default nanti: 'Pending'
  po_refs?: string[]; // Array Kode PO, misal ["PO/001"]
  status_note?: string; // Alasan pembatalan/penggantian
  updated_by?: string; // User ID purchasing yang ubah
  updated_at?: string; // Waktu perubahan
  bast_attachments?: Attachment[]; // Bukti BAST per item, diunggah requester
  // Link manual ke PO - dipakai kalau barang yang dibeli disubstitusi/diganti
  // pas belanja (part_number PO beda dari part_number MR asli), jadi matching
  // otomatis by part_number di fetchPoQtyBreakdownForMr gagal detect.
  manual_po_links?: { kode_po: string; qty: number }[];
  // Level fisik/approval/payment per item (terpisah dari `status`) - lihat
  // MrItemLevel. Default 'Open 1' saat item dibuat.
  level?: MrItemLevel;
  payment_issue_note?: string; // Alasan Open 3B (payment issue), opsional
  // Diisi GA saat kirim barang ke requester (status "On Delivery") - dipakai
  // buat bandingin apa yg dikirim GA vs apa yg diterima requester (BAST).
  delivery_info?: DeliveryInfo;
  // Qty item ini yang dipenuhi langsung dari Stok GA (ga_stocks), bukan lewat
  // PO - lihat addStockFulfillment (services/mrService.ts). Kalau qty di
  // sini + qty ter-PO (fetchPoQtyBreakdownForMr) sudah >= qty diminta, item
  // langsung status "Completed"/level "Close" (skip approval/pengiriman/BAST
  // sepenuhnya - lihat handler "Kirim pakai Stok GA" di
  // material-request/[id]/page.tsx).
  stock_fulfillments?: {
    ga_stock_id: number;
    qty: number;
    fulfilled_at: string;
    fulfilled_by: string;
  }[];
  // Riwayat "Konversi Barang" (lihat mr-management/edit/[id]/page.tsx) - tiap
  // kali barang_id/part_number item ini diganti ke barang master lain. PO
  // yang dipilih ikut dikonversi langsung diubah part_number-nya (jadi otomatis
  // match ke identitas baru); PO yang TIDAK ikut dikonversi tetap pakai
  // identitas lama selamanya - dicatat di sini supaya qty gabungan
  // (fetchPoQtyBreakdownForMr/fetchReceivedQtyByPartNumber) tetap bisa
  // menjumlahkan qty dari identitas lama + baru sebagai 1 item yang sama.
  conversion_history?: MrConversionRecord[];
  // True kalau item ini ikut "Cancelled" karena MR-nya dibatalkan admin
  // (lihat cancelMr di services/adminDocumentActionService.ts) - dipakai
  // "Buka Kembali MR" utk mengaktifkan lagi item ini saja, bukan item yang
  // memang sudah dibatalkan satu per satu sebelumnya.
  cancelled_with_mr?: boolean;
  // Qty asli sebelum sisanya ditutup admin ("Aksi Admin > Tutup Sisa", lihat
  // adminDocumentActionService.ts) - `qty` sekarang = qty yang benar-benar
  // diterima/dipesan. Diisi sekali (qty paling awal), tidak ditimpa lagi.
  qty_before_close?: string;
  // Konfirmasi terima dari requester, bertumpuk per kedatangan barang - lihat
  // lib/requesterReceipt.ts. Item jadi "Completed" begitu totalnya penuh.
  requester_receipts?: RequesterReceiptEntry[];
  // Baris hasil "Terima apa adanya" + konversi A -> B dari kasus retur
  // (planning-retur-po.md §3.5) - qty-nya dipecah dari baris `index`. SENGAJA
  // bukan `conversion_history`: field itu membuat part lama ikut dicocokkan ke
  // baris ini (orderPartNumbers) dan bisa merebut coverage baris asalnya.
  split_from?: {
    index: number;
    part_number: string | null;
    name: string;
    qty: number;
    kode_retur: string;
  };
  // Konversi seluruh baris A -> B dari kasus retur (tidak dipecah).
  substitution_history?: {
    from_barang_id: number | null;
    from_part_number: string | null;
    from_name: string;
    to_part_number: string;
    to_name: string;
    qty: number;
    kode_retur: string;
    at: string;
  }[];
}

// Qty yang ditulis satu konfirmasi ke `receive_record` sebuah PO - disimpan
// supaya bisa dikurangi lagi kalau konfirmasinya dibatalkan.
export interface RequesterReceiptAllocation {
  po_id: number;
  kode_po: string;
  part_number: string;
  qty: number;
  // True kalau PO belum punya receive_record sebelum konfirmasi ini.
  created_record: boolean;
}

export interface RequesterReceiptEntry {
  id: string;
  qty: number;
  confirmed_at: string;
  confirmed_by: string;
  confirmed_by_name: string;
  via: "requester" | "scan_qr";
  attachment_urls: string[];
  allocations: RequesterReceiptAllocation[];
  prev_status?: MrItemStatus;
  prev_level?: MrItemLevel;
}

export interface MrConversionRecord {
  from_barang_id: number | null;
  from_part_number: string | null;
  from_name: string;
  to_barang_id: number;
  to_part_number: string;
  to_name: string;
  converted_at: string;
  converted_by: string;
  converted_by_name: string;
  // Kode PO yang item-nya IKUT diubah ke identitas baru saat konversi ini.
  converted_po_kode: string[];
  // Kode PO yang TETAP pakai identitas lama (part_number lama) - qty di sini
  // masih dihitung sebagai bagian dari item ini lewat riwayat ini.
  kept_old_po_kode: string[];
}

export type DeliveryType =
  | "Kurir/Ekspedisi Eksternal"
  | "Kendaraan Internal GA"
  | "Diambil Langsung Requester"
  | "Dikirim ke KM 10"
  | "Lainnya";

export interface DeliveryInfo {
  delivery_type: DeliveryType;
  courier?: string; // Nama ekspedisi - wajib kalau delivery_type "Kurir/Ekspedisi Eksternal"
  tracking_number?: string; // No. resi
  note?: string;
  qty_sent: number;
  // Bukti kirim (foto/surat jalan) - wajib min. 1, KECUALI delivery_type
  // "Dikirim ke KM 10" (lihat handleSendToRequester di
  // purchase-order/[id]/page.tsx - untuk tipe ini ekspedisi/resi/bukti
  // sengaja dikosongkan & tidak wajib).
  attachments: Attachment[];
  sent_at: string;
  sent_by: string; // User ID GA yang kirim
  // Diisi kalau info pengiriman ini pernah diedit ulang (GA approver, selama
  // status barang masih "On Delivery") - sent_at/sent_by TETAP dipertahankan
  // sebagai catatan pengiriman awal, ini cuma jejak edit terakhir.
  edited_at?: string;
  edited_by?: string;
}

export type MrItemLevel =
  | "Open 1" // MR dibuat, menunggu approval
  | "Open 2" // MR sudah full approved, menunggu PO
  | "Open 3A" // PO sudah dibuat utk item ini, menunggu vendor kirim
  | "Open 3B" // Sama seperti 3A tapi ada payment issue (ditandai manual)
  | "Open 4" // PO item ini sudah diapprove step Payment Validator
  | "Open 5" // Barang sudah diterima GA
  | "Close"; // Item selesai (BAST sudah diupload)

export interface Attachment {
  url: string;
  name: string;
  type?: "po" | "finance" | "bast" | "invoice" | "quotation" | "delivery";
  // true = lampiran berupa link eksternal (mis. Google Drive) untuk file yang
  // terlalu besar diunggah - url-nya bukan file di storage, jadi jangan
  // dihapus dari storage / didata di File Management.
  is_link?: boolean;
}

// Jenis entitas yang bisa di-tag di rich editor (diskusi & field catatan) -
// lihat components/rich-mention-editor.tsx & components/tiptap/mention-extensions.tsx.
// "user" dipakai untuk kirim notifikasi tag; 3 lainnya cuma jadi link/chip.
export type MentionType = "user" | "barang" | "vendor" | "document";

export interface DiscussionMention {
  id: string;
  nama: string;
  // Optional supaya entri lama (sebelum multi-entity mention ada) tetap valid -
  // kalau tidak ada, diperlakukan sebagai "user" (lihat MessageWithMentions).
  type?: MentionType;
  // Info tambahan buat render chip/link - part_number (barang), kode_vendor
  // (vendor), atau kode dokumen (MR/PO/PC) + url tujuan.
  meta?: { kode?: string; href?: string };
}

// Permintaan "follow-up" ke approver yang lagi jadi penentu (blocking) di
// jalur approval MR/PO - cuma nudge/notifikasi, TIDAK mengubah status
// approval itu sendiri. Disimpan sebagai array (bukan ditimpa) supaya
// riwayat siapa-minta-kapan tetap ada, dan dashboard bisa hitung berapa kali
// approver tsb sudah di-follow-up untuk dokumen ini.
export interface FollowupRequest {
  approver_id: string;
  approver_name: string;
  requested_by: string;
  requested_by_name: string;
  requested_at: string;
}

// Antrian Announcer Follow-up (tabel `followup_announcements`, diisi trigger
// tiap ada FollowupRequest baru - lihat
// supabase/migrations/0016_followup_announcer.sql). Data approver di-snapshot
// saat follow-up ditekan.
export interface FollowupAnnouncement {
  id: number;
  resource_type: "material_request" | "purchase_order";
  resource_id: number;
  kode: string;
  approver_id: string;
  approver_nama: string | null;
  approver_sapaan: string | null;
  approver_lokasi: string | null;
  requested_by: string | null;
  requested_by_nama: string | null;
  created_at: string;
}

export type Sapaan = "Bapak" | "Ibu" | "Mas" | "Mba" | "Kak";

export type DiscussionAttachment =
  | { type: "image"; url: string; name?: string }
  | { type: "sticker"; emoji: string };

// Snapshot singkat pesan yang dibalas - disimpan sebagai salinan (bukan
// referensi id) karena entri diskusi lama tidak punya id. Pesan asli
// dicari lewat pasangan user_id + timestamp (dipakai buat scroll ke pesan).
export interface DiscussionReplyRef {
  user_id: string;
  user_name: string;
  timestamp: string;
  excerpt: string;
}

export interface Discussion {
  user_id: string;
  user_name: string;
  // Plain-text fallback (dipakai notifikasi, activity log, & render entri
  // lama yang belum punya `content`).
  message: string;
  // Rich content (Tiptap JSON doc) - kalau ada, dipakai buat render rich
  // formatting + mention chip. Pakai `unknown` di sini (bukan import
  // JSONContent dari @tiptap/react) supaya file tipe ini tidak perlu
  // bergantung ke Tiptap; komponen rich text yang cast ke JSONContent.
  content?: Record<string, unknown>;
  timestamp: string;
  mentions?: DiscussionMention[];
  attachment?: DiscussionAttachment;
  reply_to?: DiscussionReplyRef;
}

// Payload yang dikirim komponen `DiscussionPanel` (components/discussion-panel.tsx)
// ke `onSubmit` milik caller. Sengaja TIDAK punya user_id/user_name/timestamp -
// itu tanggung jawab caller: penulisan langsung (MR/PO, lihat discussion-component.tsx)
// harus nyantumin identitas sendiri sebelum .update(), sedangkan penulisan lewat RPC
// (Petty Cash, lihat pcDiscussionService.ts) sudah dihitung server-side dari auth.uid().
export interface DiscussionSubmitPayload {
  message: string;
  content?: Record<string, unknown>;
  mentions?: DiscussionMention[];
  attachment?: DiscussionAttachment;
  reply_to?: DiscussionReplyRef;
}

export interface Profile {
  id: string;
  role?: string | null;
  lokasi?: string | null;
  department?: string | null;
  created_at?: string | null;
  nama?: string | null;
  nrp?: string | null;
  company?: string | null;
  email?: string | null;
  is_active?: boolean | null;
  avatar_url?: string | null;
  sapaan?: Sapaan | null;
}

export type User = Profile;

export interface MaterialRequest {
  id: string;
  userid: string;
  kode_mr: string;
  kategori: string;
  status: string;
  remarks: string;
  cost_estimation: string;
  department: string;
  created_at: Date;
  due_date?: Date;
  orders: Order[];
  approvals: Approval[];
  attachments: Attachment[];
  discussions: Discussion[];
  followup_requests?: FollowupRequest[];
  company_code: string;
  tujuan_site: string;
  cost_center_id: number | null;
  cost_center?: string;
  cost_centers?: {
    name: string;
    code?: string;
    current_budget: number;
  } | null;

  prioritas: "P0" | "P1" | "P2" | "P3" | "P4" | null;
  level: string;

  users_with_profiles?: { nama: string; email?: string } | null;

  // Umur MR: stempel sekali pas status pertama kali jadi "Full Received"
  // (lihat recalculateMrStatus, services/mrService.ts) - null kalau belum
  // selesai, atau kalau MR ini sudah Full Received dari sebelum fitur ini
  // ada (data lama, tidak sempat tercatat - lihat formatAge di lib/utils.ts).
  full_received_at?: string | null;

  // Jejak "Aksi Admin > Batalkan MR" (0018_admin_document_actions.sql) -
  // dikosongkan lagi saat MR dibuka kembali.
  cancelled_at?: string | null;
  cancel_reason?: string | null;
}

export interface POItem {
  barang_id: number;
  part_number: string;
  name: string;
  qty: number;
  uom: string;
  price: number;
  total_price: number;
  vendor_name: string;

  // --- TAMBAHAN BARU ---
  description?: string; // Untuk menampung 'note' dari Order MR
  link?: string; // Untuk menampung 'url' dari Order MR
  is_asset?: boolean; // Dari barang.is_asset - 1 PO tidak boleh campur asset & goods
  // Riwayat penggantian barang di item ini, sama seperti Order.conversion_history.
  conversion_history?: PoConversionRecord[];
  // Baris hasil konversi A -> B dari kasus retur (lihat Order.split_from).
  return_substitute_of?: {
    line_index: number;
    part_number: string;
    name: string;
    kode_retur: string;
  } | null;
}

export type PoConversionRecord = Omit<
  MrConversionRecord,
  "converted_po_kode" | "kept_old_po_kode"
>;

export interface PurchaseOrderPayload {
  kode_po: string;
  mr_id: number | null;
  user_id: string;
  is_asset?: boolean;
  status:
    | "Pending Validation"
    | "Pending Approval"
    | "Pending Payment"
    | "Pending Receive"
    | "Partial Receive"
    | "Full Received"
    | "Rejected"
    | "Cancelled"
    | "Draft"
    | "Ordered";
  dp_bp_shipping_type?: "ship_after_dp" | "ship_after_full_payment" | null;
  vendor_details?: StoredVendorDetails;
  items: POItem[];
  currency: string;
  discount: number;
  tax: number;
  postage: number;
  total_price: number;
  payment_term: string;
  shipping_address: string;
  company_code: string;
  notes: string;
  attachments?: Attachment[];
  approvals?: Approval[];
  followup_requests?: FollowupRequest[];
  repeated_from_po_id?: number | null; // fitur ini sudah ditinggalkan
  pph_type?: string | null;
  pph_rate?: number | null;
  pph_amount?: number | null;
  // Harga item di PO ini sudah termasuk PPN atau belum. Kalau true, `tax`
  // TETAP 0 (gak ada nominal tambahan ke total - PPN-nya udah nempel di
  // `price` tiap item), tapi `ppn_rate` tetap disimpan supaya UI (detail +
  // cetak) bisa nampilin info "PPN yang sudah termasuk" = subtotal x
  // ppn_rate% (sekadar informasi, TIDAK mengubah harga/total - lihat
  // diskusi fitur ini).
  tax_included?: boolean | null;
  // Persentase PPN yang dipakai - baik pas `tax_included` true (buat hitung
  // info PPN) maupun false (buat tau tarif yang dipakai ngitung `tax`, gak
  // perlu ditebak dari tax/dpp lagi kayak inferredPpnRate lama). Null utk PO
  // lama sebelum field ini ada, atau saat tax mode manual.
  ppn_rate?: number | null;
  // Progress pembayaran khusus payment_term "DP & Pelunasan" (DP_BP)
  dp_paid?: boolean | null;
  bp_paid?: boolean | null;
  // Riwayat penerimaan barang - satu record yang ditimpa/diedit ulang oleh
  // Receiver (lihat submitReceiveRecord di purchaseOrderService.ts), bukan log
  // bertumpuk. Null selama status masih "Pending Payment"/"Pending Receive"
  // sebelum ada checklist yang disubmit sama sekali.
  receive_record?: ReceiveRecord | null;
  // Retur barang (0034_po_returns.sql) - SELALU diturunkan dari tabel
  // po_returns oleh database, tidak pernah ditulis klien.
  return_ledger?: PoReturnLedgerLine[] | null;
  return_summary?: PoReturnSummary | null;
  // Umur PO: stempel sekali pas status pertama kali jadi "Full Received"
  // (lihat getFullReceivedStamp, services/purchaseOrderService.ts) - null
  // kalau belum selesai, atau PO ini Full Received dari sebelum fitur ini
  // ada (data lama, tidak sempat tercatat - lihat formatAge di lib/utils.ts).
  full_received_at?: string | null;
  // Token acak dipakai sebagai URL publik `/goods-receipt/<token>` yang
  // di-encode ke QR di BAST cetak - digenerate sekali (lazy, lihat
  // ensureReceiptToken di services/goodsReceiptService.ts), dipakai ulang
  // tiap reprint (tidak dirotasi).
  receipt_token?: string | null;
  // Snapshot konfirmasi penerimaan barang lewat scan QR publik (atau login)
  // - null selama belum ada yang submit. Sekali terisi, PO ini dianggap
  // "sudah diterima" dan token di atas jadi single-use (lihat
  // fetchGoodsReceiptView, services/goodsReceiptService.ts).
  goods_receipt?: GoodsReceipt | null;
}

// Hasil konfirmasi fisik penerimaan barang - diisi lewat halaman publik
// /goods-receipt/[token] (scan QR di BAST cetak) begitu barang sampai ke
// requester. Per-PO (bukan per-item MR) karena satu item MR bisa dipecah ke
// >1 PO - qty & foto yang dikonfirmasi di sini spesifik utk pengiriman PO
// ini saja.
// Info yang ditempel sistem saat foto barang diambil dari kamera di halaman
// scan QR (/goods-receipt/[token]) - dicetak sebagai watermark di fotonya
// DAN disimpan di sini supaya tetap ada walau fotonya di-crop. Waktu pakai
// jam server (dikoreksi offset di client), bukan jam HP yang bisa diubah user.
export interface PhotoCaptureMeta {
  captured_at: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  address: string | null;
  device: string;
}

export interface GoodsReceiptItem {
  part_number: string;
  // Index baris item MR - membedakan part_number kembar. Kosong utk data lama.
  order_index?: number;
  qty_received: number;
  photos: Attachment[];
  // Kosong utk data lama (sebelum foto wajib dari kamera + timestamp).
  capture_meta?: PhotoCaptureMeta;
}

export interface GoodsReceipt {
  receiver_name: string;
  confirmed_at: string;
  confirmed_via: "login" | "public_code";
  confirmed_by_user_id: string;
  items: GoodsReceiptItem[];
}

export interface ReceiveRecordItem {
  part_number: string;
  part_name: string;
  ordered_qty: number;
  received_qty: number;
}

// Sisa PO yang ditutup admin ("Aksi Admin > Tutup Sisa PO",
// 0019_admin_close_remainder.sql) - qty `closed_qty` per barang tidak akan
// dikirim vendor & tidak dihitung lagi sebagai qty ter-PO (lihat
// buildPoQtyBreakdown). `receive_record` PO-nya ikut disesuaikan (ordered_qty
// = received_qty) - qty pesanan aslinya ada di sini.
export interface PoClosedRemainderItem {
  part_number: string;
  name: string;
  ordered_qty: number;
  received_qty: number;
  closed_qty: number;
  price: number;
}

export interface PoClosedRemainder {
  closed_at: string;
  closed_by: string;
  closed_by_name: string;
  reason: string;
  /** Wajib kalau PO sudah dibayar - refund / penyesuaian tagihan vendor. */
  refund_note: string | null;
  items: PoClosedRemainderItem[];
  closed_value: number;
  /** Sisa di MR: dipesan ulang (balik ke Menunggu PO) atau ikut ditutup. */
  mr_mode: "reorder" | "close";
}

export interface ReceiveRecord {
  items: ReceiveRecordItem[];
  is_full_match: boolean;
  received_by: string;
  received_by_name: string;
  received_at: string;
  // Diisi kalau qty-nya (sebagian) berasal dari konfirmasi requester, bukan
  // checklist GA - lihat lib/requesterReceipt.ts.
  requester_confirmed_by_name?: string;
  requester_confirmed_at?: string;
}

// ==========================================
// RETUR BARANG PO (0034_po_returns.sql, planning-retur-po.md)
// ==========================================

export interface PoReturnLedgerLine {
  line_index: number; // index di purchase_orders.items
  part_number: string | null;
  open_qty: number; // Ro - retur terbuka (masih utang vendor)
  closed_qty: number; // Rc - retur ditutup (vendor tidak akan kirim)
}

export interface PoReturnSummary {
  active_count: number;
  total_count: number;
  pending_loss_count: number;
  loss_charged: number;
  codes: { kode: string; status: string; part_name: string }[];
}

export type PoReturnReason = "salah_barang" | "rusak" | "spek_beda" | "lainnya";
export type PoReturnSource = "checklist" | "susulan" | "laporan_requester";
export type PoReturnStatus =
  | "Menunggu Verifikasi GA"
  | "Menunggu Persetujuan Requester"
  | "Menunggu Persetujuan Kerugian"
  | "Menunggu Keputusan"
  | "Menunggu Pengganti"
  | "Menunggu Refund"
  | "Menunggu Pengembalian Barang"
  | "Selesai"
  | "Dibatalkan";

export interface PoReturnPendingAccept {
  qty: number;
  convert: boolean;
  to_barang_id?: number | null;
  to_part_number?: string | null;
  to_name?: string | null;
  to_uom?: string | null;
  note?: string | null;
  requested_by: string;
  requested_by_name: string;
  requested_at: string;
}

export interface PoReturn {
  id: number;
  kode_retur: string;
  po_id: number;
  mr_id: number | null;
  vendor_id: number | null;
  vendor_name: string | null;
  company_code: string;
  po_line_index: number;
  mr_order_index: number | null;
  part_number: string;
  part_name: string;
  uom: string | null;
  unit_price: number;
  value_factor: number;
  reason: PoReturnReason;
  received_item_desc: string | null;
  note: string | null;
  attachments: Attachment[];
  source: PoReturnSource;
  verified: boolean;
  reported_qty: number | null;
  decision: "tukar" | null;
  qty_rejected: number;
  qty_replaced: number;
  qty_accepted_as_is: number;
  qty_closed: number;
  wrong_in: number;
  wrong_returned: number;
  wrong_kept: number;
  value_closed: number;
  settled_tutup: number;
  settled_potongan: number;
  loss_charged: number;
  pending_accept: PoReturnPendingAccept | null;
  status: PoReturnStatus;
  cancel_reason: string | null;
  version: number;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
}

export interface PoReturnEvent {
  id: number;
  return_id: number;
  type: string;
  qty: number | null;
  amount: number | null;
  payload: Record<string, any>;
  attachments: Attachment[];
  note: string | null;
  actor_id: string | null;
  actor_name: string | null;
  created_at: string;
}

export interface PoReturnSettlement {
  id: number;
  return_id: number;
  kind: "refund" | "potong_tagihan" | "potongan";
  purpose: "tutup" | "apa_adanya";
  amount: number;
  recovered: number;
  paid_at: string | null;
  attachments: Attachment[];
  note: string | null;
  recorded_by_name: string | null;
  created_at: string;
}

export interface PoReturnLossStep {
  type: string; // Mengetahui / Menyetujui / Payment Approval / Admin
  status: "pending" | "approved" | "rejected";
  userid: string | null;
  nama: string;
  email?: string | null;
  role?: string | null;
  department?: string | null;
  processed_at?: string | null;
  rejection_note?: string | null;
  processed_by_admin?: { userid: string; nama: string; processed_at: string } | null;
}

export interface PoReturnLossRequest {
  id: number;
  return_id: number;
  amount: number;
  charged: number;
  charged_remaining: number;
  cost_center_id: number;
  reason: string;
  attachments: Attachment[];
  approvals: PoReturnLossStep[];
  status: "pending" | "approved" | "rejected";
  decided_at: string | null;
  created_by_name: string | null;
  created_at: string;
  cost_centers?: { name: string; code: string | null } | null;
}

export interface MaterialRequestListItem {
  id: string;
  kode_mr: string;
  cost_estimation: string;
  kategori: string;
  status: string;
  department: string;
  tujuan_site: string;
  orders: Order[];
  approvals: Approval[];
  attachments: Attachment[];
  created_at: Date | string;
  due_date?: Date | string | null;
  company_code: string | null;
  users_with_profiles: { nama: string } | null;

  prioritas: "P0" | "P1" | "P2" | "P3" | "P4" | null;
  level: string;
  full_received_at?: string | null;
}

export interface PurchaseOrderListItem {
  id: number;
  kode_po: string;
  status: string;
  total_price: number;
  created_at: string;
  company_code: string | null;
  approvals: Approval[] | null;
  users_with_profiles: { nama: string } | null;
  material_requests: {
    kode_mr: string;
    users_with_profiles: { nama: string } | null;
  } | null;
  vendor_details?: StoredVendorDetails | any;
  payment_term?: string | null;
  dp_paid?: boolean | null;
  bp_paid?: boolean | null;
  dp_bp_shipping_type?: "ship_after_dp" | "ship_after_full_payment" | null;
  items?: POItem[];
  is_asset?: boolean | null;
  // Umur PO - lihat komentar full_received_at di MaterialRequest.
  full_received_at?: string | null;
  // Ringkasan retur barang (diturunkan DB, 0034_po_returns).
  return_summary?: PoReturnSummary | null;
}

export interface Barang {
  id: number;
  created_at: string;
  part_number: string;
  part_name: string | null;
  category: string | null;
  uom: string | null;
  vendor: string | null;
  is_asset: boolean;
  last_purchase_price?: number | null;
  link?: string | null;
}

// Katalog barang KHUSUS Petty Cash - tabel `petty_cash_barang`, terpisah total
// dari `barang` (katalog MR/PO utama, lihat interface Barang di atas). Hanya
// admin/departemen GA yang boleh menambah/ubah/hapus (lihat
// supabase/migrations/0003_petty_cash_master.sql (asal: petty_cash_barang_setup.sql) & isGADepartment).
export interface PettyCashBarang {
  id: number;
  part_number: string | null;
  part_name: string;
  uom: string | null;
  vendor: string | null;
  last_purchase_price: number | null;
  link: string | null;
  description: string | null;
  // COA (= kategori) barang ini PER COMPANY - barang yang sama bisa beda
  // COA di GMI & GIS (mis. "Kebutuhan Dapur" vs "Pantry"). null = barang
  // nonaktif di company tsb: tidak muncul di pencarian Input Pengajuan
  // requester company itu (lihat searchPettyCashBarang,
  // services/pettyCashBarangService.ts). Halaman kelola katalog (Barang
  // Petty Cash) TIDAK difilter oleh ini - GA/Admin selalu lihat semua barang
  // apa pun company mereka. Lihat 0012_petty_cash_barang_coa_per_company.sql.
  coa_gmi: string | null;
  coa_gis: string | null;
  created_at: string;
  created_by: string | null;
  updated_at: string;
  updated_by: string | null;
  // Relasi opsional saat di-join (lihat fetchPettyCashBarang)
  created_by_profile?: { nama: string | null } | null;
  updated_by_profile?: { nama: string | null } | null;
}

export interface GaStock {
  id: number;
  barang_id: number;
  company_code: string;
  quantity: number;
  location: string | null;
  note: string | null;
  created_at?: string | Date;
  updated_at?: string | Date;
  updated_by?: string | null;
  // Hasil join ke master barang
  barang?: {
    part_number: string;
    part_name: string | null;
    uom: string | null;
    category: string | null;
  } | null;
}

export interface Vendor {
  id: number;
  created_at: string;
  kode_vendor: string;
  nama_vendor: string;
  pic_contact_person: string | null;
  alamat: string | null;
  email: string | null;
  tipe_vendor: "HO" | "Branch" | "Site" | null;
}

export interface StoredVendorDetails {
  vendor_id: number;
  kode_vendor: string;
  nama_vendor: string;
  alamat: string;
  contact_person: string;
  email: string;
  // Snapshot dari Vendor.tipe_vendor pas PO dibuat - dipakai buat nentuin
  // alur penerimaan barang (lihat "canReceiveGoods" di purchase-order/[id]/page.tsx):
  // HO/Branch tetap lewat GA, Site langsung ke requester tanpa proses terima GA.
  tipe_vendor?: "HO" | "Branch" | "Site" | null;
}

export interface MaterialRequestForPO {
  id: number;
  kode_mr: string;
  orders: Order[];
  company_code: string;
  users_with_profiles: { nama: string } | null;
  prioritas: "P0" | "P1" | "P2" | "P3" | "P4" | null;
  level: string;
}

export interface PurchaseOrderDetail extends Omit<
  PurchaseOrderPayload,
  "mr_id" | "user_id" | "vendor_details" | "items"
> {
  id: number;
  created_at: string;
  updated_at: string;
  user_id: string; // UUID pembuat PO (di-select via "*", dipakai utk notifikasi)
  mr_id: number | null;
  vendor_details: StoredVendorDetails | null;
  users_with_profiles: {
    nama: string;
    email?: string;
  } | null;
  items: POItem[];
  // Lihat komentar yang sama di PurchaseOrder.
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  refund_note?: string | null;
  closed_remainder?: PoClosedRemainder | null;
  return_ledger?: PoReturnLedgerLine[] | null;
  return_summary?: PoReturnSummary | null;
  material_requests:
    | (MaterialRequest & {
        users_with_profiles: { nama: string } | null;
      })
    | null;
}

export interface PurchaseOrder {
  id: number;
  kode_po: string;
  mr_id: number | null;
  user_id: string;
  status:
    | "Pending Validation"
    | "Pending Approval"
    | "Pending Payment"
    | "Pending Receive"
    | "Partial Receive"
    | "Full Received"
    | "Rejected"
    | "Draft"
    | "Ordered"
    | string;
  vendor_details: {
    name: string;
    address?: string;
    contact_person?: string;
  } | null;
  items: POItem[];
  currency: string;
  discount: number | null;
  tax: number | null;
  postage: number | null;
  total_price: number;
  payment_term: string | null;
  shipping_address: string | null;
  company_code: string;
  notes: string | null;
  attachments: Attachment[] | null;
  approvals: Approval[] | null;
  followup_requests?: FollowupRequest[] | null;
  created_at: string;
  updated_at: string;

  // Progress pembayaran khusus payment_term "DP & Pelunasan" (DP_BP)
  dp_paid?: boolean | null;
  bp_paid?: boolean | null;
  receive_record?: ReceiveRecord | null;
  // Retur barang (0034_po_returns.sql) - SELALU diturunkan dari tabel
  // po_returns oleh database, tidak pernah ditulis klien.
  return_ledger?: PoReturnLedgerLine[] | null;
  return_summary?: PoReturnSummary | null;

  // Jejak "Aksi Admin > Batalkan PO" (0018_admin_document_actions.sql) -
  // refund_note wajib kalau PO sudah dibayar saat dibatalkan.
  cancelled_at?: string | null;
  cancel_reason?: string | null;
  refund_note?: string | null;
  closed_remainder?: PoClosedRemainder | null;

  pph_type?: string | null; // Jenis PPH (misal: "pph21_npwp")
  pph_rate?: number | null; // Persentase (misal: 1.5)
  pph_amount?: number | null; // Nominal Rupiah

  // Lihat komentar di PurchaseOrderPayload - sama persis.
  tax_included?: boolean | null;
  ppn_rate?: number | null;

  users_with_profiles?: {
    nama: string;
    email?: string;
  } | null;

  material_requests?:
    | (MaterialRequest & {
        users_with_profiles: { nama: string } | null;
      })
    | null;
}

export interface CostCenter {
  id: number;
  name: string;
  code: string | null;
  company_code: string;
  initial_budget: number;
  current_budget: number;
  is_active?: boolean;
  created_at?: string | Date;
  updated_at?: string | Date;
}

export interface CostCenterHistory {
  id: number;
  cost_center_id: number;
  mr_id: number | null;
  user_id: string | null;
  change_amount: number;
  previous_budget: number;
  new_budget: number;
  description: string;
  created_at: string | Date;

  material_requests?: {
    id: number;
    kode_mr: string;
    department: string | null;
    status: string | null;
  } | null;
  profiles?: {
    nama: string | null;
    department: string | null;
  } | null;
}

export interface ItemRequest {
  id: number;
  created_at: string;
  requester_id: string;
  proposed_name: string;
  proposed_category: string;
  proposed_uom: string;
  description: string | null;
  status: "pending" | "approved" | "rejected";
  admin_notes: string | null;
  processed_by: string | null;
  users_with_profiles?: {
    nama: string;
    email: string;
    department: string;
  } | null;
}

export type NotificationType =
  | "mention"
  | "reply"
  | "approval_mr"
  | "approval_po"
  | "info"
  | "mr_submitted"
  | "mr_validated"
  | "mr_approved_step"
  | "mr_fully_approved"
  | "mr_rejected"
  | "mr_held"
  | "mr_cancelled"
  | "mr_reopened"
  | "mr_remainder_closed"
  | "po_submitted"
  | "po_validated"
  | "po_approved_step"
  | "po_fully_approved"
  | "po_rejected"
  | "po_cancelled"
  | "po_reopened"
  | "po_remainder_closed"
  | "po_payment_reverted"
  | "po_receipt_reverted"
  | "po_creator_changed"
  | "po_return_created"
  | "po_return_reported"
  | "po_return_decision"
  | "po_return_accept_requested"
  | "po_return_accept_decided"
  | "po_return_replacement_received"
  | "po_return_qty_closed"
  | "po_return_settlement"
  | "po_return_loss_requested"
  | "po_return_loss_ready_admin"
  | "po_return_loss_decided"
  | "po_return_done"
  | "pc_submitted"
  | "pc_routed"
  | "pc_approved_step"
  | "pc_fully_approved"
  | "pc_rejected"
  | "pc_payment_requested"
  | "pc_paid"
  | "pc_return_submitted"
  | "pc_return_confirmed"
  | "pc_return_rejected"
  | "pc_cancel_requested"
  | "pc_cancel_approved"
  | "pc_cancel_rejected"
  | "mr_followup_requested"
  | "po_followup_requested"
  | "support_message";
export interface Notification {
  id: string;
  created_at: string;
  user_id: string;
  actor_id?: string;
  actor_name?: string;
  actor_avatar?: string;
  type: NotificationType;
  title: string;
  message: string;
  resource_id?: string;
  resource_type?: "material_request" | "purchase_order" | "petty_cash" | null;
  link: string;
  is_read: boolean;
}

export type MrItemStatus =
  | "Pending"
  // Sedang diproses - baik masih sebagian ke-cover PO, sudah PENUH ke-cover
  // PO (tinggal nunggu vendor kirim - cek `level` "Open 3A" ke atas untuk
  // bedain dari yang masih sebagian), maupun hasil checklist Receiver yang
  // qty-nya belum sesuai. "PO Created" (status terpisah dulu) sudah tidak
  // dipakai lagi, dilebur ke sini.
  | "Processing"
  // Payment Validator baru approve PO ini - barang mulai dikirim vendor,
  // TAPI belum ada yang nerima secara fisik (belum "Diterima GA"/langsung
  // "On Delivery" utk vendor Site). Lihat MR_ITEM_STATUSES.SHIPPED_BY_VENDOR,
  // type/enum.ts.
  | "Dikirim Vendor"
  | "Diterima GA" // Barang sudah diterima GA dari vendor, belum dikirim ke requester
  | "On Delivery" // GA sudah kirim ke requester, tinggal nunggu requester terima & upload BAST
  // Legacy - dipakai sebelum ada pemisahan "Diterima GA"/"On Delivery" (GA
  // terima & "siap di-BAST" dianggap 1 momen). Data lama yang masih di status
  // ini TETAP bisa di-upload BAST-nya (lihat pengecekan status di halaman MR/
  // MR Management) - status baru tidak akan set nilai ini lagi.
  | "Pending BAST"
  | "Completed" // Requester sudah upload BAST utk item ini
  | "Cancelled" // Dibatalkan oleh Purchasing
  | "Replaced" // Diganti dengan barang lain
  // Sebagian/semua qty barang yang datang ditolak (salah/rusak/spek beda) dan
  // sedang diretur ke vendor - lihat lib/poReturn.ts resolveRowReceiveStatus.
  | "Retur Vendor";

// ==========================================
// KEBUTUHAN MODUL PETTY CASH (STANDALONE)
// ==========================================

// Rekening bank tersimpan milik user (privat, lihat
// supabase/migrations/0003_petty_cash_master.sql (asal: petty_cash_reimbursement_bank_account_setup.sql)) - dikelola dari
// halaman Profile, dipilih (atau quick-add) saat membuat pengajuan Petty
// Cash tipe "Reimbursement".
export interface BankAccount {
  id: number;
  user_id: string;
  bank_name: string;
  account_number: string;
  account_holder_name: string;
  created_at: string | Date;
  updated_at: string | Date;
}

// ==========================================
// INPUT PENGAJUAN PETTY CASH (item-based) - tabel `petty_cash_pengajuan`.
// Bagian dari rangkaian Pengajuan -> Approval Pengajuan -> Pengajuan Voucher
// -> Approval Voucher -> Claim Voucher -> Deklarasi -> Approval Deklarasi.
// ==========================================

// Tahap approval yang bisa dipilih untuk sebuah Template Approval Petty Cash
// (lihat PcApprovalTemplate, services/pcApprovalTemplateService.ts) - satu
// template cuma berlaku untuk SATU tahap di rangkaian di atas. Baru
// "Approval Pengajuan" yang sudah dipakai (Input Pengajuan) - "Approval
// Voucher"/"Approval Deklarasi" disiapkan tipenya duluan supaya templatenya
// bisa dibuat sebelum alur Voucher/Deklarasi-nya sendiri jadi.
export type PcApprovalType =
  | "Approval Pengajuan"
  | "Approval Voucher"
  | "Approval Deklarasi";

// Level/peran tiap approver di jalur approval Petty Cash - dipilih per baris
// di Template Approval (PcApprovalTemplateForm.tsx), ikut ter-copy ke
// `approvals` dokumen, dan jadi label kolom tanda tangan di hasil cetak.
// Urutan level di jalur WAJIB tidak mundur (Dicek -> Disetujui ->
// Dijalankan). "Pengaju Budget" (requester) & "Pengguna Budget" (lihat
// PettyCashPengajuan.pengguna_budget_*) BUKAN level approver - keduanya
// tidak approve: requester tercantum di kolom tanda tangan, Pengguna Budget
// cuma informasi di blok info.
export type PcApprovalLevel = "Dicek Oleh" | "Disetujui Oleh" | "Dijalankan Oleh";

// Metode pencairan dana Petty Cash (supabase/migrations/0015_petty_cash_revisi.sql)
// - dipilih requester saat Buat Voucher, bisa diganti approver Voucher/GA/
// Finance, dan dicatat final oleh Finance saat membayar tarikan. Transfer =
// ke rekening requester (wajib bank/nomor/atas nama, snapshot dari
// user_bank_accounts); Overbook = pemindahbukuan antar rekening internal.
// Bukti pembayaran wajib utk semua metode.
export type PcPaymentMethod = "Transfer" | "Cash" | "Overbook";

export interface PcPaymentInfo {
  // null = dokumen lama dari sebelum fitur ini (Finance memilih saat bayar).
  payment_method: PcPaymentMethod | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_account_holder_name: string | null;
}

export interface PettyCashPengajuanItem {
  // null = barang manual (tidak ada di katalog petty_cash_barang), lihat
  // PettyCashItemSearchCombobox.tsx.
  barang_id: number | null;
  part_name: string;
  category: string | null;
  uom: string | null;
  qty: number;
  unit_price: number;
  subtotal: number;
  note: string | null;
  // COA (company) baris ini dibebankan ke - WAJIB diisi tepat SATU nilai
  // saat submit meski barang katalognya berlaku utk GMI & GIS sekaligus
  // (lihat PcItemsEditor, components/petty-cash/). null cuma utk baris
  // lama dari sebelum field ini ada (data legacy, pre-fitur COA).
  coa: "GMI" | "GIS" | null;
}

// "Template Pengajuan" Petty Cash - daftar barang siap pakai PER-USER (lihat
// supabase/migrations/0004_petty_cash.sql (asal: petty_cash_pengajuan_template_setup.sql)) untuk kebutuhan yang
// bisa diprediksi & relatif konstan, dipakai lewat ?template=<id> di
// InputPengajuanClient.tsx. `coa` tiap item di sini SELALU null/diabaikan -
// diresolusi ulang ke COA yang berlaku SAAT template diterapkan (bukan
// dibekukan dari saat dibuat).
// "Template MR" - katalog bersama barang MR rutin yang disediakan GA
// (tabel `mr_templates`, lihat supabase/migrations/0005_fitur_lanjutan.sql (asal: mr_template_setup.sql)).
export interface MrTemplate {
  id: number;
  nama_template: string;
  deskripsi: string | null;
  kategori: string | null;
  remarks: string | null;
  orders: Order[];
  created_by: string | null;
  updated_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface PettyCashPengajuanTemplate {
  id: number;
  user_id: string;
  nama_template: string;
  items: PettyCashPengajuanItem[];
  created_at: string | Date;
  updated_at: string | Date;
}

// Satu entri riwayat revisi - ditulis SEBELUM approver menerapkan
// "Edit & Setujui" (lihat buildEditAndApproveUpdate, lib/pcApprovalFlow.ts):
// snapshot ini adalah nilai field-field yang BISA diedit approver PERSIS
// sebelum diedit, jadi revisions[0] selalu representasi versi asli dokumen
// kalau belum pernah direvisi sama sekali. `needed_date`/`week_of_month`
// cuma relevan utk Pengajuan & Voucher (Deklarasi tidak punya needed_date).
// Jatah satu budget di dokumen yang ditanggung >1 budget (kolom
// budget_allocations, 0036_petty_cash_multi_budget.sql). `name` = snapshot.
export interface PcBudgetAllocation {
  budget_id: number;
  name: string;
  amount: number;
}

export interface PcDocumentRevision {
  revised_by: string;
  revised_by_name: string;
  revised_at: string;
  snapshot: {
    needed_date?: string | Date;
    week_of_month?: number | null;
    notes: string | null;
    items: PettyCashPengajuanItem[];
    attachments: Attachment[];
    // Cuma ada di revisi Voucher dari sesudah fitur metode pencairan.
    payment?: PcPaymentInfo;
    // Nama budget (+ nominal kalau >1) sebelum diedit - revisi sejak 0036.
    budget?: string | null;
  };
}

// Approver di jalur persetujuan pengajuan - diisi otomatis dari Template
// Approval Petty Cash yang auto-terapkan sesuai departemen (lihat
// resolvePcAutoTemplate di services/pcApprovalTemplateService.ts). Sengaja
// didefinisikan ulang di sini (bukan import PcApprover dari service) supaya
// layer type/ tidak balik bergantung ke services/.
// Satu kandidat di step approval grup Petty Cash (lihat `alternatives` di
// PettyCashPengajuanApprover). "department" = siapa pun ber-role approver/
// admin (aktif) di departemen itu - `company_code` diisi saat dokumen dibuat
// (stampPcApprovalPath, lib/pcApprovalFlow.ts) dari company dokumen, jadi di
// template selalu kosong.
export type PcApprovalCandidate =
  | {
      kind: "user";
      userid: string;
      nama: string;
      department: string;
      role: string;
    }
  | {
      kind: "department";
      department: string;
      company_code?: string | null;
    };

export interface PettyCashPengajuanApprover {
  // Step grup yang belum diproses: "" (belum ada orangnya). Begitu salah
  // satu kandidat approve/reject, diisi dengan identitas pemrosesnya
  // (userid/nama/department/role).
  userid: string;
  nama: string;
  department: string;
  role: string;
  // Kosong utk dokumen/template lama dari sebelum fitur level ada - pakai
  // getPcApprovalLevel (lib/pcApprovalFlow.ts), jangan baca langsung.
  level?: PcApprovalLevel | null;
  status: "pending" | "approved" | "rejected";
  processed_at?: string | null;
  // Lihat Approval.processed_by_admin.
  processed_by_admin?: ApprovalAdminActor | null;
  // Step "grup" (ATAU): cukup SATU kandidat yang approve. Kosong/tidak ada =
  // step biasa satu orang (`userid`). Dicek di DB oleh
  // pc_step_is_for_user (0030_petty_cash_approval_group_budget_multi.sql).
  alternatives?: PcApprovalCandidate[] | null;
}

export interface PettyCashPengajuan {
  id: number;
  kode_pengajuan: string;
  user_id: string;
  company_code: string;
  department: string;
  needed_date: string | Date;
  // Minggu ke berapa di bulan berjalan dana ini dibutuhkan (1-based, lihat
  // lib/weekOfMonth.ts) - cuma bisa minggu ini atau minggu depan dlm bulan
  // yg sama, tidak boleh minggu yg sudah lewat (divalidasi di form Input
  // Pengajuan). Null utk baris lama dari sebelum field ini ada.
  week_of_month: number | null;
  // Snapshot `profiles.lokasi` requester PAS submit (sama seperti
  // department/company yang juga di-snapshot, bukan di-join live) - supaya
  // histori dokumen tidak berubah kalau requester pindah site belakangan.
  // Null utk baris lama dari sebelum field ini ada.
  site: string | null;
  // Budget Petty Cash yang menanggung pengajuan ini - AUTO-terisi sesuai
  // departemen requester saat submit (lihat resolveAutoBudget,
  // services/pettyCashBudgetService.ts, mirip resolvePcAutoTemplate), tapi
  // approver BOLEH ganti ke budget lain lewat "Edit & Setujui" (lihat
  // PcEditAndApproveDialog.tsx). Null kalau departemen belum punya budget
  // aktif - dibiarkan null, TIDAK memblokir submit Pengajuan (baru
  // memblokir pas pembuatan sub-voucher, lihat komentar
  // PettyCashSubVoucher di bawah).
  budget_id: number | null;
  // Pembagian ke >1 budget, null = cuma budget_id - lihat lib/pcBudget.ts.
  budget_allocations?: PcBudgetAllocation[] | null;
  // Nama budget saat budget-nya dihapus admin (0035) - tampilkan lewat getPcBudgetName (lib/pcBudget.ts).
  budget_name_snapshot?: string | null;
  // "Pengguna Budget" - orang yang memakai dana ini, defaultnya requester
  // sendiri tapi bisa diganti requester saat Input Pengajuan. TIDAK ikut
  // approval, cuma informasi (di detail & blok info hasil cetak, tanpa tanda tangan).
  // Nama/departemen di-snapshot saat submit (sama seperti approvals).
  // Null utk baris lama dari sebelum field ini ada = anggap requester.
  pengguna_budget_id: string | null;
  pengguna_budget_nama: string | null;
  pengguna_budget_department: string | null;
  // Eskalasi - Pengajuan GA/admin yang dibuat walau masih ada tarikan belum
  // dideklarasikan, atau ditandai manual (lihat checkPengajuanEligibility,
  // services/pettyCashPengajuanService.ts). Penanda di layar & Excel saja,
  // TIDAK ikut dicetak.
  is_eskalasi: boolean;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  total_amount: number;
  attachments: Attachment[];
  // Lihat PC_PENGAJUAN_STATUS_OPTIONS, type/enum.ts.
  status: string;
  approvals: PettyCashPengajuanApprover[];
  discussions: any[];
  // Riwayat versi sebelum tiap "Edit & Setujui" approver (lihat
  // PcDocumentRevision di atas) - kosong kalau belum pernah direvisi.
  revisions: PcDocumentRevision[];
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain)
  users_with_profiles?: { nama: string; email?: string } | null;
  petty_cash_budget?: { name: string; current_budget: number } | null;
  // Riwayat permintaan pembatalan (lihat PettyCashPembatalan di bawah) -
  // paling banyak 1 yang "Menunggu Persetujuan", pilih lewat
  // getPendingPembatalan (lib/pcChain.ts).
  petty_cash_pembatalan?: PettyCashPembatalan[] | null;
  // Voucher yang sudah dibuat dari Pengajuan ini (kalau ada) - dipakai utk
  // filter "belum punya Voucher aktif" (lihat fetchApprovedPengajuanForVoucher,
  // services/pettyCashVoucherService.ts). Satu Pengajuan paling banyak punya
  // SATU Voucher aktif; yang ditolak boleh diajukan ulang dan tetap ikut di
  // sini sbg riwayat (supabase/migrations/0010_petty_cash_voucher_ulang.sql) -
  // pilih lewat getActiveDoc/pickCurrentDoc, lib/pcChain.ts.
  // total_amount/petty_cash_budget/petty_cash_sub_voucher cuma ke-isi dari
  // fetchPengajuanById - dipakai ringkasan saldo & riwayat penarikan di
  // cetak Input Pengajuan.
  petty_cash_voucher?:
    | {
        id: number;
        kode_voucher?: string;
        needed_date?: string | Date;
        status?: string;
        created_at?: string | Date;
        total_amount?: number;
        budget_id?: number | null;
        petty_cash_budget?: { name: string; current_budget: number } | null;
        budget_name_snapshot?: string | null;
        budget_allocations?: PcBudgetAllocation[] | null;
        petty_cash_sub_voucher?:
          | Pick<
              PettyCashSubVoucher,
              "id" | "kode_sub_voucher" | "amount" | "status" | "created_at"
            >[]
          | null;
      }[]
    | null;
}

// Info Pengguna Budget milik Pengajuan asal - di-join oleh Voucher/Sub-
// Voucher/Deklarasi (lewat petty_cash_pengajuan) utk kolom tanda tangan
// cetak. Lihat komentar pengguna_budget_* di PettyCashPengajuan.
export type PcPengajuanRef = {
  kode_pengajuan: string;
  pengguna_budget_nama?: string | null;
  pengguna_budget_department?: string | null;
  is_eskalasi?: boolean | null;
  // Cuma ke-join di beberapa query (fetchMyVouchers, fetchVoucherById) utk
  // menahan Tarik Dana selama pembatalan masih menunggu Finance.
  petty_cash_pembatalan?: { id: number; status: string }[] | null;
};

// ==========================================
// PENGAJUAN VOUCHER PETTY CASH - tabel `petty_cash_voucher`. Satu Voucher =
// SNAPSHOT persis dari satu PettyCashPengajuan yang sudah berstatus
// "Approved" (item/qty/harga/catatan/lampiran di-copy apa adanya, tidak bisa
// diubah requester) - lihat createVoucherFromPengajuan,
// services/pettyCashVoucherService.ts. Jalur approval-nya sendiri terpisah
// dari jalur approval Pengajuan-nya (auto-terapkan dari Template Approval
// dengan approval_type "Approval Voucher").
// ==========================================

// Metode pencairan (PcPaymentInfo) = RENCANA dari requester saat Buat
// Voucher, boleh diganti approver/GA/Finance selama Voucher masih In
// Approval/Approved. Yang benar-benar dipakai tiap tarikan dicatat di
// PettyCashSubVoucher saat Finance membayar.
export interface PettyCashVoucher extends PcPaymentInfo {
  id: number;
  kode_voucher: string;
  pengajuan_id: number;
  user_id: string;
  company_code: string;
  department: string;
  needed_date: string | Date;
  // Disalin dari Pengajuan asalnya saat Voucher dibuat (lihat
  // createVoucherFromPengajuan) - informasional, cuma bisa berubah lewat
  // "Edit & Setujui" approver Voucher. Lihat komentar sama di
  // PettyCashPengajuan.
  week_of_month: number | null;
  site: string | null;
  // Disalin dari budget_id Pengajuan asalnya saat Voucher dibuat (lihat
  // createVoucherFromPengajuan) - sama pola dengan company_code/department.
  budget_id: number | null;
  // Lihat budget_allocations & budget_name_snapshot di PettyCashPengajuan.
  budget_allocations?: PcBudgetAllocation[] | null;
  budget_name_snapshot?: string | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  total_amount: number;
  attachments: Attachment[];
  status: string;
  approvals: PettyCashPengajuanApprover[];
  discussions: any[];
  revisions: PcDocumentRevision[];
  // Sisa yang ditutup pemilik/admin dan tidak akan ditarik - lihat
  // supabase/migrations/0022_petty_cash_tutup_sisa_voucher.sql.
  closed_remainder: {
    amount: number;
    reason: string;
    closed_by: string;
    closed_by_name: string;
    closed_at: string;
  } | null;
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain)
  users_with_profiles?: { nama: string; email?: string } | null;
  petty_cash_budget?: { name: string; current_budget: number } | null;
  petty_cash_pengajuan?: PcPengajuanRef | null;
  // Sub-voucher (tarikan dana parsial) yang sudah dibuat dari Voucher ini -
  // lihat komentar PettyCashSubVoucher di bawah. Dipakai menghitung sisa
  // yang belum ditarik (total_amount - SUM(amount)) & menampilkan progress
  // "50/500rb" di halaman detail Voucher.
  petty_cash_sub_voucher?: PettyCashSubVoucher[] | null;
}

// ==========================================
// SUB-VOUCHER PETTY CASH - tabel `petty_cash_sub_voucher`. Voucher yang
// sudah full-approved BISA DITARIK BERTAHAP (bukan sekali klaim penuh
// seperti alur lama) - tiap "tarikan" dicatat sebagai satu baris sub-
// voucher di sini, cukup nominal (BUKAN dokumen approval terpisah - tidak
// ada approval_path/approvals sendiri, karena persetujuannya sudah ada di
// level Voucher induk). SELALU dibuat lewat RPC
// `create_petty_cash_sub_voucher` (services/pettyCashSubVoucherService.ts),
// TIDAK PERNAH lewat insert langsung - RPC itu yang atomically: (1)
// validasi sisa Voucher (total_amount - SUM sub-voucher yang sudah ada)
// cukup, (2) memesan nominalnya di budget Voucher (saldo baru dipotong saat
// Finance membayar, 0040_petty_cash_potong_saat_dibayar.sql)
// ybs (via budget_id yang disalin dari Pengajuan asalnya), gagal kalau sisa
// budget tidak cukup atau budget 0. Satu Voucher boleh punya banyak sub-
// voucher, asal totalnya tidak melebihi total_amount Voucher.
//
// Tiap sub-voucher WAJIB dideklarasikan pemakaiannya sendiri-sendiri (lihat
// PettyCashDeklarasi.sub_voucher_id di bawah) - beda dari alur lama yang
// satu Deklarasi utk satu Voucher penuh.
// ==========================================

// Satu baris item yang DITARIK di sebuah Sub-Voucher tertentu - subset dari
// `petty_cash_voucher.items`, qty boleh sebagian (sisanya bisa ditarik lagi
// di Sub-Voucher lain). `item_index` = posisi array item ini di
// `petty_cash_voucher.items` ASALNYA - dipakai hitung sisa qty yang belum
// ditarik (lihat dialog "Tarik Dana", PengajuanVoucherClient.tsx) & AMAN
// dijadikan referensi permanen karena Voucher tidak bisa lagi diedit item-nya
// begitu status "Approved" (lihat komentar PettyCashSubVoucher di bawah).
export interface PettyCashSubVoucherItem extends PettyCashPengajuanItem {
  item_index: number;
}

// PcPaymentInfo di sini = metode FINAL yang dipakai Finance saat membayar -
// null selama "Menunggu Pembayaran" (yang berlaku = rencana di Voucher
// induk, lihat resolveSubVoucherPayment, lib/pcPayment.ts).
export interface PettyCashSubVoucher extends PcPaymentInfo {
  id: number;
  kode_sub_voucher: string;
  voucher_id: number;
  user_id: string;
  amount: number;
  // Rincian barang yang DITARIK di tarikan ini (lihat PettyCashSubVoucherItem
  // di atas) - beda dari `petty_cash_voucher.items` yang seluruh item
  // Voucher induknya. Dipakai bikin Deklarasi (openDeclareForm,
  // DeklarasiClient.tsx) & halaman detail/cetak Sub-Voucher.
  items: PettyCashSubVoucherItem[];
  notes: string | null;
  // 'Menunggu Pembayaran' (baru ditarik, dana belum di-transfer Finance) ->
  // 'Selesai' (sudah dibayar) - atau 'Dibatalkan' kalau Pengajuan-nya
  // dibatalkan sebelum dibayar (pesanan budget dilepas). Lihat
  // PC_SUB_VOUCHER_STATUS_OPTIONS, type/enum.ts. Deklarasi cuma boleh dibuat
  // dari Sub-Voucher berstatus 'Selesai' (fetchSubVouchersForDeklarasi,
  // services/pettyCashSubVoucherService.ts).
  status: string;
  // Bukti transfer/pembayaran dari Finance (mark_petty_cash_sub_voucher_paid,
  // RPC) - wajib utk semua metode (data Cash lama bisa kosong). Kosong selama
  // masih 'Menunggu Pembayaran'.
  payment_proof: Attachment[];
  paid_at: string | Date | null;
  paid_by: string | null;
  discussions: any[];
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain) - field non-kode/total di
  // sini (company_code dkk.) cuma ke-isi kalau di-join eksplisit lewat
  // fetchSubVouchersForDeklarasi (services/pettyCashSubVoucherService.ts),
  // dipakai bikin Deklarasi (yang butuh company_code/department/dkk milik
  // Voucher induk, bukan milik sub-voucher-nya sendiri).
  petty_cash_voucher?: ({
    kode_voucher: string;
    total_amount: number;
    pengajuan_id?: number;
    items?: PettyCashPengajuanItem[];
    company_code?: string;
    department?: string;
    week_of_month?: number | null;
    site?: string | null;
    // Jalur approval Voucher induk - ikut dicantumkan di kolom tanda
    // tangan cetak Sub-Voucher (Sub-Voucher tidak punya approval sendiri).
    approvals?: PettyCashPengajuanApprover[] | null;
    petty_cash_pengajuan?: PcPengajuanRef | null;
    petty_cash_budget?: { name: string; current_budget: number } | null;
    budget_name_snapshot?: string | null;
    budget_allocations?: PcBudgetAllocation[] | null;
  } & Partial<PcPaymentInfo>) | null;
  users_with_profiles?: { nama: string; email?: string } | null;
  paid_by_profile?: { nama: string } | null;
  // Dipakai filter "belum dideklarasikan" (lihat
  // fetchSubVouchersForDeklarasi, services/pettyCashSubVoucherService.ts) -
  // sama pola dengan petty_cash_voucher?/petty_cash_deklarasi? di tabel
  // lain. fetchVoucherById (services/pettyCashVoucherService.ts) join lebih
  // lengkap (kode_deklarasi/status) utk tabel "Riwayat Sub-Voucher" di
  // halaman detail Voucher. Bisa lebih dari 1 baris (Deklarasi yang ditolak
  // + pengajuan ulangnya) - pilih yang berlaku lewat pickCurrentDoc
  // (lib/pcChain.ts), jangan `[0]`.
  petty_cash_deklarasi?:
    | {
        id: number;
        kode_deklarasi?: string;
        status?: string;
        total_amount?: number;
        created_at?: string | Date;
      }[]
    | null;
  petty_cash_pengembalian?:
    | Pick<PettyCashPengembalian, "id" | "kode_pengembalian" | "amount" | "status">[]
    | null;
}

// ==========================================
// PENGEMBALIAN DANA LEBIH - tabel `petty_cash_pengembalian`
// (supabase/migrations/0009_petty_cash_pengembalian.sql). Kalau Deklarasi
// yang disetujui lebih kecil dari nominal tarikan, requester mengembalikan
// sisanya (wajib bukti setor) lewat RPC create_petty_cash_pengembalian.
// Budget baru bertambah setelah Finance approver mengkonfirmasi
// (confirm_petty_cash_pengembalian). Tidak ikut syarat Voucher "Selesai".
// ==========================================
// Budget asal sebuah tarikan & dana yang masih bisa kembali ke sana (RPC
// pc_sub_voucher_budget_sources, 0036_petty_cash_multi_budget.sql).
export interface PcBudgetSource {
  sub_voucher_id: number;
  budget_id: number;
  name: string;
  company_code: string | null;
  net: number;
}

export interface PettyCashPengembalian {
  // Diisi fetchPengembalianQueue. >1 = yang konfirmasi memilih tujuannya.
  budget_sources?: PcBudgetSource[];
  id: number;
  kode_pengembalian: string;
  sub_voucher_id: number;
  voucher_id: number;
  user_id: string;
  amount: number;
  notes: string | null;
  // Bukti setor/transfer balik dari requester.
  attachments: Attachment[];
  // Lihat PC_PENGEMBALIAN_STATUS_OPTIONS, type/enum.ts.
  status: string;
  reject_reason: string | null;
  processed_at: string | Date | null;
  processed_by: string | null;
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain).
  petty_cash_sub_voucher?: { kode_sub_voucher: string; amount: number } | null;
  petty_cash_voucher?: {
    kode_voucher: string;
    company_code?: string;
    department?: string;
  } | null;
  users_with_profiles?: { nama: string; email?: string } | null;
  processed_by_profile?: { nama: string } | null;
}

// ==========================================
// PEMBATALAN PENGAJUAN - tabel `petty_cash_pembatalan`
// (supabase/migrations/0015_petty_cash_revisi.sql). Requester mengajukan
// pembatalan (request_petty_cash_pembatalan), Finance approver menyetujui
// (approve_petty_cash_pembatalan - Pengajuan, Voucher aktif & tarikan yang
// belum dibayar jadi "Dibatalkan", pesanan budget dilepas) atau menolak.
// Cuma boleh selama BELUM ADA tarikan yang dibayar Finance.
// ==========================================
export interface PettyCashPembatalan {
  id: number;
  pengajuan_id: number;
  user_id: string;
  company_code: string;
  reason: string;
  // Lihat PC_PEMBATALAN_STATUS_OPTIONS, type/enum.ts.
  status: string;
  // Alasan penolakan / catatan persetujuan dari Finance.
  finance_note: string | null;
  // Diisi saat disetujui - apa saja yang ikut dibatalkan & total refund.
  detail: {
    pengajuan_status_lama?: string;
    vouchers?: { id: number; kode: string; status_lama: string }[];
    sub_vouchers?: { id: number; kode: string; amount: number }[];
    total_refunded?: number;
  } | null;
  processed_at: string | Date | null;
  processed_by: string | null;
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain).
  petty_cash_pengajuan?:
    | (Pick<
        PettyCashPengajuan,
        | "id"
        | "kode_pengajuan"
        | "department"
        | "site"
        | "total_amount"
        | "status"
        | "is_eskalasi"
      > & {
        // Preview dampak pembatalan di antrian Finance (Voucher & tarikan
        // yang ikut dibatalkan/di-refund).
        petty_cash_voucher?:
          | {
              id: number;
              kode_voucher: string;
              status: string;
              petty_cash_sub_voucher?:
                | Pick<
                    PettyCashSubVoucher,
                    "id" | "kode_sub_voucher" | "amount" | "status"
                  >[]
                | null;
            }[]
          | null;
      })
    | null;
  users_with_profiles?: { nama: string; email?: string } | null;
  processed_by_profile?: { nama: string } | null;
}

// ==========================================
// BUDGET PETTY CASH - tabel `petty_cash_budget`, per DEPARTEMEN + SITE
// (bukan per company/COA) - satu kombinasi departemen+site maksimal satu
// budget AKTIF sekaligus (partial unique index, mirip aturan "satu
// departemen satu template auto" di pc_approval_template_auto_rules, cuma
// kuncinya dua kolom di sini). Auto-terisi ke Pengajuan baru sesuai
// departemen & site requester (resolveAutoBudget), approver Pengajuan boleh
// ganti.
// Dikelola GA/Admin di halaman /petty-cash/budgeting - pola CRUD & riwayat
// top-up-nya SENGAJA dibuat identik dengan CostCenter/CostCenterHistory
// (services/costCenterService.ts) supaya konsisten, meski tabelnya
// terpisah (petty cash butuh auto-resolve by department & auto-potong saat
// sub-voucher dibuat, yang tidak dipunyai cost center MR/PO).
// ==========================================

export interface PettyCashBudget {
  id: number;
  name: string;
  // Cakupan budget (0030_petty_cash_approval_group_budget_multi.sql): boleh
  // lebih dari satu departemen & site dalam satu company - requester cocok
  // kalau departemennya ada di `departments` DAN site-nya ada di `sites`
  // (`sites` kosong = requester tanpa site). `department`/`site` di bawah
  // cuma teks gabungan yang diisi trigger DB (utk search/sort/tampilan).
  departments: string[];
  sites: string[];
  department: string;
  // Sama makna dengan `site` di PettyCashPengajuan dkk. (snapshot
  // profiles.lokasi) - auto-resolve (resolveAutoBudget) mencocokkan
  // department & site & company SEKALIGUS, bukan departemen saja.
  site: string | null;
  // Sama makna dengan `company_code` di PettyCashPengajuan dkk. (snapshot
  // profiles.company requester - "GMI"/"GIS"/"LOURDES") - dua requester
  // beda company yang kebetulan sama department+site-nya TIDAK berbagi
  // budget yang sama.
  company_code: string | null;
  // Tahun budget (0037_petty_cash_budget_tahunan.sql).
  year: number;
  // Budget TAHUNAN. Bulanan & mingguan dihitung dari sini, tidak disimpan -
  // lihat lib/pcBudgetPeriod.ts.
  initial_budget: number;
  // Saldo - berkurang saat Finance MEMBAYAR tarikan (0040).
  current_budget: number;
  // Sudah ditarik tapi belum dibayar. Yang masih bisa dipakai = lihat
  // getAvailableBudget, lib/pcBudget.ts.
  reserved_budget: number;
  is_active: boolean;
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;
}

export interface PettyCashBudgetHistory {
  id: number;
  budget_id: number;
  // "refund" = admin menghapus Sub-Voucher/Voucher/Pengajuan (cascading
  // delete, lihat admin_delete_petty_cash_document,
  // supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql)) - dana yang sudah
  // ditarik dikembalikan ke current_budget, simetris kebalikan dari
  // "deduction". "adjustment" juga dipakai selisih nominal dari
  // admin_force_update_sub_voucher (edit paksa qty/harga admin), bukan cuma
  // top-up manual GA/Admin di halaman Budgeting. "pengembalian" = Finance
  // mengkonfirmasi Pengembalian Dana Lebih (confirm_petty_cash_pengembalian,
  // supabase/migrations/0009_petty_cash_pengembalian.sql) - ref_id tetap id
  // Sub-Voucher-nya, sama seperti "deduction"/"refund".
  ref_type:
    | "initial"
    | "topup"
    | "adjustment"
    | "deduction"
    | "deactivate"
    | "refund"
    | "pengembalian";
  ref_id: number | null;
  user_id: string | null;
  change_amount: number;
  previous_budget: number;
  new_budget: number;
  description: string;
  created_at: string | Date;
  profiles?: { nama: string | null; department: string | null } | null;
}

// ==========================================
// DEKLARASI PETTY CASH - tabel `petty_cash_deklarasi`. Tahap SETELAH sebuah
// Sub-Voucher ditarik (lihat PettyCashSubVoucher di atas) - requester
// melaporkan pemakaian RIIL dana yang sudah dicairkan lewat sub-voucher itu
// - lihat createDeklarasiFromSubVoucher,
// services/pettyCashDeklarasiService.ts. Satu Sub-Voucher paling banyak
// punya SATU Deklarasi aktif (status selain "Rejected") - yang ditolak boleh
// diajukan ulang, baris lamanya tetap jadi riwayat (unique index parsial,
// lihat supabase/migrations/0009_petty_cash_pengembalian.sql & helper
// pickCurrentDoc, lib/pcChain.ts).
//
// BEDA dari Voucher (snapshot APA ADANYA dari Pengajuan): item Deklarasi
// disalin dari Voucher asalnya TAPI qty/unit_price/note per baris BOLEH
// disesuaikan requester ke pemakaian riil (struk asli kadang beda dari
// rencana) - part_name/uom/category/barang_id tetap ikut baris asalnya
// (tidak bisa tambah/hapus baris baru di Deklarasi).
//
// Jalur approval Deklarasi TERPISAH dari jalur approval Voucher-nya -
// diambil dari Template Approval ber-approval_type "Approval Deklarasi"
// (lihat resolvePcAutoTemplate, services/pcApprovalTemplateService.ts).
// ==========================================

export interface PettyCashDeklarasi {
  id: number;
  kode_deklarasi: string;
  // Disalin (denormalisasi) dari sub_voucher.voucher_id saat dibuat - murni
  // supaya tampilan "Dari Voucher X" tidak perlu join tambahan. Kunci
  // relasi yang SEBENARNYA (unique) adalah sub_voucher_id di bawah.
  voucher_id: number;
  sub_voucher_id: number;
  user_id: string;
  company_code: string;
  department: string;
  // Disalin dari Voucher asalnya (yang disalin dari Pengajuan) - lihat
  // komentar sama di PettyCashVoucher. Deklarasi tidak punya needed_date
  // sendiri (bukan alur "kapan dibutuhkan" lagi, tahap ini laporan
  // pemakaian riil).
  week_of_month: number | null;
  site: string | null;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  total_amount: number;
  attachments: Attachment[];
  status: string;
  approvals: PettyCashPengajuanApprover[];
  discussions: any[];
  revisions: PcDocumentRevision[];
  created_at: string | Date;
  created_by: string | null;
  updated_at: string | Date;
  updated_by: string | null;

  // Field relasi (saat di-join dengan tabel lain) - Budget ikut Voucher
  // asalnya (nested, lihat VOUCHER_WITH_PENGAJUAN,
  // services/pettyCashDeklarasiService.ts).
  users_with_profiles?: { nama: string; email?: string } | null;
  petty_cash_voucher?: {
    kode_voucher: string;
    total_amount: number;
    pengajuan_id?: number;
    petty_cash_pengajuan?: PcPengajuanRef | null;
    petty_cash_budget?: { name: string; current_budget: number } | null;
    budget_name_snapshot?: string | null;
    budget_allocations?: PcBudgetAllocation[] | null;
  } | null;
  petty_cash_sub_voucher?: { kode_sub_voucher: string; amount: number } | null;
}

// ==========================================
// Varian "rantai lengkap" dari tipe di atas - dipakai
// fetchMyPengajuanWithChain (services/pettyCashPengajuanService.ts) utk
// halaman "Pengajuan Saya" (app/(With Sidebar)/petty-cash/pengajuan-saya)
// yang menampilkan satu Pengajuan berikut SELURUH turunannya (Voucher ->
// Sub-Voucher -> Deklarasi) dalam satu nested select, BEDA dari field
// petty_cash_voucher?/petty_cash_deklarasi? di tipe dasar yang cuma
// existence-check (id/kode/status seadanya). Struktur array tetap dipakai
// utk relasi 1:0..1 (voucher per pengajuan) sama seperti konvensi tipe
// dasarnya. Deklarasi per sub-voucher bisa lebih dari 1 (yang ditolak +
// pengajuan ulangnya) - pakai pickCurrentDoc (lib/pcChain.ts).
// ==========================================

export interface PettyCashSubVoucherWithChain extends PettyCashSubVoucher {
  petty_cash_deklarasi?: PettyCashDeklarasi[] | null;
}

export interface PettyCashVoucherWithChain extends PettyCashVoucher {
  petty_cash_sub_voucher?: PettyCashSubVoucherWithChain[] | null;
}

export interface PettyCashPengajuanWithChain extends PettyCashPengajuan {
  petty_cash_voucher?: PettyCashVoucherWithChain[] | null;
}

// ==========================================
// ADMIN MANAGEMENT PETTY CASH (dari A-Z) - lihat
// supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql) &
// services/pettyCashAdminService.ts. Tiga kemampuan admin-only di atas
// override status/approvals yang sudah ada (adminUpdatePengajuan dkk.):
// hapus berantai (dgn refund budget otomatis), ganti kode berantai (kode
// Sub-Voucher turunan Voucher ikut berubah), & edit paksa (field apa pun,
// status apa pun, tanpa syarat giliran approval). SEMUA lewat RPC SECURITY
// DEFINER yang juga menulis ke `petty_cash_admin_audit_log` - bukan RLS
// blanket - supaya konsistensi lintas dokumen (refund budget, downgrade
// status Voucher "Selesai" kalau syaratnya sudah tidak terpenuhi lagi, dst)
// SELALU dijaga di level DB, bukan berharap tiap pemanggil ingat urus
// sendiri.
// ==========================================

export type PcDocType = "pengajuan" | "voucher" | "sub_voucher" | "deklarasi";

export interface PettyCashAdminAuditLog {
  id: number;
  admin_id: string | null;
  action: "delete" | "rename_kode" | "force_edit";
  doc_type: PcDocType;
  doc_id: number;
  kode: string | null;
  reason: string;
  // Bentuk isinya beda-beda per action - lihat komentar di
  // supabase/migrations/0004_petty_cash.sql (asal: petty_cash_admin_full_management_setup.sql) (mis. untuk
  // "delete" berisi daftar Sub-Voucher/Deklarasi yang ikut terhapus &
  // total_refunded, untuk "rename_kode" berisi kode_lama/kode_baru/
  // cascaded_sub_voucher_count).
  detail: Record<string, any>;
  created_at: string | Date;

  // Field relasi (saat di-join dengan tabel lain)
  admin_profile?: { nama: string } | null;
}

// Feedback user (tabel `feedbacks`, lihat supabase/migrations/0006_feedback.sql) -
// dikirim dari /feedback, dikelola admin IT di /feedback-management.
export type FeedbackStatus = "baru" | "diproses" | "selesai";

export interface Feedback {
  id: number;
  user_id: string | null;
  user_nama: string | null;
  user_email: string | null;
  user_department: string | null;
  whatsapp: string;
  kategori: string;
  pesan: string;
  lampiran_url: string | null;
  lampiran_nama: string | null;
  status: FeedbackStatus;
  catatan_admin: string | null;
  handled_by: string | null;
  created_at: string;
  updated_at: string;
}

// Chat Admin (tabel `support_tickets` & `support_messages`, lihat
// supabase/migrations/0007_chat_admin.sql) - user di /chat-admin, admin IT di
// /chat-admin-management.
export type SupportTicketStatus = "menunggu" | "dibalas" | "selesai";

export interface SupportTicket {
  id: number;
  user_id: string;
  user_nama: string | null;
  user_email: string | null;
  user_department: string | null;
  kategori: string;
  subjek: string;
  status: SupportTicketStatus;
  assigned_to: string | null;
  last_message_at: string;
  last_message_preview: string | null;
  last_sender_is_admin: boolean;
  user_last_read_at: string;
  admin_last_read_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SupportMessage {
  id: number;
  ticket_id: number;
  sender_id: string | null;
  sender_nama: string | null;
  is_admin: boolean;
  is_system: boolean;
  pesan: string;
  lampiran_url: string | null;
  lampiran_nama: string | null;
  lampiran_tipe: string | null;
  created_at: string;
}
