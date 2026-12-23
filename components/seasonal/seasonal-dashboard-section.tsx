"use client";

// Section musiman di dashboard (di bawah sapaan): pohon Natal interaktif +
// ucapan / hitung mundur + kado harian + jalan pintas ke mode Natal. Hanya
// muncul selama musim & dekorasi musiman menyala. Bisa disembunyikan per
// musim (tombol X, ada toast "Batalkan"); ditampilkan lagi lewat
// SeasonalSectionRestore (tombol teks kecil di kartu sapaan dashboard).
// Status di store useSeasonal.sectionHidden.
//
// Fase (lib/seasonal.ts seasonPhase):
// - Natal (s/d 25 Des): hitung mundur hari ke Natal.
// - Tahun Baru (26 Des - 6 Jan): hitung mundur ke 1 Jan (per detik saat
//   tinggal < 24 jam, selain itu per menit). Klik area kotak -> kembang api
//   di titik klik. Begitu tahun berganti (atau pertama kali dashboard dibuka
//   di tahun baru) -> pertunjukan kembang api, sekali per tahun.
// Efek partikel dimuat lazy (lib/seasonal-fx.ts) - prefetch saat kursor
// masuk ke kotak.

import { useCallback, useEffect, useState } from "react";
import { TreePine, X } from "lucide-react";
import { useTheme } from "next-themes";
import {
  loadSeasonalFx,
  runSeasonalFx,
  seasonPhase,
  useSeasonal,
  type Season,
} from "@/lib/seasonal";
import { markOpened, ornamentCount, readOpened, todayKey } from "@/lib/seasonal-gifts";
import { toast } from "@/lib/toast";
import { runViewTransition, originFromEvent } from "@/lib/view-transition";
import { ORNAMENTS, SeasonalTree } from "./seasonal-tree";
import { SeasonalGift } from "./seasonal-gift";

const NY_SHOW_STORAGE_KEY = "seasonal-ny-show"; // tahun baru yg sudah dirayakan
const DAY_MS = 86_400_000;

function natalMessage(season: Season, now: Date) {
  const christmas = new Date(season.year, 11, 25);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((christmas.getTime() - today.getTime()) / DAY_MS);

  if (days > 1) return { title: `${days} hari lagi menuju Natal`, sub: "Semoga pekerjaan akhir tahun lancar dan tidak menumpuk." };
  if (days === 1) return { title: "Besok Natal!", sub: "Jangan lupa selesaikan approval yang tertunda sebelum libur." };
  return { title: "Selamat Hari Natal!", sub: "Damai dan sukacita untuk Anda dan keluarga." };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Sisa waktu ke `target`; re-render per detik hanya saat < 24 jam. */
function NewYearCountdown({ target, onZero }: { target: number; onZero: () => void }) {
  const [left, setLeft] = useState(() => target - Date.now());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      clearTimeout(timer);
      const ms = target - Date.now();
      setLeft(ms);
      if (ms <= 0) return onZero();
      const now = Date.now();
      // selaraskan ke batas detik / menit berikutnya
      const next = ms <= DAY_MS ? 1000 - (now % 1000) : 60_000 - (now % 60_000);
      timer = setTimeout(tick, next + 10);
    };
    tick();
    // timer di tab tersembunyi diperlambat browser -> sinkron ulang saat kembali
    const onVisible = () => !document.hidden && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [target, onZero]);

  if (left <= 0) return null;
  const totalSec = Math.ceil(left / 1000);
  const d = Math.floor(totalSec / 86400);
  const h = Math.floor((totalSec % 86400) / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;

  return (
    <span role="timer" className="font-semibold tabular-nums text-primary">
      {left > DAY_MS
        ? `${d} hari ${h} jam lagi`
        : `${pad(h)}:${pad(m)}:${pad(s)}`}
    </span>
  );
}

/**
 * Tombol teks kecil utk menampilkan lagi section musiman yg sempat ditutup.
 * Sengaja tidak mencolok (teks muted 1 baris, tanpa kotak) & dipasang di
 * kartu sapaan dashboard supaya tidak menambah baris layout. Hanya muncul
 * saat section memang tersembunyi & dekorasi menyala.
 */
export function SeasonalSectionRestore({ className }: { className?: string }) {
  const { season, enabled, init, sectionHidden, setSectionHidden } = useSeasonal();
  useEffect(() => init(), [init]);
  if (!season || !enabled || !sectionHidden) return null;

  return (
    <button
      type="button"
      onClick={() => setSectionHidden(false)}
      className={
        "no-print inline-flex items-center gap-1 rounded text-xs text-muted-foreground/80 underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring " +
        (className ?? "")
      }
    >
      <span aria-hidden>{season.emoji}</span>
      Tampilkan ucapan {season.label}
    </button>
  );
}

