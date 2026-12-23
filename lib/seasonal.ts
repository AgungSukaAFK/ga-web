"use client";

// Dekorasi musiman (mis. salju saat Natal). Hanya dekorasi: warna aksen
// pilihan user TIDAK diubah. Aktif otomatis selama rentang tanggal musim,
// user bisa mematikannya dari menu Tampilan (disimpan di localStorage).
//
// Hint: selama musim aktif & user belum membuka menu Tampilan, tombol
// Tampilan diberi titik penanda. Status "sudah dilihat" disimpan per musim
// per tahun, jadi muncul lagi di musim berikutnya.

import { create } from "zustand";

export type Season = {
  id: "natal";
  label: string;
  emoji: string;
  /** Tahun mulai musim (utk musim yg melewati pergantian tahun). */
  year: number;
};

const DECOR_STORAGE_KEY = "seasonal-decor"; // "off" = dimatikan user
const HINT_STORAGE_KEY = "seasonal-hint-seen"; // "<id>-<tahun>"
// Banner ucapan di dashboard ditutup user (tombol X) - bisa ditampilkan lagi
// dari menu Tampilan.
const SECTION_HIDDEN_STORAGE_KEY = "seasonal-section-hidden"; // "<id>-<tahun>"
// User sudah pernah mengklik banner -> petunjuk "coba klik" tidak perlu lagi.
const BANNER_TIP_STORAGE_KEY = "seasonal-banner-tip-seen"; // "<id>-<tahun>"

/** Musim yg sedang berlangsung pada `date`, atau null. */
export function getActiveSeason(date = new Date()): Season | null {
  const month = date.getMonth(); // 0 = Januari
  const day = date.getDate();

  // Natal: 1 Desember s/d 6 Januari
  if (month === 11) {
    return { id: "natal", label: "Natal", emoji: "🎄", year: date.getFullYear() };
  }
  if (month === 0 && day <= 6) {
    return { id: "natal", label: "Natal", emoji: "🎄", year: date.getFullYear() - 1 };
  }
  return null;
}

const seasonKey = (s: Season) => `${s.id}-${s.year}`;

/** Fase musim: Natal s/d 25 Des, lalu Tahun Baru (26 Des - 6 Jan). */
export function seasonPhase(date = new Date()): "natal" | "tahun-baru" {
  return date.getMonth() === 11 && date.getDate() <= 25 ? "natal" : "tahun-baru";
}

// Efek partikel (kembang api, percikan, ledakan kado) dimuat lazy: panggil
// saat hover utk prefetch, lalu lagi saat klik (promise yg sama dipakai ulang).
let fxPromise: Promise<typeof import("./seasonal-fx")> | null = null;
export function loadSeasonalFx() {
  fxPromise ??= import("./seasonal-fx").catch((err) => {
    fxPromise = null; // gagal (mis. tab lama setelah deploy) -> boleh coba lagi
    throw err;
  });
  return fxPromise;
}

/** Jalankan efek partikel; gagal diunduh -> diam saja (efek hanya hiasan). */
export function runSeasonalFx(
  fn: (fx: typeof import("./seasonal-fx")) => void,
) {
  loadSeasonalFx().then(fn, () => {});
}

type SeasonalStore = {
  /** null = belum dibaca di client (hindari mismatch hydrate). */
  season: Season | null;
  ready: boolean;
  enabled: boolean;
  hintSeen: boolean;
  /** Banner ucapan di dashboard disembunyikan user (per musim). */
  sectionHidden: boolean;
  /** Petunjuk "klik banner" sudah tidak perlu (user pernah mengklik). */
  bannerTipSeen: boolean;
  init: () => void;
  setEnabled: (enabled: boolean) => void;
  markHintSeen: () => void;
  setSectionHidden: (hidden: boolean) => void;
  markBannerTipSeen: () => void;
};

export const useSeasonal = create<SeasonalStore>((set, get) => ({
  season: null,
  ready: false,
  enabled: true,
  hintSeen: true,
  sectionHidden: false,
  bannerTipSeen: true,
  init: () => {
    if (get().ready) return;
    const season = getActiveSeason();
    let enabled = true;
    let hintSeen = true;
    let sectionHidden = false;
    let bannerTipSeen = false;
    try {
      enabled = localStorage.getItem(DECOR_STORAGE_KEY) !== "off";
      if (season) {
        const key = seasonKey(season);
        hintSeen = localStorage.getItem(HINT_STORAGE_KEY) === key;
        sectionHidden = localStorage.getItem(SECTION_HIDDEN_STORAGE_KEY) === key;
        bannerTipSeen = localStorage.getItem(BANNER_TIP_STORAGE_KEY) === key;
      }
    } catch {
      // localStorage tidak tersedia (mode privat ketat) -> pakai default
    }
    set({ season, enabled, hintSeen, sectionHidden, bannerTipSeen, ready: true });
  },
  setEnabled: (enabled) => {
    try {
      if (enabled) localStorage.removeItem(DECOR_STORAGE_KEY);
      else localStorage.setItem(DECOR_STORAGE_KEY, "off");
    } catch {}
    set({ enabled });
  },
  markHintSeen: () => {
    const { season, hintSeen } = get();
    if (!season || hintSeen) return;
    try {
      localStorage.setItem(HINT_STORAGE_KEY, seasonKey(season));
    } catch {}
    set({ hintSeen: true });
  },
  setSectionHidden: (hidden) => {
    const { season } = get();
    if (!season) return;
    try {
      if (hidden) localStorage.setItem(SECTION_HIDDEN_STORAGE_KEY, seasonKey(season));
      else localStorage.removeItem(SECTION_HIDDEN_STORAGE_KEY);
    } catch {}
    set({ sectionHidden: hidden });
  },
  markBannerTipSeen: () => {
    const { season, bannerTipSeen } = get();
    if (!season || bannerTipSeen) return;
    try {
      localStorage.setItem(BANNER_TIP_STORAGE_KEY, seasonKey(season));
    } catch {}
    set({ bannerTipSeen: true });
  },
}));
