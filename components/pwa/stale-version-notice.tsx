"use client";

// Tab yang dibuka SEBELUM deploy masih memanggil Server Action versi lama.
// Kalau action itu sudah tidak ada di build baru, Next.js membalas dengan
// header di bawah & melempar 'Server Action "40..." was not found on the
// server'. Di sini kondisinya dideteksi di level fetch (bukan di tiap catch)
// karena sebagian pemanggil menelan error aslinya.
//
// Ini jaring pengaman. Pencegahnya NEXT_SERVER_ACTIONS_ENCRYPTION_KEY yang
// tetap antar build (lihat .env.example): ID action jadi tidak berubah
// selama file, nama & parameternya sama.
//
// Sengaja TIDAK reload otomatis - user bisa sedang mengisi form MR/PO/PC.

import { useEffect } from "react";
// Langsung dari sonner: toast ini tidak butuh tombol Salin.
import { toast } from "sonner";

const ACTION_NOT_FOUND_HEADER = "x-nextjs-action-not-found";

function showReloadToast() {
  toast.warning("Aplikasi sudah diperbarui", {
    id: "stale-version", // satu toast saja walau beberapa action gagal
    description:
      "Muat ulang halaman untuk melanjutkan. Isian yang belum disimpan akan hilang, salin dulu bila perlu.",
    duration: Infinity,
    action: { label: "Muat ulang", onClick: () => window.location.reload() },
  });
}

export function StaleVersionNotice() {
  useEffect(() => {
    const originalFetch = window.fetch;
    const patchedFetch: typeof window.fetch = async (...args) => {
      const res = await originalFetch(...args);
      if (res.headers.get(ACTION_NOT_FOUND_HEADER) === "1") showReloadToast();
      return res;
    };
    window.fetch = patchedFetch;

    return () => {
      // Jangan timpa kalau sudah dibungkus pihak lain setelah kita.
      if (window.fetch === patchedFetch) window.fetch = originalFetch;
    };
  }, []);

  return null;
}
