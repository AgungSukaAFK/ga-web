// Efek partikel sekali-pakai utk dekorasi musiman: kembang api, percikan
// bintang, dan ledakan kado. Modul ini SENGAJA dimuat lazy (lihat
// loadSeasonalFx) - baru diunduh saat user pertama kali mengarahkan kursor /
// mengklik elemen musiman, jadi tidak menambah beban halaman.
//
// Catatan performa:
// - 1 <canvas> fixed (pointer-events none) dipakai bersama semua efek; baru
//   dibuat saat ada partikel & langsung dilepas begitu partikel habis, jadi
//   saat tidak ada efek biayanya nol (tidak ada loop rAF yg menganggur).
// - Jumlah partikel dibatasi (MAX_PARTICLES, lebih kecil di perangkat lemah):
//   spam klik tidak bisa membuat frame berat, partikel baru dibuang saja.
// - Resolusi maks 1.5x DPR (partikel kecil & bergerak, beda tak terlihat).
// - "Kurangi gerakan" aktif -> semua fungsi no-op.

type Kind = "spark" | "rocket" | "paper" | "star";

type Particle = {
  kind: Kind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  drag: number;
  gravity: number;
  size: number;
  color: string;
  age: number;
  life: number;
  delay: number;
  // paper: rotasi & flip; rocket: titik ledak
  rot: number;
  vrot: number;
  flip: number;
  tx: number;
  ty: number;
  palette?: string[];
};

const FIREWORK_PALETTES = [
  ["#facc15", "#fde68a", "#ffffff"],
  ["#ef4444", "#fca5a5", "#facc15"],
  ["#22c55e", "#86efac", "#ffffff"],
  ["#3b82f6", "#93c5fd", "#e0f2fe"],
  ["#a855f7", "#f0abfc", "#ffffff"],
  ["#f97316", "#fdba74", "#facc15"],
];
const PAPER_COLORS = ["#ef4444", "#22c55e", "#facc15", "#3b82f6", "#f97316", "#ffffff"];
const STAR_COLORS = ["#facc15", "#fde68a", "#fff7cc"];

let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let particles: Particle[] = [];
let raf: number | null = null;
let last = 0;
let dpr = 1;
let maxParticles = 0;

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

function reducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function limit() {
  if (!maxParticles) {
    const nav = navigator as Navigator & { deviceMemory?: number };
    const weak =
      (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
    maxParticles = weak ? 260 : 520;
  }
  return maxParticles;
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}

function ensureCanvas() {
  if (canvas) return;
  canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "no-print";
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: "100vw",
    height: "100vh",
    pointerEvents: "none",
    zIndex: "60",
  } satisfies Partial<CSSStyleDeclaration>);
  document.body.appendChild(canvas);
  ctx = canvas.getContext("2d");
  resize();
  window.addEventListener("resize", resize, { passive: true });
}

function teardown() {
  if (raf !== null) cancelAnimationFrame(raf);
  raf = null;
  window.removeEventListener("resize", resize);
  canvas?.remove();
  canvas = null;
  ctx = null;
  particles = [];
}

function add(p: Partial<Particle> & Pick<Particle, "kind" | "x" | "y">) {
  if (particles.length >= limit()) return;
  particles.push({
    vx: 0,
    vy: 0,
    drag: 0,
    gravity: 0,
    size: 2,
    color: "#fff",
    age: 0,
    life: 1,
    delay: 0,
    rot: 0,
    vrot: 0,
    flip: 0,
    tx: 0,
    ty: 0,
    ...p,
  });
}

function explode(x: number, y: number, palette: string[]) {
  const H = window.innerHeight;
  const base = Math.min(H, 900) * rand(0.55, 0.75);
  const count = particles.length > limit() * 0.6 ? 36 : 64;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + rand(-0.08, 0.08);
    const s = base * rand(0.45, 1);
    add({
      kind: "spark",
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      drag: rand(2.4, 3),
      gravity: H * 0.22,
      size: rand(1.6, 2.4),
      color: pick(palette),
      life: rand(1.1, 1.7),
    });
  }
}

