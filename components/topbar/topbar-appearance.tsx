"use client";

// Satu tombol "Tampilan" di top bar yg menggabungkan Tema (terang/gelap),
// Warna Aksen, dan Font. Opsi & state-nya sama dgn ThemeSwitcher,
// AccentThemeSwitcher, dan FontSwitcher.
//
// Animasi: ganti mode -> tampilan baru menyebar dari tombol yg diklik;
// aksen & font -> cross-fade (lib/view-transition.ts). Penanda opsi
// terpilih punya view-transition-name sendiri (SelectedIndicator) supaya
// bergeser ke opsi baru, bukan sekadar pindah.

import * as React from "react";
import { Check, Palette, TreePine } from "lucide-react";
import { useTheme } from "next-themes";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useThemeOptions } from "@/components/theme-switcher";
import { FontSettingsPanel } from "@/components/font-switcher";
import { accentThemes, useCustomTheme } from "@/lib/theme-provider";
import { useSeasonal } from "@/lib/seasonal";
import { cn } from "@/lib/utils";
import { originFromEvent, runViewTransition } from "@/lib/view-transition";
import { TopbarIconButton } from "./topbar-icon-button";

const companyThemes = accentThemes.filter((t) => t.group === "company");
const generalThemes = accentThemes.filter((t) => t.group === "general");
const seasonalThemes = accentThemes.filter((t) => t.group === "seasonal");

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-1.5 block text-xs font-medium text-muted-foreground">
      {children}
    </span>
  );
}

// Latar/border opsi terpilih, dirender terpisah dari isi tombol supaya bisa
// dianimasikan bergeser (view-transition-name harus unik: hanya opsi
// terpilih yg merendernya). Tombol induk wajib `relative isolate`.
function SelectedIndicator({
  name,
  className,
}: {
  name: string;
  className: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("pointer-events-none absolute inset-0 -z-10", className)}
      style={{ viewTransitionName: name }}
    />
  );
}

function ThemePanel() {
  const [mounted, setMounted] = React.useState(false);
  const { theme, setTheme } = useTheme();
  const options = useThemeOptions();
  React.useEffect(() => setMounted(true), []);

  return (
    <>
      <SectionLabel>Mode Tampilan</SectionLabel>
      <div className="grid grid-cols-3 gap-1.5">
        {options.map(({ value, label, icon: Icon }) => {
          const selected = mounted && theme === value;
          const seasonal = value === "natal";
          return (
            <button
              key={value}
              type="button"
              onClick={(e) =>
                runViewTransition(() => setTheme(value), {
                  origin: originFromEvent(e),
                })
              }
              className={cn(
                "relative isolate flex flex-col items-center gap-1.5 rounded-lg border px-2 py-2.5 text-xs transition-colors hover:bg-accent",
                selected && "font-semibold",
                // Mode musiman: kartu mini bernuansa Natal supaya menonjol
                seasonal &&
                  !selected &&
                  "border-emerald-700/40 bg-gradient-to-br from-emerald-900/10 to-red-700/10",
              )}
            >
              {selected && (
                <SelectedIndicator
                  name="appearance-mode"
                  className="rounded-lg border border-primary bg-primary/5"
                />
              )}
              <Icon
                className={cn(
                  "size-4",
                  selected
                    ? "text-primary"
                    : seasonal
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-muted-foreground",
                )}
              />
              {label}
            </button>
          );
        })}
      </div>
    </>
  );
}

function AccentPanel() {
  const { accent, setAccent } = useCustomTheme();
  const { season } = useSeasonal();
  const { theme } = useTheme();
  // Aksen musiman hanya ditawarkan selama musimnya berlangsung
  const seasonalNow = seasonalThemes.filter((t) => t.name === season?.id);

  return (
    <>
      {theme === "natal" && (
        <p className="mb-3 rounded-lg border border-dashed px-2.5 py-2 text-xs text-muted-foreground">
          Mode Natal selalu memakai warna Natal. Aksen yang dipilih di bawah
          berlaku lagi saat pindah ke mode lain.
        </p>
      )}
      {seasonalNow.length > 0 && (
        <>
          <SectionLabel>Warna Musiman</SectionLabel>
          <div className="mb-3 grid gap-1.5">
            {seasonalNow.map((t) => {
              const selected = accent === t.name;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => setAccent(t.name)}
                  className="relative isolate flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm transition-colors hover:bg-accent"
                >
                  {selected && (
                    <SelectedIndicator
                      name="appearance-accent"
                      className="rounded-lg border border-primary bg-primary/5"
                    />
                  )}
                  <span
                    className="size-5 shrink-0 rounded-full border"
                    style={{
                      background: `linear-gradient(135deg, ${t.color} 50%, hsl(145 55% 30%) 50%)`,
                    }}
                  />
                  <span className="font-semibold">{t.label}</span>
                  <span className="text-xs text-muted-foreground">
                    s/d 6 Jan
                  </span>
                  {selected && <Check className="ml-auto size-4" />}
                </button>
              );
            })}
          </div>
        </>
      )}

      <SectionLabel>Warna Perusahaan</SectionLabel>
      <div className="grid grid-cols-2 gap-1.5">
        {companyThemes.map((t) => {
          const selected = accent === t.name;
          return (
            <button
              key={t.name}
              type="button"
              onClick={() => setAccent(t.name)}
              className="relative isolate flex items-center gap-2 rounded-lg border px-2 py-1.5 text-sm transition-colors hover:bg-accent"
            >
              {selected && (
                <SelectedIndicator
                  name="appearance-accent"
                  className="rounded-lg border border-primary bg-primary/5"
                />
              )}
              <span
                className="size-5 shrink-0 rounded-full border"
                style={{ backgroundColor: t.color }}
              />
              <span className="font-semibold">{t.label}</span>
              {selected && <Check className="ml-auto size-4" />}
            </button>
          );
        })}
      </div>

      <div className="my-3 h-px bg-border" />

      <SectionLabel>Warna Umum</SectionLabel>
      <div className="grid grid-cols-4 gap-1">
        {generalThemes.map((t) => {
          const selected = accent === t.name;
          return (
            <button
              key={t.name}
              type="button"
              onClick={() => setAccent(t.name)}
              title={t.label}
              className="relative isolate flex flex-col items-center gap-1 rounded-md px-1 py-1.5 transition-colors hover:bg-accent"
            >
              {selected && (
                <SelectedIndicator
                  name="appearance-accent"
                  className="rounded-md bg-accent"
                />
              )}
              <span
                className={cn(
                  "flex size-6 items-center justify-center rounded-full border",
                  selected && "ring-2 ring-offset-2 ring-offset-background",
                )}
                style={
                  {
                    backgroundColor: t.color,
                    "--tw-ring-color": t.color,
                  } as React.CSSProperties
                }
              >
                {selected && <Check className="size-3.5 text-white" />}
              </span>
              <span className="w-full truncate text-center text-[11px] leading-tight">
                {t.name === "zinc" ? "Default" : t.label}
              </span>
            </button>
          );
        })}
      </div>
    </>
  );
}

