// src/components/petty-cash/PcRelatedDocs.tsx
//
// Shortcut "Dokumen Terkait" di halaman detail Petty Cash - seluruh rantai
// (Pengajuan -> Voucher -> Sub-Voucher -> Deklarasi) dari Pengajuan asal yang
// sama, termasuk yang ditolak/dibatalkan. Tahap yang belum punya dokumen
// tidak ditampilkan; kalau belum ada dokumen lain sama sekali, tidak render
// apa pun. Dokumen yang sedang dibuka ditandai, bukan link.

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FileStack } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  fetchPcRelatedDocs,
  PcRelatedDoc,
} from "@/services/pettyCashPengajuanService";
import {
  PC_DEKLARASI_STATUS_COLORS,
  PC_PENGAJUAN_STATUS_COLORS,
  PC_SUB_VOUCHER_STATUS_COLORS,
  PC_SUB_VOUCHER_STATUS_COLOR_DEFAULT,
  PC_VOUCHER_STATUS_COLORS,
  pcStatusLabel,
} from "@/type/enum";
import { PcDocType } from "@/type";

const STAGES: {
  type: PcDocType;
  label: string;
  path: string;
  colors: Record<string, string>;
}[] = [
  { type: "pengajuan", label: "Pengajuan", path: "pengajuan", colors: PC_PENGAJUAN_STATUS_COLORS },
  { type: "voucher", label: "Voucher", path: "voucher", colors: PC_VOUCHER_STATUS_COLORS },
  { type: "sub_voucher", label: "Sub-Voucher", path: "sub-voucher", colors: PC_SUB_VOUCHER_STATUS_COLORS },
  { type: "deklarasi", label: "Deklarasi", path: "deklarasi", colors: PC_DEKLARASI_STATUS_COLORS },
];

export function PcRelatedDocs({
  pengajuanId,
  currentType,
  currentId,
}: {
  pengajuanId: number | null | undefined;
  currentType: PcDocType;
  currentId: number;
}) {
  const [docs, setDocs] = useState<PcRelatedDoc[]>([]);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!pengajuanId) return;
    let cancelled = false;
    setFailed(false);
    fetchPcRelatedDocs(pengajuanId)
      .then((result) => {
        if (!cancelled) setDocs(result);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [pengajuanId]);

  if (failed) {
    return (
      <p className="text-sm text-muted-foreground">
        Dokumen terkait gagal dimuat. Muat ulang halaman untuk mencoba lagi.
      </p>
    );
  }

  const isCurrent = (d: PcRelatedDoc) =>
    d.type === currentType && d.id === currentId;
  if (!docs.some((d) => !isCurrent(d))) return null;

  return (
    <nav aria-label="Dokumen terkait" className="rounded-md border p-4">
      <p className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <FileStack className="h-4 w-4" /> Dokumen Terkait
      </p>
      <dl className="space-y-3 sm:space-y-2">
        {STAGES.map(({ type, label, path, colors }) => {
          const stageDocs = docs.filter((d) => d.type === type);
          if (stageDocs.length === 0) return null;
          return (
            <div key={type} className="flex flex-col gap-1 sm:flex-row sm:gap-3">
              <dt className="w-28 shrink-0 text-sm text-muted-foreground sm:pt-1.5">
                {label}
              </dt>
              <dd className="flex min-w-0 flex-wrap gap-2">
                {stageDocs.map((d) => {
                  const content = (
                    <>
                      <span className="min-w-0 break-all font-medium">
                        {d.kode}
                      </span>
                      <Badge
                        className={
                          colors[d.status] || PC_SUB_VOUCHER_STATUS_COLOR_DEFAULT
                        }
                      >
                        {pcStatusLabel(d.status, type)}
                      </Badge>
                    </>
                  );
                  const base =
                    "inline-flex max-w-full items-center gap-2 rounded-md border px-2.5 py-1 text-sm";
                  return isCurrent(d) ? (
                    <span
                      key={d.id}
                      aria-current="page"
                      className={`${base} bg-muted`}
                    >
                      {content}
                      <span className="shrink-0 text-xs text-muted-foreground">
                        Sedang dibuka
                      </span>
                    </span>
                  ) : (
                    <Link
                      key={d.id}
                      href={`/petty-cash/${path}/${d.id}`}
                      className={`${base} text-primary hover:bg-accent hover:underline`}
                    >
                      {content}
                    </Link>
                  );
                })}
              </dd>
            </div>
          );
        })}
      </dl>
    </nav>
  );
}
