"use client";

// Topi santa kecil yg "dipakaikan" ke logo (mis. kotak ikon modul di
// sidebar). Induknya wajib `relative`. Hanya muncul selama musim Natal &
// dekorasi musiman tidak dimatikan user.
//
// `interactive` (hanya utk logo sidebar - JANGAN di dalam tombol lain spt
// team switcher): klik -> topi copot terlempar lalu jatuh kembali ke
// tempatnya (animasi one-shot, lihat .seasonal-hat-body di globals.css).

import { useEffect } from "react";
import { useSeasonal } from "@/lib/seasonal";
import { playOnce } from "@/lib/seasonal-activity";
import { cn } from "@/lib/utils";

export function SeasonalHat({
  className,
  style,
  interactive = false,
}: {
  className?: string;
  style?: React.CSSProperties;
  interactive?: boolean;
}) {
  const { season, enabled, init } = useSeasonal();
  useEffect(() => init(), [init]);

  if (season?.id !== "natal" || !enabled) return null;

  return (
    <svg
      aria-hidden
      viewBox="0 0 32 28"
      className={cn(
        "no-print pointer-events-none absolute -right-2 -top-2.5 size-5 rotate-[18deg] overflow-visible drop-shadow-sm",
        interactive && "pointer-events-auto cursor-pointer",
        className,
      )}
      style={style}
      onClick={
        interactive
          ? (e) => {
              const body = e.currentTarget.firstElementChild;
              if (body) playOnce(body, "data-fall");
            }
          : undefined
      }
    >
      <g className="seasonal-hat-body">
        {/* badan topi */}
        <path d="M5 21 C7 11 13 4 22 4 C25 4 27 7 27.5 11 L23 11 C22 9 20 8.5 18 10 C15 13 14 17 14 21 Z" fill="#dc2626" />
        {/* lipatan kain */}
        <path d="M18 10 C15 13 14 17 14 21 L11 21 C12 16 14 12 18 10 Z" fill="#b91c1c" />
        {/* pompom */}
        <circle cx="26.5" cy="12.5" r="3.5" fill="#f8fafc" stroke="#e2e8f0" strokeWidth="0.6" />
        {/* bulu putih bawah */}
        <rect x="2.5" y="19.5" width="23" height="6" rx="3" fill="#f8fafc" stroke="#e2e8f0" strokeWidth="0.6" />
      </g>
    </svg>
  );
}
