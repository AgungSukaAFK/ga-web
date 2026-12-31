// src/lib/weekOfMonth.ts
//
// "Minggu ke berapa" sebuah Pengajuan Petty Cash dibutuhkan (week_of_month,
// lihat InputPengajuanClient.tsx). Pembagian minggunya sama persis dengan
// budget mingguan (lib/pcBudgetPeriod.ts): Senin s.d. Minggu, milik bulan
// tempat hari Senin-nya jatuh. Jadi tanggal 1-3 bisa masih termasuk minggu
// terakhir bulan sebelumnya.
//
// Pengajuan baru paling cepat untuk MINGGU DEPAN: minggu berjalan & yang sudah
// lewat tidak bisa dipilih. Di minggu terakhir bulan, minggu depan berarti
// minggu ke-1 bulan berikutnya. Tanggal memakai string "YYYY-MM-DD" (WIB).

import {
  addDays,
  BudgetWeek,
  formatBudgetMonth,
  formatWeekRange,
  getBudgetWeeks,
  getJakartaToday,
  getWeekStart,
} from "@/lib/pcBudgetPeriod";

/** Semua minggu di bulan pemilik minggu dari `date`. */
const getWeeksOfSameMonth = (date: string): BudgetWeek[] => {
  const [year, month] = getWeekStart(date).split("-").map(Number);
  return getBudgetWeeks(year, month);
};

/** Minggu ke berapa (1-based) sebuah tanggal jatuh. */
export const getWeekOfMonth = (date: string): number =>
  getWeeksOfSameMonth(date).find((w) => w.start === getWeekStart(date))?.no ?? 1;

/** Senin minggu depan = tanggal paling awal untuk Pengajuan baru. */
export const getEarliestNeededDate = (
  today: string = getJakartaToday(),
): string => addDays(getWeekStart(today), 7);

/**
 * Minggu yang bisa dipilih: minggu depan s.d. akhir bulannya, ditambah minggu
 * di bulan `selectedDate` kalau tanggalnya lebih jauh dari itu.
 */
export const getSelectableWeeks = (
  selectedDate: string,
  today: string = getJakartaToday(),
): BudgetWeek[] => {
  const earliest = getEarliestNeededDate(today);
  const weeks = new Map(
    [...getWeeksOfSameMonth(earliest), ...getWeeksOfSameMonth(selectedDate)]
      .filter((w) => w.start >= earliest)
      .map((w) => [w.start, w]),
  );
  return [...weeks.values()].sort((a, b) => a.start.localeCompare(b.start));
};

/** "Januari 2027 - Minggu ke-1 (4 Jan - 10 Jan)" */
export const formatSelectableWeek = (week: BudgetWeek): string => {
  const [year, month] = week.start.split("-").map(Number);
  return `${formatBudgetMonth(month)} ${year} - Minggu ke-${week.no} (${formatWeekRange(week)})`;
};
