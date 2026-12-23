"use client";

// Kado harian di section musiman dashboard. Bisa dibuka 1x per hari: tutup
// kado terlempar + ledakan konfeti, lalu isinya (tips / ucapan, lihat
// lib/seasonal-gifts.ts) tampil di popover. Setelah dibuka, klik lagi cukup
// menampilkan ulang isinya. Tiap kado menambah 1 ornamen di pohon Natal.
//
// Saat belum dibuka, kado "bergoyang" sesekali utk menarik perhatian - one-shot
// tiap 8 detik, dan hanya selama user aktif (watchActivity), bukan animasi
// CSS infinite.

import { useEffect, useRef, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { loadSeasonalFx, runSeasonalFx, type Season } from "@/lib/seasonal";
import { playOnce, watchActivity } from "@/lib/seasonal-activity";
import { giftFor } from "@/lib/seasonal-gifts";
import { cn } from "@/lib/utils";

const WIGGLE_EVERY_MS = 8000;

export function SeasonalGift({
  season,
  opened,
  openedToday,
  ornamentAdded,
  onOpen,
  className,
}: {
  season: Season;
  /** Riwayat tanggal kado dibuka (lib/seasonal-gifts readOpened). */
  opened: string[];
  openedToday: boolean;
  /** Pembukaan ini menambah ornamen di pohon (pohon belum penuh). */
  ornamentAdded: boolean;
  onOpen: () => void;
  className?: string;
}) {
  const [popover, setPopover] = useState(false);
  const [justOpened, setJustOpened] = useState(false);
  const boxRef = useRef<SVGGElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const gift = giftFor(season, opened);

  // Goyang sesekali selama belum dibuka & user aktif
  useEffect(() => {
    if (openedToday) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const wiggle = () => boxRef.current && playOnce(boxRef.current, "data-wiggle");
    const unwatch = watchActivity({
      onActive: () => {
        clearInterval(timer);
        timer = setInterval(wiggle, WIGGLE_EVERY_MS);
      },
      onIdle: () => clearInterval(timer),
    });
    return () => {
      unwatch();
      clearInterval(timer);
    };
  }, [openedToday]);

  const openGift = () => {
    onOpen();
    setJustOpened(true);
    const r = btnRef.current?.getBoundingClientRect();
    if (r) runSeasonalFx((fx) => fx.giftBurst(r.left + r.width / 2, r.top + r.height * 0.35));
    // beri waktu tutup kado terlempar dulu, baru isinya muncul
    setTimeout(() => setPopover(true), 350);
  };

  const lastDay = new Date().getMonth() === 0 && new Date().getDate() === 6;

  return (
    <Popover
      open={popover}
      onOpenChange={(open) => {
        if (open && !openedToday) return openGift(); // buka kado dulu
        setPopover(open);
      }}
    >
      <PopoverTrigger asChild>
        <button
          ref={btnRef}
          type="button"
          onPointerEnter={() => void loadSeasonalFx().catch(() => {})}
          onFocus={() => void loadSeasonalFx().catch(() => {})}
          aria-label={openedToday ? "Lihat kado hari ini" : "Buka kado hari ini"}
          className={cn(
            "group relative flex shrink-0 flex-col items-center gap-0.5 rounded-lg p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          <svg
            viewBox="0 0 48 48"
            aria-hidden
            className="size-12 overflow-visible transition-transform duration-200 group-hover:-translate-y-0.5 sm:size-14"
          >
            <g ref={boxRef} className="seasonal-gift-box" data-open={openedToday ? "" : undefined}>
              {/* cahaya dari dalam kado (saat terbuka) */}
              <g className="seasonal-gift-glow">
                <path d="M24 6 L25.6 13 L32 14.5 L25.6 16 L24 23 L22.4 16 L16 14.5 L22.4 13 Z" fill="#fde68a" />
              </g>
              {/* badan kado */}
              <rect x="7" y="21" width="34" height="23" rx="2" fill="#dc2626" />
              <rect x="7" y="21" width="34" height="4" fill="#b91c1c" />
              <rect x="21" y="21" width="6" height="23" fill="#facc15" />
              {/* tutup + pita */}
              <g className="seasonal-gift-lid">
                <rect x="4" y="14" width="40" height="8" rx="2" fill="#ef4444" />
                <rect x="21" y="14" width="6" height="8" fill="#fde047" />
                <path d="M24 14 C19 6 11 7 13 11.5 C14.5 14 20 14 24 14 Z" fill="#facc15" />
                <path d="M24 14 C29 6 37 7 35 11.5 C33.5 14 28 14 24 14 Z" fill="#facc15" />
                <circle cx="24" cy="13.5" r="2.2" fill="#eab308" />
              </g>
            </g>
          </svg>
          {!openedToday && (
            <span className="absolute right-0.5 top-0.5 size-2.5 rounded-full border-2 border-card bg-primary" />
          )}
          <span className="hidden text-[11px] font-medium text-muted-foreground sm:block">
            {openedToday ? "Kado hari ini" : "Buka kado!"}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72">
        <div className="flex gap-3">
          <span className="text-3xl leading-none" aria-hidden>
            {gift.emoji}
          </span>
          <div className="min-w-0 space-y-1">
            <p className="font-semibold leading-snug">{gift.title}</p>
            <p className="text-sm text-muted-foreground">{gift.body}</p>
          </div>
        </div>
        <p className="mt-3 border-t pt-2 text-xs text-muted-foreground">
          {justOpened && ornamentAdded
            ? "🎄 +1 ornamen baru di pohonmu! "
            : ""}
          {lastDay ? "Ini kado terakhir musim ini." : "Kado berikutnya bisa dibuka besok."}
        </p>
      </PopoverContent>
    </Popover>
  );
}
