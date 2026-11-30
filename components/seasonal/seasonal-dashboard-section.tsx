"use client";

// Section musiman di dashboard (di bawah sapaan): pohon Natal + hitung
// mundur / ucapan + jalan pintas ke mode Natal. Hanya muncul selama musim &
// dekorasi musiman menyala. Bisa disembunyikan per musim (tombol X).

import { useEffect, useState } from "react";
import { TreePine, X } from "lucide-react";
import { useTheme } from "next-themes";
import { useSeasonal, type Season } from "@/lib/seasonal";
import { runViewTransition, originFromEvent } from "@/lib/view-transition";
import { SeasonalTree } from "./seasonal-tree";

const HIDDEN_STORAGE_KEY = "seasonal-section-hidden"; // "<id>-<tahun>"

function natalMessage(season: Season, now: Date) {
  const christmas = new Date(season.year, 11, 25);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((christmas.getTime() - today.getTime()) / 86_400_000);

  if (days > 1) return { title: `${days} hari lagi menuju Natal`, sub: "Semoga pekerjaan akhir tahun lancar dan tidak menumpuk." };
  if (days === 1) return { title: "Besok Natal!", sub: "Jangan lupa selesaikan approval yang tertunda sebelum libur." };
  if (days >= -1) return { title: "Selamat Hari Natal!", sub: "Damai dan sukacita untuk Anda dan keluarga." };
  if (now.getFullYear() === season.year) return { title: "Selamat Natal & menyambut Tahun Baru", sub: `Sampai jumpa di ${season.year + 1}.` };
  return { title: `Selamat Tahun Baru ${season.year + 1}!`, sub: "Semoga tahun ini lebih baik dari sebelumnya." };
}

export function SeasonalDashboardSection() {
  const { season, enabled, init } = useSeasonal();
  const { theme, setTheme } = useTheme();
  const [hidden, setHidden] = useState(true);

  useEffect(() => init(), [init]);
  useEffect(() => {
    if (!season) return;
    try {
      setHidden(
        localStorage.getItem(HIDDEN_STORAGE_KEY) === `${season.id}-${season.year}`,
      );
    } catch {
      setHidden(false);
    }
  }, [season]);

  if (!season || !enabled || hidden || season.id !== "natal") return null;

  const { title, sub } = natalMessage(season, new Date());

  const hide = () => {
    try {
      localStorage.setItem(HIDDEN_STORAGE_KEY, `${season.id}-${season.year}`);
    } catch {}
    setHidden(true);
  };

  return (
    <div className="col-span-12 no-print">
      <div className="relative flex items-center gap-4 overflow-hidden rounded-xl border bg-gradient-to-r from-emerald-600/10 via-card to-red-600/10 px-4 py-3 sm:px-6">
        <SeasonalTree className="shrink-0 [&>svg]:h-16 sm:[&>svg]:h-20" />
        <div className="min-w-0 flex-1">
          <p className="text-base font-semibold sm:text-lg">{title}</p>
          <p className="text-sm text-muted-foreground">{sub}</p>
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
