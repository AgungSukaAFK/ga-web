// src/app/(With Sidebar)/petty-cash/pengajuan/[id]/page.tsx
//
// Halaman detail LENGKAP sebuah Input Pengajuan Petty Cash - VIEW + EDIT di
// halaman yang sama: cetak (mirror arsitektur purchase-order/[id]/page.tsx,
// PrintablePO - tombol Cetak menunggu logo company ready lalu window.print()
// lewat double requestAnimationFrame, blok `.print-only` DI LUAR <Content>),
// approve/reject/edit-&-setujui (PcApprovalActions, muncul HANYA kalau
// giliran approval user ini sedang pending - isMyApprovalTurn,
// lib/pcApprovalFlow.ts - jalur approve/reject/edit yang sama dengan yang
// dipakai ApprovalPengajuanClient), override admin (PcAdminOverridePanel,
// muncul HANYA utk role admin), dan panel diskusi (DiscussionPanel, semua
// user login boleh kirim pesan).
//
// Pemohon bisa "Ajukan Pembatalan" (PcAjukanPembatalanButton) selama belum
// ada tarikan yang dibayar Finance - status permintaannya tampil di atas
// panel info (PcPembatalanStatus). Penanda Eskalasi cuma di layar, tidak
// ikut cetak.
//
// SELURUH <Content> di atas (bukan cuma cardAction) dibungkus `no-print` -
// kalau tidak, tampilan WEB-nya (badge, PcItemsEditor read-only, dst) ikut
// nampil di hasil cetak BARENGAN blok .print-only yang murni dokumen (lihat
// komentar sama persis di purchase-order/[id]/page.tsx, baris ~3743).

"use client";

import {
  getPcBudgetName,
  getPcBudgetRemaining,
  getPcBudgetSplit,
} from "@/lib/pcBudget";
import { use, Suspense, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useGoBack } from "@/hooks/use-go-back";
import { Content } from "@/components/content";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { createClient } from "@/lib/supabase/client";
import {
  fetchPengajuanById,
  approvePengajuanStep,
  rejectPengajuanStep,
  editAndApprovePengajuanStep,
  adminForceUpdatePengajuan,
} from "@/services/pettyCashPengajuanService";
import {
  adminDeletePettyCashDocument,
  adminRenamePettyCashKode,
} from "@/services/pettyCashAdminService";
import {
  addPengajuanDiscussion,
  PcDiscussionPayload,
} from "@/services/pcDiscussionService";
import { PettyCashPengajuan } from "@/type";
import {
  PC_PENGAJUAN_STATUS_COLORS,
  PC_PENGAJUAN_STATUS_COLOR_DEFAULT,
  PC_PENGAJUAN_STATUS_OPTIONS,
  pcStatusLabel,
} from "@/type/enum";
import { isMyApprovalTurn } from "@/lib/pcApprovalFlow";
import { buildPcPenarikanSummary, canRequestPembatalan } from "@/lib/pcChain";
import { PcEskalasiBadge } from "@/components/petty-cash/PcEskalasiBadge";
import {
  PcAjukanPembatalanButton,
  PcPembatalanStatus,
} from "@/components/petty-cash/PcPembatalan";
import { PcDocumentInfoPanel } from "@/components/petty-cash/PcDocumentInfoPanel";
import { pcBudgetCheckAmount } from "@/components/petty-cash/PcBudgetWarning";
import { getActiveDoc } from "@/lib/pcChain";
import { PcBudgetInfoDialog } from "@/components/petty-cash/PcBudgetInfoDialog";
import { PcRelatedDocs } from "@/components/petty-cash/PcRelatedDocs";
import { PcApprovalActions } from "@/components/petty-cash/PcApprovalActions";
import { PcAdminOverridePanel } from "@/components/petty-cash/PcAdminOverridePanel";
import { PcAdminControlSheet } from "@/components/petty-cash/PcAdminControlSheet";
import { DiscussionPanel } from "@/components/discussion-panel";
import { PrintablePettyCashDocument } from "@/components/petty-cash/PrintablePettyCashDocument";
import {
  PcPrintMenu,
  PcPrintMode,
  usePcPrintFromQuery,
} from "@/components/petty-cash/PcPrintMenu";
import { getCompanyDetails, waitForLogoReady } from "@/lib/companyDetails";
import { printWithFileName } from "@/lib/print";
import { toast } from "@/lib/toast";
import { adminUpdatePcApprovals } from "@/services/adminApprovalOverrideService";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, RotateCcw } from "lucide-react";

