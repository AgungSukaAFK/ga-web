// src/lib/pcBudgetPeriod.ts
//
// Pembagian Budget Petty Cash tahunan -> bulanan -> mingguan:
//   bulanan  = tahunan / 12
//   mingguan = bulanan / jumlah minggu bulan itu (4 atau 5)
// Selalu DIHITUNG dari budget tahunan, tidak disimpan. Dibulatkan ke bawah per
// Rupiah, sisa pembulatan masuk bulan/minggu terakhir.
//
// Minggu = Senin s.d. Minggu, milik bulan & tahun tempat hari SENIN-nya jatuh.
// Rumus yang sama ada di _pc_week_limit (0037_petty_cash_budget_tahunan.sql),
// yang memblokir Tarik Dana - ubah keduanya bersamaan.
//
// Tanggal memakai string "YYYY-MM-DD" supaya bebas zona waktu browser.

import { sumMoney } from "@/lib/money";

const DAY_MS = 86_400_000;
const toUtc = (date: string) => new Date(`${date}T00:00:00Z`);
const toDateString = (d: Date) => d.toISOString().slice(0, 10);

export const addDays = (date: string, days: number): string =>
  toDateString(new Date(toUtc(date).getTime() + days * DAY_MS));

/** Hari ini menurut WIB, sama dengan yang dipakai server. */
export const getJakartaToday = (): string =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(
    new Date(),
  );

/** Hari Senin dari minggu tempat `date` berada. */
export const getWeekStart = (date: string): string =>
  addDays(date, -((toUtc(date).getUTCDay() + 6) % 7));

/**
 * Tanggal penentu budget mingguan sebuah dokumen: tanggal dibutuhkan, atau
 * hari ini kalau minggunya sudah lewat (tarikan terlambat memotong budget
 * minggu saat ditarik).
 */
export const getDrawDate = (
  neededDate: string,
  today: string = getJakartaToday(),
): string => (neededDate > today ? neededDate : today);

/** Tahun budget yang berlaku untuk sebuah tanggal. */
export const getBudgetYear = (date: string = getJakartaToday()): number =>
  Number(getWeekStart(date).slice(0, 4));

export interface BudgetWeek {
  no: number;
  start: string;
  end: string;
}

/** Minggu milik sebuah bulan (`month` 1-12). */
export const getBudgetWeeks = (year: number, month: number): BudgetWeek[] => {
  const weeks: BudgetWeek[] = [];
  const prefix = `${year}-${String(month).padStart(2, "0")}`;
  let start = getWeekStart(`${prefix}-07`); // Senin pertama bulan ini
  while (start.startsWith(prefix)) {
    weeks.push({ no: weeks.length + 1, start, end: addDays(start, 6) });
    start = addDays(start, 7);
  }
  return weeks;
};

/** Bagi rata per Rupiah, sisa pembulatan masuk bagian terakhir. */
const splitEven = (total: number, parts: number): number[] => {
  const base = Math.floor(total / parts);
  return Array.from({ length: parts }, (_, i) =>
    i === parts - 1 ? sumMoney([total, -base * (parts - 1)]) : base,
  );
};

export interface BudgetMonth {
  month: number;
  amount: number;
  weeks: (BudgetWeek & { amount: number })[];
}

export const buildBudgetMonths = (
  annual: number,
  year: number,
): BudgetMonth[] =>
  splitEven(annual, 12).map((amount, i) => {
    const weeks = getBudgetWeeks(year, i + 1);
    const amounts = splitEven(amount, weeks.length);
    return {
      month: i + 1,
      amount,
      weeks: weeks.map((w, j) => ({ ...w, amount: amounts[j] })),
    };
  });

/** Budget minggu tempat `date` berada, 0 kalau di luar tahun budget. */
export const getWeeklyBudget = (
  annual: number,
  year: number,
  date: string,
): number => {
  const start = getWeekStart(date);
  if (Number(start.slice(0, 4)) !== year) return 0;
  return (
    buildBudgetMonths(annual, year)
      [Number(start.slice(5, 7)) - 1].weeks.find((w) => w.start === start)
      ?.amount ?? 0
  );
};

/** "4 Jan" */
export const formatDay = (date: string) =>
  toUtc(date).toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** "28 Des - 3 Jan" */
export const formatWeekRange = (week: { start: string; end: string }): string =>
  `${formatDay(week.start)} - ${formatDay(week.end)}`;

export const formatBudgetMonth = (month: number): string =>
  new Date(Date.UTC(2000, month - 1, 1)).toLocaleDateString("id-ID", {
    month: "long",
    timeZone: "UTC",
  });

/** Kondisi budget di satu minggu tujuan, sebelum dokumen baru dihitung. */
export interface BudgetWeekOutlook {
  week: { start: string; end: string };
  limit: number;
  /** Sudah ditarik di minggu itu (dibayar maupun menunggu dibayar). */
  drawn: number;
  /** Pengajuan/Voucher lain yang butuh dana di minggu itu & belum ditarik. */
  queued: number;
  queuedCount: number;
  /** limit - drawn - queued, bisa negatif. */
  available: number;
}

export const buildWeekOutlook = (
  budget: { initial_budget: number; year: number },
  date: string,
  usage: { week_start: string; used: number; reserved: number }[],
  queue: { neededDate: string | null; amount: number }[],
): BudgetWeekOutlook => {
  const start = getWeekStart(date);
  const inWeek = queue.filter(
    (q) => q.neededDate && getWeekStart(q.neededDate) === start,
  );
  const limit = getWeeklyBudget(Number(budget.initial_budget), budget.year, date);
  const drawn = sumMoney(
    usage
      .filter((u) => u.week_start === start)
      .flatMap((u) => [u.used, u.reserved]),
  );
  const queued = sumMoney(inWeek.map((q) => q.amount));
  return {
    week: { start, end: addDays(start, 6) },
    limit,
    drawn,
    queued,
    queuedCount: inWeek.length,
    available: sumMoney([limit, -drawn, -queued]),
  };
};

/** Pemakaian per minggu sebuah budget, key = tanggal Senin. */
export type WeekUsageMap = Map<string, { used: number; reserved: number }>;

export const sumWeekUsage = (usage: WeekUsageMap, weekStarts: string[]) => ({
  used: sumMoney(weekStarts.map((w) => usage.get(w)?.used ?? 0)),
  reserved: sumMoney(weekStarts.map((w) => usage.get(w)?.reserved ?? 0)),
});
