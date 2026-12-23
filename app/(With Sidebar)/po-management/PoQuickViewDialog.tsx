// src/app/(With Sidebar)/po-management/PoQuickViewDialog.tsx
//
// Ringkasan PO (Admin Quick View) saat baris tabel PO Management diklik -
// padanan Quick View di MR Management. Data diambil ulang per PO (tabel cuma
// memuat kolom ringkas), plus shortcut: Aksi Admin, Riwayat Aktivitas, buka
// MR referensi, Edit Admin, dan detail lengkap.

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Building2,
  Calendar,
  CircleUser,
  Clock,
  CreditCard,
  DollarSign,
  Edit,
  Eye,
  FileText,
  History,
  Layers,
  Loader2,
  Store,
  Tag,
  Wallet,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CopyTextButton } from "@/components/ui/copy-text-button";
import { ActivityLogDialog } from "@/components/activity-log-dialog";
import { AdminDocumentActionsMenu } from "@/components/admin-document-actions/AdminDocumentActionsMenu";
import { fetchPurchaseOrderById } from "@/services/purchaseOrderService";
import { PoReturnBadges } from "@/components/po-return/ReturnBadges";
import { Approval, PurchaseOrderDetail } from "@/type";
import {
  DOC_STATUS_CANCELLED,
  PO_REF_STATUS_COLORS,
  PO_REF_STATUS_COLOR_DEFAULT,
  PO_STATUS_FULL_RECEIVED,
  isDpBpPaymentTerm,
  isPoPaid,
} from "@/type/enum";
import {
  cn,
  formatAge,
  formatCurrency,
  formatDateFriendly,
  getCurrentApprover,
} from "@/lib/utils";

export function PoStatusBadge({ status }: { status: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "font-normal",
        PO_REF_STATUS_COLORS[status] || PO_REF_STATUS_COLOR_DEFAULT,
      )}
    >
      {status}
    </Badge>
  );
}

