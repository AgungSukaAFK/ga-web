"use client";

// Pintu masuk dekorasi musiman (dipasang di root layout). Sengaja ringan:
// efek layar penuh (lampu + salju, ./seasonal-effects) baru diunduh lewat
// dynamic import saat musim aktif & dekorasi menyala. Di luar musim yg
// terpasang cuma komponen kecil ini.
//
// Topi santa di logo -> SeasonalHat, pohon + ucapan di dashboard ->
// SeasonalDashboardSection.

import { useEffect, type ComponentType } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { useSeasonal } from "@/lib/seasonal";

// catch: dekorasi gagal diunduh (mis. tab lama setelah deploy) tidak boleh
// membuat seluruh halaman crash.
const SeasonalEffects = dynamic(
  () =>
    import("./seasonal-effects").catch(() => ({
      default: (() => null) as ComponentType<{ season: "natal" }>,
    })),
  { ssr: false },
);

export function SeasonalDecor() {
  const { season, ready, enabled, init } = useSeasonal();
  const { theme, setTheme } = useTheme();

  useEffect(() => init(), [init]);

  // Mode musiman yg musimnya sudah lewat -> kembalikan ke Dark (basisnya)
  useEffect(() => {
    if (ready && theme === "natal" && season?.id !== "natal") setTheme("dark");
  }, [ready, theme, season, setTheme]);

  if (!season || !enabled) return null;
  return <SeasonalEffects season={season.id} />;
}
