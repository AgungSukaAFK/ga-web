"use client";

// Penjaga aktivitas utk efek musiman: efek hanya jalan saat tab terlihat &
// user aktif. Diam IDLE_MS (tanpa mouse/keyboard/scroll/sentuh) atau tab
// disembunyikan -> semua efek berhenti; ada input lagi -> lanjut.
//
// Satu set event listener dipakai bersama semua efek (singleton), handler-nya
// di-throttle 1x/detik supaya pointermove tidak membebani.

const IDLE_MS = 60_000;
const INPUT_EVENTS = [
  "pointermove",
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
  "scroll",
] as const;

type Listener = { onActive: () => void; onIdle: () => void };

const listeners = new Set<Listener>();
let active = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let lastPoke = 0;

function goIdle() {
  clearTimeout(idleTimer);
  if (!active) return;
  active = false;
  listeners.forEach((l) => l.onIdle());
}

function poke() {
  if (document.hidden) return;
  const now = performance.now();
  if (active && now - lastPoke < 1000) return;
  lastPoke = now;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(goIdle, IDLE_MS);
  if (!active) {
    active = true;
    listeners.forEach((l) => l.onActive());
  }
}

function onVisibility() {
  if (document.hidden) goIdle();
  else poke();
}

function attach() {
  for (const e of INPUT_EVENTS)
    window.addEventListener(e, poke, { passive: true, capture: true });
  document.addEventListener("visibilitychange", onVisibility);
}

function detach() {
  for (const e of INPUT_EVENTS)
    window.removeEventListener(e, poke, { capture: true });
  document.removeEventListener("visibilitychange", onVisibility);
  clearTimeout(idleTimer);
  active = false;
}

/** Daftarkan efek; `onActive` langsung dipanggil kalau user sedang aktif. */
export function watchActivity(listener: Listener) {
  if (listeners.size === 0) attach();
  listeners.add(listener);
  if (active) listener.onActive();
  else poke(); // anggap baru dimuat = user aktif
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) detach();
  };
}

/**
 * Putar animasi CSS sekali-jalan (one-shot) pada `el` dgn memasang atribut
 * `attr` (gaya @keyframes-nya di globals.css), lalu melepasnya saat selesai.
 * Klik beruntun me-restart animasi. Tidak ada animasi infinite.
 */
export function playOnce(el: Element, attr = "data-play") {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  el.removeAttribute(attr);
  void el.getBoundingClientRect(); // paksa reflow supaya animasi mulai ulang
  el.setAttribute(attr, "");
  const done = (e: Event) => {
    if (e.target !== el) return; // abaikan animasi anak yg ikut bubbling
    el.removeAttribute(attr);
    el.removeEventListener("animationend", done);
    el.removeEventListener("animationcancel", done);
  };
  el.addEventListener("animationend", done);
  el.addEventListener("animationcancel", done);
}

/**
 * Kelap-kelip murah: tiap `intervalMs`, sebagian kecil elemen `selector` di
 * dalam `root` diredupkan/dinyalakan lewat atribut `data-dim` (gaya di
 * globals.css). Tanpa animasi CSS infinite, jadi browser tidak menghitung
 * ulang style tiap frame - cuma ~3x/detik utk beberapa elemen.
 */
export function startTwinkle(
  root: Element,
  selector: string,
  { intervalMs = 350, fraction = 0.12 } = {},
) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    return () => {};

  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => {
    const items = root.querySelectorAll(selector);
    const n = Math.max(1, Math.round(items.length * fraction));
    for (let i = 0; i < n; i++) {
      const el = items[Math.floor(Math.random() * items.length)];
      el?.toggleAttribute("data-dim");
    }
  };
  const unwatch = watchActivity({
    onActive: () => {
      clearInterval(timer);
      timer = setInterval(tick, intervalMs);
    },
    onIdle: () => clearInterval(timer),
  });
  return () => {
    unwatch();
    clearInterval(timer);
  };
}
