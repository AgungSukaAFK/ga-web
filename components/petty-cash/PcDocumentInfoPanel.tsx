// src/components/petty-cash/PcDocumentInfoPanel.tsx
//
// Panel info LENGKAP sebuah dokumen Petty Cash (Pengajuan/Voucher/Deklarasi)
// - requester, departemen, company, site, budget, tanggal/minggu
// dibutuhkan, item + COA, jalur approval, lampiran, diskusi/riwayat
// penolakan, dan riwayat revisi. Dipakai di dialog detail "Pengajuan Saya",
// dialog approval (semua tahap), halaman Management, dan halaman detail
// cetak `[id]` - satu tempat, bukan markup yang di-duplikasi di tiap file.
//
// TIDAK ADA field cost center (beda dari Cost Center MR/PO) - Petty Cash
// punya Budgeting sendiri (petty_cash_budget, lihat komentar
// PettyCashBudget di type/index.ts), itu yang ditampilkan lewat
// budgetName/budgetRemaining.

import { PcStepApproverLabel } from "@/components/petty-cash/PcStepApproverLabel";
import { Badge } from "@/components/ui/badge";
import { RichContentView } from "@/components/rich-content-view";
import { DiscussionAttachmentView } from "@/components/discussion-attachment-view";
import { parseRichValue } from "@/lib/rich-content";
import { PcItemsEditor } from "./PcItemsEditor";
import { PcCoaBreakdown } from "./PcCoaBreakdown";
import { PcRevisionHistory } from "./PcRevisionHistory";
import {
  Attachment,
  PcBudgetAllocation,
  PcDocumentRevision,
  PcPaymentInfo,
  PettyCashPengajuanApprover,
  PettyCashPengajuanItem,
} from "@/type";
import { PcPaymentInfoView } from "./PcPaymentInfoView";
import { PcBudgetWarning } from "./PcBudgetWarning";
import { PcDocWeekBudgetWarning } from "@/components/petty-cash/PcWeekBudgetWarning";
import type { BudgetDocRef } from "@/services/pettyCashBudgetService";
import { PcBudgetSplitInfo } from "./PcBudgetSplitInfo";
import { formatCurrency } from "@/lib/utils";
import { getPcApprovalLevel } from "@/lib/pcApprovalFlow";
import { AdminApprovalNote } from "@/components/admin-approval-note";
import { PcApprovalLevelBadge } from "./PcApprovalLevelBadge";
import {
  Building2,
  CalendarDays,
  CheckCircle2,
  Clock,
  HandCoins,
  MapPin,
  User,
  UserCheck,
  Wallet,
  XCircle,
} from "lucide-react";
import { UserAvatar } from "@/components/user-avatar";

const formatDate = (d: string | Date) =>
  new Date(d).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

const InfoField = ({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
}) => (
  <div>
    <p className="text-xs text-muted-foreground mb-0.5 flex items-center gap-1">
      <Icon className="h-3 w-3" /> {label}
    </p>
    <p className="text-sm font-medium">{value ?? "-"}</p>
  </div>
);

