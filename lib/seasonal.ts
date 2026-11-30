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

type SeasonalStore = {
  /** null = belum dibaca di client (hindari mismatch hydrate). */
  season: Season | null;
  ready: boolean;
  enabled: boolean;
  hintSeen: boolean;
  init: () => void;
  setEnabled: (enabled: boolean) => void;
  markHintSeen: () => void;
};

export const useSeasonal = create<SeasonalStore>((set, get) => ({
  season: null,
  ready: false,
  enabled: true,
  hintSeen: true,
  init: () => {
    if (get().ready) return;
    const season = getActiveSeason();
    let enabled = true;
    let hintSeen = true;
    try {
      enabled = localStorage.getItem(DECOR_STORAGE_KEY) !== "off";
      hintSeen =
        !season || localStorage.getItem(HINT_STORAGE_KEY) === seasonKey(season);
    } catch {
      // localStorage tidak tersedia (mode privat ketat) -> pakai default
    }
    set({ season, enabled, hintSeen, ready: true });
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
}));