export function PoPaymentBadge({
  po,
}: {
  po: {
    approvals?: Approval[] | null;
    payment_term?: string | null;
    dp_paid?: boolean | null;
    bp_paid?: boolean | null;
  };
}) {
  if (isPoPaid(po.approvals)) {
    return (
      <Badge className="flex w-fit items-center gap-1 bg-green-100 text-green-800 border border-green-300 dark:bg-green-900/50 dark:text-green-300 dark:border-green-700">
        <CreditCard className="h-3 w-3" /> Paid
      </Badge>
    );
  }
  if (isDpBpPaymentTerm(po.payment_term) && (po.dp_paid || po.bp_paid)) {
    return (
      <Badge className="flex w-fit items-center gap-1 bg-orange-100 text-orange-800 border border-orange-300 dark:bg-orange-900/50 dark:text-orange-300 dark:border-orange-700">
        <CreditCard className="h-3 w-3" /> {po.dp_paid ? "DP Lunas" : "BP Lunas"}
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="w-fit">
      Unpaid
    </Badge>
  );
}

const APPROVAL_STEP_COLORS: Record<string, string> = {
  approved:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800",
  rejected:
    "bg-red-50 text-red-700 border-red-200 dark:bg-red-900/40 dark:text-red-300 dark:border-red-800",
};

function InfoCell({
  icon: Icon,
  label,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <p className="text-muted-foreground text-xs flex items-center gap-1">
        <Icon className="h-3 w-3" /> {label}
      </p>
      <div className="font-medium break-words">{children}</div>
    </div>
  );
}

export function PoQuickViewDialog({
  poId,
  open,
  onOpenChange,
  actor,
  onChanged,
}: {
  poId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Admin yang sedang login - untuk Aksi Admin. */
  actor: { id: string; name: string } | null;
  /** Dipanggil setelah Aksi Admin berhasil - muat ulang tabel. */
  onChanged: () => void;
}) {
  const [po, setPo] = useState<PurchaseOrderDetail | null>(null);
  const [loading, setLoading] = useState(false);
  // Respon PO lama (baris lain sudah diklik) dibuang.
  const requestSeq = useRef(0);

  const load = useCallback(async (id: number) => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const data = await fetchPurchaseOrderById(id);
      if (seq === requestSeq.current) setPo(data);
    } catch {
      if (seq === requestSeq.current) setPo(null);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || poId === null) return;
    setPo(null);
    load(poId);
  }, [open, poId, load]);

  const approvals = Array.isArray(po?.approvals) ? po.approvals : [];
  const currentApprover =
    po?.status === "Pending Approval" ? getCurrentApprover(approvals) : null;
  const items = Array.isArray(po?.items) ? po.items : [];
  const isCancelled = po?.status === DOC_STATUS_CANCELLED;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl lg:max-w-5xl xl:max-w-6xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-xl flex flex-wrap items-center gap-2 pr-6">
            <FileText className="h-5 w-5 shrink-0" />
            <span>Ringkasan PO: {po?.kode_po ?? "..."}</span>
            {po && (
              <CopyTextButton
                text={po.kode_po}
                label="Salin kode PO"
                className="size-7 -ml-1"
              />
            )}
            {po?.is_asset && (
              <Badge className="bg-purple-600 hover:bg-purple-600 text-white">
                PO Asset
              </Badge>
            )}
          </DialogTitle>
          <DialogDescription>
            Informasi singkat, jalur approval, dan daftar barang (Admin Quick View).
          </DialogDescription>
        </DialogHeader>

        {loading && !po ? (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Memuat data PO...
          </div>
        ) : !po ? (
          <p className="py-16 text-center text-sm text-muted-foreground">
            Data PO tidak ditemukan.
          </p>
        ) : (
          <div className="space-y-6">
            {isCancelled && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>PO dibatalkan</AlertTitle>
                <AlertDescription>
                  {po.cancel_reason || "Tanpa alasan tercatat."}
                  {po.refund_note && <> Catatan refund: {po.refund_note}</>}
                </AlertDescription>
              </Alert>
            )}

            {/* Info utama */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4 p-4 bg-muted/30 rounded-lg text-sm border">
              <InfoCell icon={CircleUser} label="Pembuat PO">
                {po.users_with_profiles?.nama || "N/A"}
              </InfoCell>
              <InfoCell icon={Building2} label="Perusahaan">
                {po.company_code || "N/A"}
              </InfoCell>
              <InfoCell icon={Layers} label="Ref. MR">
                {po.material_requests && po.mr_id ? (
                  <Link
                    href={`/material-request/${po.mr_id}`}
                    className="text-primary hover:underline"
                  >
                    {po.material_requests.kode_mr}
                  </Link>
                ) : (
                  "Direct PO"
                )}
              </InfoCell>
              <InfoCell icon={Store} label="Vendor">
                {po.vendor_details?.nama_vendor || "N/A"}
              </InfoCell>
              <InfoCell icon={Tag} label="Status">
                <div className="flex flex-col items-start gap-1">
                  <PoStatusBadge status={po.status} />
                  <PoReturnBadges summary={po.return_summary} compact />
                  {currentApprover && (
                    <span className="text-[11px] font-normal text-muted-foreground">
                      Menunggu {currentApprover.nama}
                    </span>
                  )}
                </div>
              </InfoCell>
              <InfoCell icon={CreditCard} label="Pembayaran">
                <PoPaymentBadge po={po} />
              </InfoCell>
              <InfoCell icon={Wallet} label="Jenis Pembayaran">
                {po.payment_term || "N/A"}
              </InfoCell>
              <InfoCell icon={Calendar} label="Dibuat">
                {formatDateFriendly(po.created_at)}
              </InfoCell>
              <InfoCell icon={Clock} label="Umur PO">
                {formatAge(
                  po.created_at,
                  po.full_received_at,
                  po.status === PO_STATUS_FULL_RECEIVED,
                )}
              </InfoCell>
              <InfoCell icon={DollarSign} label="Total Harga" className="col-span-2 md:col-span-3">
                <span className="font-bold text-lg">
                  {formatCurrency(po.total_price)}
                </span>
              </InfoCell>
            </div>

            {/* Jalur approval */}
            {approvals.length > 0 && (
              <div>
                <h4 className="font-semibold flex items-center gap-2 mb-2">
                  <History className="h-4 w-4" /> Jalur Approval
                </h4>
                <ol className="flex flex-wrap gap-2">
                  {approvals.map((a, i) => (
                    <li key={i}>
                      <Badge
                        variant="outline"
                        className={cn(
                          "font-normal",
                          APPROVAL_STEP_COLORS[a.status] ??
                            (a === currentApprover
                              ? PO_REF_STATUS_COLOR_DEFAULT
                              : "text-muted-foreground"),
                        )}
                        title={a.type}
                      >
                        {i + 1}. {a.nama || "?"}
                        <span className="ml-1 opacity-70">({a.status})</span>
                      </Badge>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Daftar barang */}
            <div>
              <h4 className="font-semibold flex items-center gap-2 mb-2">
                <Layers className="h-4 w-4" /> Daftar Barang
              </h4>
              <div className="border rounded-md overflow-hidden">
                <Table>
                  <TableHeader className="bg-muted/50">
                    <TableRow>
                      <TableHead>Nama Barang</TableHead>
                      <TableHead>Part Number</TableHead>
                      <TableHead>Qty</TableHead>
                      <TableHead>UoM</TableHead>
                      <TableHead>Harga</TableHead>
                      <TableHead>Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.length > 0 ? (
                      items.map((item, i) => (
                        <TableRow key={i}>
                          <TableCell className="font-medium whitespace-normal break-words max-w-[260px]">
                            {item.name}
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            {item.part_number || "-"}
                          </TableCell>
                          <TableCell>{item.qty}</TableCell>
                          <TableCell>{item.uom}</TableCell>
                          <TableCell>{formatCurrency(item.price)}</TableCell>
                          <TableCell>{formatCurrency(item.total_price)}</TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell
                          colSpan={6}
                          className="text-center text-muted-foreground h-16"
                        >
                          Tidak ada barang.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </div>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {po && (
              <AdminDocumentActionsMenu
                docType="po"
                docId={po.id}
                status={po.status}
                actor={actor}
                disabled={loading}
                onDone={async () => {
                  onChanged();
                  await load(po.id);
                }}
              />
            )}
            {po && (
              <ActivityLogDialog
                resourceType="purchase_order"
                resourceId={String(po.id)}
                trigger={
                  <Button variant="outline" size="sm">
                    <History className="mr-2 h-4 w-4" /> Riwayat
                  </Button>
                }
              />
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Tutup
            </Button>
            {po?.mr_id && (
              <Button variant="outline" asChild>
                <Link href={`/material-request/${po.mr_id}`}>
                  <Layers className="mr-2 h-4 w-4" /> Lihat MR
                </Link>
              </Button>
            )}
            {po && (
              <Button variant="outline" asChild>
                <Link href={`/po-management/edit/${po.id}`}>
                  <Edit className="mr-2 h-4 w-4" /> Edit Admin
                </Link>
              </Button>
            )}
            {po && (
              <Button asChild>
                <Link href={`/purchase-order/${po.id}`}>
                  <Eye className="mr-2 h-4 w-4" /> Lihat Detail Lengkap
                </Link>
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
