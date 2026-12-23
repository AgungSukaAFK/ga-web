"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Undo2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchVendorReturnStats, VendorReturnStat } from "@/services/poReturnService";
import { cn, formatCurrency } from "@/lib/utils";

/** Statistik retur 12 bulan terakhir untuk sekumpulan vendor (dimuat ulang saat id berubah). */
export function useVendorReturnStats(vendorIds: (number | null | undefined)[]) {
  const key = [...new Set(vendorIds.filter((id): id is number => Number.isFinite(id)))]
    .sort((a, b) => a - b)
    .join(",");
  const [stats, setStats] = useState<Map<number, VendorReturnStat>>(new Map());
  useEffect(() => {
    if (!key) {
      setStats(new Map());
      return;
    }
    let cancelled = false;
    fetchVendorReturnStats(key.split(",").map(Number)).then((m) => {
      if (!cancelled) setStats(m);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return stats;
}

const describe = (s: VendorReturnStat) =>
  `${s.count} retur dalam 12 bulan terakhir` +
  (s.lossCount > 0 ? ` · ${s.lossCount} berakhir kerugian ${formatCurrency(s.lossAmount)}` : "");

/** Badge kecil "N retur" (daftar vendor / hasil pencarian vendor). */
export function VendorReturnBadge({ stat, className }: { stat?: VendorReturnStat; className?: string }) {
  if (!stat || stat.count <= 0) return null;
  const tone =
    stat.lossCount > 0
      ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
      : "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300";
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge variant="outline" className={cn("gap-1 px-1.5 py-0 text-[10px] font-medium", tone, className)}>
          <Undo2 className="h-2.5 w-2.5" />
          {stat.count} retur
        </Badge>
      </TooltipTrigger>
      <TooltipContent className="text-xs">{describe(stat)}</TooltipContent>
    </Tooltip>
  );
}

/** Peringatan di bawah pemilih vendor saat membuat / mengubah PO. */
export function VendorReturnHint({ vendorId, vendorName }: { vendorId?: number | null; vendorName?: string | null }) {
  const stats = useVendorReturnStats([vendorId]);
  const stat = vendorId ? stats.get(vendorId) : undefined;
  if (!stat || stat.count <= 0) return null;
  return (
    <p
      className={cn(
        "flex items-start gap-1.5 text-xs",
        stat.lossCount > 0 ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300",
      )}
    >
      <Undo2 className="mt-0.5 h-3 w-3 shrink-0" />
      <span>
        Catatan vendor: {describe(stat)}.{" "}
        <Link
          href={`/retur-barang?q=${encodeURIComponent(vendorName || "")}`}
          target="_blank"
          className="underline underline-offset-2"
        >
          Lihat riwayat
        </Link>
      </span>
    </p>
  );
}