const DetailSkeleton = () => (
  <Content className="col-span-12">
    <Skeleton className="h-96 w-full" />
  </Content>
);

function PengajuanDetailContent({ id }: { id: string }) {
  const router = useRouter();
  const goBack = useGoBack("/petty-cash");
  const supabase = createClient();
  const [doc, setDoc] = useState<PettyCashPengajuan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printMode, setPrintMode] = useState<PcPrintMode>("qr");
  const [qrUrl, setQrUrl] = useState("");
  const [viewer, setViewer] = useState<{
    id: string;
    nama: string;
    isAdmin: boolean;
    // Dipakai mencocokkan step approval by departemen (isMyApprovalTurn).
    role: string | null;
    department: string | null;
    company: string | null;
    is_active: boolean | null;
  } | null>(null);
  const [processing, setProcessing] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await fetchPengajuanById(Number(id));
      setDoc(data);
    } catch (err: any) {
      setError(err.message || "Pengajuan tidak ditemukan.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [id]);

  useEffect(() => {
    const loadViewer = async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return;
      const { data: profile } = await supabase
        .from("profiles")
        .select("nama, role, department, company, is_active")
        .eq("id", user.id)
        .single();
      setViewer({
        id: user.id,
        nama: profile?.nama || user.email || "Unknown User",
        isAdmin: profile?.role === "admin",
        role: profile?.role ?? null,
        department: profile?.department ?? null,
        company: profile?.company ?? null,
        is_active: profile?.is_active ?? null,
      });
    };
    loadViewer();
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setQrUrl(`${window.location.origin}/approval-pc-pengajuan/${id}`);
    }
  }, [id]);

  const handlePrint = (mode: PcPrintMode) => {
    setPrintMode(mode);
    setIsPrinting(true);
  };

  // Tombol Download di list/modal (PcDownloadMenu) membuka halaman ini
  // dengan ?print=qr|wet - langsung cetak begitu dokumen termuat.
  usePcPrintFromQuery(!!doc, handlePrint);

  useEffect(() => {
    if (!isPrinting || !doc) return;
    let cancelled = false;
    let raf1 = 0;
    waitForLogoReady(getCompanyDetails(doc.company_code).logo).then(() => {
      if (cancelled) return;
      raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!cancelled) printWithFileName(doc.kode_pengajuan);
        });
      });
    });
    const reset = () => setIsPrinting(false);
    window.addEventListener("afterprint", reset, { once: true });
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      window.removeEventListener("afterprint", reset);
    };
  }, [isPrinting, doc]);

  const handleApprove = async () => {
    if (!doc || !viewer) return;
    setProcessing(true);
    try {
      await approvePengajuanStep(doc, viewer.id);
      toast.success(`${doc.kode_pengajuan} berhasil disetujui.`);
      await load();
    } catch (error: any) {
      toast.error("Gagal menyetujui", { description: error.message });
    } finally {
      setProcessing(false);
    }
  };

  const handleReject = async (reason: string) => {
    if (!doc || !viewer) return;
    setProcessing(true);
    try {
      await rejectPengajuanStep(doc, viewer.id, viewer.nama, reason);
      toast.success(`${doc.kode_pengajuan} ditolak.`);
      await load();
    } catch (error: any) {
      toast.error("Gagal menolak", { description: error.message });
    } finally {
      setProcessing(false);
    }
  };

  const handleEditAndApprove = async (edits: any) => {
    if (!doc || !viewer) return;
    setProcessing(true);
    try {
      await editAndApprovePengajuanStep(doc, viewer.id, viewer.nama, edits);
      toast.success(`${doc.kode_pengajuan} berhasil diedit & disetujui.`);
      await load();
    } catch (error: any) {
      toast.error("Gagal menyimpan & menyetujui", {
        description: error.message,
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleAdminSave = async (patch: {
    status: string;
    approvals: any[];
  }) => {
    if (!doc || !viewer) return;
    try {
      await adminUpdatePcApprovals("pengajuan", doc.id, {
        baselineApprovals: doc.approvals,
        nextApprovals: patch.approvals,
        baselineStatus: doc.status,
        requestedStatus: patch.status,
        actor: { userid: viewer.id, nama: viewer.nama },
      });
      toast.success(`${doc.kode_pengajuan} berhasil diperbarui (override).`);
      await load();
    } catch (error: any) {
      toast.error("Gagal menyimpan override", { description: error.message });
    }
  };

  const handleForceEdit = async (edits: any, reason: string) => {
    if (!doc) return;
    await adminForceUpdatePengajuan(doc.id, edits, reason);
    toast.success(`${doc.kode_pengajuan} berhasil diedit paksa.`);
    await load();
  };

  const handleRenameKode = async (newKode: string, reason: string) => {
    if (!doc) return;
    await adminRenamePettyCashKode("pengajuan", doc.id, newKode, reason);
    await load();
  };

  const handleDeleteDoc = async (reason: string) => {
    if (!doc) return;
    await adminDeletePettyCashDocument("pengajuan", doc.id, reason);
    toast.success(
      `${doc.kode_pengajuan} & seluruh turunannya berhasil dihapus.`,
    );
    router.push("/petty-cash/management");
  };

  const handlePostDiscussion = async (payload: PcDiscussionPayload) => {
    if (!doc) return;
    await addPengajuanDiscussion(doc.id, payload);
    await load();
  };

  if (loading) return <DetailSkeleton />;

  if (error || !doc) {
    return (
      <Content className="col-span-12">
        <div className="flex flex-col items-center justify-center h-96 text-center">
          <AlertTriangle className="w-16 h-16 text-destructive mb-4" />
          <h1 className="text-2xl font-bold">Data Tidak Ditemukan</h1>
          <p className="text-muted-foreground">{error}</p>
        </div>
      </Content>
    );
  }

  const statusColor =
    PC_PENGAJUAN_STATUS_COLORS[doc.status] || PC_PENGAJUAN_STATUS_COLOR_DEFAULT;
  const isMyTurn =
    doc.status === "In Approval" && viewer
      ? isMyApprovalTurn(doc.approvals, viewer)
      : false;
  const isOwner = viewer?.id === doc.user_id;
  const activeVoucher = getActiveDoc(doc.petty_cash_voucher);
  // Pengajuan yang ditolak bisa diajukan ulang pemiliknya sbg Pengajuan baru
  // (form Input Pengajuan terisi dari dokumen ini, lihat ?ulang= di
  // InputPengajuanClient.tsx).
  const canResubmit = doc.status === "Rejected" && viewer?.id === doc.user_id;

  return (
    <>
      <Content
        className="no-print"
        title={doc.kode_pengajuan}
        description="Detail lengkap Input Pengajuan Petty Cash."
        cardAction={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={goBack}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Kembali
            </Button>
            {canResubmit && (
              <Button asChild size="sm">
                <Link href={`/petty-cash/input-pengajuan?ulang=${doc.id}`}>
                  <RotateCcw className="h-4 w-4 mr-1" /> Ajukan Ulang
                </Link>
              </Button>
            )}
            {isOwner && canRequestPembatalan(doc) && (
              <PcAjukanPembatalanButton pengajuan={doc} onRequested={load} />
            )}
            {viewer?.isAdmin && (
              <PcAdminControlSheet kode={doc.kode_pengajuan}>
                <PcAdminOverridePanel
                  key={doc.id}
                  docType="pengajuan"
                  docId={doc.id}
                  kode={doc.kode_pengajuan}
                  status={doc.status}
                  approvals={doc.approvals}
                  statusOptions={PC_PENGAJUAN_STATUS_OPTIONS}
                  onSaveStatus={handleAdminSave}
                  docLabel="Pengajuan"
                  showNeededDate
                  // Begitu ada Voucher aktif, budget yang berlaku ada di sana.
                  budgetDoc={
                    activeVoucher
                      ? {
                          docType: "voucher",
                          id: activeVoucher.id,
                          kode: activeVoucher.kode_voucher ?? "Voucher",
                          companyCode: doc.company_code,
                          department: doc.department,
                          neededDate: activeVoucher.needed_date ?? doc.needed_date,
                          total: Number(activeVoucher.total_amount),
                          budget_id: activeVoucher.budget_id ?? null,
                          budget_allocations: activeVoucher.budget_allocations,
                        }
                      : {
                          docType: "pengajuan",
                          id: doc.id,
                          kode: doc.kode_pengajuan,
                          companyCode: doc.company_code,
                          department: doc.department,
                          neededDate: doc.needed_date,
                          total: Number(doc.total_amount),
                          budget_id: doc.budget_id,
                          budget_allocations: doc.budget_allocations,
                        }
                  }
                  onBudgetSaved={load}
                  editInitial={{
                    needed_date: doc.needed_date,
                    week_of_month: doc.week_of_month,
                    site: doc.site,
                    company_code: doc.company_code,
                    department: doc.department,
                    budget_id: doc.budget_id,
                    notes: doc.notes,
                    items: doc.items,
                    attachments: doc.attachments,
                  }}
                  onForceEdit={handleForceEdit}
                  onRenameKode={handleRenameKode}
                  onDelete={handleDeleteDoc}
                />
              </PcAdminControlSheet>
            )}
            <PcPrintMenu onPrint={handlePrint} />
          </div>
        }
      >
        <div className="space-y-6">
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Badge className={statusColor}>{pcStatusLabel(doc.status)}</Badge>
            <PcEskalasiBadge show={doc.is_eskalasi} />
            <div className="ml-auto">
              <PcBudgetInfoDialog
                budgetId={doc.budget_id}
                allocations={getPcBudgetSplit(doc)}
                deletedBudgetName={doc.budget_name_snapshot}
                companyCode={doc.company_code}
                department={doc.department}
                neededDate={doc.needed_date}
                current={{
                  docType: "pengajuan",
                  id: doc.id,
                  amount: pcBudgetCheckAmount("pengajuan", doc),
                  amountLabel: "Pengajuan Ini",
                }}
              />
            </div>
          </div>
          <PcPembatalanStatus pembatalan={doc.petty_cash_pembatalan} />
          <PcRelatedDocs
            pengajuanId={doc.id}
            currentType="pengajuan"
            currentId={doc.id}
          />
          <PcDocumentInfoPanel
            requesterName={doc.users_with_profiles?.nama}
            requesterEmail={doc.users_with_profiles?.email}
            department={doc.department}
            companyCode={doc.company_code}
            site={doc.site}
            budgetName={getPcBudgetName(doc)}
            budgetRemaining={getPcBudgetRemaining(doc)}
            budgetSplit={getPcBudgetSplit(doc)}
            budgetCheckAmount={pcBudgetCheckAmount("pengajuan", doc)}
            weekBudgetCheck={{
              docType: "pengajuan",
              id: doc.id,
              budgetId: doc.budget_id,
            }}
            penggunaBudgetName={doc.pengguna_budget_nama}
            neededDate={doc.needed_date}
            weekOfMonth={doc.week_of_month}
            notes={doc.notes}
            items={doc.items}
            totalAmount={doc.total_amount}
            attachments={doc.attachments}
            approvals={doc.approvals}
            discussions={doc.discussions}
            revisions={doc.revisions}
          />

          {isMyTurn && (
            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <PcApprovalActions
                // Form "Edit & Setujui" mulai ulang kalau dokumennya berubah.
                key={String(doc.updated_at)}
                docLabel="Pengajuan"
                kode={doc.kode_pengajuan}
                companyCode={doc.company_code}
                department={doc.department}
                budgetDoc={{ docType: "pengajuan", id: doc.id }}
                editInitial={{
                  needed_date: doc.needed_date,
                  week_of_month: doc.week_of_month,
                  notes: doc.notes,
                  items: doc.items,
                  attachments: doc.attachments,
                  budget_id: doc.budget_id,
                  budget_allocations: doc.budget_allocations,
                }}
                processing={processing}
                onApprove={handleApprove}
                onReject={handleReject}
                onEditAndApprove={handleEditAndApprove}
              />
            </div>
          )}

          <DiscussionPanel
            discussions={doc.discussions}
            onSubmit={handlePostDiscussion}
            storagePathPrefix={`discussions/petty-cash/pengajuan/${doc.id}`}
          />
        </div>
      </Content>

      <div className="print-only">
        <PrintablePettyCashDocument
          docTitle="Input Pengajuan"
          kode={doc.kode_pengajuan}
          companyCode={doc.company_code}
          createdAt={doc.created_at}
          requesterName={doc.users_with_profiles?.nama}
          department={doc.department}
          site={doc.site}
          neededDate={doc.needed_date}
          weekOfMonth={doc.week_of_month}
          budgetName={getPcBudgetName(doc)}
          penggunaBudget={{
            name: doc.pengguna_budget_nama,
            subtitle: doc.pengguna_budget_department,
          }}
          approvals={doc.approvals}
          penarikanSummary={buildPcPenarikanSummary(doc)}
          notes={doc.notes}
          items={doc.items}
          totalAmount={doc.total_amount}
          qrUrl={qrUrl}
          signatureMode={printMode}
          printTrigger={isPrinting}
        />
      </div>
    </>
  );
}

export default function PengajuanDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <PengajuanDetailContent id={resolvedParams.id} />
    </Suspense>
  );
}
