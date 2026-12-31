// src/components/petty-cash/PcBudgetInfoDialog.tsx
//
// Tombol "Info Budget" di dialog approval Pengajuan/Voucher
// (ApprovalPettyCashClient.tsx), dipasang di sebelah "Riwayat Pengaju".
// Budget yang kurang TIDAK memblokir Pengajuan/Voucher (lihat
// PcBudgetWarning.tsx): approver yang menganalisa & memutuskan. Dialog ini
// mengumpulkan bahan analisanya di satu tempat:
//  - sisa budget saat ini vs antrean dokumen lain yang belum ditarik
//    (fetchBudgetCommitments) + dokumen ini -> proyeksi sisa,
//  - daftar antrean tsb (link ke detail),
//  - mutasi terakhir budget (+ riwayat lengkap lewat BudgetHistoryDialog),
//  - budget aktif lain di company yang sama, departemen dokumen paling atas
//    (approver boleh ganti/menambah budget
//    lewat "Edit & Setujui").
// Dokumen multi budget: pilih budget yang mau dilihat di atas dialog.
// Data diambil lazy, dimuat ulang tiap dialog dibuka (angkanya cepat basi).

"use client";

import {
  BudgetWeekOutlook,
  formatWeekRange,
  getDrawDate,
} from "@/lib/pcBudgetPeriod";
import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BUDGET_HISTORY_KINDS,
  BudgetHistoryDialog,
  BudgetHistoryEntry,
} from "@/components/budget-history-dialog";
import {
  BudgetCommitment,
  fetchActiveBudgets,
  fetchBudgetById,
  fetchBudgetCommitments,
  fetchBudgetWeekOutlooks,
} from "@/services/pettyCashBudgetService";
import { loadPcBudgetHistory } from "@/lib/pcBudgetHistory";
import { getAvailableBudget, isSameDepartment } from "@/lib/pcBudget";
import { sumMoney } from "@/lib/money";
import { cn, formatCurrency } from "@/lib/utils";
import { toast } from "@/lib/toast";
import { PcBudgetAllocation, PettyCashBudget } from "@/type";
import {
  PC_PENGAJUAN_STATUS_COLOR_DEFAULT,
  PC_PENGAJUAN_STATUS_COLORS,
  pcStatusLabel,
} from "@/type/enum";
import { ExternalLink, History, Loader2, Wallet } from "lucide-react";

const formatDate = (d: string | Date) =>
  new Date(d).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const DOC_LABEL = { pengajuan: "Pengajuan", voucher: "Voucher" } as const;

interface PcBudgetInfoDialogProps {
  budgetId: number | null;
  // Pembagian budget (getPcBudgetSplit), null = satu budget.
  allocations?: PcBudgetAllocation[] | null;
  // Nama budget yang sudah dihapus admin (budget_name_snapshot) - dipakai
  // utk pesan kalau budget_id sudah null.
  deletedBudgetName?: string | null;
  companyCode: string;
  department?: string;
  neededDate: string | Date;
  current: {
    docType: "pengajuan" | "voucher";
    id: number;
    // Nominal dokumen ini yang masih akan ditarik (pcBudgetCheckAmount) -
    // null = sudah tidak menarik apa-apa lagi.
    amount: number | null;
    amountLabel?: string;
  };
}

interface LoadedData {
  budget: PettyCashBudget | null;
  commitments: BudgetCommitment[];
  history: BudgetHistoryEntry[];
  otherBudgets: PettyCashBudget[];
  weekOutlooks: Map<number, BudgetWeekOutlook>;
}

function SummaryCard({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "danger" | "success";
}) {
  return (
    <div
      className={cn(
        "rounded-lg border p-3",
        tone === "danger" &&
          "border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950/40",
        tone === "success" &&
          "border-emerald-200 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/40",
      )}
    >
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "text-base font-bold tabular-nums",
          tone === "danger" && "text-red-700 dark:text-red-300",
          tone === "success" && "text-emerald-700 dark:text-emerald-300",
        )}
      >
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="text-sm font-semibold">{children}</h4>;
}

