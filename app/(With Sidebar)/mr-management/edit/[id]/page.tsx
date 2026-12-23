// src/app/(With Sidebar)/mr-management/edit/[id]/page.tsx

"use client";

import { use, useEffect, useRef, useState, Suspense } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { removeAttachmentVps } from "@/services/storageService";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import {
  resolveAttachmentUrl,
  getAttachmentSizeError,
  getUploadErrorMessage,
} from "@/lib/attachments";
import { Content } from "@/components/content";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  CircleUser,
  Calendar,
  Save,
  Plus,
  Trash2,
  Paperclip,
  Truck,
  Layers,
  HelpCircle,
  Calendar as CalendarIcon,
  AlertTriangle,
  Loader2,
  LinkIcon,
  ArrowLeftRight,
  UserCog,
  Link2,
} from "lucide-react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { User as AuthUser } from "@supabase/supabase-js";
import {
  MaterialRequest,
  Approval,
  Discussion,
  Order,
  Profile,
  Attachment,
  Barang,
  MrConversionRecord,
  POItem,
  User,
} from "@/type";
import { ApproverSearchAdd } from "@/components/approver-search-add";
import { BarangSearchCombobox } from "../../../purchase-order/BarangSearchCombobox";
import {
  fetchPosForMrItemPartNumber,
  recomputePoFinancials,
  PoForConversion,
} from "@/services/purchaseOrderService";
import {
  formatCurrency,
  formatDateFriendly,
  cn,
  calculatePriority,
  formatDateWithTime, // Pastikan ada fungsi ini di utils
} from "@/lib/utils";
import { lineTotal, moneyEquals, sumMoney } from "@/lib/money";
import { DiscussionSection } from "../../../material-request/[id]/discussion-component";
import { FileDropzone } from "@/components/file-dropzone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Combobox, ComboboxData } from "@/components/combobox";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  RichMentionEditor,
  RichMentionEditorHandle,
} from "@/components/rich-mention-editor";
import { RichContentView } from "@/components/rich-content-view";
import { parseRichValue, stringifyRichContent } from "@/lib/rich-content";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import {
  fetchActiveCostCenters,
  convertMrCompany,
  rebuildKodeMrForDepartment,
} from "@/services/mrService";
import { dataDepartment } from "@/type/comboboxData";
import { format } from "date-fns";
import { DATA_LEVEL, DOC_STATUS_CANCELLED, STATUS_OPTIONS } from "@/type/enum";
import { AdminDocumentActionsMenu } from "@/components/admin-document-actions/AdminDocumentActionsMenu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { logActivity } from "@/services/logService";
import {
  fetchActiveReturnRows,
  fetchPoIdsWithReturnHistory,
} from "@/services/poReturnService";
import {
  applyMrSyncPlan,
  planMrEditAgainstPos,
} from "@/services/mrPoSyncService";
import { diffMrChanges } from "@/lib/document-change-log";
import {
  applyAdminMrApprovalEffects,
  planAdminMrApprovalUpdate,
} from "@/services/adminApprovalOverrideService";
import { AdminApprovalNote } from "@/components/admin-approval-note";
import {
  MR_APPROVAL_PHASE_STATUSES,
  deriveApprovalOutcome,
  deriveMrStatus,
  rejectCurrentTurn,
  resolveApprovalPhaseStatus,
} from "@/lib/approvalOverride";
import { LinkAttachmentForm } from "@/components/link-attachment-form";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ActivityLogDialog } from "@/components/activity-log-dialog";
import { UserAvatar } from "@/components/user-avatar";
import {
  FormSummaryLayout,
  useUnsavedChanges,
} from "@/components/form-summary-panel";
import { buildMrEditChecks, MR_EDIT_TARGETS } from "@/lib/mrEditSummaryChecks";

// --- Data Konstanta Lokal ---
const kategoriData: ComboboxData = [
  { label: "New Item", value: "New Item" },
  { label: "Replace Item", value: "Replace Item" },
  { label: "Fix & Repair", value: "Fix & Repair" },
  { label: "Upgrade", value: "Upgrade" },
];

const dataLokasi: ComboboxData = [
  { label: "Head Office", value: "Head Office" },
  { label: "Tanjung Enim", value: "Tanjung Enim" },
  { label: "Balikpapan", value: "Balikpapan" },
  { label: "Site BA", value: "Site BA" },
  { label: "Site TAL", value: "Site TAL" },
  { label: "Site MIP", value: "Site MIP" },
  { label: "Site MIFA", value: "Site MIFA" },
  { label: "Site BIB", value: "Site BIB" },
  { label: "Site AMI", value: "Site AMI" },
  { label: "Site Tabang", value: "Site Tabang" },
  { label: "GIS BPN", value: "GIS BPN" },
  { label: "Site Manado", value: "Site Manado" },
  { label: "Site DIZA", value: "Site DIZA" },
  { label: "Site PIK", value: "Site PIK" },
  { label: "Site BGE", value: "Site BGE" },
];

const APPROVAL_STATUS_OPTIONS: Approval["status"][] = [
  "pending",
  "approved",
  "rejected",
];

// Helper Component
const InfoItem = ({
  icon: Icon,
  label,
  value,
  isBlock = false,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  isBlock?: boolean;
}) => (
  <div
    className={cn(isBlock ? "flex flex-col gap-1" : "grid grid-cols-3 gap-x-2")}
  >
    <dt className="text-sm text-muted-foreground col-span-1 flex items-center gap-2">
      <Icon className="h-4 w-4" />
      {label}
    </dt>
    <dd className="min-w-0 text-sm font-semibold col-span-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {value}
    </dd>
  </div>
);

