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
// - Semua efek berhenti saat tab tersembunyi & saat user diam 60 detik,
//   lanjut lagi begitu ada input (lib/seasonal-activity.ts).

import { useEffect, useRef, useState } from "react";
import { useTheme } from "next-themes";
import { startTwinkle, watchActivity } from "@/lib/seasonal-activity";

// ---------------------------------------------------------------- Lampu --

const LIGHT_SPACING = 44; // samakan dgn lebar ruas di .seasonal-lights (globals.css)

function StringLights() {
  const [count, setCount] = useState(0);
  const ref = useRef<HTMLDivElement>(null);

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
          const x = f.x + Math.sin(f.phase) * f.drift;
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

    resize();
    const unwatch = watchActivity({ onActive: start, onIdle: stop });
    window.addEventListener("resize", onResize, { passive: true });

    return () => {
      unwatch();
      stop();
      clearTimeout(resizeTimer);
      window.removeEventListener("resize", onResize);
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
