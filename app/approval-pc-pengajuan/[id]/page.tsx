// src/app/approval-pc-pengajuan/[id]/page.tsx
//
// Halaman verifikasi publik utk kode QR di dokumen cetak Input Pengajuan
// Petty Cash - mirror app/approval-po/[id]/page.tsx (lihat komentar di sana
// utk alasan bentuknya: fetch minimal fields langsung dari tabel, render
// riwayat approval). Tetap butuh login (RLS petty_cash_pengajuan_select
// scoped `to authenticated`, sama batasannya dengan approval-po/[id]).

"use client";

import { PcStepApproverLabel } from "@/components/petty-cash/PcStepApproverLabel";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { PettyCashPengajuan, PettyCashPengajuanApprover } from "@/type";
import { formatCurrency, formatDateFriendly, formatDateWithTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { AdminApprovalNote } from "@/components/admin-approval-note";
import { PcCoaBadge } from "@/components/petty-cash/PcCoaBadge";
import { Check, Clock, X } from "lucide-react";
import { PcApprovalLevelBadge } from "@/components/petty-cash/PcApprovalLevelBadge";
import { getPcApprovalLevel } from "@/lib/pcApprovalFlow";
import {
  usePcVerifyAccess,
  useHighlightedStep,
  PcVerifyLoading,
  PcVerifyDenied,
  PcVerifyDetailButton,
} from "@/components/petty-cash/usePcVerifyAccess";

type PengajuanApprovalDetail = Pick<
  PettyCashPengajuan,
  | "kode_pengajuan"
  | "department"
  | "site"
  | "needed_date"
  | "week_of_month"
  | "total_amount"
  | "status"
  | "approvals"
  | "user_id"
  | "items"
  | "created_at"
  | "pengguna_budget_nama"
> & {
  users_with_profiles: { nama: string } | null;
};

const getApprovalStatusBadge = (
  status: "pending" | "approved" | "rejected",
) => {
  switch (status) {
    case "approved":
      return (
        <Badge className="bg-green-500 text-white">
          <Check className="mr-1 h-3 w-3" />
          Approved
        </Badge>
      );
    case "rejected":
      return (
        <Badge variant="destructive">
          <X className="mr-1 h-3 w-3" />
          Rejected
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary">
          <Clock className="mr-1 h-3 w-3" />
          Pending
        </Badge>
      );
  }
};

export default function ApprovalPcPengajuanPage() {
  const params = useParams();
  const id = params.id as string;
  const [doc, setDoc] = useState<PengajuanApprovalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const fetchData = async () => {
      setLoading(true);
      const supabase = createClient();

      const { data, error } = await supabase
        .from("petty_cash_pengajuan")
        .select(
          `
            user_id, kode_pengajuan, department, site, needed_date, week_of_month,
            total_amount, status, approvals, items, created_at, pengguna_budget_nama,
            users_with_profiles:profiles!user_id (nama)
          `,
        )
        .eq("id", id)
        .maybeSingle();

      if (error) {
        setError(error.message);
      } else if (data) {
        const normalized = {
          ...data,
          users_with_profiles: Array.isArray(
            (data as any).users_with_profiles,
          )
            ? (data as any).users_with_profiles[0] || null
            : (data as any).users_with_profiles || null,
        } as unknown as PengajuanApprovalDetail;
        setDoc(normalized);
      } else {
        setError("Pengajuan Petty Cash tidak ditemukan.");
      }
      setLoading(false);
    };
    fetchData();
  }, [id]);

  const access = usePcVerifyAccess({
    doc,
    detailHref: `/petty-cash/pengajuan/${id}`,
  });
  const highlightStep = useHighlightedStep();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-2xl space-y-4">
          <Skeleton className="h-10 w-1/2" />
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  if (error || !doc) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="rounded-lg border p-8 text-center shadow-md">
          <h1 className="text-2xl font-bold text-destructive">
            Gagal Memuat Data
          </h1>
          <p className="mt-2 text-muted-foreground">
            {error || "Pengajuan Petty Cash tidak ditemukan."}
          </p>
        </div>
      </div>
    );
  }

  if (access.state === "loading") return <PcVerifyLoading />;
  if (access.state === "redirecting") {
    return <PcVerifyLoading message="Mengarahkan ke halaman approval..." />;
  }
  if (access.state === "denied") {
    return <PcVerifyDenied docLabel="pengajuan petty cash" />;
  }

  return (
    <div className="min-h-screen p-4 md:p-8">
      <div className="mx-auto max-w-3xl rounded-lg border shadow-lg">
        <div className="border-b p-6">
          <h1 className="text-3xl font-bold">Verifikasi Petty Cash - Input Pengajuan</h1>
          <p className="text-lg">{doc.kode_pengajuan}</p>
          {access.canOpenDetail && (
            <PcVerifyDetailButton href={`/petty-cash/pengajuan/${id}`} label="Lihat Detail Pengajuan" />
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 p-6 md:grid-cols-2">
          <div>
            <p className="text-sm font-medium">Dibuat Oleh</p>
            <p className="text-lg font-semibold">
              {doc.users_with_profiles?.nama || "N/A"}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">Pengguna Budget</p>
            <p className="text-lg font-semibold">
              {doc.pengguna_budget_nama || doc.users_with_profiles?.nama || "N/A"}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">Departemen</p>
            <p className="text-lg font-semibold">{doc.department}</p>
          </div>
          <div>
            <p className="text-sm font-medium">Site</p>
            <p className="text-lg font-semibold">{doc.site || "-"}</p>
          </div>
          <div>
            <p className="text-sm font-medium">Tanggal Dibutuhkan</p>
            <p className="text-lg font-semibold">
              {formatDateFriendly(doc.needed_date)}
              {doc.week_of_month ? ` (Minggu ke-${doc.week_of_month})` : ""}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">Tanggal Dibuat</p>
            <p className="text-lg font-semibold">
              {formatDateFriendly(doc.created_at)}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">Total Pengajuan</p>
            <p className="text-lg font-semibold">
              {formatCurrency(doc.total_amount)}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium">Status</p>
            <p className="text-lg font-semibold">{doc.status}</p>
          </div>
        </div>

        <div className="px-6 pb-6">
          <h2 className="text-xl font-semibold mb-3">Daftar Barang</h2>
          <div className="rounded-md border overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama Barang</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>COA</TableHead>
                  <TableHead>Qty</TableHead>
                  <TableHead className="text-right">Subtotal</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(doc.items || []).map((it, i) => (
                  <TableRow key={i}>
                    <TableCell>{it.part_name}</TableCell>
                    <TableCell>
                      <PcCoaBadge coa={it.coa} />
                    </TableCell>
                    <TableCell>{it.category || "-"}</TableCell>
                    <TableCell>
                      {it.qty} {it.uom || ""}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatCurrency(it.subtotal)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>

        <div className="p-6 pt-0">
          <h2 className="text-xl font-semibold">Riwayat Persetujuan</h2>
          <div className="mt-4 rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nama Approver</TableHead>
                  <TableHead>Departemen</TableHead>
                  <TableHead>Level</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Tanggal Diproses</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {!doc.approvals || doc.approvals.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-center">
                      Belum ada riwayat persetujuan.
                    </TableCell>
                  </TableRow>
                ) : (
                  (doc.approvals as PettyCashPengajuanApprover[]).map(
                    (app, index, arr) => (
                      <TableRow
                        key={index}
                        className={
                          highlightStep === index + 1
                            ? "bg-primary/10 font-semibold"
                            : undefined
                        }
                      >
                        <TableCell className="font-medium">
                          <PcStepApproverLabel step={app} hideDepartment />
                          <AdminApprovalNote step={app} />
                        </TableCell>
                        <TableCell>{app.department || "-"}</TableCell>
                        <TableCell>
                          <PcApprovalLevelBadge
                            level={getPcApprovalLevel(arr, index)}
                          />
                        </TableCell>
                        <TableCell>
                          {getApprovalStatusBadge(app.status)}
                        </TableCell>
                        <TableCell>
                          {app.processed_at
                            ? formatDateWithTime(app.processed_at)
                            : "-"}
                        </TableCell>
                      </TableRow>
                    ),
                  )
                )}
              </TableBody>
            </Table>
          </div>
        </div>
      </div>
    </div>
  );
}
