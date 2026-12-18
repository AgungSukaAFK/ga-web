// src/components/checkbox-group-field.tsx
//
// Pilihan banyak dalam bentuk grid checkbox (mis. departemen & site di
// Budgeting Petty Cash) - daftar opsinya pendek (belasan), jadi semua
// langsung terlihat tanpa harus membuka dropdown. Ada "Pilih semua" &
// "Kosongkan" untuk mempercepat.

"use client";

import { useId } from "react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface CheckboxGroupOption {
  label: string;
  value: string;
}

export function CheckboxGroupField({
  label,
  options,
  value,
  onChange,
  disabled,
  hint,
  className,
}: {
  label: string;
  options: CheckboxGroupOption[];
  value: string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  hint?: string;
  className?: string;
}) {
  const baseId = useId();
  const selected = new Set(value);
  // Nilai lama yang tidak ada di daftar opsi (mis. site yang sudah dihapus
  // dari master) tetap ditampilkan supaya tidak hilang diam-diam saat simpan.
  const extra = value
    .filter((v) => !options.some((o) => o.value === v))
    .map((v) => ({ label: v, value: v }));
  const all = [...options, ...extra];

  const toggle = (v: string, checked: boolean) =>
    onChange(
      checked
        ? all.map((o) => o.value).filter((o) => o === v || selected.has(o))
        : value.filter((x) => x !== v),
    );

  return (
    <div
      role="group"
      aria-labelledby={`${baseId}-label`}
      className={cn("space-y-2", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <p id={`${baseId}-label`} className="text-sm font-medium leading-none">
          {label}
          <span className="ml-2 text-xs font-normal text-muted-foreground tabular-nums">
            {value.length} dipilih
          </span>
        </p>
        <div className="flex gap-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={disabled || value.length === all.length}
            onClick={() => onChange(all.map((o) => o.value))}
          >
            Pilih semua
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={disabled || value.length === 0}
            onClick={() => onChange([])}
          >
            Kosongkan
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-md border p-3 sm:grid-cols-2">
        {all.map((o) => {
          const id = `${baseId}-${o.value}`;
          return (
            <div key={o.value} className="flex items-center gap-2">
              <Checkbox
                id={id}
                checked={selected.has(o.value)}
                onCheckedChange={(c) => toggle(o.value, c === true)}
                disabled={disabled}
              />
              <Label htmlFor={id} className="cursor-pointer text-sm font-normal">
                {o.label}
              </Label>
            </div>
          );
        })}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