interface PcDocumentInfoPanelProps {
  requesterName?: string | null;
  requesterEmail?: string | null;
  department: string;
  companyCode: string;
  /** Pengajuan/Voucher - memperingatkan kalau budget minggu tujuannya kurang. */
  weekBudgetCheck?: BudgetDocRef & { budgetId: number | null };
  site?: string | null;
  budgetName?: string | null;
  budgetRemaining?: number | null;
  // Pembagian ke >1 budget (getPcBudgetSplit) - tampil sbg rincian sendiri,
  // menggantikan field Budget & peringatan satu budget. `budgetVoucherId`
  // diisi kalau dokumennya Voucher.
  budgetSplit?: PcBudgetAllocation[] | null;
  budgetVoucherId?: number;
  // Nominal yang dibandingkan dgn budgetRemaining utk peringatan "budget
  // tidak mencukupi" (lihat pcBudgetCheckAmount, PcBudgetWarning.tsx).
  // undefined/null = tidak dicek (mis. Sub-Voucher/Deklarasi, budget-nya
  // sudah terpotong).
  budgetCheckAmount?: number | null;
  budgetCheckLabel?: string;
  // Pengguna Budget (lihat PettyCashPengajuan.pengguna_budget_*) - kosong
  // (dokumen lama/tidak di-join) = field disembunyikan.
  penggunaBudgetName?: string | null;
  neededDate?: string | Date | null;
  weekOfMonth?: number | null;
  showNeededDate?: boolean;
  // Metode pencairan (Voucher/Sub-Voucher) - undefined = field
  // disembunyikan (Pengajuan/Deklarasi tidak punya). `paymentPlanned` =
  // masih rencana di Voucher (tarikan belum dibayar).
  payment?: Partial<PcPaymentInfo> | null;
  paymentPlanned?: boolean;
  notes: string | null;
  items: PettyCashPengajuanItem[];
  totalAmount: number;
  attachments: Attachment[];
  approvals: PettyCashPengajuanApprover[];
  // false utk dokumen yang tidak punya jalur approval sendiri (Sub-Voucher -
  // persetujuannya sudah ada di level Voucher induk, lihat komentar
  // PettyCashSubVoucher, type/index.ts) - menyembunyikan section "Jalur
  // Approval" sepenuhnya, bukan cuma menampilkannya kosong.
  showApprovals?: boolean;
  discussions?: any[];
  revisions?: PcDocumentRevision[];
}

