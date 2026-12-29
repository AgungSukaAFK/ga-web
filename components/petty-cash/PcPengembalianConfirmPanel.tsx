// src/components/petty-cash/PcPengembalianConfirmPanel.tsx
//
// Panel "Konfirmasi Pengembalian Dana" (Finance/admin only) - dipakai dialog
// antrian di halaman Approval Petty Cash (ApprovalPettyCashClient.tsx, sesi
// "Konfirmasi Pengembalian Dana"). Finance mengecek bukti setor dari
// requester lalu Konfirmasi (budget bertambah) atau Tolak (wajib alasan,
// budget tidak berubah). Hak akses & status dicek ulang di RPC
// confirm/reject_petty_cash_pengembalian - ini cuma tampilan.
//
// `key={pengembalian.id}` WAJIB dipasang oleh pemanggil supaya state lokal
// (mode tolak & alasannya) ke-reset tiap pengembalian yang dilihat beda.

"use client";

import { useState } from "react";
import { CurrencyInput } from "@/components/ui/currency-input";
import { sumMoney } from "@/lib/money";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatCurrency } from "@/lib/utils";
import { PettyCashPengembalian } from "@/type";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";

interface PcPengembalianConfirmPanelProps {
  pengembalian: PettyCashPengembalian;
  processing: boolean;
  onConfirm: (
    allocations?: { budget_id: number; amount: number }[],
  ) => Promise<void> | void;
  onReject: (reason: string) => Promise<void> | void;
}

export function PcPengembalianConfirmPanel({
  pengembalian,
  processing,
  onConfirm,
  onReject,
}: PcPengembalianConfirmPanelProps) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  // Tarikan yang memakai >1 budget: dana kembali ke mana dipilih di sini,
  // paling banyak sebesar yang diambil dari budget itu.
  const sources = pengembalian.budget_sources ?? [];
  const needsChoice = sources.length > 1;
  const [returns, setReturns] = useState<Record<number, number>>({});
  const unassigned = sumMoney([
    pengembalian.amount,
    ...sources.map((s) => -(returns[s.budget_id] ?? 0)),
  ]);
  const overLimit = sources.some((s) => (returns[s.budget_id] ?? 0) > s.net);
  const canConfirm = !needsChoice || (unassigned === 0 && !overLimit);

  const handleConfirm = () =>
    onConfirm(
      needsChoice
        ? sources
            .filter((s) => returns[s.budget_id] > 0)
            .map((s) => ({
              budget_id: s.budget_id,
              amount: returns[s.budget_id],
            }))
        : undefined,
    );

  const rows: [string, string][] = [
    ["Pemohon", pengembalian.users_with_profiles?.nama || "-"],
    ["Departemen", pengembalian.petty_cash_voucher?.department || "-"],
    [
      "Dari Tarikan",
      `${pengembalian.petty_cash_sub_voucher?.kode_sub_voucher || "-"} (${formatCurrency(
        pengembalian.petty_cash_sub_voucher?.amount ?? 0,
      )})`,
    ],
    ["Voucher", pengembalian.petty_cash_voucher?.kode_voucher || "-"],
  ];

  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium break-words">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="flex justify-end">
        <div className="text-right">
          <p className="text-xs text-muted-foreground">Nominal Dikembalikan</p>
          <p className="text-lg font-bold text-primary">
            {formatCurrency(pengembalian.amount)}
          </p>
        </div>
      </div>

      {pengembalian.notes && (
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Catatan</p>
          <p className="text-sm whitespace-pre-wrap">{pengembalian.notes}</p>
        </div>
      )}

      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          Bukti Setor/Transfer
        </p>
        <div className="grid gap-2">
          {(pengembalian.attachments ?? []).map((file, i) => (
            <a
              key={i}
              href={file.url}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-primary hover:underline p-2 border rounded-md bg-background truncate block"
            >
              {file.name}
            </a>
          ))}
        </div>
      </div>

      {needsChoice && !rejecting && (
        <div className="space-y-3 rounded-md border p-3">
          <div>
            <p className="text-sm font-medium">Dana kembali ke budget mana?</p>
            <p className="text-xs text-muted-foreground">
              Tarikan ini memakai {sources.length} budget. Isi salah satu, atau
              bagi ke beberapa budget.
            </p>
          </div>
          {sources.map((s) => {
            const value = returns[s.budget_id] ?? 0;
            const fill = Math.min(s.net, sumMoney([value, unassigned]));
            return (
              <div key={s.budget_id} className="space-y-1.5">
                <Label htmlFor={`return-${s.budget_id}`}>
                  {s.name} ({s.company_code ?? "-"})
                </Label>
                <div className="flex items-center gap-2">
                  <CurrencyInput
                    id={`return-${s.budget_id}`}
                    value={value}
                    onValueChange={(amount) =>
                      setReturns((prev) => ({ ...prev, [s.budget_id]: amount }))
                    }
                    disabled={processing}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setReturns((prev) => ({ ...prev, [s.budget_id]: fill }))
                    }
                    disabled={processing || unassigned <= 0 || fill <= value}
                  >
                    Isi sisanya
                  </Button>
                </div>
                <p
                  className={
                    value > s.net
                      ? "text-xs text-destructive"
                      : "text-xs text-muted-foreground"
                  }
                >
                  Maksimal {formatCurrency(s.net)} (dana yang diambil dari budget
                  ini)
                </p>
              </div>
            );
          })}
          {unassigned !== 0 && (
            <p className="text-xs text-destructive">
              {unassigned > 0 ? "Belum dibagi" : "Kelebihan"}{" "}
              {formatCurrency(Math.abs(unassigned))}
            </p>
          )}
        </div>
      )}

      {rejecting && (
        <div className="space-y-2">
          <Label>
            Alasan Penolakan <span className="text-destructive">*</span>
          </Label>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Misal: dana belum masuk ke rekening, nominal tidak sesuai bukti..."
            rows={2}
            autoFocus
          />
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        {rejecting ? (
          <>
            <Button
              variant="ghost"
              onClick={() => setRejecting(false)}
              disabled={processing}
            >
              Batal
            </Button>
            <Button
              variant="destructive"
              onClick={() => onReject(reason)}
              disabled={processing || !reason.trim()}
            >
              {processing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <XCircle className="mr-2 h-4 w-4" />
              )}
              Tolak Pengembalian
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() => setRejecting(true)}
              disabled={processing}
            >
              <XCircle className="mr-2 h-4 w-4" />
              Tolak
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={processing || !canConfirm}
            >
              {processing ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="mr-2 h-4 w-4" />
              )}
              Konfirmasi Dana Diterima
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