// Banner musiman di atas tab: memberi tahu ada tema musiman, saklar
// dekorasi on/off, dan jalan pintas ke warna musiman (opsional - aksen
// pilihan user tidak diubah otomatis). Hanya muncul selama musim
// berlangsung (lib/seasonal.ts).
function SeasonalBanner() {
  const { season, enabled, setEnabled } = useSeasonal();
  const { accent, setAccent } = useCustomTheme();
  const { theme, setTheme } = useTheme();
  if (!season) return null;

  const seasonalAccent = seasonalThemes.find((t) => t.name === season.id);

  return (
    <div className="border-b bg-primary/5 px-3 py-2.5">
      <div className="flex items-center gap-2.5">
        <span aria-hidden className="text-lg leading-none">
          {season.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-tight">
            Tema {season.label} tersedia
          </p>
          <p className="text-xs text-muted-foreground">
            Lampu, salju, topi santa & ucapan di dashboard.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`Dekorasi ${season.label}`}
          title={enabled ? "Matikan dekorasi" : "Nyalakan dekorasi"}
          onClick={() => setEnabled(!enabled)}
          className={cn(
            "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            enabled ? "bg-primary" : "bg-input",
          )}
        >
          <span
            className={cn(
              "block size-4 rounded-full bg-background shadow-sm transition-transform",
              enabled ? "translate-x-4" : "translate-x-0",
            )}
          />
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2 pl-[30px] text-xs">
        {theme === season.id ? (
          <span className="text-muted-foreground">
            Mode {season.label} sedang dipakai.
          </span>
        ) : (
          <>
            <button
              type="button"
              onClick={(e) =>
                runViewTransition(() => setTheme(season.id), {
                  origin: originFromEvent(e),
                })
              }
              className="inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 font-medium transition-colors hover:bg-accent"
            >
              <TreePine className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              Coba mode {season.label}
            </button>
            {seasonalAccent && accent !== seasonalAccent.name && (
              <button
                type="button"
                onClick={() => setAccent(seasonalAccent.name)}
                className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                atau warnanya saja
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function TopbarAppearance() {
  const { season, hintSeen, init, markHintSeen } = useSeasonal();
  React.useEffect(() => init(), [init]);
  const hint = hintSeen ? null : season;

  return (
    <Popover onOpenChange={(open) => open && markHintSeen()}>
      <PopoverTrigger asChild>
        <TopbarIconButton
          label={
            hint
              ? `Pengaturan tampilan - dekorasi ${hint.label} tersedia`
              : "Pengaturan tampilan"
          }
        >
          <Palette />
          {hint && (
            <span
              aria-hidden
              className="pointer-events-none absolute -right-0.5 -top-0.5 flex size-4 items-center justify-center rounded-full bg-background text-[10px] leading-none ring-2 ring-background"
            >
              {hint.emoji}
            </span>
          )}
        </TopbarIconButton>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        className="max-h-[calc(100dvh-6rem)] w-[min(20rem,calc(100vw-1rem))] overflow-y-auto p-0"
      >
        <SeasonalBanner />
        <Tabs defaultValue="theme" className="gap-0">
          <div className="border-b p-2">
            <TabsList className="grid w-full grid-cols-3">
              <TabsTrigger value="theme">Tema</TabsTrigger>
              <TabsTrigger value="accent">Aksen</TabsTrigger>
              <TabsTrigger value="font">Font</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent
            value="theme"
            className="mt-0 p-3 animate-in fade-in-0 duration-200"
          >
            <ThemePanel />
          </TabsContent>
          <TabsContent
            value="accent"
            className="mt-0 p-3 animate-in fade-in-0 duration-200"
          >
            <AccentPanel />
          </TabsContent>
          <TabsContent
            value="font"
            className="mt-0 p-3 animate-in fade-in-0 duration-200"
          >
            <FontSettingsPanel />
          </TabsContent>
        </Tabs>
      </PopoverContent>
    </Popover>
  );
}
