"use client";

// Efek musiman layar penuh (lampu + salju). Dimuat lazy oleh SeasonalDecor
// HANYA selama musim aktif & dekorasi menyala, jadi di luar musim kodenya
// tidak ikut terunduh.
//
// Catatan performa (app dibuka seharian, jadi efek harus nyaris gratis):
// - Lampu: elemen HTML biasa, kabel = 1 background SVG berulang. Kelip
//   TIDAK pakai animasi CSS infinite (itu memaksa hitung ulang style tiap
//   frame), tapi startTwinkle: ~3x/detik menukar atribut beberapa bohlam.
// - Salju: canvas resolusi 1x (kepingan kecil, retina tidak perlu), dibatasi
//   30fps, digambar per kelompok alpha (3x fill per frame, bukan per
//   kepingan). Mati di perangkat lemah / mode hemat data / "kurangi gerakan".
// - Interaksi: bohlam bisa diklik (ganti warna, 5x cepat = mode pesta) &
//   salju sedikit menyingkir dari kursor. Keduanya tanpa state React / loop
//   tambahan.
// - Semua efek berhenti saat tab tersembunyi & saat user diam 60 detik,
//   lanjut lagi begitu ada input (lib/seasonal-activity.ts).

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { playOnce, startTwinkle, watchActivity } from "@/lib/seasonal-activity";

// ---------------------------------------------------------------- Lampu --

const LIGHT_SPACING = 44; // samakan dgn lebar ruas di .seasonal-lights (globals.css)
const LIGHT_COLORS = 5; // jumlah warna bohlam (data-c 0..4 di globals.css)
const PARTY_CLICKS = 5; // klik bohlam sebanyak ini dalam PARTY_WINDOW_MS...
const PARTY_WINDOW_MS = 2500;
const PARTY_MS = 3200; // ...-> "mode pesta" (semua lampu berkedip) selama ini

// Bohlam bisa diklik (hanya perangkat mouse - di layar sentuh lampu tetap
// tembus klik supaya tidak "mencuri" tap ke topbar; lihat globals.css):
// klik -> ganti warna + pop. PARTY_CLICKS klik cepat -> mode pesta.
// Satu listener delegasi di untaian, tanpa state React (tidak re-render).
function useLightClicks(ref: React.RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let clicks: number[] = [];
    let partyTimer: ReturnType<typeof setTimeout> | undefined;

    const onDown = (e: PointerEvent) => {
      const bulb = (e.target as Element).closest("span");
      if (!bulb || bulb.parentElement !== root) return;
      const index = Array.prototype.indexOf.call(root.children, bulb);
      const current = Number(bulb.getAttribute("data-c") ?? index % LIGHT_COLORS);
      bulb.setAttribute("data-c", String((current + 1) % LIGHT_COLORS));
      bulb.removeAttribute("data-dim");
      playOnce(bulb, "data-pop");

      const now = performance.now();
      clicks = clicks.filter((t) => now - t < PARTY_WINDOW_MS);
      clicks.push(now);
      if (clicks.length >= PARTY_CLICKS && !root.hasAttribute("data-party")) {
        clicks = [];
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        root.setAttribute("data-party", "");
        partyTimer = setTimeout(() => root.removeAttribute("data-party"), PARTY_MS);
      }
    };

    root.addEventListener("pointerdown", onDown);
    return () => {
      root.removeEventListener("pointerdown", onDown);
      clearTimeout(partyTimer);
    };
  }, [ref]);
}

function StringLights() {
  const [count, setCount] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

  useLightClicks(ref);
  useEffect(() => {
    if (!ref.current) return;
    return startTwinkle(ref.current, "span", { intervalMs: 300, fraction: 0.1 });
  }, []);

  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const update = () =>
      setCount(Math.ceil(window.innerWidth / LIGHT_SPACING) + 1);
    const onResize = () => {
      clearTimeout(t);
      t = setTimeout(update, 150);
    };
    update();
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  return (
    <div ref={ref} aria-hidden className="seasonal-lights no-print">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Salju --

const FRAME_MS = 1000 / 30;
const FLAKE_DENSITY = 1 / 28000; // kepingan per px² layar
const MAX_FLAKES = 70;
const ALPHA_BUCKETS = [0.35, 0.6, 0.9];
// Salju menyingkir pelan dari kursor (sengaja halus, bukan "terlempar").
// Hanya mouse (di layar sentuh tidak ada kursor yg melayang).
const REPEL_RADIUS = 60;
const REPEL_FORCE = 120; // px/detik di pusat kursor, melemah ke tepi radius

type Flake = {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
};

function canRunSnow() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return false;
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean };
    deviceMemory?: number;
  };
  if (nav.connection?.saveData) return false;
  if ((nav.deviceMemory ?? 8) <= 2) return false;
  if ((nav.hardwareConcurrency ?? 8) <= 2) return false;
  return true;
}

