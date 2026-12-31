// src/app/(With Sidebar)/petty-cash/approval/ApprovalPettyCashClient.tsx
//
// Approval Petty Cash - satu halaman yang menggabungkan 3 antrian approval
// (dulu 3 menu terpisah: /approval-pengajuan, /approval-voucher,
// /approval-deklarasi - implementasi lamanya masih ada di riwayat git)
// jadi 3 sesi/Content di halaman yang sama, mengikuti pola halaman
// "Approval & Validation" milik MR/PO (app/(With Sidebar)/approval-validation).
// Tiap sesi cuma menampilkan dokumen yang SEDANG giliran user login (lihat
// fetch*ApprovalQueue di masing-masing service). Approver bisa: Tolak,
// Setujui Langsung, atau Edit & Setujui - lihat PcApprovalActions,
// components/petty-cash/.
//
// Sesi ke-4 ("Pembayaran Sub-Voucher") BEDA dari 3 sesi approval di atas -
// bukan approval sekuensial per-dokumen, tapi antrian pembayaran Finance
// (department "Finance" + role "approver", atau admin) atas Sub-Voucher yang
// sudah "Menunggu Pembayaran" (lihat komentar PettyCashSubVoucher,
// type/index.ts). Menyelesaikan pembayaran WAJIB sertakan bukti -
// dijamin di RPC mark_petty_cash_sub_voucher_paid, bukan cuma validasi UI.
//
// Sesi ke-5 ("Konfirmasi Pengembalian Dana") kebalikan dari sesi ke-4 -
// requester mengembalikan sisa dana tarikan (lihat
// services/pettyCashPengembalianService.ts), Finance mengkonfirmasi uangnya
// sudah diterima (budget bertambah) atau menolak dengan alasan. Tarikan yang
// memakai >1 budget juga bisa diproses GA, sambil memilih dana kembali ke
// budget mana.
//
// Sesi ke-6 ("Permintaan Pembatalan") - requester mengajukan pembatalan
// Pengajuan (services/pettyCashPembatalanService.ts), Finance menyetujui
// (rantai dibatalkan + refund budget tarikan yang belum dibayar) atau
// menolak.

"use client";

