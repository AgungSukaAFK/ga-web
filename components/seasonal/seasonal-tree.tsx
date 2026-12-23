"use client";

// Pohon Natal kecil dgn bintang & ornamen kelap-kelip (startTwinkle, ikut
// "kurangi gerakan" & berhenti saat user diam). Dipasang di section musiman
// dashboard (SeasonalDashboardSection). Hanya muncul selama musim Natal &
// dekorasi musiman tidak dimatikan user.
//
// Mode `interactive` (hiasan, mouse/sentuh saja - kado di sebelahnya yg
// bisa diakses keyboard):
// - klik ornamen -> berayun
// - klik daun    -> pohon bergoyang, semua ornamen ikut berayun
// - klik bintang -> bintang berputar + percikan bintang emas, ornamen menyala
// Semua animasi one-shot (playOnce), satu listener delegasi di <svg>.
// `ornaments` = jumlah ornamen yg tampil (bertambah tiap kado harian dibuka);
// ornamen yg baru bertambah muncul dgn animasi "pop".

import { useEffect, useRef } from "react";
import { runSeasonalFx, loadSeasonalFx, useSeasonal } from "@/lib/seasonal";
import { playOnce, startTwinkle } from "@/lib/seasonal-activity";
import { cn } from "@/lib/utils";

// [cx, cy, warna] - urutan = urutan muncul. 4 pertama sengaja menyebar
// (atas, tengah, kiri & kanan bawah) supaya pohon tetap seimbang.
export const ORNAMENTS: [number, number, string][] = [
  [32, 24, "#facc15"],
  [33, 50, "#facc15"],
  [17, 63, "#3b82f6"],
  [49, 64, "#facc15"],
  [26, 34, "#ef4444"],
  [44, 47, "#ef4444"],
  [28, 64, "#ef4444"],
  [38, 36, "#3b82f6"],
  [21, 48, "#f97316"],
  [39, 62, "#f97316"],
];

export function SeasonalTree({
  className,
  interactive = false,
  ornaments = ORNAMENTS.length,
}: {
  className?: string;
  interactive?: boolean;
  ornaments?: number;
}) {
  const { season, enabled, init } = useSeasonal();
  const show = season?.id === "natal" && enabled;
  const ref = useRef<SVGSVGElement>(null);
  const prevCount = useRef<number | null>(null);

  useEffect(() => init(), [init]);
  useEffect(() => {
    if (!show || !ref.current) return;
    return startTwinkle(ref.current, ".seasonal-bulb", {
      intervalMs: 450,
      fraction: 0.2,
    });
  }, [show]);

  // Ornamen baru (jumlah bertambah setelah tampil) -> animasi pop
  useEffect(() => {
    const prev = prevCount.current;
    prevCount.current = ornaments;
    if (prev === null || ornaments <= prev || !ref.current) return;
    const el = ref.current.querySelector(`[data-orn="${ornaments - 1}"]`);
    if (el) playOnce(el, "data-new");
  }, [ornaments, show]);

  if (!show) return null;

  const swingAll = (svg: SVGSVGElement) =>
    svg.querySelectorAll("[data-orn]").forEach((el, i) => {
      setTimeout(() => playOnce(el, "data-swing"), i * 45);
    });

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = e.currentTarget;
    const target = e.target as Element;
    const orn = target.closest("[data-orn]");
    if (orn) return playOnce(orn, "data-swing");
    const star = target.closest("[data-star]");
    if (star) {
      playOnce(star, "data-spin");
      svg
        .querySelectorAll(".seasonal-bulb")
        .forEach((el) => el.removeAttribute("data-dim"));
      const r = star.getBoundingClientRect();
      runSeasonalFx((fx) => fx.sparkle(r.left + r.width / 2, r.top + r.height / 2));
      return;
    }
    if (target.closest("[data-leaf]")) {
      const body = svg.querySelector("[data-tree-body]");
      if (body) playOnce(body, "data-shake");
      swingAll(svg);
    }
  };

  return (
    <div
      aria-hidden
      className={cn(
        "no-print flex justify-center",
        !interactive && "pointer-events-none",
        className,
      )}
    >
      <svg
        ref={ref}
        viewBox="0 0 64 84"
        className={cn("h-20 w-auto overflow-visible", interactive && "seasonal-tree-interactive")}
        onClick={interactive ? onClick : undefined}
        onPointerEnter={interactive ? () => void loadSeasonalFx().catch(() => {}) : undefined}
        // klik beruntun = double/triple-click -> cegah browser memblok teks
        // di sekitarnya
        onMouseDown={interactive ? (e) => e.detail > 1 && e.preventDefault() : undefined}
      >
        {/* batang & pot */}
        <rect x="28" y="70" width="8" height="7" fill="#78350f" />
        <path d="M22 76 H42 L40 83 H24 Z" fill="#b91c1c" />
        <g data-tree-body className="seasonal-tree-body">
          {/* daun tiga tingkat */}
          <g data-leaf>
            <path d="M32 10 L48 32 H16 Z" fill="#15803d" />
            <path d="M32 20 L54 50 H10 Z" fill="#166534" />
            <path d="M32 34 L60 72 H4 Z" fill="#14532d" />
          </g>
          {/* untaian hiasan */}
          <path
            d="M19 30 Q32 36 45 29 M14 47 Q32 55 50 46 M9 68 Q32 76 55 67"
            fill="none"
            stroke="#fde68a"
            strokeWidth="1.2"
            strokeDasharray="2 2"
            opacity="0.8"
            pointerEvents="none"
          />
          {/* ornamen kelap-kelip */}
          {ORNAMENTS.slice(0, ornaments).map(([cx, cy, color], i) => (
            <g key={i} data-orn={i} className="seasonal-orn">
              {/* area klik lebih besar dari ornamennya (target sentuh) */}
              <circle cx={cx} cy={cy} r={5.5} fill="transparent" />
              <circle cx={cx} cy={cy} r={2.6} fill={color} className="seasonal-bulb" />
            </g>
          ))}
          {/* bintang */}
          <path
            data-star
            d="M32 1 L34.4 7.2 L41 7.4 L35.8 11.4 L37.6 17.8 L32 14 L26.4 17.8 L28.2 11.4 L23 7.4 L29.6 7.2 Z"
            fill="#facc15"
            className="seasonal-bulb seasonal-star"
          />
        </g>
      </svg>
    </div>
  );
}
