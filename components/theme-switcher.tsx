"use client";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  CloudMoon,
  Laptop,
  Moon,
  Sun,
  SunDim,
  TreePine,
} from "lucide-react";
import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { runViewTransition } from "@/lib/view-transition";
import { useSeasonal } from "@/lib/seasonal";

export const THEME_OPTIONS = [
  { value: "light", label: "Light", icon: Sun },
  { value: "soft-light", label: "Soft Light", icon: SunDim },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "soft-dark", label: "Soft Dark", icon: CloudMoon },
  { value: "system", label: "System", icon: Laptop },
] as const;

// Mode musiman: hanya ditawarkan selama musimnya (lib/seasonal.ts). Di luar
// musim, user yg masih di mode ini dipindah ke Dark (SeasonalDecor).
export const SEASONAL_THEME_OPTIONS = [
  { value: "natal", label: "Natal", icon: TreePine, season: "natal" },
] as const;

/** Opsi mode tampilan yg berlaku sekarang (biasa + musiman yg aktif). */
export function useThemeOptions() {
  const { season, init } = useSeasonal();
  useEffect(() => init(), [init]);
  return [
    ...THEME_OPTIONS,
    ...SEASONAL_THEME_OPTIONS.filter((o) => o.season === season?.id),
  ];
}

const ThemeSwitcher = () => {
  const [mounted, setMounted] = useState(false);
  const { theme, setTheme } = useTheme();
  const options = useThemeOptions();

  // useEffect only runs on the client, so now we can safely show the UI
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  const ICON_SIZE = 16;
  const ActiveIcon =
    options.find((o) => o.value === theme)?.icon ?? Laptop;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size={"sm"}>
          <ActiveIcon
            key={theme}
            size={ICON_SIZE}
            className={"text-muted-foreground"}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-content" align="start">
        <DropdownMenuRadioGroup
          value={theme}
          onValueChange={(e) => runViewTransition(() => setTheme(e))}
        >
          {options.map(({ value, label, icon: Icon }) => (
            <DropdownMenuRadioItem
              key={value}
              className="flex gap-2"
              value={value}
            >
              <Icon size={ICON_SIZE} className="text-muted-foreground" />{" "}
              <span>{label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export { ThemeSwitcher };
