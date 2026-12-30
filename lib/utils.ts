import { clsx, type ClassValue } from "clsx";
import { differenceInCalendarDays, isValid, parse, formatDistanceToNow } from "date-fns";
import { id as localeId } from "date-fns/locale";
import { twMerge } from "tailwind-merge";
import { Approval } from "@/type";
import { formatMoney } from "@/lib/money";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Tanggal HARI INI (YYYY-MM-DD) menurut jam LOKAL device pemanggil (browser
 * requester), bukan UTC/waktu server - dipakai buat `min` attribute input
 * type="date" & validasi "tidak boleh backdate" (mis. Tanggal Dibutuhkan
 * Input Pengajuan Petty Cash). `date.toISOString()` SENGAJA tidak dipakai
 * karena itu tanggal UTC - salah kalau device-nya di zona waktu +offset
 * (mis. WIB) & jam lokalnya sudah lewat tengah malam tapi UTC-nya masih hari
 * sebelumnya, atau sebaliknya di zona waktu -offset.
 */
export const getLocalDateString = (date: Date = new Date()): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

/**
 * Batas awal/akhir hari WIB dari nilai input type="date" ("YYYY-MM-DD") untuk
 * filter kolom timestamptz. Tanpa offset, Postgres membacanya sebagai UTC
 * sehingga dokumen jam 00.00-07.00 WIB masuk ke tanggal sebelumnya.
 */
export const wibDayStart = (day: string): string => `${day}T00:00:00+07:00`;
export const wibDayEnd = (day: string): string => `${day}T23:59:59.999+07:00`;

/**
 * ID acak N digit (default 7, artinya 1.000.000-9.999.999) - dipakai sebagai
 * primary key `id` dokumen Petty Cash (Pengajuan/Voucher/Deklarasi, lihat
 * createPettyCashPengajuan dkk. di services/pettyCash*Service.ts) SUPAYA
 * BUKAN auto-increment 1,2,3,... yang gampang ditebak/diurut requester lain
 * lewat URL (mis. /petty-cash/pengajuan/5 -> coba tebak /4, /6). Insert-nya
 * tetap harus retry kalau bentrok id (jarang tapi mungkin - constraint unik
 * primary key) - sama idiomnya dengan retry kode_pengajuan/kode_voucher/
 * kode_deklarasi yang sudah ada di service masing-masing.
 */
export const generateRandomId = (digits: number = 7): number => {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits - 1;
  return Math.floor(Math.random() * (max - min + 1)) + min;
};

/**
 * UUID v4 yang tetap jalan di luar secure context. `crypto.randomUUID()`
 * cuma ada di HTTPS / localhost - buka app lewat IP LAN (mis.
 * http://192.168.x.x:3000 dari HP) atau browser lama bikin fungsinya
 * undefined. `crypto.getRandomValues()` tersedia di semua context.
 */
export const randomUUID = (): string => {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; // versi 4
  b[8] = (b[8] & 0x3f) | 0x80; // varian RFC 4122
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

// This check can be removed, it is just for tutorial purposes
export const hasEnvVars =
  process.env.NEXT_PUBLIC_SUPABASE_URL &&
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_OR_ANON_KEY;

export function formatTanggal(timestamp: number | string): string {
  const hari = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const bulan = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
  ];

  let date: Date | null = null;

  if (typeof timestamp === "number") {
    date = new Date(timestamp);
  } else if (typeof timestamp === "string") {
    // Coba parse ISOString terlebih dahulu
    const isoDate = new Date(timestamp);
    if (isValid(isoDate)) {
      date = isoDate;
    } else {
      // Jika bukan ISOString, parse dengan format d/M/yyyy
      const parsed = parse(timestamp, "d/M/yyyy", new Date());
      if (isValid(parsed)) {
        date = parsed;
      }
    }
  }

  if (date && isValid(date)) {
    const hariNama = hari[date.getDay()];
    const tanggal = date.getDate();
    const bulanNama = bulan[date.getMonth()];
    const tahun = date.getFullYear();
    return `${hariNama}, ${tanggal} ${bulanNama} ${tahun}`;
  }

  return "Tanggal tidak valid";
}

export function parseCSV(csv: string): string[][] {
  return csv
    .trim()
    .split("\n")
    .map(
      (line) =>
        line.split(",").map((cell) => cell.replace(/^"|"$/g, "").trim()), // buang tanda kutip
    );
}

export function validateCSV(csv: string) {
  const rows = parseCSV(csv);
  const [header, ...data] = rows;

  const expected = ["part_number", "part_name", "category", "uom", "vendor"];
  if (header.join(",") !== expected.join(",")) {
    return { valid: false, errors: ["Header CSV tidak sesuai"], rows: [] };
  }

  const seen = new Set<string>();
  const uniqueRows: string[][] = [];
  const errors: string[] = [];

  data.forEach((cols, i) => {
    const partNumber = cols[0];
    if (!partNumber) {
      errors.push(`Baris ${i + 2}: part_number kosong`);
      return;
    }
    if (seen.has(partNumber)) {
      errors.push(`Duplikat di CSV pada baris ${i + 2}: ${partNumber}`);
      return;
    }
    seen.add(partNumber);
    uniqueRows.push(cols);
  });

  return { valid: errors.length === 0, errors, rows: uniqueRows };
}

/**
 * Memformat tanggal menjadi format lengkap bahasa Indonesia.
 * @param dateString Tanggal dalam format string atau Date
 * @returns String tanggal yang diformat, cth: "Minggu, 12 Oktober 2025"
 */