function AdminEditMRPageContent({ params }: { params: { id: string } }) {
  const remarksEditorRef = useRef<RichMentionEditorHandle>(null);
  // Approvals & status MR saat terakhir dimuat dari DB - pembanding saat
  // simpan (perubahan admin vs keputusan approver yang masuk belakangan),
  // lihat planAdminMrApprovalUpdate.
  const approvalBaselineRef = useRef<{
    approvals: Approval[];
    status: string;
  } | null>(null);
  const mrId = parseInt(params.id);
  const router = useRouter();

  const [mr, setMr] = useState<MaterialRequest | null>(null);
  // Baris yang dirujuk retur barang aktif (index -> kode retur): tidak boleh
  // dikonversi / dihapus (DB juga menolak lewat trigger guard_mr_return_rows).
  const [returnLockedRows, setReturnLockedRows] = useState<
    Map<number, string[]>
  >(new Map());
  // Menghapus baris sebelum baris yang diretur akan menggeser index-nya.
  const maxReturnLockedRow = Math.max(-1, ...returnLockedRows.keys());
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isConvertDialogOpen, setIsConvertDialogOpen] = useState(false);
  const [targetCompany, setTargetCompany] = useState("");
  const [isConverting, setIsConverting] = useState(false);
  const [formattedCost, setFormattedCost] = useState("Rp 0");
  const [costCenterList, setCostCenterList] = useState<ComboboxData>([]);

  // State UI Dialog/Popover
  const [isLevelInfoOpen, setIsLevelInfoOpen] = useState(false);
  const [isDatePopoverOpen, setIsDatePopoverOpen] = useState(false);
  const [substituteApproverIndex, setSubstituteApproverIndex] = useState<
    number | null
  >(null);

  const supabase = createClient();

  const { dirty, resetBaseline } = useUnsavedChanges(mr, !loading && !!mr);

  // 1. Auto-Calculate Cost
  useEffect(() => {
    if (mr) {
      const total = sumMoney(
        mr.orders.map((item) => lineTotal(item.qty, item.estimasi_harga)),
      );

      // Jangan timpa kalau angkanya sama (mis. DB "54001.077000000005" vs
      // hasil hitung 54001.077) - supaya form tidak langsung "dirty" saat
      // dibuka hanya karena sampah float di data lama.
      setMr((prevMr) =>
        prevMr && !moneyEquals(prevMr.cost_estimation, total)
          ? { ...prevMr, cost_estimation: String(total) }
          : prevMr,
      );
      setFormattedCost(formatCurrency(total));
    }
  }, [mr?.orders]);

  // 2. Auto-Calculate Priority (LIVE) based on Due Date
  useEffect(() => {
    if (mr?.due_date) {
      const newPriority = calculatePriority(mr.due_date);
      if (mr.prioritas !== newPriority) {
        setMr((prev) =>
          prev
            ? {
                ...prev,
                prioritas: newPriority as MaterialRequest["prioritas"],
              }
            : null,
        );
      }
    }
  }, [mr?.due_date]);

  // Data terakhir dari DB, pembanding rincian Riwayat Aktivitas.
  const changeBaselineRef = useRef<Record<string, any> | null>(null);

  const fetchMrData = async () => {
    if (isNaN(mrId)) {
      setError("ID Material Request tidak valid.");
      return null;
    }
    const { data: mrData, error: mrError } = await supabase
      .from("material_requests")
      .select("*, users_with_profiles!userid(nama), prioritas, level")
      .eq("id", mrId)
      .single();

    if (mrError) {
      setError("Gagal memuat data MR.");
      toast.error("Gagal memuat data", { description: mrError.message });
      return null;
    } else {
      const initialData = {
        ...mrData,
        attachments: Array.isArray(mrData.attachments)
          ? mrData.attachments
          : [],
        discussions: Array.isArray(mrData.discussions)
          ? mrData.discussions
          : [],
        approvals: Array.isArray(mrData.approvals) ? mrData.approvals : [],
        orders: Array.isArray(mrData.orders) ? mrData.orders : [],
        due_date: mrData.due_date ? new Date(mrData.due_date) : undefined,
      };
      setMr(initialData as any);
      fetchActiveReturnRows(mrId).then(setReturnLockedRows);
      changeBaselineRef.current = JSON.parse(JSON.stringify(initialData));
      approvalBaselineRef.current = {
        approvals: JSON.parse(JSON.stringify(initialData.approvals)),
        status: initialData.status,
      };
      // Data baru dari DB = titik "sudah tersimpan" yang baru.
      resetBaseline();

      return initialData;
    }
  };

  useEffect(() => {
    const initializePage = async () => {
      setLoading(true);
      setError(null);
      const {
        data: { user },
      } = await supabase.auth.getUser();
      setCurrentUser(user);

      let adminCompany = "";

      if (user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .single();

        if (
          !profile ||
          (profile.role !== "admin" && profile.role !== "approver")
        ) {
          // Restricted Access Logic Here if needed
        }
        setUserProfile(profile as Profile | null);
        adminCompany = profile?.company || "";
      } else {
        router.push("/auth/login");
        return;
      }

      await fetchMrData();

      try {
        const costCenters = await fetchActiveCostCenters(adminCompany);
        const costCenterOptions = costCenters.map((cc) => ({
          label: `${cc.name} (${formatCurrency(cc.current_budget)})`,
          value: cc.id.toString(),
        }));
        setCostCenterList(costCenterOptions);
      } catch (ccError: any) {
        console.error("Gagal load CC", ccError);
      }

      setLoading(false);
    };
    initializePage();
  }, [mrId, router]);

  const handleSaveChanges = async () => {
    if (!mr || !currentUser || !approvalBaselineRef.current) return;
    setActionLoading(true);
    const toastId = toast.loading("Menyimpan semua perubahan...");

    // Approvals & status diproses seperti approve/reject normal (status
    // ikut jalur approval, cek aman kalau mundur) - lihat
    // services/adminApprovalOverrideService.ts.
    let approvalPlan: Awaited<ReturnType<typeof planAdminMrApprovalUpdate>>;
    try {
      approvalPlan = await planAdminMrApprovalUpdate(Number(mr.id), {
        baselineApprovals: approvalBaselineRef.current.approvals,
        nextApprovals: mr.approvals,
        baselineStatus: approvalBaselineRef.current.status,
        requestedStatus: mr.status,
        actor: {
          userid: currentUser.id,
          nama: userProfile?.nama || currentUser.email || "Unknown",
        },
      });
    } catch (err: any) {
      setActionLoading(false);
      toast.error("Gagal menyimpan perubahan", {
        id: toastId,
        description: err.message,
      });
      return;
    }

    // Item yang sudah ter-PO / Stok GA / diterima tidak boleh dihapus atau
    // diganti barangnya, qty tidak boleh di bawah qty ter-PO; status/level
    // item ikut qty baru - lihat services/mrPoSyncService.ts.
    let itemPlan: Awaited<ReturnType<typeof planMrEditAgainstPos>>;
    try {
      itemPlan = await planMrEditAgainstPos(
        Number(mr.id),
        mr.kode_mr,
        approvalPlan.status,
        mr.orders,
        currentUser.id,
      );
    } catch (err: any) {
      setActionLoading(false);
      toast.error("Gagal menyimpan perubahan", {
        id: toastId,
        description: err.message,
      });
      return;
    }
    if (itemPlan.blockers.length) {
      setActionLoading(false);
      toast.error("Item MR tidak bisa disimpan", {
        id: toastId,
        description: itemPlan.blockers.join(" "),
      });
      return;
    }

    // Hapus field relasi sebelum update
    const { cost_center, users_with_profiles, ...restOfData } = mr as any;

    // Departemen berubah -> identifier kode_mr ikut (khusus MR Head Office,
    // sama dengan alur validasi GA). PO/GR merujuk MR lewat mr_id, jadi
    // ganti kode_mr tidak memutus relasi.
    const baselineDepartment: string =
      changeBaselineRef.current?.department ?? mr.department;
    const baselineKodeMr: string =
      changeBaselineRef.current?.kode_mr ?? mr.kode_mr;
    const departmentChanged =
      !!mr.department && mr.department !== baselineDepartment;
    const newKodeMr = departmentChanged
      ? rebuildKodeMrForDepartment(
          baselineKodeMr,
          baselineDepartment,
          mr.department,
        )
      : null;
    const effectiveKodeMr = newKodeMr ?? baselineKodeMr;

    const updateData = {
      ...restOfData,
      kode_mr: effectiveKodeMr,
      department: mr.department,
      orders: itemPlan.orders,
      cost_estimation: String(mr.cost_estimation),
      cost_center_id: mr.cost_center_id,
      prioritas: mr.prioritas,
      level: mr.level,
      // Kolom `date`: kirim tanggal lokal (yyyy-MM-dd). Date object akan
      // jadi ISO UTC dan di WIB mundur 1 hari saat disimpan.
      due_date: mr.due_date
        ? format(new Date(mr.due_date), "yyyy-MM-dd")
        : null,
      approvals: approvalPlan.approvals,
      status: approvalPlan.status,
    };

    const { error: updateError } = await supabase
      .from("material_requests")
      .update(updateData)
      .eq("id", mr.id);

    setActionLoading(false);
    if (updateError) {
      toast.error("Gagal menyimpan perubahan", {
        id: toastId,
        description:
          updateError.code === "23505" && newKodeMr
            ? `Kode MR ${newKodeMr} sudah dipakai MR lain - departemen tidak bisa diganti ke ${mr.department}.`
            : updateError.message,
      });
    } else {
      // LOG ACTIVITY: Update MR by Admin
      const costCenterName = (id: number | null | undefined) => {
        if (!id) return "";
        const option = costCenterList.find((cc) => cc.value === String(id));
        return option?.label.replace(/ \(Rp.*$/, "") ?? `ID ${id}`;
      };
      const changes = changeBaselineRef.current
        ? diffMrChanges(changeBaselineRef.current, updateData, costCenterName)
        : [];
      if (changes.length > 0) {
        await logActivity(
          currentUser.id,
          "UPDATE_MR_ADMIN",
          "material_request",
          String(mr.id),
          `Admin ${userProfile?.nama || "Unknown"} mengubah ${changes.length} data MR ${effectiveKodeMr}`,
          { changes, mode: "admin" },
        );
      }
      // Log khusus departemen - format sama dengan validasi GA
      // (material-request/validate/[id]).
      if (departmentChanged) {
        const kodeNote = newKodeMr
          ? ` Kode MR diperbarui: ${baselineKodeMr} → ${newKodeMr}.`
          : " Kode MR tidak berubah (berbasis lokasi).";
        await logActivity(
          currentUser.id,
          "UPDATE_MR_DEPARTMENT",
          "material_request",
          String(mr.id),
          `Admin ${userProfile?.nama || "Unknown"} mengubah departemen MR dari "${baselineDepartment}" menjadi "${mr.department}".${kodeNote}`,
          {
            old_department: baselineDepartment,
            new_department: mr.department,
            old_kode_mr: baselineKodeMr,
            new_kode_mr: newKodeMr,
          },
        );
      }
      if (newKodeMr) itemPlan = { ...itemPlan, kodeMr: newKodeMr };
      await applyAdminMrApprovalEffects(approvalPlan, {
        mrId: Number(mr.id),
        kodeMr: effectiveKodeMr,
        creatorId: mr.userid,
        actorId: currentUser.id,
        actorName: userProfile?.nama || "Unknown",
      });
      // Status MR ikut agregat item yang berubah - kecuali admin sengaja
      // mengubah status MR di simpan yang sama (pilihan admin dihormati).
      const statusUnchangedByAdmin =
        approvalPlan.status === approvalBaselineRef.current?.status;
      await applyMrSyncPlan(statusUnchangedByAdmin ? itemPlan : null, {
        actorId: currentUser.id,
        actorName: `Admin ${userProfile?.nama || "Unknown"}`,
        source: "edit item MR",
        writeOrders: false,
      });

      toast.success("Perubahan berhasil disimpan!", { id: toastId });
      setIsEditing(false);
      await fetchMrData(); // Reload data + logs
    }
  };

  const handleConvertCompany = async () => {
    if (!mr || !currentUser || !targetCompany) return;
    setIsConverting(true);
    const toastId = toast.loading("Mengkonversi company MR...");
    try {
      const { newKodeMr } = await convertMrCompany(
        Number(mr.id),
        targetCompany,
        currentUser.id,
        userProfile?.nama || "Admin",
      );
      await logActivity(
        currentUser.id,
        "CONVERT_MR_COMPANY",
        "material_request",
        String(mr.id),
        `Admin ${userProfile?.nama || "Unknown"} mengkonversi company MR dari ${mr.company_code} ke ${targetCompany}. Kode MR baru: ${newKodeMr}`,
        { old_company: mr.company_code, new_company: targetCompany, new_kode_mr: newKodeMr },
      );
      toast.success(`MR berhasil dikonversi ke ${targetCompany}. Kode baru: ${newKodeMr}`, { id: toastId });
      setIsConvertDialogOpen(false);
      setTargetCompany("");
      await fetchMrData();
    } catch (err: any) {
      toast.error("Gagal mengkonversi company", { id: toastId, description: err.message });
    } finally {
      setIsConverting(false);
    }
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (!mr) return;
    const { name, value } = e.target;
    setMr({ ...mr, [name]: value });
  };

  const handleComboboxChange = (
    field: "kategori" | "tujuan_site" | "cost_center_id" | "department",
    value: string,
  ) => {
    if (!mr) return;
    if (field === "cost_center_id") {
      setMr({ ...mr, cost_center_id: value ? Number(value) : null });
    } else {
      setMr({ ...mr, [field]: value });
    }
  };

  const handleLevelChange = (value: string) => {
    if (!mr) return;
    setMr({ ...mr, level: value as any });
  };

  // --- Approval Status Logic ---
  const handleApprovalStatusChange = (
    index: number,
    newStatus: Approval["status"],
  ) => {
    if (!mr) return;
    const oldStatus = mr.approvals[index].status;
    // processed_at diisi saat simpan (lihat stampProcessedAt).
    const updatedApprovals = mr.approvals.map((a, i) =>
      i === index ? { ...a, status: newStatus } : a,
    );

    // Status MR ikut jalur approval (Waiting PO kalau semua approve, dst.)
    // - divalidasi ulang saat simpan.
    const nextMrStatus = resolveApprovalPhaseStatus({
      currentStatus: mr.status,
      approvals: updatedApprovals,
      phaseStatuses: MR_APPROVAL_PHASE_STATUSES,
      derive: deriveMrStatus,
    });
    setMr({ ...mr, approvals: updatedApprovals, status: nextMrStatus });
    toast.info(
      `Status approval ${updatedApprovals[index].nama} diubah: ${oldStatus} -> ${newStatus}` +
        (nextMrStatus !== mr.status
          ? `. Status MR menjadi ${nextMrStatus} setelah disimpan.`
          : ""),
    );
  };

  const expectedMrStatus = mr
    ? deriveMrStatus(
        deriveApprovalOutcome(
          mr.status === "Rejected" ? rejectCurrentTurn(mr.approvals) : mr.approvals,
        ),
      )
    : null;
  const mrStatusMismatch =
    !!mr &&
    expectedMrStatus !== null &&
    (MR_APPROVAL_PHASE_STATUSES as readonly string[]).includes(mr.status) &&
    mr.status !== expectedMrStatus;

  // Substitusi approver hanya boleh selama status approval masih "pending".
  // Approver yang sudah approve/reject tidak boleh diganti agar riwayat
  // keputusannya tetap utuh.
  const handleSubstituteApprover = (index: number, user: User) => {
    if (!mr) return;
    const target = mr.approvals[index];
    if (!target || target.status !== "pending") {
      toast.error("Approver yang sudah diproses tidak bisa disubstitusi.");
      return;
    }

    const updatedApprovals = [...mr.approvals];
    const oldNama = updatedApprovals[index].nama;
    updatedApprovals[index] = {
      ...updatedApprovals[index],
      userid: user.id,
      nama: user.nama || "",
      email: user.email || "",
      role: user.role || "",
      department: user.department || "",
    };

    setMr({ ...mr, approvals: updatedApprovals });
    setSubstituteApproverIndex(null);
    toast.info(
      `Approver diganti: ${oldNama} -> ${updatedApprovals[index].nama}`,
    );
  };

  const handleMrStatusChange = (newStatus: MaterialRequest["status"]) => {
    if (!mr) return;
    setMr({ ...mr, status: newStatus });
    toast.info(`Status MR diubah menjadi ${newStatus}`);
  };

  // --- Item Management ---
  const [openItemDialog, setOpenItemDialog] = useState(false);
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
  const [orderItem, setOrderItem] = useState<
    Omit<Order, "vendor" | "vendor_contact">
  >({
    name: "",
    qty: "1",
    uom: "Pcs",
    estimasi_harga: 0,
    url: "",
    note: "",
    barang_id: null,
    part_number: "",
  });

  const handleOpenAddItemDialog = () => {
    setEditingItemIndex(null);
    setOrderItem({
      name: "",
      qty: "1",
      uom: "Pcs",
      estimasi_harga: 0,
      url: "",
      note: "",
      barang_id: null,
      part_number: "",
    });
    setOpenItemDialog(true);
  };

  const handleOpenEditItemDialog = (index: number) => {
    if (!mr) return;
    setEditingItemIndex(index);
    setOrderItem(mr.orders[index]);
    setOpenItemDialog(true);
  };

  // Isi nama/part number/UoM/harga dari barang master yang dipilih - item MR
  // WAJIB terhubung ke database barang (barang_id), konsisten dengan alur
  // tambah item waktu buat MR (material-request/buat/page.tsx).
  const handleSelectBarang = (barang: Barang) => {
    setOrderItem((prev) => ({
      ...prev,
      name: barang.part_name || prev.name,
      part_number: barang.part_number,
      uom: barang.uom || "Pcs",
      barang_id: barang.id,
      estimasi_harga: barang.last_purchase_price || prev.estimasi_harga,
    }));
  };

  // Barang yang sama sudah ada di daftar item lain (selain item yang sedang
  // diedit) - cegah duplikat, arahkan user edit qty item yang sudah ada saja.
  const isDuplicateItem =
    !!orderItem.barang_id &&
    !!mr &&
    mr.orders.some(
      (o, i) => o.barang_id === orderItem.barang_id && i !== editingItemIndex,
    );

  const handleSaveOrUpdateItem = () => {
    if (!orderItem.barang_id || !orderItem.name) {
      toast.error("Wajib memilih barang dari database.");
      return;
    }
    if (isDuplicateItem) {
      toast.error(
        "Barang ini sudah ada di daftar. Edit item yang sudah ada, jangan tambah duplikat.",
      );
      return;
    }
    if (!orderItem.qty.trim() || Number(orderItem.qty) <= 0) {
      toast.error("Quantity harus lebih dari 0.");
      return;
    }
    if (!mr) return;

    const itemToSave: Order = {
      ...orderItem,
      estimasi_harga: Number(orderItem.estimasi_harga) || 0,
    };

    const updatedOrders = [...mr.orders];
    if (editingItemIndex !== null) {
      updatedOrders[editingItemIndex] = itemToSave;
    } else {
      updatedOrders.push(itemToSave);
    }
    setMr({ ...mr, orders: updatedOrders });
    setOpenItemDialog(false);
  };

  const removeItem = (index: number) => {
    if (!mr) return;
    setMr({ ...mr, orders: mr.orders.filter((_, i) => i !== index) });
  };

  // --- Konversi Barang ---
  // Beda dari add/edit/remove item di atas (yang cuma nge-stage perubahan di
  // state lokal, baru kepersist saat klik "Simpan Perubahan") - konversi
  // langsung commit ke database begitu dikonfirmasi (sama seperti
  // handleConvertCompany di atas), karena bisa ikut mengubah PO lain di luar
  // MR ini juga.
  const [convertItemIndex, setConvertItemIndex] = useState<number | null>(
    null,
  );
  const [convertNewBarang, setConvertNewBarang] = useState<Barang | null>(
    null,
  );
  const [convertLinkedPos, setConvertLinkedPos] = useState<PoForConversion[]>(
    [],
  );
  const [convertLoadingPos, setConvertLoadingPos] = useState(false);
  const [convertSelectedPoIds, setConvertSelectedPoIds] = useState<
    Set<number>
  >(new Set());
  const [convertSubmitting, setConvertSubmitting] = useState(false);
  // PO terkait yang punya riwayat retur - item-nya terkunci, jadi tidak bisa
  // ikut dikonversi (tetap pakai identitas lama).
  const [convertReturnLockedPoIds, setConvertReturnLockedPoIds] = useState<
    Set<number>
  >(new Set());
  const [isPriceConfirmOpen, setIsPriceConfirmOpen] = useState(false);
  const [pendingPriceMismatches, setPendingPriceMismatches] = useState<
    { po: PoForConversion; item: POItem }[]
  >([]);
  const [historyViewIndex, setHistoryViewIndex] = useState<number | null>(
    null,
  );

  const isConvertBarangDialogOpen = convertItemIndex !== null;

  const handleOpenConvertDialog = (index: number) => {
    setConvertItemIndex(index);
    setConvertNewBarang(null);
    setConvertLinkedPos([]);
    setConvertSelectedPoIds(new Set());
  };

  const handleCloseConvertDialog = () => {
    setConvertItemIndex(null);
    setConvertNewBarang(null);
    setConvertLinkedPos([]);
    setConvertSelectedPoIds(new Set());
  };

  const handleSelectConvertBarang = async (barang: Barang) => {
    if (!mr || convertItemIndex === null) return;
    const currentItem = mr.orders[convertItemIndex];
    if (barang.id === currentItem.barang_id) {
      toast.error("Barang yang dipilih sama dengan barang saat ini.");
      return;
    }
    setConvertNewBarang(barang);
    setConvertSelectedPoIds(new Set());

    if (!currentItem.part_number) {
      setConvertLinkedPos([]);
      return;
    }
    setConvertLoadingPos(true);
    try {
      const pos = await fetchPosForMrItemPartNumber(
        Number(mr.id),
        currentItem.part_number,
      );
      const locked = await fetchPoIdsWithReturnHistory(pos.map((p) => p.id));
      setConvertReturnLockedPoIds(locked);
      setConvertLinkedPos(pos);
      // Default: semua PO yang ditemukan dicentang utk ikut dikonversi
      // (kecuali PO yang item-nya terkunci karena riwayat retur).
      setConvertSelectedPoIds(
        new Set(pos.filter((p) => !locked.has(p.id)).map((p) => p.id)),
      );
    } catch (err: any) {
      toast.error("Gagal mengecek PO terkait", { description: err.message });
    } finally {
      setConvertLoadingPos(false);
    }
  };

  const toggleConvertPo = (id: number) => {
    if (convertReturnLockedPoIds.has(id)) return;
    setConvertSelectedPoIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const executeConversion = async (applyPriceUpdate: boolean) => {
    if (!mr || !currentUser || convertItemIndex === null || !convertNewBarang)
      return;
    const currentItem = mr.orders[convertItemIndex];
    setConvertSubmitting(true);
    const toastId = toast.loading("Mengkonversi barang...");
    try {
      const actorName = userProfile?.nama || currentUser.email || "Admin";
      // PO yang dicentang = ikut dikonversi; yang tidak dicentang = tetap
      // pakai identitas lama (dicatat di riwayat konversi).
      const selectedPos = convertLinkedPos.filter((p) =>
        convertSelectedPoIds.has(p.id),
      );
      const keptPos = convertLinkedPos.filter(
        (p) => !convertSelectedPoIds.has(p.id),
      );

      // 1. Update PO(s) yang ikut dikonversi - part_number/nama/uom item-nya
      //    diganti ke identitas baru, receive_record (kalau ada) disamakan
      //    juga, lalu tax/pph/total_price dihitung ulang.
      for (const po of selectedPos) {
        const newPrice =
          applyPriceUpdate && convertNewBarang.last_purchase_price
            ? convertNewBarang.last_purchase_price
            : undefined;

        const items: POItem[] = po.items.map((item) =>
          item.part_number === currentItem.part_number
            ? {
                ...item,
                barang_id: convertNewBarang.id,
                part_number: convertNewBarang.part_number,
                name: convertNewBarang.part_name || item.name,
                uom: convertNewBarang.uom || item.uom,
                price: newPrice ?? item.price,
                total_price: lineTotal(item.qty, newPrice ?? item.price),
              }
            : item,
        );

        const receiveRecord = po.receive_record
          ? {
              ...po.receive_record,
              items: po.receive_record.items.map((ri) =>
                ri.part_number === currentItem.part_number
                  ? {
                      ...ri,
                      part_number: convertNewBarang.part_number,
                      part_name: convertNewBarang.part_name || ri.part_name,
                    }
                  : ri,
              ),
            }
          : po.receive_record;

        const financials = recomputePoFinancials({ ...po, items });

        const { error: poError } = await supabase
          .from("purchase_orders")
          .update({
            items,
            receive_record: receiveRecord,
            tax: financials.tax,
            pph_amount: financials.pph_amount,
            total_price: financials.total_price,
          })
          .eq("id", po.id);
        if (poError) throw poError;

        await logActivity(
          currentUser.id,
          "CONVERT_PO_ITEM_BARANG",
          "purchase_order",
          String(po.id),
          `Admin ${actorName} mengkonversi item "${currentItem.name}" (${
            currentItem.part_number || "-"
          }) menjadi "${convertNewBarang.part_name}" (${
            convertNewBarang.part_number
          }) pada PO ${po.kode_po}, mengikuti konversi barang di MR ${mr.kode_mr}.`,
          {
            mr_id: mr.id,
            old_barang_id: currentItem.barang_id,
            old_part_number: currentItem.part_number,
            new_barang_id: convertNewBarang.id,
            new_part_number: convertNewBarang.part_number,
            price_updated: applyPriceUpdate,
          },
        );
      }

      // 2. Update item di MR + catat riwayat konversinya.
      const conversionRecord: MrConversionRecord = {
        from_barang_id: currentItem.barang_id ?? null,
        from_part_number: currentItem.part_number ?? null,
        from_name: currentItem.name,
        to_barang_id: convertNewBarang.id,
        to_part_number: convertNewBarang.part_number,
        to_name: convertNewBarang.part_name || currentItem.name,
        converted_at: new Date().toISOString(),
        converted_by: currentUser.id,
        converted_by_name: actorName,
        converted_po_kode: selectedPos.map((p) => p.kode_po),
        kept_old_po_kode: keptPos.map((p) => p.kode_po),
      };

      const updatedOrders = [...mr.orders];
      updatedOrders[convertItemIndex] = {
        ...currentItem,
        name: convertNewBarang.part_name || currentItem.name,
        part_number: convertNewBarang.part_number,
        uom: convertNewBarang.uom || currentItem.uom,
        barang_id: convertNewBarang.id,
        estimasi_harga:
          convertNewBarang.last_purchase_price || currentItem.estimasi_harga,
        conversion_history: [
          ...(currentItem.conversion_history || []),
          conversionRecord,
        ],
      };

      const { error: mrError } = await supabase
        .from("material_requests")
        .update({ orders: updatedOrders })
        .eq("id", mr.id);
      if (mrError) throw mrError;

      await logActivity(
        currentUser.id,
        "CONVERT_MR_ITEM_BARANG",
        "material_request",
        String(mr.id),
        `Admin ${actorName} mengkonversi item "${currentItem.name}" (${
          currentItem.part_number || "-"
        }) menjadi "${convertNewBarang.part_name}" (${
          convertNewBarang.part_number
        }) pada MR ${mr.kode_mr}.${
          selectedPos.length > 0
            ? ` PO ikut dikonversi: ${selectedPos
                .map((p) => p.kode_po)
                .join(", ")}.`
            : ""
        }${
          keptPos.length > 0
            ? ` PO tetap pakai identitas lama: ${keptPos
                .map((p) => p.kode_po)
                .join(", ")}.`
            : ""
        }`,
        {
          old_barang_id: currentItem.barang_id,
          old_part_number: currentItem.part_number,
          new_barang_id: convertNewBarang.id,
          new_part_number: convertNewBarang.part_number,
          converted_po_kode: selectedPos.map((p) => p.kode_po),
          kept_old_po_kode: keptPos.map((p) => p.kode_po),
        },
      );

      toast.success("Barang berhasil dikonversi.", { id: toastId });
      handleCloseConvertDialog();
      setIsPriceConfirmOpen(false);
      setPendingPriceMismatches([]);
      await fetchMrData();
    } catch (err: any) {
      toast.error("Gagal mengkonversi barang", {
        id: toastId,
        description: err.message,
      });
    } finally {
      setConvertSubmitting(false);
    }
  };

  const handleConfirmConvert = () => {
    if (!convertNewBarang || convertItemIndex === null || !mr) return;
    const currentItem = mr.orders[convertItemIndex];
    // PO yang dicentang = ikut dikonversi; sisanya tetap pakai identitas lama.
    const selectedPos = convertLinkedPos.filter((p) =>
      convertSelectedPoIds.has(p.id),
    );

    const mismatches = selectedPos
      .map((po) => {
        const item = po.items.find(
          (i) => i.part_number === currentItem.part_number,
        );
        if (
          item &&
          convertNewBarang.last_purchase_price &&
          item.price !== convertNewBarang.last_purchase_price
        ) {
          return { po, item };
        }
        return null;
      })
      .filter((x): x is { po: PoForConversion; item: POItem } => !!x);

    if (mismatches.length > 0) {
      setPendingPriceMismatches(mismatches);
      setIsPriceConfirmOpen(true);
      return;
    }

    executeConversion(false);
  };

  const handleItemChange = (index: number, field: string, value: any) => {
    if (!mr) return;
    const updatedOrders = [...mr.orders];
    const item = { ...(updatedOrders[index] || {}) } as any;

    if (field === "estimasi_harga") {
      item.estimasi_harga = Number(value) || 0;
    } else {
      item[field] = value;
    }

    updatedOrders[index] = item;
    setMr({ ...mr, orders: updatedOrders });
  };

  // --- Attachment Handlers ---
  const handleAttachmentUpload = async (fileList: File[]) => {
    if (fileList.length === 0 || !mr) return;

    const oversizedErrors = fileList
      .map((file) => getAttachmentSizeError(file))
      .filter((err): err is string => !!err);
    const validFiles = fileList.filter((file) => !getAttachmentSizeError(file));

    if (oversizedErrors.length > 0) {
      toast.error(
        oversizedErrors.length === fileList.length
          ? "Semua file melebihi batas ukuran"
          : `${oversizedErrors.length} file dilewati karena melebihi batas ukuran`,
        { description: oversizedErrors.join(" ") },
      );
    }

    if (validFiles.length === 0) {
      return;
    }

    setIsUploading(true);
    const toastId = toast.loading(`Mengunggah ${validFiles.length} file...`);
    try {
      const uploadPromises = validFiles.map(async (file) => {
        const filePath = `${mr.kode_mr.replace(/\//g, "-")}/${Date.now()}_${
          file.name
        }`;
        try {
          const result = await uploadAttachmentDirect(file, filePath);
          if (!result.success) return { error: result.message };
          return { data: { url: result.url, name: file.name }, error: null };
        } catch (err) {
          return { error: getUploadErrorMessage(err) };
        }
      });

      const results = await Promise.all(uploadPromises);
      const successfulUploads = results
        .filter((r) => !r.error)
        .map((r) => r.data as Attachment);

      if (successfulUploads.length > 0) {
        setMr((prevMr) =>
          prevMr
            ? {
                ...prevMr,
                attachments: [
                  ...(Array.isArray(prevMr.attachments)
                    ? prevMr.attachments
                    : []),
                  ...successfulUploads,
                ],
              }
            : null,
        );
        toast.success(`${successfulUploads.length} file berhasil diunggah.`, {
          id: toastId,
        });
      }

      const failedUploads = results.filter((r) => r.error);
      if (failedUploads.length > 0) {
        toast.error(`Gagal mengunggah ${failedUploads.length} file.`, {
          id: toastId,
          description: failedUploads.map((r) => r.error).join(" "),
        });
      } else if (successfulUploads.length === 0) {
        toast.dismiss(toastId);
      }
    } catch (err: any) {
      toast.error("Gagal mengunggah file", {
        id: toastId,
        description: getUploadErrorMessage(err),
      });
    } finally {
      setIsUploading(false);
    }
  };

  const removeAttachment = (indexToRemove: number) => {
    if (!mr || !Array.isArray(mr.attachments)) return;
    const attachmentToRemove = mr.attachments[indexToRemove];
    if (!attachmentToRemove) return;

    setMr((prevMr) =>
      prevMr
        ? {
            ...prevMr,
            attachments: prevMr.attachments.filter(
              (_, i) => i !== indexToRemove,
            ),
          }
        : null,
    );
    if (attachmentToRemove.is_link) {
      // Link eksternal - tidak ada file di storage yang perlu dihapus.
    } else if (attachmentToRemove.url.startsWith("http")) {
      removeAttachmentVps(attachmentToRemove.url);
    } else {
      supabase.storage.from("mr").remove([attachmentToRemove.url]);
    }
    toast.info(`Lampiran "${attachmentToRemove.name}" dihapus (sementara).`);
  };

  if (loading) return <DetailMRSkeleton />;
  if (error || !mr)
    return (
      <Content className="col-span-12">
        <div className="flex flex-col items-center justify-center h-96 text-center">
          <AlertTriangle className="w-16 h-16 text-destructive mb-4" />
          <h1 className="text-2xl font-bold">Data Tidak Ditemukan</h1>
          <p className="text-muted-foreground">{error}</p>
          <Button asChild variant="outline" className="mt-6">
            <Link href="/mr-management">Kembali ke Daftar MR</Link>
          </Button>
        </div>
      </Content>
    );

  const costCenterLabel = mr.cost_center_id
    ? costCenterList.find((c) => c.value === mr.cost_center_id?.toString())
        ?.label || `ID: ${mr.cost_center_id}`
    : null;

  return (
    <>
      <FormSummaryLayout
        summary={{
          title: "Ringkasan Edit MR",
          subtitle: <span className="font-mono">{mr.kode_mr}</span>,
          checks: buildMrEditChecks(mr, {
            costCenterLabel,
            includeApprovals: true,
            includeStatus: true,
          }),
          submitLabel: "Simpan & Catat Log",
          submittingLabel: "Menyimpan...",
          submitIcon: <Save className="mr-2 h-4 w-4" />,
          onSubmit: handleSaveChanges,
          submitting: actionLoading,
          disabled: isUploading,
          dirty,
          children: (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                Estimasi biaya
              </span>
              <span className="text-lg font-bold tabular-nums">
                {formattedCost}
              </span>
            </div>
          ),
        }}
      >
        <div id={MR_EDIT_TARGETS.header} className="col-span-12 rounded-md">
          <div className="flex flex-wrap justify-between items-center gap-4">
            <div>
              <h1 className="text-3xl font-bold [overflow-wrap:anywhere]">{mr.kode_mr}</h1>
              <p className="text-muted-foreground">
                Edit Material Request (Mode Administrator)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={handleSaveChanges}
                disabled={actionLoading || isUploading}
              >
                {actionLoading ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Simpan & Catat Log
              </Button>
              <ActivityLogDialog
                resourceType="material_request"
                resourceId={String(mr.id)}
              />
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsEditing(!isEditing)}
              >
                {isEditing ? "Batal Edit" : "Mode Edit"}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsConvertDialogOpen(true)}
                disabled={actionLoading}
              >
                <ArrowLeftRight className="mr-2 h-4 w-4" />
                Konversi Company
              </Button>
              <AdminDocumentActionsMenu
                docType="mr"
                docId={Number(mr.id)}
                status={mr.status}
                actor={
                  currentUser
                    ? { id: currentUser.id, name: userProfile?.nama || currentUser.email || "Admin" }
                    : null
                }
                disabled={actionLoading}
                hasUnsavedChanges={dirty}
                onDone={fetchMrData}
              />

              {/* Direct Status Changer */}
              <div className="flex items-center gap-1">
                <Label className="text-sm font-medium">Status MR:</Label>
                <SearchableSelect
                  value={mr.status}
                  onValueChange={handleMrStatusChange}
                  disabled={mr.status === DOC_STATUS_CANCELLED}
                >
                  <SearchableSelectTrigger className="w-[180px]">
                    <SearchableSelectValue placeholder="Ubah Status MR..." />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    {/* Cancelled cuma lewat Aksi Admin (ada efek lanjutan). */}
                    {STATUS_OPTIONS.filter(
                      (s) => s !== DOC_STATUS_CANCELLED || mr.status === DOC_STATUS_CANCELLED,
                    ).map((status) => (
                      <SearchableSelectItem key={status} value={status}>
                        {status}
                      </SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </div>
              {mrStatusMismatch && (
                <p className="text-xs text-destructive basis-full text-right">
                  Status tidak sesuai jalur approval - seharusnya &quot;
                  {expectedMrStatus}&quot;.
                </p>
              )}
            </div>
          </div>
        </div>

        <div className="col-span-12 grid grid-cols-12 gap-6 [&>*]:min-w-0">
            {/* Lebar kolom ikut lebar area form (container query), bukan layar,
                supaya tetap lega saat panel ringkasan dibuka. */}
            <div className="col-span-12 @4xl/form:col-span-8 space-y-6">
              <Content title="Informasi Utama">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 [&>*]:min-w-0">
                  <InfoItem
                    icon={CircleUser}
                    label="Pembuat"
                    value={(mr as any).users_with_profiles?.nama || "N/A"}
                  />
                  <InfoItem
                    icon={Calendar}
                    label="Tanggal Dibuat"
                    value={formatDateFriendly(mr.created_at)}
                  />
                  <div id={MR_EDIT_TARGETS.department} className="space-y-1 rounded-md">
                    <Label htmlFor="department">Departemen</Label>
                    {isEditing ? (
                      <Combobox
                        id="department"
                        data={dataDepartment}
                        onChange={(v) => handleComboboxChange("department", v)}
                        defaultValue={mr.department}
                        placeholder="Pilih departemen..."
                        disabled={actionLoading}
                      />
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere]">
                        {mr.department || "-"}
                      </p>
                    )}
                    {(() => {
                      const base = changeBaselineRef.current;
                      if (!base || !mr.department || mr.department === base.department)
                        return null;
                      const preview = rebuildKodeMrForDepartment(
                        base.kode_mr,
                        base.department,
                        mr.department,
                      );
                      return (
                        <p className="text-xs text-muted-foreground">
                          {base.department || "-"} → {mr.department}.{" "}
                          {preview
                            ? `Kode MR akan menjadi ${preview}.`
                            : "Kode MR tidak berubah (berbasis lokasi)."}
                          {mr.approvals.length > 0 &&
                            " Jalur approval tidak ikut berubah - ganti approver pending lewat Substitusi bila perlu."}
                        </p>
                      );
                    })()}
                  </div>
                  <div id={MR_EDIT_TARGETS.kategori} className="space-y-1 rounded-md">
                    <Label htmlFor="kategori">Kategori</Label>
                    {isEditing ? (
                      <Combobox
                        id="kategori"
                        data={kategoriData}
                        onChange={(v) => handleComboboxChange("kategori", v)}
                        defaultValue={mr.kategori}
                        disabled={actionLoading}
                      />
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere]">
                        {mr.kategori}
                      </p>
                    )}
                  </div>

                  {/* --- BAGIAN DUE DATE --- */}
                  <div id={MR_EDIT_TARGETS.prioritas} className="space-y-1 rounded-md">
                    <Label>Due Date (Target)</Label>
                    {isEditing ? (
                      <Popover
                        open={isDatePopoverOpen}
                        onOpenChange={setIsDatePopoverOpen}
                      >
                        <PopoverTrigger asChild>
                          <Button
                            variant="outline"
                            className={cn(
                              "w-full justify-start text-left font-normal",
                              !mr.due_date && "text-muted-foreground",
                            )}
                          >
                            <CalendarIcon className="mr-2 h-4 w-4" />
                            {mr.due_date ? (
                              format(new Date(mr.due_date), "PPP")
                            ) : (
                              <span>Pilih tanggal...</span>
                            )}
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0">
                          <CalendarComponent
                            mode="single"
                            selected={
                              mr.due_date ? new Date(mr.due_date) : undefined
                            }
                            onSelect={(date) => {
                              setMr({ ...mr, due_date: date });
                              setIsDatePopoverOpen(false);
                            }}
                            initialFocus
                          />
                        </PopoverContent>
                      </Popover>
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere]">
                        {formatDateFriendly(mr.due_date)}
                      </p>
                    )}
                  </div>

                  {/* --- BAGIAN PRIORITAS --- */}
                  <div className="space-y-1">
                    <Label>Prioritas (Otomatis)</Label>
                    <div
                      className={cn(
                        "flex items-center h-9 px-3 border rounded-md bg-muted/50 font-semibold",
                        mr.prioritas === "P0" &&
                          "text-destructive bg-destructive/10",
                      )}
                    >
                      {mr.prioritas || "Menghitung..."}
                      <span className="text-xs font-normal text-muted-foreground ml-2">
                        (Live by Date)
                      </span>
                    </div>
                  </div>

                  <div id={MR_EDIT_TARGETS.costCenter} className="space-y-1 rounded-md">
                    <Label htmlFor="cost_center_id">Cost Center</Label>
                    {isEditing ? (
                      <Combobox
                        id="cost_center_id"
                        data={costCenterList}
                        onChange={(v) =>
                          handleComboboxChange("cost_center_id", v)
                        }
                        defaultValue={mr.cost_center_id?.toString() ?? ""}
                        placeholder="Pilih Cost Center..."
                      />
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere]">
                        {costCenterList.find(
                          (c) => c.value === mr.cost_center_id?.toString(),
                        )?.label || "Belum Ditentukan"}
                      </p>
                    )}
                  </div>

                  <div id={MR_EDIT_TARGETS.tujuan} className="space-y-1 rounded-md">
                    <Label htmlFor="tujuan_site">Tujuan (Site)</Label>
                    {isEditing ? (
                      <Combobox
                        id="tujuan_site"
                        data={dataLokasi}
                        onChange={(v) => handleComboboxChange("tujuan_site", v)}
                        defaultValue={mr.tujuan_site}
                        placeholder="Pilih Tujuan Site..."
                      />
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere] gap-2">
                        <Truck className="h-4 w-4" /> {mr.tujuan_site || "N/A"}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center gap-1">
                      <Label>Level</Label>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5"
                        onClick={() => setIsLevelInfoOpen(true)}
                      >
                        <HelpCircle className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </div>
                    {isEditing ? (
                      <SearchableSelect
                        onValueChange={handleLevelChange}
                        defaultValue={mr.level || ""}
                        disabled={actionLoading}
                      >
                        <SearchableSelectTrigger>
                          <SearchableSelectValue placeholder="Pilih level..." />
                        </SearchableSelectTrigger>
                        <SearchableSelectContent>
                          {DATA_LEVEL.map((lvl) => (
                            <SearchableSelectItem key={lvl.value} value={lvl.value}>
                              {lvl.label}
                            </SearchableSelectItem>
                          ))}
                        </SearchableSelectContent>
                      </SearchableSelect>
                    ) : (
                      <p className="p-2 border rounded-md bg-muted/50 min-h-[36px] flex items-center min-w-0 [overflow-wrap:anywhere] gap-2">
                        <Layers className="h-4 w-4" /> {mr.level || "N/A"}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="cost_estimation">
                      Estimasi Biaya (Otomatis)
                    </Label>
                    <Input
                      id="cost_estimation"
                      type="text"
                      value={formattedCost}
                      disabled
                      readOnly
                      className="font-bold"
                    />
                  </div>
                  <div
                    id={MR_EDIT_TARGETS.remarks}
                    className="md:col-span-2 space-y-1 rounded-md"
                  >
                    <Label htmlFor="remarks">Remarks</Label>
                    {isEditing ? (
                      <RichMentionEditor
                        ref={remarksEditorRef}
                        initialContent={parseRichValue(mr.remarks)}
                        onChange={() =>
                          setMr((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  remarks: remarksEditorRef.current?.isEmpty()
                                    ? ""
                                    : stringifyRichContent(
                                        remarksEditorRef.current?.getJSON() ?? {
                                          type: "doc",
                                        },
                                      ),
                                }
                              : prev,
                          )
                        }
                      />
                    ) : (
                      <div className="p-2 border rounded-md bg-muted/50 min-h-[36px] [overflow-wrap:anywhere]">
                        {mr.remarks ? (
                          <RichContentView content={parseRichValue(mr.remarks)} />
                        ) : (
                          "-"
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </Content>

              <Content
                id={MR_EDIT_TARGETS.items}
                title="Order Items"
                cardAction={
                  isEditing && (
                    <Button
                      variant="outline"
                      onClick={handleOpenAddItemDialog}
                      disabled={actionLoading || isUploading}
                    >
                      <Plus className="mr-2 h-4 w-4" /> Tambah Item
                    </Button>
                  )
                }
              >
                <div className="space-y-4">
                  <div className="rounded-md border overflow-x-auto">
                    <Table className="min-w-[1000px]">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Nama</TableHead>
                          <TableHead className="w-[80px]">Qty</TableHead>
                          <TableHead className="w-[120px]">UoM</TableHead>
                          <TableHead>Estimasi Harga</TableHead>
                          <TableHead>Total Estimasi</TableHead>
                          <TableHead>Catatan</TableHead>
                          <TableHead>Link</TableHead>
                          {isEditing && (
                            <TableHead className="w-[100px]">Aksi</TableHead>
                          )}
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {mr.orders.map((item, index) => (
                          <TableRow key={index}>
                            <TableCell>
                              <span className="font-medium">{item.name}</span>
                              {(item.conversion_history || []).length > 0 && (
                                <Button
                                  type="button"
                                  variant="link"
                                  size="sm"
                                  className="h-auto p-0 text-xs mt-0.5 block"
                                  onClick={() => setHistoryViewIndex(index)}
                                >
                                  <ArrowLeftRight className="h-3 w-3 mr-1 inline" />
                                  Cek riwayat konversi (
                                  {item.conversion_history!.length}x)
                                </Button>
                              )}
                            </TableCell>
                            <TableCell>
                              {isEditing ? (
                                <Input
                                  value={item.qty}
                                  onChange={(e) =>
                                    handleItemChange(index, "qty", e.target.value)
                                  }
                                  className="w-20"
                                  type="number"
                                  disabled={actionLoading}
                                />
                              ) : (
                                item.qty
                              )}
                            </TableCell>
                            <TableCell>
                              {isEditing ? (
                                <Input
                                  value={item.uom}
                                  onChange={(e) =>
                                    handleItemChange(index, "uom", e.target.value)
                                  }
                                  className="w-24"
                                  disabled={actionLoading}
                                />
                              ) : (
                                item.uom
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              {isEditing ? (
                                <CurrencyInput
                                  value={item.estimasi_harga}
                                  onValueChange={(value) =>
                                    handleItemChange(
                                      index,
                                      "estimasi_harga",
                                      value,
                                    )
                                  }
                                  disabled={actionLoading}
                                  className="w-32"
                                />
                              ) : (
                                formatCurrency(item.estimasi_harga)
                              )}
                            </TableCell>
                            <TableCell className="text-right font-medium">
                              {formatCurrency(
                                lineTotal(item.qty, item.estimasi_harga),
                              )}
                            </TableCell>
                            <TableCell>
                              {isEditing ? (
                                <Input
                                  value={item.note}
                                  onChange={(e) =>
                                    handleItemChange(
                                      index,
                                      "note",
                                      e.target.value,
                                    )
                                  }
                                  disabled={actionLoading}
                                />
                              ) : (
                                <span className="max-w-xs truncate">
                                  {item.note || "-"}
                                </span>
                              )}
                            </TableCell>
                            <TableCell>
                              {isEditing ? (
                                <Input
                                  value={item.url}
                                  onChange={(e) =>
                                    handleItemChange(index, "url", e.target.value)
                                  }
                                  disabled={actionLoading}
                                  type="url"
                                />
                              ) : (
                                item.url && (
                                  <Button asChild variant={"outline"} size="sm">
                                    <Link
                                      href={item.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      <LinkIcon className="h-3 w-3" />
                                    </Link>
                                  </Button>
                                )
                              )}
                            </TableCell>
                            {isEditing && (
                              <TableCell>
                                <div className="flex gap-1">
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    title={
                                      returnLockedRows.has(index)
                                        ? `Sedang diretur ke vendor (${returnLockedRows.get(index)!.join(", ")}) - selesaikan returnya dulu`
                                        : "Konversi Barang"
                                    }
                                    onClick={() => handleOpenConvertDialog(index)}
                                    disabled={
                                      actionLoading || returnLockedRows.has(index)
                                    }
                                  >
                                    <ArrowLeftRight className="h-4 w-4" />
                                  </Button>
                                  <Button
                                    variant="destructive"
                                    size="icon"
                                    title={
                                      returnLockedRows.has(index)
                                        ? `Sedang diretur ke vendor (${returnLockedRows.get(index)!.join(", ")}) - tidak bisa dihapus`
                                        : index < maxReturnLockedRow
                                          ? "Tidak bisa dihapus - akan menggeser urutan baris yang sedang diretur ke vendor"
                                          : "Hapus Item"
                                    }
                                    onClick={() => removeItem(index)}
                                    disabled={
                                      actionLoading || index <= maxReturnLockedRow
                                    }
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </div>
                              </TableCell>
                            )}
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>
              </Content>

              <Content id={MR_EDIT_TARGETS.attachments} title="Lampiran">
                <div className="space-y-4">
                  <Label>Tambah Lampiran</Label>
                  <Tabs defaultValue="file">
                    <TabsList className="w-full">
                      <TabsTrigger value="file" className="flex-1">
                        <Paperclip className="h-4 w-4" />
                        Upload File
                      </TabsTrigger>
                      <TabsTrigger value="link" className="flex-1">
                        <Link2 className="h-4 w-4" />
                        Link Drive
                      </TabsTrigger>
                    </TabsList>
                    <TabsContent value="file">
                      <FileDropzone
                        camera
                        id="attachments"
                        multiple
                        disabled={actionLoading || isUploading}
                        onFiles={handleAttachmentUpload}
                      />
                    </TabsContent>
                    <TabsContent value="link">
                      <LinkAttachmentForm
                        existingAttachments={
                          Array.isArray(mr.attachments) ? mr.attachments : []
                        }
                        onAdd={(att) =>
                          setMr((prevMr) =>
                            prevMr
                              ? {
                                  ...prevMr,
                                  attachments: [
                                    ...(Array.isArray(prevMr.attachments)
                                      ? prevMr.attachments
                                      : []),
                                    att,
                                  ],
                                }
                              : null,
                          )
                        }
                        disabled={actionLoading || isUploading}
                      />
                    </TabsContent>
                  </Tabs>
                  {isUploading && (
                    <div className="flex items-center text-sm text-muted-foreground">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />{" "}
                      Mengunggah...
                    </div>
                  )}
                  {Array.isArray(mr.attachments) && mr.attachments.length > 0 && (
                    <ul className="space-y-2 mt-2">
                      {mr.attachments.map((file, index) => (
                        <li
                          key={index}
                          className="flex items-center justify-between text-sm p-2 bg-muted/50 rounded"
                        >
                          <a
                            href={resolveAttachmentUrl(file.url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 truncate hover:underline text-primary"
                          >
                            {file.is_link ? (
                              <Link2 className="h-4 w-4 flex-shrink-0" />
                            ) : (
                              <Paperclip className="h-4 w-4 flex-shrink-0" />
                            )}
                            <span className="truncate">{file.name}</span>
                          </a>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6"
                            onClick={() => removeAttachment(index)}
                            disabled={actionLoading || isUploading}
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </Content>
            </div>

            <div className="col-span-12 @4xl/form:col-span-4 space-y-6">
              <Content id={MR_EDIT_TARGETS.approvals} title="Jalur Approval">
                {Array.isArray(mr.approvals) && mr.approvals.length > 0 ? (
                  <div className="space-y-2">
                    <Label className="text-xs text-muted-foreground">
                      Admin dapat mengubah status approval:
                    </Label>
                    {mr.approvals.map((approver, index) => (
                      <div
                        key={index}
                        className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-md border bg-card"
                      >
                        <UserAvatar
                          userId={approver.userid}
                          name={approver.nama}
                          className="h-9 w-9"
                          fallbackClassName="text-xs"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold break-words">
                            {approver.nama}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {approver.type}
                          </p>
                          <AdminApprovalNote step={approver} />
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          {approver.status === "pending" && (
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              className="h-9 w-9 flex-shrink-0"
                              title="Ganti Approver"
                              onClick={() => setSubstituteApproverIndex(index)}
                            >
                              <UserCog className="h-4 w-4" />
                            </Button>
                          )}
                          <SearchableSelect
                            value={approver.status}
                            onValueChange={(newStatus) =>
                              handleApprovalStatusChange(
                                index,
                                newStatus as Approval["status"],
                              )
                            }
                          >
                            <SearchableSelectTrigger className="w-[120px] capitalize">
                              <SearchableSelectValue placeholder="Status..." />
                            </SearchableSelectTrigger>
                            <SearchableSelectContent>
                              {APPROVAL_STATUS_OPTIONS.map((opt) => (
                                <SearchableSelectItem
                                  key={opt}
                                  value={opt}
                                  className="capitalize"
                                >
                                  {opt}
                                </SearchableSelectItem>
                              ))}
                            </SearchableSelectContent>
                          </SearchableSelect>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground text-center">
                    Jalur approval belum ditentukan.
                  </p>
                )}
              </Content>
              <div className="col-span-12">
                <DiscussionSection
                  mrId={String(mr.id)}
                  initialDiscussions={mr.discussions as Discussion[]}
                />
              </div>
            </div>
        </div>
      </FormSummaryLayout>

      <Dialog
        open={substituteApproverIndex !== null}
        onOpenChange={(open) => !open && setSubstituteApproverIndex(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ganti Approver</DialogTitle>
            <DialogDescription>
              {substituteApproverIndex !== null &&
                mr.approvals[substituteApproverIndex] && (
                  <>
                    Cari &amp; pilih approver pengganti untuk menggantikan{" "}
                    <span className="font-semibold">
                      {mr.approvals[substituteApproverIndex].nama}
                    </span>{" "}
                    ({mr.approvals[substituteApproverIndex].type}). Substitusi
                    hanya bisa dilakukan selama status approval masih{" "}
                    <b>pending</b>.
                  </>
                )}
            </DialogDescription>
          </DialogHeader>
          <ApproverSearchAdd
            onAdd={(user) => {
              if (substituteApproverIndex !== null) {
                handleSubstituteApprover(substituteApproverIndex, user);
              }
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={openItemDialog} onOpenChange={setOpenItemDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingItemIndex !== null
                ? "Edit Order Item"
                : "Tambah Order Item"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label className="text-right">Cari Barang (Wajib)</Label>
              <BarangSearchCombobox onSelect={handleSelectBarang} />
              {orderItem.name && (
                <div className="text-xs text-muted-foreground mt-1 p-2 bg-muted rounded border [overflow-wrap:anywhere]">
                  Terpilih: <strong>{orderItem.name}</strong> (
                  {orderItem.part_number})
                </div>
              )}
              {isDuplicateItem && (
                <p className="text-xs text-destructive mt-1">
                  Barang ini sudah ada di daftar item. Untuk mengubah
                  quantity, edit item yang sudah ada, jangan ditambah lagi.
                </p>
              )}
            </div>
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="itemQtyDlg" className="text-right">
                Quantity
              </Label>
              <Input
                id="itemQtyDlg"
                className="col-span-3"
                type="number"
                value={orderItem.qty}
                onChange={(e) =>
                  setOrderItem({ ...orderItem, qty: e.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="itemUomDlg" className="text-right">
                UoM
              </Label>
              <Input
                id="itemUomDlg"
                className="col-span-3 bg-muted"
                value={orderItem.uom}
                readOnly
                disabled
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="estimasi_harga" className="text-right">
                Est. Harga
              </Label>
              <CurrencyInput
                id="estimasi_harga"
                className="col-span-3"
                value={orderItem.estimasi_harga}
                onValueChange={(value) =>
                  setOrderItem({ ...orderItem, estimasi_harga: value })
                }
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSaveOrUpdateItem}>
              {editingItemIndex !== null ? "Simpan Perubahan" : "Tambah"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Konversi Barang */}
      <Dialog
        open={isConvertBarangDialogOpen}
        onOpenChange={(open) => !open && handleCloseConvertDialog()}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Konversi Barang</DialogTitle>
            <DialogDescription>
              Ganti data barang item ini berdasarkan database barang.
            </DialogDescription>
          </DialogHeader>
          {convertItemIndex !== null && mr && (
            <div className="space-y-4 py-2">
              <div className="p-2 rounded border bg-muted text-sm [overflow-wrap:anywhere]">
                Item saat ini:{" "}
                <strong>{mr.orders[convertItemIndex].name}</strong>{" "}
                {mr.orders[convertItemIndex].part_number &&
                  `(${mr.orders[convertItemIndex].part_number})`}
              </div>

              <div className="space-y-2">
                <Label>Cari Barang Pengganti</Label>
                <BarangSearchCombobox onSelect={handleSelectConvertBarang} />
                {convertNewBarang && (
                  <div className="text-xs text-muted-foreground p-2 bg-muted rounded border [overflow-wrap:anywhere]">
                    Terpilih: <strong>{convertNewBarang.part_name}</strong> (
                    {convertNewBarang.part_number})
                  </div>
                )}
              </div>

              {convertNewBarang && convertLoadingPos && (
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> Mengecek PO
                  yang terhubung...
                </p>
              )}

              {convertNewBarang &&
                !convertLoadingPos &&
                convertLinkedPos.length === 0 && (
                  <p className="text-sm text-muted-foreground">
                    Item ini belum punya PO yang terhubung - MR akan langsung
                    diperbarui begitu dikonfirmasi.
                  </p>
                )}

              {convertNewBarang &&
                !convertLoadingPos &&
                convertLinkedPos.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-sm">
                      Item ini sudah terhubung ke {convertLinkedPos.length} PO.
                      Centang PO yang ikut dikonversi ke barang baru - PO yang
                      TIDAK dicentang tetap pakai data barang lama (dicatat
                      sebagai riwayat, qty-nya tetap dihitung sebagai bagian
                      dari item ini).
                    </p>
                    <div className="border rounded-md divide-y">
                      {convertLinkedPos.map((po) => {
                        const isSafeToKeep = po.status === "Full Received";
                        const isSelected = convertSelectedPoIds.has(po.id);
                        const isReturnLocked = convertReturnLockedPoIds.has(
                          po.id,
                        );
                        return (
                          <div key={po.id} className="p-2 space-y-1">
                            <label className="flex items-center gap-2 text-sm cursor-pointer">
                              <Checkbox
                                checked={isSelected}
                                disabled={isReturnLocked}
                                onCheckedChange={() => toggleConvertPo(po.id)}
                              />
                              <span className="font-medium">
                                {po.kode_po}
                              </span>
                              <Badge variant="outline" className="text-xs">
                                {po.status}
                              </Badge>
                            </label>
                            {isReturnLocked && (
                              <div className="text-xs flex items-start gap-1 pl-6 text-rose-600">
                                <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
                                <span>
                                  PO ini punya riwayat retur barang - item-nya
                                  terkunci dan tetap pakai identitas lama.
                                  Barang pengganti dari retur diproses lewat
                                  kartu Retur di detail PO.
                                </span>
                              </div>
                            )}
                            {!isSelected && !isReturnLocked && (
                              <div
                                className={cn(
                                  "text-xs flex items-start gap-1 pl-6",
                                  isSafeToKeep
                                    ? "text-muted-foreground"
                                    : "text-amber-600",
                                )}
                              >
                                <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
                                {isSafeToKeep ? (
                                  <span>
                                    Aman dibiarkan tidak dicentang - PO ini
                                    sudah Full Received, tidak ada proses
                                    lanjutan lagi.
                                  </span>
                                ) : (
                                  <span>
                                    PO ini masih berstatus &quot;{po.status}
                                    &quot; (belum Full Received) - kalau item
                                    ini dibiarkan pakai identitas lama, proses
                                    lanjutan di PO ini (mis. update penerimaan
                                    barang) mungkin tidak otomatis tersinkron
                                    ke MR. Supaya aman: centang PO ini juga
                                    untuk ikut dikonversi, atau tunggu sampai
                                    PO ini berstatus &quot;Full Received&quot;
                                    dulu baru biarkan tidak dicentang.
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={handleCloseConvertDialog}
              disabled={convertSubmitting}
            >
              Batal
            </Button>
            <Button
              onClick={handleConfirmConvert}
              disabled={!convertNewBarang || convertLoadingPos || convertSubmitting}
            >
              {convertSubmitting && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Konversi Sekarang
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Alert konfirmasi kalau harga barang baru beda dari harga di PO */}
      <AlertDialog open={isPriceConfirmOpen} onOpenChange={setIsPriceConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Harga Barang Berbeda</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  Harga barang baru (
                  {formatCurrency(convertNewBarang?.last_purchase_price || 0)}
                  ) berbeda dari harga saat ini di PO berikut:
                </p>
                <ul className="text-sm list-disc pl-5">
                  {pendingPriceMismatches.map(({ po, item }) => (
                    <li key={po.id}>
                      {po.kode_po}: {formatCurrency(item.price)} →{" "}
                      {formatCurrency(
                        convertNewBarang?.last_purchase_price || 0,
                      )}
                    </li>
                  ))}
                </ul>
                <p>Update harga di PO tersebut juga?</p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={convertSubmitting}
              onClick={() => executeConversion(false)}
            >
              Tidak, Harga Tetap
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={convertSubmitting}
              onClick={() => executeConversion(true)}
            >
              Ya, Update Harga Juga
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog Riwayat Konversi */}
      <Dialog
        open={historyViewIndex !== null}
        onOpenChange={(open) => !open && setHistoryViewIndex(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Riwayat Konversi Barang</DialogTitle>
          </DialogHeader>
          {historyViewIndex !== null && mr && (
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {(mr.orders[historyViewIndex].conversion_history || [])
                .slice()
                .reverse()
                .map((h, i) => (
                  <div
                    key={i}
                    className="border rounded-md p-3 text-sm space-y-1"
                  >
                    <div>
                      <strong>{h.from_name}</strong> ({h.from_part_number || "-"}
                      ) → <strong>{h.to_name}</strong> ({h.to_part_number})
                    </div>
                    <div className="text-xs text-muted-foreground">
                      oleh {h.converted_by_name} -{" "}
                      {formatDateWithTime(h.converted_at)}
                    </div>
                    {h.converted_po_kode.length > 0 && (
                      <div className="text-xs">
                        PO ikut dikonversi: {h.converted_po_kode.join(", ")}
                      </div>
                    )}
                    {h.kept_old_po_kode.length > 0 && (
                      <div className="text-xs text-amber-600">
                        PO tetap identitas lama:{" "}
                        {h.kept_old_po_kode.join(", ")}
                      </div>
                    )}
                  </div>
                ))}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setHistoryViewIndex(null)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Konversi Company */}
      <Dialog
        open={isConvertDialogOpen}
        onOpenChange={(open) => {
          setIsConvertDialogOpen(open);
          if (!open) setTargetCompany("");
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Konversi Company MR</DialogTitle>
            <DialogDescription>
              Pindahkan MR ini ke company lain. Kode MR akan diregenerasi otomatis dengan nomor urut terbaru company tujuan.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="grid grid-cols-3 gap-x-2 items-center [&>*]:min-w-0">
              <dt className="text-sm text-muted-foreground">Company Saat Ini</dt>
              <dd className="text-sm font-semibold col-span-2">{mr?.company_code}</dd>
            </div>
            <div className="grid grid-cols-3 gap-x-2 items-center [&>*]:min-w-0">
              <dt className="text-sm text-muted-foreground">Kode MR Saat Ini</dt>
              <dd className="text-xs font-semibold col-span-2 font-mono">{mr?.kode_mr}</dd>
            </div>
            <div className="space-y-2">
              <Label>Konversi ke Company</Label>
              <SearchableSelect value={targetCompany} onValueChange={setTargetCompany}>
                <SearchableSelectTrigger>
                  <SearchableSelectValue placeholder="Pilih company tujuan..." />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  {["GMI", "GIS", "LOURDES"]
                    .filter((c) => c !== mr?.company_code)
                    .map((c) => (
                      <SearchableSelectItem key={c} value={c}>{c}</SearchableSelectItem>
                    ))}
                </SearchableSelectContent>
              </SearchableSelect>
            </div>
            <div className="rounded-md bg-muted p-3 text-sm text-muted-foreground space-y-1">
              <p className="font-medium text-foreground">Yang akan berubah:</p>
              <ul className="list-disc pl-4 space-y-1">
                <li>Company code MR → <strong>{targetCompany || "..."}</strong></li>
                <li>Kode MR diregenerasi dengan nomor urut terbaru</li>
                <li>Catatan otomatis ditambahkan ke diskusi MR</li>
                <li>Company code semua PO terkait ikut diperbarui</li>
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => { setIsConvertDialogOpen(false); setTargetCompany(""); }}
              disabled={isConverting}
            >
              Batal
            </Button>
            <Button
              onClick={handleConvertCompany}
              disabled={!targetCompany || isConverting}
            >
              {isConverting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <ArrowLeftRight className="mr-2 h-4 w-4" />
              )}
              Konversi
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Info Level */}
      <Dialog open={isLevelInfoOpen} onOpenChange={setIsLevelInfoOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Keterangan Level Material Request</DialogTitle>
            <DialogDescription>
              Level ini melacak status fisik barang setelah MR disetujui.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4 max-h-[60vh] overflow-y-auto">
            <h4 className="font-semibold">
              Level OPEN (Barang Belum Diterima Site)
            </h4>
            <ul className="list-disc pl-5 space-y-2 text-sm">
              {DATA_LEVEL.filter((l) => l.value.startsWith("OPEN")).map((l) => (
                <li key={l.value}>
                  <strong>{l.value}:</strong> {l.label}
                </li>
              ))}
            </ul>
            <h4 className="font-semibold">
              Level CLOSE (Barang Sudah Diterima Site)
            </h4>
            <ul className="list-disc pl-5 space-y-2 text-sm">
              {DATA_LEVEL.filter((l) => l.value.startsWith("CLOSE")).map(
                (l) => (
                  <li key={l.value}>
                    <strong>{l.value}:</strong> {l.label}
                  </li>
                ),
              )}
            </ul>
          </div>
          <DialogFooter>
            <Button onClick={() => setIsLevelInfoOpen(false)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const DetailMRSkeleton = () => (
  <>
    <div className="col-span-12">
      <Skeleton className="h-12 w-1/2" />
    </div>
    <Content className="col-span-12 lg:col-span-8">
      <Skeleton className="h-96 w-full" />
    </Content>
    <Content className="col-span-12 lg:col-span-4">
      <Skeleton className="h-64 w-full" />
    </Content>
  </>
);

export default function AdminEditMRPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  return (
    <Suspense fallback={<DetailMRSkeleton />}>
      <AdminEditMRPageContent params={resolvedParams} />
    </Suspense>
  );
}
