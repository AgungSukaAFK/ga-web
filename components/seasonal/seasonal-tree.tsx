"use client";

// Pohon Natal kecil dgn bintang & ornamen kelap-kelip (startTwinkle, ikut
// "kurangi gerakan" & berhenti saat user diam). Dipasang di
// section musiman dashboard (SeasonalDashboardSection). Hanya muncul selama musim Natal & dekorasi
// musiman tidak dimatikan user.

import { useEffect, useRef } from "react";
import { useSeasonal } from "@/lib/seasonal";
import { startTwinkle } from "@/lib/seasonal-activity";
import { cn } from "@/lib/utils";

// [cx, cy, warna] - ornamen tersebar di tiga tingkat daun
const ORNAMENTS: [number, number, string][] = [
  [32, 24, "#facc15"],
  [26, 34, "#ef4444"],
  [38, 36, "#3b82f6"],
  [21, 48, "#f97316"],
  [33, 50, "#facc15"],
  [44, 47, "#ef4444"],
  [17, 63, "#3b82f6"],
  [28, 64, "#ef4444"],
  [39, 62, "#f97316"],
  [49, 64, "#facc15"],
];

export function SeasonalTree({ className }: { className?: string }) {
  const { season, enabled, init } = useSeasonal();
  const show = season?.id === "natal" && enabled;
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => init(), [init]);
  useEffect(() => {
    if (!show || !ref.current) return;
    return startTwinkle(ref.current, ".seasonal-bulb", {
      intervalMs: 450,
      fraction: 0.2,
    });
  }, [show]);

  if (!show) return null;

  return (
    <div
      aria-hidden
      className={cn("no-print pointer-events-none flex justify-center", className)}
    >
      <svg ref={ref} viewBox="0 0 64 84" className="h-20 w-auto">
        {/* batang & pot */}
        <rect x="28" y="70" width="8" height="7" fill="#78350f" />
        <path d="M22 76 H42 L40 83 H24 Z" fill="#b91c1c" />
        {/* daun tiga tingkat */}
        <path d="M32 10 L48 32 H16 Z" fill="#15803d" />
        <path d="M32 20 L54 50 H10 Z" fill="#166534" />
        <path d="M32 34 L60 72 H4 Z" fill="#14532d" />
        {/* untaian hiasan */}
        <path
          d="M19 30 Q32 36 45 29 M14 47 Q32 55 50 46 M9 68 Q32 76 55 67"
          fill="none"
          stroke="#fde68a"
          strokeWidth="1.2"
          strokeDasharray="2 2"
          opacity="0.8"
        />
        {/* ornamen kelap-kelip */}
        {ORNAMENTS.map(([cx, cy, color], i) => (
          <circle
            key={i}
            cx={cx}
            cy={cy}
            r={2.6}
            fill={color}
            className="seasonal-bulb"
          />
        ))}
        {/* bintang */}
        <path
          d="M32 1 L34.4 7.2 L41 7.4 L35.8 11.4 L37.6 17.8 L32 14 L26.4 17.8 L28.2 11.4 L23 7.4 L29.6 7.2 Z"
          fill="#facc15"
          className="seasonal-bulb"
        />
      </svg>
    </div>
  );
}