export function PcBudgetInfoDialog({
  budgetId: mainBudgetId,
  allocations,
  deletedBudgetName,
  companyCode,
  department,
  neededDate,
  current,
}: PcBudgetInfoDialogProps) {
  const [open, setOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<LoadedData | null>(null);
  const [pickedId, setPickedId] = useState<number | null>(null);
  const budgetId =
    allocations?.find((a) => a.budget_id === pickedId)?.budget_id ??
    mainBudgetId;

  const load = async (budgetId: number | null) => {
    setLoading(true);
    try {
      const [budget, commitments, history, activeBudgets] = await Promise.all([
        budgetId ? fetchBudgetById(budgetId) : Promise.resolve(null),
        budgetId ? fetchBudgetCommitments(budgetId) : Promise.resolve([]),
        // Riwayat cuma pelengkap - kalau gagal, info lain tetap tampil.
        budgetId
          ? loadPcBudgetHistory(budgetId).catch(() => [])
          : Promise.resolve([]),
        fetchActiveBudgets(companyCode),
      ]);
      // Pelengkap - kalau gagal, info lain tetap tampil.
      const weekOutlooks = await fetchBudgetWeekOutlooks(
        [...(budgetId ? [budgetId] : []), ...activeBudgets.map((b) => b.id)],
        getDrawDate(String(neededDate).slice(0, 10)),
        { docType: current.docType, id: current.id },
      ).catch(() => new Map<number, BudgetWeekOutlook>());
      setData({
        budget,
        commitments,
        history,
        weekOutlooks,
        otherBudgets: activeBudgets
          .filter((b) => b.id !== budgetId)
          .sort(
            (a, b) =>
              Number(isSameDepartment(b, department)) -
                Number(isSameDepartment(a, department)) ||
              a.year - b.year ||
              getAvailableBudget(b) - getAvailableBudget(a),
          ),
      });
    } catch (err: any) {
      toast.error("Gagal memuat info budget", { description: err.message });
    } finally {
      setLoading(false);
    }
  };

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) load(budgetId);
  };

  const budget = data?.budget ?? null;
  const isCurrent = (c: BudgetCommitment) =>
    c.docType === current.docType && c.id === current.id;
  const others = (data?.commitments ?? []).filter((c) => !isCurrent(c));
  const othersTotal = sumMoney(others.map((c) => c.amount));
  // Multi budget: hanya jatah budget ini yang diperhitungkan.
  const currentAmount =
    allocations && current.amount != null
      ? (data?.commitments.find(isCurrent)?.amount ?? 0)
      : current.amount;
  const thisAmount = currentAmount ?? 0;
  const remaining = budget ? Number(budget.current_budget) : 0;
  const weekOutlook = budget ? data?.weekOutlooks.get(budget.id) : undefined;
  // Tarikan yang belum dibayar belum mengurangi saldo.
  const reserved = budget ? Number(budget.reserved_budget) || 0 : 0;
  const available = budget ? getAvailableBudget(budget) : 0;
  const projected = sumMoney([available, -othersTotal, -thisAmount]);
  // Porsi bar pemakaian saldo yang masih bisa dipakai (antrean lain lalu dokumen ini).
  const pct = (n: number) =>
    available > 0 ? Math.min(100, Math.max(0, (n / available) * 100)) : 0;
  const othersPct = pct(othersTotal);
  const thisPct = Math.min(100 - othersPct, pct(thisAmount));

  // Dokumen ini ikut ditampilkan di tabel antrean (disorot), walau tidak
  // dihitung sbg "antrean lain".
  const queueRows = data?.commitments ?? [];

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => handleOpenChange(true)}
      >
        <Wallet className="mr-2 h-4 w-4" /> Info Budget
      </Button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              Info Budget{budget ? ` - ${budget.name}` : ""}
              {budget && (
                <Badge variant={budget.is_active ? "default" : "secondary"}>
                  {budget.is_active ? "Aktif" : "Nonaktif"}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {budget
                ? `${budget.company_code ?? "-"} · Departemen: ${budget.departments?.join(", ") || "-"} · Site: ${budget.sites?.length ? budget.sites.join(", ") : "Tanpa site"}`
                : "Bahan analisa sebelum approve - budget yang kurang tidak memblokir dokumen."}
            </DialogDescription>
          </DialogHeader>

          {allocations && (
            <div className="flex flex-wrap gap-2">
              {allocations.map((a) => (
                <Button
                  key={a.budget_id}
                  size="sm"
                  variant={a.budget_id === budgetId ? "default" : "outline"}
                  aria-pressed={a.budget_id === budgetId}
                  disabled={loading}
                  onClick={() => {
                    setPickedId(a.budget_id);
                    load(a.budget_id);
                  }}
                >
                  {a.name} · {formatCurrency(a.amount)}
                </Button>
              ))}
            </div>
          )}

          {loading && !data ? (
            <div className="flex h-40 items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            </div>
          ) : (
            <div className={cn("space-y-6", loading && "opacity-60")}>
              {!budget ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
                  {budgetId
                    ? "Budget dokumen ini tidak ditemukan."
                    : deletedBudgetName
                      ? `Budget "${deletedBudgetName}" sudah dihapus.`
                      : "Dokumen ini belum dipasangi budget."}{" "}
                  Lihat budget aktif lain di bawah. Approver bisa memasang
                  budget lewat &ldquo;Edit &amp; Setujui&rdquo;.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <SummaryCard
                      label="Sisa Budget Saat Ini"
                      value={formatCurrency(remaining)}
                      hint={
                        reserved > 0
                          ? `${formatCurrency(reserved)} menunggu dibayar Finance`
                          : `Budget ${budget.year}: ${formatCurrency(budget.initial_budget)}`
                      }
                    />
                    <SummaryCard
                      label="Antrean Dokumen Lain"
                      value={formatCurrency(othersTotal)}
                      hint={`${others.length} dokumen belum ditarik`}
                    />
                    <SummaryCard
                      label={current.amountLabel ?? "Dokumen Ini"}
                      value={
                        currentAmount != null
                          ? formatCurrency(thisAmount)
                          : "-"
                      }
                      hint={
                        currentAmount == null
                          ? "Tidak ada yang akan ditarik lagi"
                          : undefined
                      }
                    />
                    <SummaryCard
                      label="Proyeksi Sisa"
                      value={formatCurrency(projected)}
                      hint={
                        projected < 0
                          ? `Kurang ${formatCurrency(-projected)} kalau semua dibayar`
                          : "Setelah semua tarikan, antrean & dokumen ini dibayar"
                      }
                      tone={projected < 0 ? "danger" : "success"}
                    />
                  </div>

                  {weekOutlook && (
                    <p className="text-sm text-muted-foreground">
                      Minggu tujuan {formatWeekRange(weekOutlook.week)}: budget{" "}
                      {formatCurrency(weekOutlook.limit)}, sudah ditarik{" "}
                      {formatCurrency(weekOutlook.drawn)}, antrean lain{" "}
                      {formatCurrency(weekOutlook.queued)}, sisa{" "}
                      <span className="font-medium text-foreground tabular-nums">
                        {formatCurrency(Math.max(0, weekOutlook.available))}
                      </span>
                      .
                    </p>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full bg-amber-400"
                        style={{ width: `${othersPct}%` }}
                      />
                      <div
                        className={cn(
                          "h-full",
                          projected < 0 ? "bg-red-500" : "bg-primary",
                        )}
                        style={{ width: `${thisPct}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-amber-400" />
                        Antrean lain
                      </span>
                      <span className="flex items-center gap-1.5">
                        <span
                          className={cn(
                            "h-2 w-2 rounded-full",
                            projected < 0 ? "bg-red-500" : "bg-primary",
                          )}
                        />
                        Dokumen ini
                      </span>
                      <span>dari yang masih bisa dipakai {formatCurrency(available)}</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <SectionTitle>
                      Antrean di Budget Ini ({queueRows.length})
                    </SectionTitle>
                    <p className="text-xs text-muted-foreground">
                      Pengajuan/Voucher yang dananya belum ditarik. Voucher
                      Approved dihitung sisa yang belum ditarik. Saldo budget
                      baru berkurang saat Finance membayar tarikan.
                    </p>
                    <div className="overflow-x-auto rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Dokumen</TableHead>
                            <TableHead>Pemohon</TableHead>
                            <TableHead className="w-[120px]">Status</TableHead>
                            <TableHead className="w-[140px] text-right">
                              Nominal
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {queueRows.length === 0 ? (
                            <TableRow>
                              <TableCell
                                colSpan={4}
                                className="h-16 text-center text-sm text-muted-foreground"
                              >
                                Tidak ada antrean.
                              </TableCell>
                            </TableRow>
                          ) : (
                            queueRows.map((c) => (
                              <TableRow
                                key={`${c.docType}-${c.id}`}
                                className={cn(isCurrent(c) && "bg-primary/5")}
                              >
                                <TableCell className="text-sm">
                                  <Link
                                    href={`/petty-cash/${c.docType}/${c.id}`}
                                    target="_blank"
                                    className="inline-flex items-center gap-1 font-semibold hover:underline"
                                  >
                                    {c.kode}
                                    <ExternalLink className="h-3 w-3" />
                                  </Link>
                                  <div className="text-xs text-muted-foreground">
                                    {DOC_LABEL[c.docType]} ·{" "}
                                    {formatDate(c.createdAt)}
                                    {isCurrent(c) && (
                                      <Badge
                                        variant="outline"
                                        className="ml-2 px-1.5 py-0 text-[10px]"
                                      >
                                        Dokumen ini
                                      </Badge>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell className="text-sm">
                                  {c.requesterName ?? "-"}
                                </TableCell>
                                <TableCell>
                                  <Badge
                                    className={cn(
                                      PC_PENGAJUAN_STATUS_COLORS[c.status] ||
                                        PC_PENGAJUAN_STATUS_COLOR_DEFAULT,
                                      "whitespace-nowrap",
                                    )}
                                  >
                                    {pcStatusLabel(c.status)}
                                  </Badge>
                                </TableCell>
                                <TableCell className="text-right text-sm font-semibold tabular-nums">
                                  {formatCurrency(c.amount)}
                                </TableCell>
                              </TableRow>
                            ))
                          )}
                        </TableBody>
                      </Table>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <SectionTitle>Mutasi Terakhir</SectionTitle>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setHistoryOpen(true)}
                      >
                        <History className="mr-2 h-4 w-4" /> Riwayat Lengkap
                      </Button>
                    </div>
                    {(data?.history ?? []).length === 0 ? (
                      <p className="text-sm text-muted-foreground">
                        Belum ada mutasi.
                      </p>
                    ) : (
                      <ul className="divide-y rounded-md border">
                        {data!.history.slice(0, 5).map((h) => (
                          <li
                            key={h.id}
                            className="flex items-start justify-between gap-3 p-2.5 text-sm"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "font-normal",
                                    BUDGET_HISTORY_KINDS[h.kind].className,
                                  )}
                                >
                                  {BUDGET_HISTORY_KINDS[h.kind].label}
                                </Badge>
                                <span className="text-xs text-muted-foreground">
                                  {formatDate(h.createdAt)}
                                </span>
                              </div>
                              <p
                                className="mt-0.5 truncate text-xs text-muted-foreground"
                                title={h.description}
                              >
                                {h.reference?.label
                                  ? `${h.reference.label} · `
                                  : ""}
                                {h.description}
                              </p>
                            </div>
                            <div className="shrink-0 text-right tabular-nums">
                              <p
                                className={cn(
                                  "font-semibold",
                                  h.change > 0 && "text-emerald-600",
                                  h.change < 0 && "text-red-600",
                                )}
                              >
                                {h.change > 0 ? "+" : ""}
                                {formatCurrency(h.change)}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Sisa {formatCurrency(h.after)}
                              </p>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              <div className="space-y-2">
                <SectionTitle>
                  Budget Aktif Lain di {companyCode} (
                  {data?.otherBudgets.length ?? 0})
                </SectionTitle>
                {(data?.otherBudgets ?? []).length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Tidak ada budget aktif lain.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Budget</TableHead>
                          <TableHead>Cakupan</TableHead>
                          <TableHead className="w-[140px] text-right">
                            Sisa Minggu Tujuan
                          </TableHead>
                          <TableHead className="w-[140px] text-right">
                            Sisa Tahunan
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {data!.otherBudgets.map((b) => (
                          <TableRow key={b.id}>
                            <TableCell className="text-sm font-medium">
                              {b.name} {b.year}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground">
                              {b.company_code ?? "-"}
                              {" · "}
                              {b.departments?.join(", ") || "-"}
                              {" · "}
                              {b.sites?.length ? b.sites.join(", ") : "Tanpa site"}
                            </TableCell>
                            <TableCell className="text-right text-sm font-semibold tabular-nums">
                              {data!.weekOutlooks.has(b.id)
                                ? formatCurrency(
                                    Math.max(
                                      0,
                                      data!.weekOutlooks.get(b.id)!.available,
                                    ),
                                  )
                                : "-"}
                            </TableCell>
                            <TableCell className="text-right text-sm tabular-nums">
                              {formatCurrency(b.current_budget)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {budget && (
        <BudgetHistoryDialog
          open={historyOpen}
          onOpenChange={setHistoryOpen}
          name={budget.name}
          sourceKey={budget.id}
          load={() => loadPcBudgetHistory(budget.id)}
          meta={[
            { label: "Departemen", value: budget.departments?.join(", ") },
            {
              label: "Site",
              value: budget.sites?.join(", ") || "Tanpa site",
            },
            { label: "Perusahaan", value: budget.company_code },
          ]}
          isActive={budget.is_active}
          initialBudget={budget.initial_budget}
          currentBudget={budget.current_budget}
          exportFileName={`Riwayat_Budget_PC_${budget.name}`}
        />
      )}
    </>
  );
}