function step(now: number) {
  if (!ctx || !canvas) return;
  const dt = Math.min(0.033, (now - last) / 1000 || 0.016);
  last = now;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineCap = "round";

  const alive: Particle[] = [];
  const pending: [number, number, string[]][] = [];

  for (const p of particles) {
    if (p.delay > 0) {
      p.delay -= dt;
      alive.push(p);
      continue;
    }
    p.age += dt;

    if (p.kind === "rocket") {
      const t = Math.min(1, p.age / p.life);
      const e = 1 - Math.pow(1 - t, 3); // easeOutCubic: melambat saat sampai
      const px = p.x + (p.tx - p.x) * e;
      const py = p.y + (p.ty - p.y) * e; // x, y = titik luncur (tetap)
      if (t >= 1) {
        pending.push([p.tx, p.ty, p.palette ?? FIREWORK_PALETTES[0]]);
        continue;
      }
      alive.push(p);
      const tail = 14 * (1 - t);
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = "#fde68a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, py + tail);
      ctx.lineTo(px, py);
      ctx.stroke();
      continue;
    }

    const k = Math.exp(-p.drag * dt);
    p.vx *= k;
    p.vy = p.vy * k + p.gravity * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.age >= p.life) continue;
    alive.push(p);

    const t = p.age / p.life;
    let alpha = t < 0.65 ? 1 : 1 - (t - 0.65) / 0.35;

    if (p.kind === "spark") {
      if (t > 0.55 && Math.random() < 0.3) alpha *= 0.3; // kelip sebelum padam
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.beginPath();
      ctx.moveTo(p.x - p.vx * 0.035, p.y - p.vy * 0.035);
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (p.kind === "star") {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      const s = p.size * (1 - t * 0.5);
      ctx.beginPath(); // bintang 4 sudut (belah ketupat ramping)
      ctx.moveTo(p.x, p.y - s);
      ctx.lineTo(p.x + s * 0.35, p.y);
      ctx.lineTo(p.x, p.y + s);
      ctx.lineTo(p.x - s * 0.35, p.y);
      ctx.closePath();
      ctx.moveTo(p.x - s, p.y);
      ctx.lineTo(p.x, p.y + s * 0.35);
      ctx.lineTo(p.x + s, p.y);
      ctx.lineTo(p.x, p.y - s * 0.35);
      ctx.closePath();
      ctx.fill();
    } else {
      p.rot += p.vrot * dt;
      p.flip += dt * 9;
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.scale(Math.cos(p.flip), 1);
      ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6);
      ctx.restore();
    }
  }
  particles = alive;
  for (const [x, y, pal] of pending) explode(x, y, pal);

  if (particles.length === 0) {
    teardown();
    return;
  }
  raf = requestAnimationFrame(step);
}

function run() {
  if (raf === null) {
    last = performance.now();
    raf = requestAnimationFrame(step);
  }
}

/** Kembang api: roket naik dari bawah layar lalu meledak di (x, y). */
export function firework(x: number, y: number, delay = 0) {
  if (reducedMotion()) return;
  ensureCanvas();
  const H = window.innerHeight;
  add({
    kind: "rocket",
    x: x + rand(-40, 40),
    y: H + 10, // titik luncur di bawah layar
    tx: x,
    ty: y,
    life: rand(0.55, 0.75),
    delay,
    palette: pick(FIREWORK_PALETTES),
  });
  run();
}

/** Pertunjukan kembang api acak di bagian atas layar (pergantian tahun). */
export function fireworksShow(count = 8, durationMs = 4000) {
  if (reducedMotion()) return;
  const W = window.innerWidth;
  const H = window.innerHeight;
  for (let i = 0; i < count; i++) {
    firework(
      rand(W * 0.15, W * 0.85),
      rand(H * 0.15, H * 0.5),
      (i / count) * (durationMs / 1000) + rand(0, 0.25),
    );
  }
}

/** Percikan bintang emas kecil di (x, y), mis. saat bintang pohon diklik. */
export function sparkle(x: number, y: number) {
  if (reducedMotion()) return;
  ensureCanvas();
  for (let i = 0; i < 16; i++) {
    const a = rand(0, Math.PI * 2);
    const s = rand(60, 170);
    add({
      kind: "star",
      x,
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s - 40,
      drag: 3.2,
      gravity: 140,
      size: rand(3, 6),
      color: pick(STAR_COLORS),
      life: rand(0.6, 1),
    });
  }
  run();
}

/** Ledakan kado: kertas warna-warni + bintang menyembur ke atas dari (x, y). */
export function giftBurst(x: number, y: number) {
  if (reducedMotion()) return;
  ensureCanvas();
  const H = window.innerHeight;
  for (let i = 0; i < 46; i++) {
    const a = rand(-Math.PI * 0.85, -Math.PI * 0.15); // kipas ke atas
    const s = rand(260, 560);
    const star = i % 4 === 0;
    add({
      kind: star ? "star" : "paper",
      x: x + rand(-8, 8),
      y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      drag: star ? 3 : rand(3.4, 4.2),
      gravity: H * 0.5,
      size: star ? rand(4, 7) : rand(6, 10),
      color: star ? pick(STAR_COLORS) : pick(PAPER_COLORS),
      life: rand(1.4, 2.2),
      rot: rand(0, Math.PI * 2),
      vrot: rand(-8, 8),
      flip: rand(0, Math.PI * 2),
    });
  }
  run();
}