function Snowfall({ dark }: { dark: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    // Latar terang: kepingan abu kebiruan (putih tidak terlihat di atas putih)
    const color = dark ? "rgb(255 255 255)" : "rgb(148 163 184)";
    const alphaScale = dark ? 0.8 : 0.6;

    let width = 0;
    let height = 0;
    let buckets: Flake[][] = [];
    let raf = 0;
    let running = false;
    let last = 0;
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let pointerX = -1e4;
    let pointerY = -1e4;

    const makeFlake = (y?: number): Flake => ({
      x: Math.random() * width,
      y: y ?? Math.random() * height,
      r: 1 + Math.random() * 2.2,
      speed: 18 + Math.random() * 30, // px/detik
      drift: 8 + Math.random() * 16,
      phase: Math.random() * Math.PI * 2,
    });

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width; // 1x: kepingan kecil, retina tidak perlu
      canvas.height = height;
      ctx.fillStyle = color; // ganti ukuran canvas me-reset state context
      const count = Math.min(
        MAX_FLAKES,
        Math.round(width * height * FLAKE_DENSITY),
      );
      buckets = ALPHA_BUCKETS.map(() => []);
      for (let i = 0; i < count; i++)
        buckets[i % ALPHA_BUCKETS.length].push(makeFlake());
    };

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const elapsed = now - last;
      if (elapsed < FRAME_MS - 2) return; // batasi ~30fps
      const dt = Math.min(elapsed / 1000, 0.1);
      last = now;

      ctx.clearRect(0, 0, width, height);
      for (let b = 0; b < buckets.length; b++) {
        ctx.globalAlpha = ALPHA_BUCKETS[b] * alphaScale;
        ctx.beginPath();
        for (const f of buckets[b]) {
          f.y += f.speed * dt;
          f.phase += dt;
          if (f.y - f.r > height) Object.assign(f, makeFlake(-f.r * 2));
          let x = f.x + Math.sin(f.phase) * f.drift;
          const dx = x - pointerX;
          const dy = f.y - pointerY;
          const d2 = dx * dx + dy * dy;
          if (d2 < REPEL_RADIUS * REPEL_RADIUS && d2 > 0.01) {
            const d = Math.sqrt(d2);
            const push = (1 - d / REPEL_RADIUS) * REPEL_FORCE * dt;
            f.x += (dx / d) * push;
            f.y += (dy / d) * push;
            x += (dx / d) * push;
          }
          ctx.moveTo(x + f.r, f.y);
          ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    };

    const start = () => {
      if (running) return;
      running = true;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };
    // Tab tersembunyi / user diam -> berhenti & dibersihkan (bukan membeku)
    const stop = () => {
      running = false;
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, width, height);
    };
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(resize, 150);
    };

    // Cuma menyimpan posisi (tanpa kerja lain); dipakai di frame berikutnya.
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointerX = e.clientX;
      pointerY = e.clientY;
    };
    const onPointerOut = (e: PointerEvent) => {
      if (e.relatedTarget) return; // masih di dalam halaman
      pointerX = pointerY = -1e4;
    };

    resize();
    const unwatch = watchActivity({ onActive: start, onIdle: stop });
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    document.addEventListener("pointerout", onPointerOut, { passive: true });

    return () => {
      unwatch();
      stop();
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      document.removeEventListener("pointerout", onPointerOut);
    };
  }, [dark]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="no-print pointer-events-none fixed inset-0 z-[45] h-full w-full"
    />
  );
}

// --------------------------------------------------------------- Export --

export default function SeasonalEffects({ season }: { season: "natal" }) {
  const { resolvedTheme } = useTheme();
  const [snow, setSnow] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setSnow(canRunSnow());
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const dark =
    resolvedTheme === "dark" ||
    resolvedTheme === "soft-dark" ||
    resolvedTheme === "natal";

  if (season !== "natal") return null;
  return (
    <>
      <StringLights />
      {snow && <Snowfall dark={dark} />}
    </>
  );
}