import {
  getPcBudgetName,
  getPcBudgetRemaining,
  getPcBudgetSplit,
} from "@/lib/pcBudget";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Content } from "@/components/content";
import { StickyHeaderTable } from "@/components/sticky-header-table";
import { Button } from "@/components/ui/button";
import {
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { formatCurrency } from "@/lib/utils";
import { toast } from "@/lib/toast";
import {
  Attachment,
  PcPaymentInfo,
  PettyCashDeklarasi,
  PettyCashPembatalan,
  PettyCashPengajuan,
  PettyCashPengembalian,
  PettyCashSubVoucher,
  PettyCashVoucher,
} from "@/type";
import {
  fetchPengajuanApprovalQueue,
  approvePengajuanStep,
  rejectPengajuanStep,
  editAndApprovePengajuanStep,
} from "@/services/pettyCashPengajuanService";
import {
  fetchVoucherApprovalQueue,
  approveVoucherStep,
  rejectVoucherStep,
  editAndApproveVoucherStep,
} from "@/services/pettyCashVoucherService";
import {
  fetchDeklarasiApprovalQueue,
  approveDeklarasiStep,
  rejectDeklarasiStep,
  editAndApproveDeklarasiStep,
} from "@/services/pettyCashDeklarasiService";
import {
  fetchSubVoucherPaymentQueue,
  markSubVoucherPaid,
} from "@/services/pettyCashSubVoucherService";
import {
  fetchPengembalianQueue,
  confirmPengembalian,
  rejectPengembalian,
} from "@/services/pettyCashPengembalianService";
import {
  fetchPembatalanQueue,
  approvePembatalan,
  rejectPembatalan,
} from "@/services/pettyCashPembatalanService";
import { isGADepartment, isPcFinanceApprover } from "@/lib/constants/departments";
import { pickPcPayment, resolveSubVoucherPayment } from "@/lib/pcPayment";
import { PcDocumentInfoPanel } from "@/components/petty-cash/PcDocumentInfoPanel";
import { pcBudgetCheckAmount } from "@/components/petty-cash/PcBudgetWarning";
import { PcBudgetInfoDialog } from "@/components/petty-cash/PcBudgetInfoDialog";
import { PcEskalasiBadge } from "@/components/petty-cash/PcEskalasiBadge";
import { PcPaymentInfoView } from "@/components/petty-cash/PcPaymentInfoView";
import { PcPembatalanConfirmPanel } from "@/components/petty-cash/PcPembatalanConfirmPanel";
import { PcApprovalActions } from "@/components/petty-cash/PcApprovalActions";
import { PcRequesterHistoryDialog } from "@/components/petty-cash/PcRequesterHistoryDialog";
import { PcSubVoucherPaymentForm } from "@/components/petty-cash/PcSubVoucherPaymentForm";
import { PcPengembalianConfirmPanel } from "@/components/petty-cash/PcPengembalianConfirmPanel";
import {
  Loader2,
  RefreshCcw,
  Inbox,
  CalendarDays,
  ExternalLink,
  Eye,
} from "lucide-react";

const formatDate = (dateStr: string | Date) =>
  new Date(dateStr).toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

type Profile = {
  id: string;
  nama: string;
  department: string | null;
  role: string | null;
  company: string | null;
};

export default function ApprovalPettyCashClient() {
  const supabase = createClient();

  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);

  const [pengajuanQueue, setPengajuanQueue] = useState<PettyCashPengajuan[]>(
    [],
  );
  const [voucherQueue, setVoucherQueue] = useState<PettyCashVoucher[]>([]);
  const [deklarasiQueue, setDeklarasiQueue] = useState<PettyCashDeklarasi[]>(
    [],
  );
  const [paymentQueue, setPaymentQueue] = useState<PettyCashSubVoucher[]>([]);
  const [pengembalianQueue, setPengembalianQueue] = useState<
    PettyCashPengembalian[]
  >([]);
  const [pembatalanQueue, setPembatalanQueue] = useState<
    PettyCashPembatalan[]
  >([]);

  const [selectedPengajuan, setSelectedPengajuan] =
    useState<PettyCashPengajuan | null>(null);
  const [selectedVoucher, setSelectedVoucher] =
    useState<PettyCashVoucher | null>(null);
  const [selectedDeklarasi, setSelectedDeklarasi] =
    useState<PettyCashDeklarasi | null>(null);
  const [selectedPayment, setSelectedPayment] =
    useState<PettyCashSubVoucher | null>(null);
  const [selectedPengembalian, setSelectedPengembalian] =
    useState<PettyCashPengembalian | null>(null);
  const [selectedPembatalan, setSelectedPembatalan] =
    useState<PettyCashPembatalan | null>(null);

  const [processingPengajuan, setProcessingPengajuan] = useState(false);
  const [processingVoucher, setProcessingVoucher] = useState(false);
  const [processingDeklarasi, setProcessingDeklarasi] = useState(false);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [processingPengembalian, setProcessingPengembalian] = useState(false);
  const [processingPembatalan, setProcessingPembatalan] = useState(false);

  const isFinanceApprover = (p: Profile | null) => !!p && isPcFinanceApprover(p);

  const loadData = async () => {
    setLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Tidak terautentikasi.");

      const { data: prof, error } = await supabase
        .from("profiles")
        .select("id, nama, department, role, company")
        .eq("id", user.id)
        .single();
      if (error) throw error;
      const currentProfile: Profile = {
        id: prof.id,
        nama: prof.nama || "",
        department: prof.department,
        role: prof.role,
        company: prof.company,
      };
      setProfile(currentProfile);

      const finance = isFinanceApprover(currentProfile);
      const [pengajuan, voucher, deklarasi, payment, pengembalian, pembatalan] =
        await Promise.all([
          fetchPengajuanApprovalQueue(user.id),
          fetchVoucherApprovalQueue(user.id),
          fetchDeklarasiApprovalQueue(user.id),
          finance
            ? fetchSubVoucherPaymentQueue(currentProfile.company)
            : Promise.resolve([]),
          fetchPengembalianQueue(currentProfile),
          finance
            ? fetchPembatalanQueue(currentProfile.company)
            : Promise.resolve([]),
        ]);
      setPengajuanQueue(pengajuan);
      setVoucherQueue(voucher);
      setDeklarasiQueue(deklarasi);
      setPaymentQueue(payment);
      setPengembalianQueue(pengembalian);
      setPembatalanQueue(pembatalan);
    } catch (error: any) {
      toast.error("Gagal memuat antrian approval", {
        description: error.message,
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const refetchPengajuan = async () => {
    if (!profile) return;
    setPengajuanQueue(await fetchPengajuanApprovalQueue(profile.id));
  };
  const refetchVoucher = async () => {
    if (!profile) return;
    setVoucherQueue(await fetchVoucherApprovalQueue(profile.id));
  };
  const refetchDeklarasi = async () => {
    if (!profile) return;
    setDeklarasiQueue(await fetchDeklarasiApprovalQueue(profile.id));
  };
  const refetchPayment = async () => {
    if (!profile || !isFinanceApprover(profile)) return;
    setPaymentQueue(await fetchSubVoucherPaymentQueue(profile.company));
  };
  const refetchPengembalian = async () => {
    if (!profile) return;
    setPengembalianQueue(await fetchPengembalianQueue(profile));
  };
  const refetchPembatalan = async () => {
    if (!profile || !isFinanceApprover(profile)) return;
    setPembatalanQueue(await fetchPembatalanQueue(profile.company));
  };

  // --- Pengajuan ---
  const handleApprovePengajuan = async () => {
    if (!selectedPengajuan || !profile) return;
    setProcessingPengajuan(true);
    try {
      await approvePengajuanStep(selectedPengajuan, profile.id);
      toast.success(`${selectedPengajuan.kode_pengajuan} berhasil disetujui.`);
      setSelectedPengajuan(null);
      await refetchPengajuan();
    } catch (error: any) {
      toast.error("Gagal menyetujui", { description: error.message });
    } finally {
      setProcessingPengajuan(false);
    }
  };

  const handleRejectPengajuan = async (reason: string) => {
    if (!selectedPengajuan || !profile) return;
    setProcessingPengajuan(true);
    try {
      await rejectPengajuanStep(
        selectedPengajuan,
        profile.id,
        profile.nama,
        reason,
      );
      toast.success(`${selectedPengajuan.kode_pengajuan} telah ditolak.`);
      setSelectedPengajuan(null);
      await refetchPengajuan();
    } catch (error: any) {
      toast.error("Gagal menolak", { description: error.message });
      throw error;
    } finally {
      setProcessingPengajuan(false);
    }
  };

  const handleEditAndApprovePengajuan = async (edits: any) => {
    if (!selectedPengajuan || !profile) return;
    setProcessingPengajuan(true);
    try {
      await editAndApprovePengajuanStep(
        selectedPengajuan,
        profile.id,
        profile.nama,
        edits,
      );
      toast.success(
        `${selectedPengajuan.kode_pengajuan} berhasil diedit & disetujui.`,
      );
      setSelectedPengajuan(null);
      await refetchPengajuan();
    } catch (error: any) {
      toast.error("Gagal edit & setujui", { description: error.message });
      throw error;
    } finally {
      setProcessingPengajuan(false);
    }
  };

  // --- Voucher ---
  const handleApproveVoucher = async () => {
    if (!selectedVoucher || !profile) return;
    setProcessingVoucher(true);
    try {
      await approveVoucherStep(selectedVoucher, profile.id);
      toast.success(`${selectedVoucher.kode_voucher} berhasil disetujui.`);
      setSelectedVoucher(null);
      await refetchVoucher();
    } catch (error: any) {
      toast.error("Gagal menyetujui", { description: error.message });
    } finally {
      setProcessingVoucher(false);
    }
  };

  const handleRejectVoucher = async (reason: string) => {
    if (!selectedVoucher || !profile) return;
    setProcessingVoucher(true);
    try {
      await rejectVoucherStep(
        selectedVoucher,
        profile.id,
        profile.nama,
        reason,
      );
      toast.success(`${selectedVoucher.kode_voucher} telah ditolak.`);
      setSelectedVoucher(null);
      await refetchVoucher();
    } catch (error: any) {
      toast.error("Gagal menolak", { description: error.message });
      throw error;
    } finally {
      setProcessingVoucher(false);
    }
  };

  const handleEditAndApproveVoucher = async (edits: any) => {
    if (!selectedVoucher || !profile) return;
    setProcessingVoucher(true);
    try {
      await editAndApproveVoucherStep(
        selectedVoucher,
        profile.id,
        profile.nama,
        edits,
      );
      toast.success(
        `${selectedVoucher.kode_voucher} berhasil diedit & disetujui.`,
      );
      setSelectedVoucher(null);
      await refetchVoucher();
    } catch (error: any) {
      toast.error("Gagal edit & setujui", { description: error.message });
      throw error;
    } finally {
      setProcessingVoucher(false);
    }
  };

  // --- Deklarasi ---
  const handleApproveDeklarasi = async () => {
    if (!selectedDeklarasi || !profile) return;
    setProcessingDeklarasi(true);
    try {
      await approveDeklarasiStep(selectedDeklarasi, profile.id);
      toast.success(`${selectedDeklarasi.kode_deklarasi} berhasil disetujui.`);
      setSelectedDeklarasi(null);
      await refetchDeklarasi();
    } catch (error: any) {
      toast.error("Gagal menyetujui", { description: error.message });
    } finally {
      setProcessingDeklarasi(false);
    }
  };

  const handleRejectDeklarasi = async (reason: string) => {
    if (!selectedDeklarasi || !profile) return;
    setProcessingDeklarasi(true);
    try {
      await rejectDeklarasiStep(
        selectedDeklarasi,
        profile.id,
        profile.nama,
        reason,
      );
      toast.success(`${selectedDeklarasi.kode_deklarasi} telah ditolak.`);
      setSelectedDeklarasi(null);
      await refetchDeklarasi();
    } catch (error: any) {
      toast.error("Gagal menolak", { description: error.message });
      throw error;
    } finally {
      setProcessingDeklarasi(false);
    }
  };

  const handleEditAndApproveDeklarasi = async (edits: any) => {
    if (!selectedDeklarasi || !profile) return;
    setProcessingDeklarasi(true);
    try {
      await editAndApproveDeklarasiStep(
        selectedDeklarasi,
        profile.id,
        profile.nama,
        edits,
      );
      toast.success(
        `${selectedDeklarasi.kode_deklarasi} berhasil diedit & disetujui.`,
      );
      setSelectedDeklarasi(null);
      await refetchDeklarasi();
    } catch (error: any) {
      toast.error("Gagal edit & setujui", { description: error.message });
      throw error;
    } finally {
      setProcessingDeklarasi(false);
    }
  };

  // --- Pembayaran Sub-Voucher (Finance) ---
  const openPaymentDialog = (sv: PettyCashSubVoucher) => setSelectedPayment(sv);

  const handleSubmitPayment = async (
    paymentProof: Attachment[],
    payment: PcPaymentInfo,
  ) => {
    if (!selectedPayment) return;
    setProcessingPayment(true);
    try {
      await markSubVoucherPaid(selectedPayment.id, paymentProof, payment);
      toast.success(
        `${selectedPayment.kode_sub_voucher} berhasil ditandai selesai dibayar.`,
      );
      setSelectedPayment(null);
      await refetchPayment();
    } catch (error: any) {
      toast.error("Gagal menyelesaikan pembayaran", {
        description: error.message,
      });
    } finally {
      setProcessingPayment(false);
    }
  };

  // --- Konfirmasi Pengembalian Dana (Finance) ---
  const handleConfirmPengembalian = async (
    allocations?: { budget_id: number; amount: number }[],
  ) => {
    if (!selectedPengembalian) return;
    setProcessingPengembalian(true);
    try {
      await confirmPengembalian(selectedPengembalian.id, allocations);
      toast.success(
        `${selectedPengembalian.kode_pengembalian} dikonfirmasi, budget sudah bertambah.`,
      );
      setSelectedPengembalian(null);
      await refetchPengembalian();
    } catch (error: any) {
      toast.error("Gagal mengkonfirmasi pengembalian", {
        description: error.message,
      });
    } finally {
      setProcessingPengembalian(false);
    }
  };

  const handleRejectPengembalian = async (reason: string) => {
    if (!selectedPengembalian) return;
    setProcessingPengembalian(true);
    try {
      await rejectPengembalian(selectedPengembalian.id, reason);
      toast.success(`${selectedPengembalian.kode_pengembalian} ditolak.`);
      setSelectedPengembalian(null);
      await refetchPengembalian();
    } catch (error: any) {
      toast.error("Gagal menolak pengembalian", {
        description: error.message,
      });
    } finally {
      setProcessingPengembalian(false);
    }
  };

  // --- Permintaan Pembatalan (Finance) ---
  const handleApprovePembatalan = async (note: string) => {
    if (!selectedPembatalan) return;
    const kode = selectedPembatalan.petty_cash_pengajuan?.kode_pengajuan ?? "";
    setProcessingPembatalan(true);
    try {
      await approvePembatalan(
        { ...selectedPembatalan, kode_pengajuan: kode },
        note,
      );
      toast.success(`Pengajuan ${kode} resmi dibatalkan.`);
      setSelectedPembatalan(null);
      await Promise.all([refetchPembatalan(), refetchPayment()]);
    } catch (error: any) {
      toast.error("Gagal menyetujui pembatalan", {
        description: error.message,
      });
    } finally {
      setProcessingPembatalan(false);
    }
  };

  const handleRejectPembatalan = async (reason: string) => {
    if (!selectedPembatalan) return;
    const kode = selectedPembatalan.petty_cash_pengajuan?.kode_pengajuan ?? "";
    setProcessingPembatalan(true);
    try {
      await rejectPembatalan(
        { ...selectedPembatalan, kode_pengajuan: kode },
        reason,
      );
      toast.success(`Pembatalan ${kode} ditolak.`);
      setSelectedPembatalan(null);
      await refetchPembatalan();
    } catch (error: any) {
      toast.error("Gagal menolak pembatalan", { description: error.message });
    } finally {
      setProcessingPembatalan(false);
    }
  };

  return (
    <>
      {/* --- SESI 1: PENGAJUAN --- */}
      <Content
        title="Approval Pengajuan"
        description="Daftar Input Pengajuan Petty Cash yang menunggu persetujuan Anda."
        cardAction={
          <Button
            variant="outline"
            size="sm"
            onClick={loadData}
            disabled={loading}
          >
            <RefreshCcw
              className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        }
      >
        <StickyHeaderTable
          className="min-w-[930px]"
          containerClassName="rounded-md border overflow-x-auto"
          header={
            <TableRow>
              <TableHead className="w-[50px]">No</TableHead>
              <TableHead className="w-[180px]">Kode Pengajuan</TableHead>
              <TableHead>Pemohon</TableHead>
              <TableHead className="w-[140px]">Departemen</TableHead>
              <TableHead className="w-[150px] text-right">
                Total Pengajuan
              </TableHead>
              <TableHead className="w-[130px]">Dibutuhkan</TableHead>
              <TableHead className="w-[190px] text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center">
                  <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                </TableCell>
              </TableRow>
            ) : pengajuanQueue.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="h-24 text-center text-muted-foreground"
                >
                  <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  Tidak ada Pengajuan yang menunggu persetujuan Anda.
                </TableCell>
              </TableRow>
            ) : (
              pengajuanQueue.map((pj, index) => (
                <TableRow key={pj.id}>
                  <TableCell>{index + 1}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <span className="font-mono text-xs font-semibold">
                        {pj.kode_pengajuan}
                      </span>
                      <PcEskalasiBadge show={pj.is_eskalasi} />
                    </div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {pj.users_with_profiles?.nama || "-"}
                  </TableCell>
                  <TableCell className="text-sm">{pj.department}</TableCell>
                  <TableCell className="text-right font-medium text-sm tabular-nums">
                    {formatCurrency(pj.total_amount)}
                  </TableCell>
                  <TableCell className="text-sm">
                    {formatDate(pj.needed_date)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/petty-cash/pengajuan/${pj.id}`} target="_blank">
                          <Eye className="mr-1 h-4 w-4" /> Detail
                        </Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedPengajuan(pj)}
                      >
                        Proses
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </StickyHeaderTable>
      </Content>

      {/* --- SESI 2: VOUCHER --- */}
      <Content
        title="Approval Voucher"
        description="Daftar Pengajuan Voucher Petty Cash yang menunggu persetujuan Anda."
      >
        <StickyHeaderTable
          className="min-w-[980px]"
          containerClassName="rounded-md border overflow-x-auto"
          header={
            <TableRow>
              <TableHead className="w-[50px]">No</TableHead>
              <TableHead className="w-[180px]">Kode Voucher</TableHead>
              <TableHead className="w-[180px]">Dari Pengajuan</TableHead>
              <TableHead>Pemohon</TableHead>
              <TableHead className="w-[140px]">Departemen</TableHead>
              <TableHead className="w-[150px] text-right">
                Total Voucher
              </TableHead>
              <TableHead className="w-[130px]">Dibutuhkan</TableHead>
              <TableHead className="w-[190px] text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center">
                  <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                </TableCell>
              </TableRow>
            ) : voucherQueue.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-24 text-center text-muted-foreground"
                >
                  <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  Tidak ada Voucher yang menunggu persetujuan Anda.
                </TableCell>
              </TableRow>
            ) : (
              voucherQueue.map((v, index) => (
                <TableRow key={v.id}>
                  <TableCell>{index + 1}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <span className="font-mono text-xs font-semibold">
                        {v.kode_voucher}
                      </span>
                      <PcEskalasiBadge
                        show={v.petty_cash_pengajuan?.is_eskalasi}
                      />
                    </div>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {v.petty_cash_pengajuan?.kode_pengajuan || "-"}
                  </TableCell>
                  <TableCell className="text-sm">
                    {v.users_with_profiles?.nama || "-"}
                  </TableCell>
                  <TableCell className="text-sm">{v.department}</TableCell>
                  <TableCell className="text-right font-medium text-sm tabular-nums">
                    {formatCurrency(v.total_amount)}
                  </TableCell>
                  <TableCell className="text-sm">
                    {formatDate(v.needed_date)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/petty-cash/voucher/${v.id}`} target="_blank">
                          <Eye className="mr-1 h-4 w-4" /> Detail
                        </Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedVoucher(v)}
                      >
                        Proses
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </StickyHeaderTable>
      </Content>

      {/* --- SESI 3: DEKLARASI --- */}
      <Content
        title="Approval Deklarasi"
        description="Daftar Deklarasi Petty Cash yang menunggu persetujuan Anda."
      >
        <StickyHeaderTable
          className="min-w-[1030px]"
          containerClassName="rounded-md border overflow-x-auto"
          header={
            <TableRow>
              <TableHead className="w-[50px]">No</TableHead>
              <TableHead className="w-[180px]">Kode Deklarasi</TableHead>
              <TableHead className="w-[180px]">Dari Voucher</TableHead>
              <TableHead>Pemohon</TableHead>
              <TableHead className="w-[140px]">Departemen</TableHead>
              <TableHead className="w-[150px] text-right">
                Total Deklarasi
              </TableHead>
              <TableHead className="w-[190px] text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={7} className="h-24 text-center">
                  <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                </TableCell>
              </TableRow>
            ) : deklarasiQueue.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={7}
                  className="h-24 text-center text-muted-foreground"
                >
                  <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                  Tidak ada Deklarasi yang menunggu persetujuan Anda.
                </TableCell>
              </TableRow>
            ) : (
              deklarasiQueue.map((d, index) => (
                <TableRow key={d.id}>
                  <TableCell>{index + 1}</TableCell>
                  <TableCell className="font-mono text-xs font-semibold">
                    {d.kode_deklarasi}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {d.petty_cash_voucher?.kode_voucher || "-"}
                  </TableCell>
                  <TableCell className="text-sm">
                    {d.users_with_profiles?.nama || "-"}
                  </TableCell>
                  <TableCell className="text-sm">{d.department}</TableCell>
                  <TableCell className="text-right font-medium text-sm tabular-nums">
                    {formatCurrency(d.total_amount)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" asChild>
                        <Link href={`/petty-cash/deklarasi/${d.id}`} target="_blank">
                          <Eye className="mr-1 h-4 w-4" /> Detail
                        </Link>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setSelectedDeklarasi(d)}
                      >
                        Proses
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </StickyHeaderTable>
      </Content>

      {/* --- SESI 4: PEMBAYARAN SUB-VOUCHER (Finance/admin only) --- */}
      {isFinanceApprover(profile) && (
        <Content
          title="Pembayaran Sub-Voucher"
          description="Daftar tarikan dana Petty Cash yang menunggu ditransfer/dibayar Finance."
        >
          <StickyHeaderTable
            className="min-w-[1180px]"
            containerClassName="rounded-md border overflow-x-auto"
            header={
              <TableRow>
                <TableHead className="w-[50px]">No</TableHead>
                <TableHead className="w-[180px]">Kode Sub-Voucher</TableHead>
                <TableHead className="w-[180px]">Dari Voucher</TableHead>
                <TableHead>Pemohon</TableHead>
                <TableHead className="w-[140px]">Departemen</TableHead>
                <TableHead className="w-[220px]">Metode Pencairan</TableHead>
                <TableHead className="w-[150px] text-right">
                  Nominal Tarikan
                </TableHead>
                <TableHead className="w-[190px] text-right">Aksi</TableHead>
              </TableRow>
            }
          >
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={8} className="h-24 text-center">
                    <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                  </TableCell>
                </TableRow>
              ) : paymentQueue.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="h-24 text-center text-muted-foreground"
                  >
                    <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                    Tidak ada tarikan yang menunggu pembayaran.
                  </TableCell>
                </TableRow>
              ) : (
                paymentQueue.map((sv, index) => (
                  <TableRow key={sv.id}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell className="font-mono text-xs font-semibold">
                      {sv.kode_sub_voucher}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {sv.petty_cash_voucher?.kode_voucher || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {sv.users_with_profiles?.nama || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {sv.petty_cash_voucher?.department || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      <PcPaymentInfoView
                        payment={resolveSubVoucherPayment(sv)}
                        compact
                      />
                    </TableCell>
                    <TableCell className="text-right font-medium text-sm tabular-nums">
                      {formatCurrency(sv.amount)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/petty-cash/sub-voucher/${sv.id}`} target="_blank">
                            <Eye className="mr-1 h-4 w-4" /> Detail
                          </Link>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openPaymentDialog(sv)}
                        >
                          Proses
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </StickyHeaderTable>
        </Content>
      )}

      {/* --- SESI 5: KONFIRMASI PENGEMBALIAN DANA (Finance/admin; GA hanya
          tarikan yang memakai lebih dari satu budget) --- */}
      {(isFinanceApprover(profile) || isGADepartment(profile?.department)) && (
        <Content
          title="Konfirmasi Pengembalian Dana"
          description="Sisa dana tarikan yang dikembalikan requester - konfirmasi setelah uangnya benar-benar diterima."
        >
          <StickyHeaderTable
            className="min-w-[980px]"
            containerClassName="rounded-md border overflow-x-auto"
            header={
              <TableRow>
                <TableHead className="w-[50px]">No</TableHead>
                <TableHead className="w-[200px]">Kode Pengembalian</TableHead>
                <TableHead className="w-[180px]">Dari Tarikan</TableHead>
                <TableHead>Pemohon</TableHead>
                <TableHead className="w-[140px]">Departemen</TableHead>
                <TableHead className="w-[150px] text-right">
                  Nominal Dikembalikan
                </TableHead>
                <TableHead className="w-[190px] text-right">Aksi</TableHead>
              </TableRow>
            }
          >
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-24 text-center">
                    <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                  </TableCell>
                </TableRow>
              ) : pengembalianQueue.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="h-24 text-center text-muted-foreground"
                  >
                    <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                    Tidak ada pengembalian dana yang menunggu konfirmasi.
                  </TableCell>
                </TableRow>
              ) : (
                pengembalianQueue.map((pg, index) => (
                  <TableRow key={pg.id}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell className="font-mono text-xs font-semibold">
                      {pg.kode_pengembalian}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {pg.petty_cash_sub_voucher?.kode_sub_voucher || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {pg.users_with_profiles?.nama || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {pg.petty_cash_voucher?.department || "-"}
                    </TableCell>
                    <TableCell className="text-right font-medium text-sm tabular-nums">
                      {formatCurrency(pg.amount)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/petty-cash/sub-voucher/${pg.sub_voucher_id}`} target="_blank">
                            <Eye className="mr-1 h-4 w-4" /> Detail
                          </Link>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setSelectedPengembalian(pg)}
                        >
                          Proses
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </StickyHeaderTable>
        </Content>
      )}

      {/* --- SESI 6: PERMINTAAN PEMBATALAN (Finance/admin only) --- */}
      {isFinanceApprover(profile) && (
        <Content
          title="Permintaan Pembatalan"
          description="Pengajuan yang diminta dibatalkan pemohon. Selama menunggu, Tarik Dana & pembayaran tarikannya ditahan."
        >
          <StickyHeaderTable
            className="min-w-[980px]"
            containerClassName="rounded-md border overflow-x-auto"
            header={
              <TableRow>
                <TableHead className="w-[50px]">No</TableHead>
                <TableHead className="w-[200px]">Kode Pengajuan</TableHead>
                <TableHead>Pemohon</TableHead>
                <TableHead className="w-[140px]">Departemen</TableHead>
                <TableHead>Alasan</TableHead>
                <TableHead className="w-[150px] text-right">
                  Total Pengajuan
                </TableHead>
                <TableHead className="w-[190px] text-right">Aksi</TableHead>
              </TableRow>
            }
          >
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-24 text-center">
                    <Loader2 className="animate-spin h-6 w-6 mx-auto text-primary" />
                  </TableCell>
                </TableRow>
              ) : pembatalanQueue.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={7}
                    className="h-24 text-center text-muted-foreground"
                  >
                    <Inbox className="h-8 w-8 mx-auto mb-2 text-muted-foreground/50" />
                    Tidak ada permintaan pembatalan yang menunggu.
                  </TableCell>
                </TableRow>
              ) : (
                pembatalanQueue.map((pb, index) => (
                  <TableRow key={pb.id}>
                    <TableCell>{index + 1}</TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <span className="font-mono text-xs font-semibold">
                          {pb.petty_cash_pengajuan?.kode_pengajuan || "-"}
                        </span>
                        <PcEskalasiBadge
                          show={pb.petty_cash_pengajuan?.is_eskalasi}
                        />
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      {pb.users_with_profiles?.nama || "-"}
                    </TableCell>
                    <TableCell className="text-sm">
                      {pb.petty_cash_pengajuan?.department || "-"}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-[260px] truncate">
                      {pb.reason}
                    </TableCell>
                    <TableCell className="text-right font-medium text-sm tabular-nums">
                      {formatCurrency(pb.petty_cash_pengajuan?.total_amount ?? 0)}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" asChild>
                          <Link href={`/petty-cash/pengajuan/${pb.pengajuan_id}`} target="_blank">
                            <Eye className="mr-1 h-4 w-4" /> Detail
                          </Link>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setSelectedPembatalan(pb)}
                        >
                          Proses
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </StickyHeaderTable>
        </Content>
      )}

      {/* DIALOG DETAIL + AKSI - PENGAJUAN */}
      <Dialog
        open={!!selectedPengajuan}
        onOpenChange={(open) => !open && setSelectedPengajuan(null)}
      >
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span className="flex flex-wrap items-center gap-2">
                {selectedPengajuan?.kode_pengajuan}
                <PcEskalasiBadge show={selectedPengajuan?.is_eskalasi} />
              </span>
              {selectedPengajuan && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/pengajuan/${selectedPengajuan.id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Lengkap / Cetak
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              {selectedPengajuan && (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3 w-3" />
                  Dibutuhkan {formatDate(selectedPengajuan.needed_date)}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedPengajuan && (
            <div className="flex flex-wrap justify-end gap-2">
              <PcBudgetInfoDialog
                budgetId={selectedPengajuan.budget_id}
                allocations={getPcBudgetSplit(selectedPengajuan)}
                deletedBudgetName={selectedPengajuan.budget_name_snapshot}
                companyCode={selectedPengajuan.company_code}
                department={selectedPengajuan.department}
                neededDate={selectedPengajuan.needed_date}
                current={{
                  docType: "pengajuan",
                  id: selectedPengajuan.id,
                  amount: pcBudgetCheckAmount("pengajuan", selectedPengajuan),
                  amountLabel: "Pengajuan Ini",
                }}
              />
              <PcRequesterHistoryDialog
                userId={selectedPengajuan.user_id}
                requesterName={selectedPengajuan.users_with_profiles?.nama}
              />
            </div>
          )}

          {selectedPengajuan && (
            <PcDocumentInfoPanel
              requesterName={selectedPengajuan.users_with_profiles?.nama}
              requesterEmail={selectedPengajuan.users_with_profiles?.email}
              department={selectedPengajuan.department}
              companyCode={selectedPengajuan.company_code}
              site={selectedPengajuan.site}
              budgetName={getPcBudgetName(selectedPengajuan)}
              budgetRemaining={getPcBudgetRemaining(selectedPengajuan)}
              budgetSplit={getPcBudgetSplit(selectedPengajuan)}
              weekBudgetCheck={{
                docType: "pengajuan",
                id: selectedPengajuan.id,
                budgetId: selectedPengajuan.budget_id,
              }}
              budgetCheckAmount={pcBudgetCheckAmount(
                "pengajuan",
                selectedPengajuan,
              )}
              penggunaBudgetName={selectedPengajuan.pengguna_budget_nama}
              neededDate={selectedPengajuan.needed_date}
              weekOfMonth={selectedPengajuan.week_of_month}
              notes={selectedPengajuan.notes}
              items={selectedPengajuan.items}
              totalAmount={selectedPengajuan.total_amount}
              attachments={selectedPengajuan.attachments}
              approvals={selectedPengajuan.approvals}
              discussions={selectedPengajuan.discussions}
              revisions={selectedPengajuan.revisions}
            />
          )}

          <DialogFooter className="sm:justify-between flex-wrap gap-2">
            {selectedPengajuan && profile && (
              <PcApprovalActions
                docLabel="Pengajuan"
                kode={selectedPengajuan.kode_pengajuan}
                companyCode={selectedPengajuan.company_code}
                department={selectedPengajuan.department}
                budgetDoc={{ docType: "pengajuan", id: selectedPengajuan.id }}
                editInitial={{
                  needed_date: selectedPengajuan.needed_date,
                  week_of_month: selectedPengajuan.week_of_month,
                  notes: selectedPengajuan.notes,
                  items: selectedPengajuan.items,
                  attachments: selectedPengajuan.attachments,
                  budget_id: selectedPengajuan.budget_id,
                  budget_allocations: selectedPengajuan.budget_allocations,
                }}
                processing={processingPengajuan}
                onApprove={handleApprovePengajuan}
                onReject={handleRejectPengajuan}
                onEditAndApprove={handleEditAndApprovePengajuan}
              />
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG DETAIL + AKSI - VOUCHER */}
      <Dialog
        open={!!selectedVoucher}
        onOpenChange={(open) => !open && setSelectedVoucher(null)}
      >
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span className="flex flex-wrap items-center gap-2">
                {selectedVoucher?.kode_voucher}
                <PcEskalasiBadge
                  show={selectedVoucher?.petty_cash_pengajuan?.is_eskalasi}
                />
              </span>
              {selectedVoucher && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/voucher/${selectedVoucher.id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Lengkap / Cetak
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              {selectedVoucher && (
                <span className="inline-flex items-center gap-1">
                  Dari Pengajuan{" "}
                  {selectedVoucher.petty_cash_pengajuan?.kode_pengajuan ||
                    "-"}{" "}
                  - <CalendarDays className="h-3 w-3" />
                  Dibutuhkan {formatDate(selectedVoucher.needed_date)}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedVoucher && (
            <div className="flex flex-wrap justify-end gap-2">
              <PcBudgetInfoDialog
                budgetId={selectedVoucher.budget_id}
                allocations={getPcBudgetSplit(selectedVoucher)}
                deletedBudgetName={selectedVoucher.budget_name_snapshot}
                companyCode={selectedVoucher.company_code}
                department={selectedVoucher.department}
                neededDate={selectedVoucher.needed_date}
                current={{
                  docType: "voucher",
                  id: selectedVoucher.id,
                  amount: pcBudgetCheckAmount("voucher", selectedVoucher),
                  amountLabel:
                    selectedVoucher.status === "Approved"
                      ? "Sisa Voucher Ini"
                      : "Voucher Ini",
                }}
              />
              <PcRequesterHistoryDialog
                userId={selectedVoucher.user_id}
                requesterName={selectedVoucher.users_with_profiles?.nama}
              />
            </div>
          )}

          {selectedVoucher && (
            <PcDocumentInfoPanel
              requesterName={selectedVoucher.users_with_profiles?.nama}
              requesterEmail={selectedVoucher.users_with_profiles?.email}
              department={selectedVoucher.department}
              companyCode={selectedVoucher.company_code}
              site={selectedVoucher.site}
              budgetName={getPcBudgetName(selectedVoucher)}
              budgetRemaining={getPcBudgetRemaining(selectedVoucher)}
              budgetSplit={getPcBudgetSplit(selectedVoucher)}
              weekBudgetCheck={{
                docType: "voucher",
                id: selectedVoucher.id,
                budgetId: selectedVoucher.budget_id,
              }}
              budgetVoucherId={selectedVoucher.id}
              budgetCheckAmount={pcBudgetCheckAmount("voucher", selectedVoucher)}
              budgetCheckLabel={
                selectedVoucher.status === "Approved" ? "Sisa Voucher belum ditarik" : "Total Voucher"
              }
              neededDate={selectedVoucher.needed_date}
              weekOfMonth={selectedVoucher.week_of_month}
              payment={pickPcPayment(selectedVoucher)}
              notes={selectedVoucher.notes}
              items={selectedVoucher.items}
              totalAmount={selectedVoucher.total_amount}
              attachments={selectedVoucher.attachments}
              approvals={selectedVoucher.approvals}
              discussions={selectedVoucher.discussions}
              revisions={selectedVoucher.revisions}
            />
          )}

          <DialogFooter className="sm:justify-between flex-wrap gap-2">
            {selectedVoucher && profile && (
              <PcApprovalActions
                docLabel="Voucher"
                kode={selectedVoucher.kode_voucher}
                companyCode={selectedVoucher.company_code}
                department={selectedVoucher.department}
                budgetDoc={{ docType: "voucher", id: selectedVoucher.id }}
                paymentVoucherId={selectedVoucher.id}
                editInitial={{
                  needed_date: selectedVoucher.needed_date,
                  week_of_month: selectedVoucher.week_of_month,
                  notes: selectedVoucher.notes,
                  items: selectedVoucher.items,
                  attachments: selectedVoucher.attachments,
                  budget_id: selectedVoucher.budget_id,
                  budget_allocations: selectedVoucher.budget_allocations,
                  payment: pickPcPayment(selectedVoucher),
                }}
                processing={processingVoucher}
                onApprove={handleApproveVoucher}
                onReject={handleRejectVoucher}
                onEditAndApprove={handleEditAndApproveVoucher}
              />
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG DETAIL + AKSI - DEKLARASI */}
      <Dialog
        open={!!selectedDeklarasi}
        onOpenChange={(open) => !open && setSelectedDeklarasi(null)}
      >
        <DialogContent className="sm:max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span>{selectedDeklarasi?.kode_deklarasi}</span>
              {selectedDeklarasi && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/deklarasi/${selectedDeklarasi.id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Lengkap / Cetak
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              {selectedDeklarasi && (
                <span className="inline-flex items-center gap-1">
                  <CalendarDays className="h-3 w-3" />
                  Dari Voucher{" "}
                  {selectedDeklarasi.petty_cash_voucher?.kode_voucher || "-"}{" "}
                  - dibuat {formatDate(selectedDeklarasi.created_at)}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>

          {selectedDeklarasi && (
            <div className="flex justify-end">
              <PcRequesterHistoryDialog
                userId={selectedDeklarasi.user_id}
                requesterName={selectedDeklarasi.users_with_profiles?.nama}
              />
            </div>
          )}

          {selectedDeklarasi && (
            <PcDocumentInfoPanel
              requesterName={selectedDeklarasi.users_with_profiles?.nama}
              requesterEmail={selectedDeklarasi.users_with_profiles?.email}
              department={selectedDeklarasi.department}
              companyCode={selectedDeklarasi.company_code}
              site={selectedDeklarasi.site}
              budgetName={
                getPcBudgetName(selectedDeklarasi.petty_cash_voucher)
              }
              budgetRemaining={
                selectedDeklarasi.petty_cash_voucher?.petty_cash_budget
                  ?.current_budget
              }
              weekOfMonth={selectedDeklarasi.week_of_month}
              showNeededDate={false}
              notes={selectedDeklarasi.notes}
              items={selectedDeklarasi.items}
              totalAmount={selectedDeklarasi.total_amount}
              attachments={selectedDeklarasi.attachments}
              approvals={selectedDeklarasi.approvals}
              discussions={selectedDeklarasi.discussions}
              revisions={selectedDeklarasi.revisions}
            />
          )}

          <DialogFooter className="sm:justify-between flex-wrap gap-2">
            {selectedDeklarasi && profile && (
              <PcApprovalActions
                docLabel="Deklarasi"
                kode={selectedDeklarasi.kode_deklarasi}
                companyCode={selectedDeklarasi.company_code}
                showNeededDate={false}
                editInitial={{
                  notes: selectedDeklarasi.notes,
                  items: selectedDeklarasi.items,
                  attachments: selectedDeklarasi.attachments,
                }}
                processing={processingDeklarasi}
                onApprove={handleApproveDeklarasi}
                onReject={handleRejectDeklarasi}
                onEditAndApprove={handleEditAndApproveDeklarasi}
              />
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* DIALOG SELESAIKAN PEMBAYARAN - SUB-VOUCHER */}
      <Dialog
        open={!!selectedPayment}
        onOpenChange={(open) => !open && setSelectedPayment(null)}
      >
        <DialogContent className="sm:max-w-2xl max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span>Selesaikan Pembayaran {selectedPayment?.kode_sub_voucher}</span>
              {selectedPayment && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/sub-voucher/${selectedPayment.id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Lengkap / Cetak
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              Dari Voucher {selectedPayment?.petty_cash_voucher?.kode_voucher || "-"}
              . Pastikan metode & rekening sesuai, lalu unggah bukti
              pembayaran (wajib untuk semua metode).
            </DialogDescription>
          </DialogHeader>

          {selectedPayment && (
            <PcSubVoucherPaymentForm
              key={selectedPayment.id}
              subVoucher={selectedPayment}
              processing={processingPayment}
              onSubmit={handleSubmitPayment}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* DIALOG KONFIRMASI PENGEMBALIAN DANA */}
      <Dialog
        open={!!selectedPengembalian}
        onOpenChange={(open) => !open && setSelectedPengembalian(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span>Pengembalian {selectedPengembalian?.kode_pengembalian}</span>
              {selectedPengembalian && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/sub-voucher/${selectedPengembalian.sub_voucher_id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Tarikan
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              Cek bukti setor/transfer dari requester. Budget baru bertambah
              setelah dikonfirmasi.
            </DialogDescription>
          </DialogHeader>

          {selectedPengembalian && (
            <PcPengembalianConfirmPanel
              key={selectedPengembalian.id}
              pengembalian={selectedPengembalian}
              processing={processingPengembalian}
              onConfirm={handleConfirmPengembalian}
              onReject={handleRejectPengembalian}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* DIALOG PERMINTAAN PEMBATALAN */}
      <Dialog
        open={!!selectedPembatalan}
        onOpenChange={(open) => !open && setSelectedPembatalan(null)}
      >
        <DialogContent className="sm:max-w-lg max-h-[88vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center justify-between gap-2 pr-6">
              <span>
                Pembatalan{" "}
                {selectedPembatalan?.petty_cash_pengajuan?.kode_pengajuan}
              </span>
              {selectedPembatalan && (
                <Button size="sm" asChild>
                  <Link
                    href={`/petty-cash/pengajuan/${selectedPembatalan.pengajuan_id}`}
                    target="_blank"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail Pengajuan
                  </Link>
                </Button>
              )}
            </DialogTitle>
            <DialogDescription>
              Diajukan {selectedPembatalan && formatDate(selectedPembatalan.created_at)}
              . Cek dampaknya sebelum memutuskan - pembatalan yang disetujui
              tidak bisa dikembalikan.
            </DialogDescription>
          </DialogHeader>

          {selectedPembatalan && (
            <PcPembatalanConfirmPanel
              key={selectedPembatalan.id}
              pembatalan={selectedPembatalan}
              processing={processingPembatalan}
              onApprove={handleApprovePembatalan}
              onReject={handleRejectPembatalan}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
