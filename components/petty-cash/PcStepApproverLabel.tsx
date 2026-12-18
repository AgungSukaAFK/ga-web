// src/components/petty-cash/PcStepApproverLabel.tsx
//
// Nama approver satu step Petty Cash, termasuk step GRUP (approval by
// departemen / approver alternatif, lihat lib/pcApprovalFlow.ts):
//  - step biasa: "Nama (Departemen)"
//  - grup belum diproses: "Dept. Finance / Budi" + keterangan "salah satu"
//  - grup sudah diproses: "Nama (Departemen)" + "dari: Dept. Finance / Budi"

import {
  describePcCandidates,
  isPcGroupStep,
  PcApprovalStep,
} from "@/lib/pcApprovalFlow";
import { cn } from "@/lib/utils";

export function PcStepApproverLabel({
  step,
  className,
  hideDepartment,
}: {
  step: PcApprovalStep;
  className?: string;
  // Departemen sudah tampil di kolom sendiri (tabel halaman verifikasi QR).
  hideDepartment?: boolean;
}) {
  const group = isPcGroupStep(step);
  const candidates = group ? describePcCandidates(step.alternatives!) : "";
  const processed = !!step.userid;

  // Belum ada pemroses tercatat - masih menunggu, atau diproses admin lewat
  // Override (yang tidak mengisi userid step).
  if (group && !processed) {
    return (
      <span className={className}>
        {candidates}
        {step.status === "pending" && (
          <>
            {" "}
            <span className="text-xs text-muted-foreground">(salah satu)</span>
          </>
        )}
      </span>
    );
  }

  return (
    <span className={className}>
      {step.nama}
      {step.department && !hideDepartment && (
        <>
          {" "}
          <span className="text-xs text-muted-foreground">
            ({step.department})
          </span>
        </>
      )}
      {group && (
        <span className={cn("block text-[11px] text-muted-foreground")}>
          dari: {candidates}
        </span>
      )}
    </span>
  );
}
