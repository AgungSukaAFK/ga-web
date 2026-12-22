"use client";

/**
 * lib/sidebar/menu-order.ts
 *
 * Preferensi urutan sidebar lewat mode "Atur": urutan grup (Admin, Menu,
 * Petty Cash, About) & urutan item di tiap grup. Sama seperti
 * menu-visibility.ts, disimpan per-device di localStorage - BUKAN di
 * database.
 *
 * Yang disimpan cuma daftar kunci (label grup / url item). Menu yang belum
 * ada di daftar tersimpan (mis. menu baru, atau hak akses berubah) tetap
 * tampil, disisipkan setelah tetangganya di urutan bawaan - lihat applyOrder.
 */

import { useEffect, useState } from "react";

export type MenuOrder = {
  /** Urutan label grup. */
  groups?: string[];
  /** groupLabel -> urutan url item. */
  items?: Record<string, string[]>;
};

const STORAGE_KEY = "ga-sidebar-menu-order";
const CHANGE_EVENT = "ga-sidebar-menu-order-changed";

function loadMenuOrder(): MenuOrder {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveMenuOrder(order: MenuOrder) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(order));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  } catch {
    // abaikan (mis. localStorage penuh / diblokir)
  }
}

/**
 * Urutkan `list` sesuai kunci tersimpan. Item yang kuncinya tidak ada di
 * `saved` disisipkan tepat setelah item sebelumnya di urutan bawaan (atau di
 * paling atas kalau tidak ada).
 */
export function applyOrder<T>(
  list: readonly T[],
  getKey: (item: T) => string,
  saved?: readonly string[],
): T[] {
  if (!saved?.length) return [...list];
  const byKey = new Map(list.map((item) => [getKey(item), item]));
  const result: T[] = [];
  for (const key of saved) {
    const item = byKey.get(key);
    if (item !== undefined && !result.includes(item)) result.push(item);
  }
  list.forEach((item, i) => {
    if (result.includes(item)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j--) {
      const idx = result.indexOf(list[j]);
      if (idx !== -1) {
        at = idx + 1;
        break;
      }
    }
    result.splice(at, 0, item);
  });
  return result;
}

/**
 * Pindahkan `from` ke posisi `to`: digeser ke bawah -> jatuh setelah `to`,
 * ke atas -> sebelum `to` (sama dengan garis penanda saat drag).
 */
export function moveKey(
  keys: readonly string[],
  from: string,
  to: string,
): string[] {
  const fromIdx = keys.indexOf(from);
  const toIdx = keys.indexOf(to);
  const next = [...keys];
  if (fromIdx === -1 || toIdx === -1 || from === to) return next;
  next.splice(fromIdx, 1);
  next.splice(toIdx, 0, from);
  return next;
}

/** Geser satu langkah ke atas (-1) / bawah (+1). */
export function stepKey(
  keys: readonly string[],
  key: string,
  dir: -1 | 1,
): string[] {
  const idx = keys.indexOf(key);
  const target = keys[idx + dir];
  return idx === -1 || target === undefined
    ? [...keys]
    : moveKey(keys, key, target);
}

// Kunci tersimpan yang sedang tidak tampil (mis. grup kosong utk role ini)
// tetap dibawa supaya tidak hilang dari preferensi.
function keepUnknown(next: string[], prev?: string[]): string[] {
  return [...next, ...(prev ?? []).filter((k) => !next.includes(k))];
}

/**
 * Hook urutan sidebar. Tersinkron antar komponen (custom event) & antar tab
 * (storage event bawaan browser). Nilai asli dibaca setelah mount supaya
 * tidak mismatch hidrasi SSR.
 */
export function useSidebarMenuOrder() {
  const [order, setOrder] = useState<MenuOrder>({});

  useEffect(() => {
    const sync = () => setOrder(loadMenuOrder());
    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = (fn: (prev: MenuOrder) => MenuOrder) => {
    const next = fn(loadMenuOrder());
    saveMenuOrder(next);
    setOrder(next);
  };

  return {
    order,
    setGroupOrder: (labels: string[]) =>
      update((o) => ({ ...o, groups: keepUnknown(labels, o.groups) })),
    resetGroupOrder: () =>
      update((o) => {
        const { groups: _omit, ...rest } = o;
        return rest;
      }),
    setItemOrder: (groupLabel: string, urls: string[]) =>
      update((o) => ({
        ...o,
        items: {
          ...o.items,
          [groupLabel]: keepUnknown(urls, o.items?.[groupLabel]),
        },
      })),
    resetItemOrder: (groupLabel: string) =>
      update((o) => {
        const items = { ...o.items };
        delete items[groupLabel];
        return { ...o, items };
      }),
  };
}