export function PcDocumentInfoPanel({
  requesterName,
  requesterEmail,
  department,
  companyCode,
  site,
  budgetName,
  budgetRemaining,
  budgetSplit,
  budgetVoucherId,
  budgetCheckAmount,
  budgetCheckLabel,
  weekBudgetCheck,
  penggunaBudgetName,
  neededDate,
  weekOfMonth,
  showNeededDate = true,
  payment,
  paymentPlanned = false,
  notes,
  items,
  totalAmount,
  attachments,
  approvals,
  showApprovals = true,
  discussions,
  revisions,
}: PcDocumentInfoPanelProps) {
  return (
    <div className="space-y-5">
      <PcBudgetWarning
        amount={budgetSplit ? null : budgetCheckAmount}
        budgetRemaining={budgetRemaining}
        budgetName={budgetName}
        amountLabel={budgetCheckLabel}
      />
      {weekBudgetCheck?.budgetId &&
        !budgetSplit &&
        budgetCheckAmount != null &&
        neededDate && (
          <PcDocWeekBudgetWarning
            doc={weekBudgetCheck}
            budgetId={weekBudgetCheck.budgetId}
            neededDate={String(neededDate).slice(0, 10)}
            amount={budgetCheckAmount}
          />
        )}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 rounded-md border p-4 bg-muted/20">
        <InfoField
          icon={User}
          label="Pemohon"
          value={
            requesterEmail ? (
              <span title={requesterEmail}>{requesterName || "-"}</span>
            ) : (
              requesterName
            )
          }
        />
        {penggunaBudgetName && (
          <InfoField
            icon={UserCheck}
            label="Pengguna Budget"
            value={penggunaBudgetName}
          />
        )}
        <InfoField icon={Building2} label="Departemen" value={department} />
        <InfoField icon={Wallet} label="Company" value={companyCode} />
        <InfoField icon={MapPin} label="Site" value={site} />
        {budgetName && !budgetSplit && (
          <InfoField
            icon={Wallet}
            label="Budget"
            value={
              budgetRemaining != null
                ? `${budgetName} (Sisa ${formatCurrency(budgetRemaining)})`
                : budgetName
            }
          />
        )}
        {showNeededDate && neededDate && (
          <InfoField
            icon={CalendarDays}
            label="Tanggal Dibutuhkan"
            value={formatDate(neededDate)}
          />
        )}
        {showNeededDate && weekOfMonth != null && (
          <InfoField
            icon={CalendarDays}
            label="Minggu ke-"
            value={`Minggu ke-${weekOfMonth}`}
          />
        )}
        {payment !== undefined && (
          <InfoField
            icon={HandCoins}
            label="Metode Pencairan"
            value={
              <PcPaymentInfoView payment={payment} planned={paymentPlanned} />
            }
          />
        )}
      </div>

      {budgetSplit && (
        <PcBudgetSplitInfo
          allocations={budgetSplit}
          voucherId={budgetVoucherId}
          checkBalance={budgetCheckAmount != null}
          neededDate={neededDate ? String(neededDate).slice(0, 10) : null}
          doc={weekBudgetCheck}
        />
      )}

      {notes && (
        <div className="text-sm bg-muted/50 rounded-md p-3 border">
          <RichContentView content={parseRichValue(notes)} />
        </div>
      )}

      <PcItemsEditor readOnly initialItems={items} />

      <div className="flex flex-col sm:flex-row gap-4 sm:items-start sm:justify-between">
        <PcCoaBreakdown items={items} />
        <div className="text-right sm:ml-auto">
          <p className="text-xs text-muted-foreground">Total</p>
          <p className="text-xl font-bold text-primary">
            {formatCurrency(totalAmount)}
          </p>
        </div>
      </div>

      {showApprovals && (
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">
          Jalur Approval
        </p>
        <div className="space-y-1">
          {approvals.map((app, i) => (
            <div
              key={i}
              className="flex items-center justify-between text-sm border rounded-md px-3 py-1.5"
            >
              <span className="flex min-w-0 items-center gap-2">
                <UserAvatar
                  userId={app.userid}
                  name={app.nama}
                  className="h-6 w-6"
                  fallbackClassName="text-[10px]"
                />
                <span className="min-w-0">
                  {i + 1}. <PcStepApproverLabel step={app} />
                  <AdminApprovalNote step={app} />
                </span>
                <PcApprovalLevelBadge level={getPcApprovalLevel(approvals, i)} />
              </span>
              <div className="flex items-center gap-2">
                {app.processed_at && (
                  <span className="text-[10px] text-muted-foreground">
                    {formatDate(app.processed_at)}
                  </span>
                )}
                {app.status === "approved" ? (
                  <Badge className="bg-green-50 text-green-700 border-green-200 dark:bg-green-900/40 dark:text-green-300 dark:border-green-800">
                    <CheckCircle2 className="h-3 w-3 mr-1" /> Approved
                  </Badge>
                ) : app.status === "rejected" ? (
                  <Badge variant="destructive">
                    <XCircle className="h-3 w-3 mr-1" /> Rejected
                  </Badge>
                ) : (
                  <Badge variant="outline">
                    <Clock className="h-3 w-3 mr-1" /> Pending
                  </Badge>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      )}

      {attachments?.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            Lampiran
          </p>
          <div className="grid gap-2">
            {attachments.map((file, i) => (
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
      )}

      {discussions && discussions.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium text-muted-foreground">
            Catatan / Riwayat
          </p>
          <div className="space-y-2">
            {discussions.map((d: any, i: number) => (
              <div key={i} className="text-sm bg-muted/50 rounded-md p-3 border">
                <div className="flex justify-between items-center mb-1">
                  <span className="font-semibold text-xs">{d.user_name}</span>
                  <span className="text-[10px] text-muted-foreground">
                    {new Date(d.timestamp).toLocaleString("id-ID")}
                  </span>
                </div>
                <RichContentView
                  content={d.content}
                  text={d.message}
                  mentions={d.mentions}
                />
                {d.attachment && (
                  <DiscussionAttachmentView attachment={d.attachment} />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <PcRevisionHistory
        revisions={revisions}
        showNeededDate={showNeededDate}
        current={{
          needed_date: neededDate ?? undefined,
          week_of_month: weekOfMonth,
          notes,
          items,
          attachments,
          payment: payment ?? undefined,
          budget: budgetName,
        }}
      />
    </div>
  );
}