export function SeasonalDashboardSection() {
  const {
    season,
    enabled,
    init,
    sectionHidden,
    setSectionHidden,
    bannerTipSeen,
    markBannerTipSeen,
  } = useSeasonal();
  const { theme, setTheme } = useTheme();
  const [opened, setOpened] = useState<string[]>([]);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => init(), [init]);
  useEffect(() => {
    if (season) setOpened(readOpened(season));
  }, [season]);

  // Perbarui "hari ini" tiap menit & saat tab kembali terlihat (ganti hari /
  // fase tanpa perlu reload). Sangat murah: 1 timer per menit.
  useEffect(() => {
    const refresh = () => !document.hidden && setNow(new Date());
    const timer = setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  const visible = !!season && enabled && !sectionHidden && season.id === "natal";
  const newYear = season ? season.year + 1 : 0;
  const isNewYear = now.getFullYear() === newYear;

  // Pertunjukan kembang api: sekali per tahun baru, saat tahun berganti atau
  // pertama kali dashboard dibuka di tahun baru.
  useEffect(() => {
    if (!visible || !isNewYear || document.hidden) return;
    try {
      if (localStorage.getItem(NY_SHOW_STORAGE_KEY) === String(newYear)) return;
      localStorage.setItem(NY_SHOW_STORAGE_KEY, String(newYear));
    } catch {
      return; // tanpa storage tidak bisa dicegah berulang -> lewati
    }
    const t = setTimeout(() => runSeasonalFx((fx) => fx.fireworksShow(10, 4500)), 600);
    return () => clearTimeout(t);
  }, [visible, isNewYear, newYear]);

  const onCountdownZero = useCallback(() => setNow(new Date()), []);

  if (!visible || !season) return null;

  const phase = seasonPhase(now);
  const today = todayKey(now);
  const openedToday = opened.includes(today);
  const ornaments = ornamentCount(opened.length, ORNAMENTS.length);
  const ornamentAdded =
    openedToday && ornaments > ornamentCount(opened.length - 1, ORNAMENTS.length);

  const hide = () => {
    setSectionHidden(true);
    toast("Ucapan musiman disembunyikan", {
      description: "Tampilkan lagi kapan saja lewat tombol kecil di bawah tanggal.",
      cancel: { label: "Batalkan", onClick: () => setSectionHidden(false) },
    });
  };

  // Kotak ini select-none: klik beruntun (pohon / kembang api) tidak boleh
  // ikut memblok teks ucapan.
  // Klik area kosong kotak: fase Tahun Baru -> kembang api, fase Natal ->
  // percikan bintang (kejutan kecil). Tombol / pohon / kado punya aksinya sendiri.
  const onBannerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    // event dari portal (popover kado) ikut bubble di React -> abaikan
    if (!e.currentTarget.contains(target)) return;
    if (target.closest("button, a, svg")) return;
    markBannerTipSeen();
    const { clientX: x, clientY: y } = e;
    runSeasonalFx((fx) =>
      phase === "tahun-baru" ? fx.firework(x, y) : fx.sparkle(x, y),
    );
  };

  let title: React.ReactNode;
  let sub: string;
  if (phase === "natal") {
    ({ title, sub } = natalMessage(season, now));
  } else if (!isNewYear) {
    title = (
      <>
        Menuju Tahun Baru {newYear} ·{" "}
        <NewYearCountdown target={new Date(newYear, 0, 1).getTime()} onZero={onCountdownZero} />
      </>
    );
    sub = "Klik di mana saja di kotak ini untuk menyalakan kembang api 🎆";
  } else {
    title = `Selamat Tahun Baru ${newYear}! 🎉`;
    sub = "Semoga tahun ini lebih baik. Klik kotak ini untuk kembang api lagi 🎆";
  }

  return (
    <div className="col-span-12 no-print">
      <div
        onClick={onBannerClick}
        onPointerEnter={() => void loadSeasonalFx().catch(() => {})}
        className={
          "relative flex cursor-pointer select-none items-center gap-3 overflow-hidden rounded-xl border bg-gradient-to-r from-emerald-600/10 via-card to-red-600/10 py-3 pl-3 pr-9 sm:gap-4 sm:pl-6 sm:pr-12"
        }
      >
        <SeasonalTree
          interactive
          ornaments={ornaments}
          className="shrink-0 [&>svg]:h-16 sm:[&>svg]:h-20"
        />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold sm:text-lg">{title}</p>
          <p className="text-sm text-muted-foreground">{sub}</p>
          {/* Petunjuk halus (fase Natal; fase Tahun Baru sudah di `sub`),
              hilang setelah user pernah mengklik kotak ini. */}
          {phase === "natal" && !bannerTipSeen && (
            <p className="mt-0.5 text-xs text-muted-foreground/70">
              ✨ Psst, coba klik area kosong di kotak ini
            </p>
          )}
          {theme !== "natal" && (
            <button
              type="button"
              onClick={(e) =>
                runViewTransition(() => setTheme("natal"), {
                  origin: originFromEvent(e),
                })
              }
              className="mt-2 inline-flex items-center gap-1.5 rounded-full border bg-background px-3 py-1 text-xs font-medium transition-colors hover:bg-accent"
            >
              <TreePine className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              Coba mode Natal
            </button>
          )}
        </div>
        <SeasonalGift
          season={season}
          opened={opened}
          openedToday={openedToday}
          ornamentAdded={ornamentAdded}
          onOpen={() => setOpened(markOpened(season, today))}
        />
        <button
          type="button"
          onClick={hide}
          aria-label="Sembunyikan ucapan musiman"
          title="Sembunyikan sampai musim berikutnya"
          className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
    </div>
  );
}