export const formatDate = (dateString?: string | Date): string => {
  if (!dateString) return "N/A";
  return new Date(dateString).toLocaleDateString("id-ID", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};

/**
 * Memformat angka atau string angka menjadi format mata uang Rupiah.
 * Mendukung desimal s.d. MONEY_DECIMALS digit (desimal 0 disembunyikan).
 * Implementasi ada di lib/money.ts (formatMoney).
 * @param value Angka atau string yang akan diformat
 * @returns String mata uang yang diformat, cth: "Rp 1.500.000" / "Rp 18.000,359"
 */
export const formatCurrency = (value?: string | number | null): string =>
  formatMoney(value);

export const formatDateFriendly = (date?: Date | string): string => {
  if (!date) return "N/A";

  const dateObj = new Date(date);
  // Cek apakah tanggal valid
  if (isNaN(dateObj.getTime())) {
    return "N/A";
  }

  return dateObj.toLocaleDateString("id-ID", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
};

/**
 * Format durasi dalam satuan hari (boleh pecahan) jadi teks yang mudah dibaca,
 * mis. 48.1 -> "48 hari 2 jam", 0.3 -> "7 jam", 0.02 -> "29 menit".
 */
export const formatDurationDays = (days: number): string => {
  if (!isFinite(days) || days < 0) return "-";
  const totalMinutes = Math.round(days * 24 * 60);
  const d = Math.floor(totalMinutes / (24 * 60));
  const h = Math.floor((totalMinutes % (24 * 60)) / 60);
  const m = totalMinutes % 60;

  if (d > 0) return h > 0 ? `${d} hari ${h} jam` : `${d} hari`;
  if (h > 0) return m > 0 ? `${h} jam ${m} menit` : `${h} jam`;
  return m > 0 ? `${m} menit` : "< 1 menit";
};

// --- TAMBAHKAN FUNGSI BARU DI BAWAH INI ---
export const formatDateWithTime = (date?: Date | string | null): string => {
  if (!date) return "";
  return (
    new Date(date).toLocaleString("id-ID", {
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "Asia/Jakarta", // Pastikan zona waktu WIB
    }) + " WIB"
  );
};

export const calculatePriority = (
  dueDate: Date | string | undefined | null,
  startDate?: Date | string | undefined | null,
): string => {
  // 1. Jika due date kosong, kembalikan default P4 (paling rendah)
  if (!dueDate) return "P4";

  // 2. Tentukan Start Date (Hari ini atau Created At)
  const start = startDate ? new Date(startDate) : new Date();
  start.setHours(0, 0, 0, 0); // Reset jam ke 00:00

  // 3. Tentukan Due Date
  const due = new Date(dueDate);
  due.setHours(0, 0, 0, 0); // Reset jam ke 00:00

  // Validasi tanggal
  if (isNaN(due.getTime()) || isNaN(start.getTime())) return "P4";

  // 4. Hitung Selisih (dalam milidetik)
  const diffTime = due.getTime() - start.getTime();
  // Konversi ke hari (pembulatan ke atas)
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));

  // <= 2 Hari -> P0
  if (diffDays <= 2) return "P0";

  // 3 sampai 10 Hari -> P1
  if (diffDays <= 10) return "P1";

  // 11 sampai 15 Hari -> P2
  if (diffDays <= 15) return "P2";

  // 16 sampai 25 Hari -> P3
  if (diffDays <= 25) return "P3";

  // > 25 Hari -> P4
  return "P4";
};

// Approver yang gilirannya sedang berjalan - pending & semua approval
// sebelumnya di array udah approved (approval jalan berurutan per index).
export const getCurrentApprover = (
  approvals?: Approval[] | null,
): Approval | null => {
  if (!Array.isArray(approvals)) return null;
  return (
    approvals.find(
      (a, i) =>
        a.status === "pending" &&
        approvals.slice(0, i).every((p) => p.status === "approved"),
    ) || null
  );
};

// Umur MR/PO: dari dibuat sampai Full Received (kalau sudah selesai), atau
// umur berjalan sampai sekarang (kalau belum) - format "X Hari Y Jam".
// `isFullReceived` tanpa `fullReceivedAt` = data lama dari sebelum fitur ini
// ada (tidak sempat tercatat kapan selesainya) -> "-", bukan ditebak.
export const formatAge = (
  createdAt: string | Date,
  fullReceivedAt: string | null | undefined,
  isFullReceived: boolean,
): string => {
  if (isFullReceived && !fullReceivedAt) return "-";

  const start = new Date(createdAt).getTime();
  const end = fullReceivedAt ? new Date(fullReceivedAt).getTime() : Date.now();
  const diffMs = Math.max(0, end - start);

  const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diffMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

  return `${days} Hari ${hours} Jam`;
};

// "5 menit yang lalu", "2 hari yang lalu", dst.
export const formatRelativeTime = (date: string | Date): string => {
  return formatDistanceToNow(new Date(date), {
    addSuffix: true,
    locale: localeId,
  });
};

// Helper untuk mendapatkan warna badge berdasarkan prioritas (Opsional)
export const getPriorityColor = (priority: string) => {
  switch (priority) {
    case "P0":
      return "destructive"; // Merah
    case "P1":
      return "orange-500"; // Orange (custom class)
    case "P2":
      return "yellow-500"; // Kuning
    case "P3":
      return "blue-500"; // Biru
    default:
      return "secondary"; // Abu-abu
  }
};
