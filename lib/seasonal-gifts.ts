"use client";

// Kado harian musim Natal & Tahun Baru (SeasonalGift di dashboard). Bisa
// dibuka 1x per hari; isinya bergilir per hari musim. Tiap kado yg dibuka
// menambah 1 ornamen di pohon Natal (lihat ornamentCount).
//
// Isi sengaja statis & lokal (tanpa query): tips fitur yg bisa diakses SEMUA
// user + ucapan ringan. Riwayat buka disimpan di localStorage per musim.

import type { Season } from "./seasonal";

export type Gift = { emoji: string; title: string; body: string };

const GIFTS: Gift[] = [
  { emoji: "⌨️", title: "Cari apa saja, lebih cepat", body: "Tekan Ctrl + K (⌘ + K di Mac) dari halaman mana pun untuk langsung mencari menu, MR, atau PO." },
  { emoji: "☕", title: "Rehat sejenak", body: "Berdiri, regangkan badan, dan minum air putih. Approval-nya tidak akan ke mana-mana kok." },
  { emoji: "🎨", title: "Ganti suasana", body: "Buka menu Tampilan di pojok kanan atas untuk mencoba mode Natal, mode gelap, atau warna aksen lain." },
  { emoji: "🌟", title: "Kamu hebat tahun ini", body: "Terima kasih sudah menjaga setiap permintaan tetap berjalan. Kerja kerasmu terasa!" },
  { emoji: "📚", title: "Bingung alurnya?", body: "Menu Dokumentasi berisi panduan lengkap alur MR, PO, dan petty cash. Cocok dibaca sambil santai." },
  { emoji: "🍪", title: "Kue kering detected", body: "Kalau ada toples kue di meja sebelah, ini saat yang tepat untuk menyapa rekan kerja." },
  { emoji: "💬", title: "Ada kendala?", body: "Gunakan Chat Admin untuk bertanya langsung, atau kirim ide lewat menu Feedback. Semua masukan dibaca." },
  { emoji: "🔔", title: "Jangan ketinggalan", body: "Ikon kotak masuk di topbar menampilkan semua notifikasi terbaru: approval, komentar, dan update status." },
  { emoji: "🎁", title: "Kado kecil", body: "Senyum hari ini gratis dan tidak perlu approval. Bagikan ke minimal satu orang ya!" },
  { emoji: "📣", title: "Fitur baru?", body: "Halaman Update Web mencatat semua perubahan aplikasi. Beri reaksi emoji, ada kejutan kecil di sana." },
  { emoji: "🧹", title: "Bersih-bersih akhir tahun", body: "Cek lagi pengajuan yang masih draft atau menunggu tindak lanjut, biar tahun depan mulai dengan lega." },
  { emoji: "🎶", title: "Jingle bells", body: "Pakai mouse, coba klik bohlam lampu di bagian atas layar. Kalau diklik cepat beberapa kali... lihat sendiri 😉" },
  { emoji: "🎅", title: "Psst, topi santa", body: "Topi santa di logo sidebar bisa diklik. Hati-hati, gampang copot!" },
  { emoji: "🙏", title: "Terima kasih", body: "Untuk setiap form yang diisi lengkap dan setiap approval yang tepat waktu. Kamu bikin semuanya lancar." },
  { emoji: "🌙", title: "Pulang tepat waktu", body: "Pekerjaan bisa dilanjut besok. Istirahat yang cukup juga bagian dari produktif." },
  { emoji: "🎯", title: "Resolusi kecil", body: "Pilih satu kebiasaan kerja yang mau diperbaiki tahun depan. Satu saja, tapi konsisten." },
];

const CHRISTMAS: Gift = { emoji: "🎄", title: "Selamat Natal!", body: "Damai, sukacita, dan kehangatan untuk Anda dan keluarga. Terima kasih untuk tahun yang luar biasa." };
const NEW_YEAR: Gift = { emoji: "🎆", title: "Selamat Tahun Baru!", body: "Semoga tahun ini membawa lebih banyak hal baik, pekerjaan yang lancar, dan kesehatan untuk kita semua." };

const BASE_ORNAMENTS = 4;

export const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

const storageKey = (s: Season) => `seasonal-gifts-${s.id}-${s.year}`;

/**
 * Kado utk hari `d`. Ucapan Natal / Tahun Baru TIDAK terkunci di tgl 25 Des
 * / 1 Jan (hari libur, jarang ada yg buka web): ucapan Natal jadi isi kado
 * PERTAMA yg dibuka dalam 24-31 Des, ucapan Tahun Baru kado pertama dalam
 * 1-6 Jan. Hari lain dalam jendela itu kembali ke tips bergilir.
 * `opened` = riwayat buka (readOpened); hari ini sendiri diabaikan supaya
 * isinya tetap sama saat kado yg sudah dibuka dilihat ulang.
 */
export function giftFor(season: Season, opened: string[], d = new Date()): Gift {
  const key = todayKey(d);
  const firstInWindow = (from: string, to: string) =>
    key >= from &&
    key <= to &&
    !opened.some((k) => k !== key && k >= from && k <= to);
  const y = season.year;
  if (firstInWindow(`${y}-12-24`, `${y}-12-31`)) return CHRISTMAS;
  if (firstInWindow(`${y + 1}-01-01`, `${y + 1}-01-06`)) return NEW_YEAR;
  const start = new Date(season.year, 11, 1);
  const today = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const idx = Math.max(0, Math.round((today.getTime() - start.getTime()) / 86_400_000));
  return GIFTS[idx % GIFTS.length];
}

export function readOpened(season: Season): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(season)) ?? "[]");
    return Array.isArray(raw) ? raw.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function markOpened(season: Season, key = todayKey()): string[] {
  const list = readOpened(season);
  if (!list.includes(key)) list.push(key);
  try {
    localStorage.setItem(storageKey(season), JSON.stringify(list));
  } catch {}
  return list;
}

/** Jumlah ornamen di pohon: dasar + 1 per kado yg pernah dibuka. */
export const ornamentCount = (opened: number, max: number) =>
  Math.min(max, BASE_ORNAMENTS + opened);
