// src/app/(With Sidebar)/material-request/[id]/page.tsx

"use client";

import { Fragment, use, useEffect, useMemo, useRef, useState, Suspense } from "react";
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
import { UserAvatar } from "@/components/user-avatar";
import { Badge } from "@/components/ui/badge";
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
  Building,
  Tag,
  Calendar,
  DollarSign,
  Info,
  Link as LinkIcon,
  AlertTriangle,
  Check,
  X,
  Loader2,
  Edit,
  Pencil,
  Save,
  Plus,
  Trash2,
  Paperclip,
  Link2,
  Truck,
  Building2,
  ExternalLink,
  Zap,
  Layers,
  HelpCircle,
  Calendar as CalendarIcon,
  FileText,
  MapPin,
  MessageSquare,
  ArrowRight,
  CheckCircle2,
  Clock,
  XCircle,
  AlertCircle, // <--- Added Icon
  PackageCheck,
} from "lucide-react";
import Link from "next/link";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";
import { CopyTextButton } from "@/components/ui/copy-text-button";
import { User as AuthUser } from "@supabase/supabase-js";
import {
  MaterialRequest,
  Approval,
  Discussion,
  Order,
  Profile,
  Attachment,
  MrItemStatus,
  GaStock,
  Barang,
} from "@/type";
import { BarangSearchCombobox } from "../../purchase-order/BarangSearchCombobox";
import { isGADepartment } from "@/lib/constants/departments";
import {
  formatCurrency,
  formatDateFriendly,
  cn,
  formatDateWithTime,
  formatAge,
} from "@/lib/utils";
import { lineTotal, sumMoney } from "@/lib/money";
import { DiscussionSection } from "./discussion-component";

/** Total estimasi MR = Σ qty × estimasi harga (eksak). */
const mrOrdersTotal = (
  orders: { qty: unknown; estimasi_harga: unknown }[],
): number =>
  sumMoney(orders.map((item) => lineTotal(item.qty, item.estimasi_harga)));
import { FileDropzone } from "@/components/file-dropzone";
import {
  ReceiptItemState,
  getReceiptItemStates,
  getRequesterReceivedQty,
  wasConfirmedBeforeGa,
} from "@/lib/requesterReceipt";
import { TrackingPo, buildMrTracking } from "@/lib/mrTracking";
import { TrackingLog } from "@/lib/tracking";
import { notifyGAOnRequesterReceipt } from "@/lib/notifications/client";
import {
  RequesterReceiptDialog,
  RequesterReceiptSubmission,
} from "./RequesterReceiptDialog";
import { MrTrackingCard } from "./MrTrackingCard";
import {
  APPROVAL_TURN_RING,
  ApprovalDecision,
  ApprovalDecisionButtons,
  ApprovalStepHeader,
  ApprovalTurnBadge,
  ApprovalTurnPrompt,
  ApprovalTurnSpacer,
} from "@/components/approval-turn";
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
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  MR_LEVELS,
  MR_ITEM_STATUS_COLORS,
  MR_ITEM_STATUS_COLOR_DEFAULT,
  MR_ITEM_STATUS_LABELS,
  PO_STATUS_PARTIAL_RECEIVE,
  PO_STATUS_PENDING_RECEIVE,
  PO_REF_STATUS_COLORS,
  PO_REF_STATUS_COLOR_DEFAULT,
  DOC_STATUS_CANCELLED,
  INACTIVE_DOC_STATUSES,
  getDeliveryTypeLabel,
} from "@/type/enum";
import { AdminDocumentActionsMenu } from "@/components/admin-document-actions/AdminDocumentActionsMenu";
import { CancelledDocumentNotice } from "@/components/admin-document-actions/CancelledDocumentNotice";
import { ItemLevelBadge } from "@/components/item-level-badge";
import { AssetGoodsBadge } from "@/components/asset-goods-badge";
import { CompanyLogoBadge } from "@/components/company-logo-badge";
import {
  MrReturnPanel,
  MrRowReturnNote,
  ReportMismatchButton,
  reportCandidatesForRow,
  useMrReturnData,
} from "@/components/po-return/MrReturnPanel";
import { processMrApproval } from "@/services/approvalService";
import {
  fetchMaterialRequestById,
  updateMrItemStatus,
  recalculateMrStatus,
  confirmRequesterReceipt,
  fetchTrackingPosForMr,
  removeBastForMrItem,
  addManualPoLink,
  removeManualPoLink,
  setItemPaymentIssue,
  getDueDateFromPriority,
  addStockFulfillment,
} from "@/services/mrService";
import {
  fetchGaStockForBarang,
  decrementGaStock,
} from "@/services/gaStockService";
import {
  fetchPoQtyBreakdownForMr,
  fetchPosForMr,
  fetchBarangAssetFlags,
  PoQtyBreakdownEntry,
} from "@/services/purchaseOrderService";
import {
  notifyOnMRApproval,
  notifyGAOnMRSubmit,
} from "@/lib/notifications/client";
import { fetchActivityLogs, logActivity } from "@/services/logService";
import { ActivityLogDialog } from "@/components/activity-log-dialog";
import { NoteWithLinks } from "@/components/note-with-links";
import { FollowupApprovalButton } from "@/components/followup-approval-button";
import {
  FormSummaryLayout,
  useUnsavedChanges,
} from "@/components/form-summary-panel";
import { buildMrEditChecks, MR_EDIT_TARGETS } from "@/lib/mrEditSummaryChecks";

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

const PRIORITY_OPTIONS: {
  value: "P0" | "P1" | "P2" | "P3" | "P4";
  label: string;
  days: string;
}[] = [
  { value: "P0", label: "Emergency", days: "Maks. 2 hari" },
  { value: "P1", label: "High", days: "Maks. 10 hari" },
  { value: "P2", label: "Medium", days: "Maks. 15 hari" },
  { value: "P3", label: "Low", days: "Maks. 25 hari" },
  { value: "P4", label: "Umum", days: "30 hari" },
];

const getPriorityPickerColor = (p: string) => {
  switch (p) {
    case "P0":
      return "bg-red-600 hover:bg-red-700";
    case "P1":
      return "bg-orange-500 hover:bg-orange-600";
    case "P2":
      return "bg-yellow-500 hover:bg-yellow-600";
    case "P3":
      return "bg-green-600 hover:bg-green-700";
    default:
      return "bg-gray-500";
  }
};

function DetailMRPageContent({ params }: { params: { id: string } }) {
  const remarksEditorRef = useRef<RichMentionEditorHandle>(null);
  const mrId = parseInt(params.id);
  const router = useRouter();
  const supabase = createClient();

  const [mr, setMr] = useState<MaterialRequest | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [userProfile, setUserProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [formattedCost, setFormattedCost] = useState("Rp 0");

  // Snapshot diambil tiap kali masuk mode edit (lihat panel ringkasan).
  const { dirty } = useUnsavedChanges(mr, isEditing && !!mr);

  const [costCenterName, setCostCenterName] = useState<string | null>(null);
  const [costCenterBudget, setCostCenterBudget] = useState<number | null>(null);

  const [isLevelInfoOpen, setIsLevelInfoOpen] = useState(false);

  // --- STATE: KELOLA STATUS & PO PER ITEM ---
  const [poBreakdown, setPoBreakdown] = useState<
    Record<string, PoQtyBreakdownEntry[]>
  >({});
  // Peta barang_id -> is_asset, dipakai utk badge Aset/Barang di tabel item.
  const [barangAssetMap, setBarangAssetMap] = useState<
    Record<number, boolean>
  >({});
  const [isItemStatusOpen, setIsItemStatusOpen] = useState(false);
  const [selectedItemForStatus, setSelectedItemForStatus] =
    useState<Order | null>(null);
  // Fallback identifier kalau item ini anomali (gak punya part_number, mis.
  // data lama/rusak) - dipakai updateMrItemStatus supaya tombol edit tetap
  // bisa dipakai GA/Purchasing/Admin buat benerin, bukan malah ke-lock permanen.
  const [selectedItemIndexForStatus, setSelectedItemIndexForStatus] =
    useState<number | null>(null);
  const [deliveryDetailItem, setDeliveryDetailItem] = useState<Order | null>(
    null,
  );
  const [bastDetailItem, setBastDetailItem] = useState<Order | null>(null);
  const [itemStatusForm, setItemStatusForm] = useState({
    status: "Pending" as string,
    note: "",
  });
  const [savingItemStatus, setSavingItemStatus] = useState(false);

  // --- STATE: KIRIM PAKAI STOK GA (penuhi item tanpa PO) ---
  const [isUseStockOpen, setIsUseStockOpen] = useState(false);
  const [selectedItemForStock, setSelectedItemForStock] =
    useState<Order | null>(null);
  const [selectedItemIndexForStock, setSelectedItemIndexForStock] = useState<
    number | null
  >(null);
  const [stockForItem, setStockForItem] = useState<GaStock | null>(null);
  const [loadingStockForItem, setLoadingStockForItem] = useState(false);
  const [useStockQty, setUseStockQty] = useState("");
  const [savingStockUsage, setSavingStockUsage] = useState(false);

  // --- STATE: LINK MANUAL KE PO (barang disubstitusi pas beli) ---
  const [posForMr, setPosForMr] = useState<
    { id: number; kode_po: string; status: string; is_asset: boolean }[]
  >([]);
  const [manualLinkPoCode, setManualLinkPoCode] = useState("");
  const [manualLinkQty, setManualLinkQty] = useState("");
  const [savingManualLink, setSavingManualLink] = useState(false);

  // --- STATE: KONFIRMASI TERIMA BARANG (REQUESTER) ---
  const [receiptPos, setReceiptPos] = useState<TrackingPo[]>([]);
  const [trackingLogs, setTrackingLogs] = useState<TrackingLog[]>([]);
  const approvalActionsRef = useRef<HTMLDivElement>(null);
  const [isReceiptDialogOpen, setIsReceiptDialogOpen] = useState(false);
  const [receiptPreselected, setReceiptPreselected] = useState<number[]>([]);
  const [submittingReceipt, setSubmittingReceipt] = useState(false);

  // --- RETUR BARANG PO (salah barang / rusak) ---
  const [returnRefreshKey, setReturnRefreshKey] = useState(0);
  const returnData = useMrReturnData(isNaN(mrId) ? null : mrId, returnRefreshKey);
  const [reportRow, setReportRow] = useState<number | null>(null);

  // --- FETCH DATA ---
  const fetchMrData = async () => {
    if (isNaN(mrId)) {
      setError("ID Material Request tidak valid.");
      return null;
    }

    try {
      const data = await fetchMaterialRequestById(mrId);

      if (!data) throw new Error("Data tidak ditemukan");

      const initialData = {
        ...data,
        attachments: Array.isArray(data.attachments) ? data.attachments : [],
        discussions: Array.isArray(data.discussions) ? data.discussions : [],
        approvals: Array.isArray(data.approvals) ? data.approvals : [],
        orders: Array.isArray(data.orders) ? data.orders : [],
        due_date: data.due_date ? new Date(data.due_date) : undefined,
      };

      setMr(initialData as any);

      const ccData = data.cost_centers as any;
      setCostCenterName(ccData?.name || null);
      setCostCenterBudget(ccData?.current_budget ?? null);

      return initialData;
    } catch (err: any) {
      setError("Gagal memuat data MR.");
      toast.error("Gagal memuat data", { description: err.message });
      return null;
    }
  };

  // Aksi Admin bisa mengubah MR sekaligus PO-PO-nya (mis. Batalkan MR) - muat
  // ulang semuanya, bukan cuma data MR.
  const handleAdminActionDone = async () => {
    await fetchMrData();
    fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown);
    fetchPosForMr(mrId).then(setPosForMr);
    fetchTrackingPosForMr(mrId).then(setReceiptPos).catch(console.error);
    fetchActivityLogs("material_request", String(mrId)).then(setTrackingLogs);
    setReturnRefreshKey((k) => k + 1);
  };

  useEffect(() => {
    const initializePage = async () => {
      setLoading(true);
      setError(null);
      const {
        data: { user },
      } = await supabase.auth.getUser();
      setCurrentUser(user);

      if (user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", user.id)
          .single();
        setUserProfile(profile as Profile | null);
      }
      await fetchMrData();
      setLoading(false);
    };
    initializePage();
  }, [mrId]);

  // --- EFFECT: Calculate Total Cost ---
  useEffect(() => {
    if (mr) {
      const total = mrOrdersTotal(mr.orders);
      setFormattedCost(formatCurrency(total));
    }
  }, [mr?.orders]);

  // --- EFFECT: Ambil breakdown qty PO per item (utk validasi qty terpenuhi) ---
  useEffect(() => {
    if (!mr?.id || isNaN(mrId)) return;
    fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown);
    fetchPosForMr(mrId).then(setPosForMr);
    fetchTrackingPosForMr(mrId).then(setReceiptPos).catch(console.error);
  }, [mr?.id]);

  // --- EFFECT: Riwayat validasi/hold utk Lacak MR ---
  useEffect(() => {
    if (!mr?.id || isNaN(mrId)) return;
    fetchActivityLogs("material_request", String(mrId)).then(setTrackingLogs);
  }, [mr?.id, mr?.status]);

  // --- EFFECT: Peta is_asset per barang_id (utk badge Aset/Barang) ---
  useEffect(() => {
    const barangIds = (mr?.orders || [])
      .map((o) => o.barang_id)
      .filter((id): id is number => !!id);
    if (barangIds.length === 0) return;
    fetchBarangAssetFlags(barangIds).then(setBarangAssetMap);
  }, [mr?.orders]);

  const myApprovalIndex =
    mr && currentUser && mr.approvals
      ? mr.approvals.findIndex(
          (a) => a.userid === currentUser.id && a.status === "pending",
        )
      : -1;

  const isMyTurnForApproval =
    myApprovalIndex !== -1 && mr
      ? mr.approvals
          .slice(0, myApprovalIndex)
          .every((a) => a.status === "approved")
      : false;

  const isApprovalOpen =
    !!mr &&
    ["Pending Approval", "Pending Validation", "On Process"].includes(mr.status);
  const isApprovalTurn = isApprovalOpen && isMyTurnForApproval && !isEditing;

  // Admin pakai form MR Management (kontrol status, approval, konversi barang),
  // bukan mode edit di halaman ini.
  const isAdmin = userProfile?.role === "admin";
  const canEdit =
    userProfile?.role === "approver" ||
    (userProfile?.role === "requester" && mr?.status === "Pending Validation");

  const isPurchasing =
    userProfile?.department === "Purchasing" ||
    userProfile?.department === "Procurement" ||
    userProfile?.role === "admin";

  // Gate fitur "Kirim pakai Stok GA" - pola sama persis dgn privilege GA di
  // tempat lain (mis. halaman /stok-ga sendiri).
  const isGA =
    isGADepartment(userProfile?.department) || userProfile?.role === "admin";

  // Toggle-nya nempel di dialog "Kelola Status & PO Barang", yang tombol
  // pembukanya sendiri sudah dibatasi ke isPurchasing (lihat pencil icon di
  // bawah) - jadi ikutin gate yang sama biar ga jadi kondisi yang ga
  // ke-reach (approver non-purchasing ga pernah bisa buka dialognya sama
  // sekali).
  const canTogglePaymentIssue = isPurchasing;

  // --- ACTIONS ---

  const handleSaveChanges = async () => {
    if (!mr) return;
    setActionLoading(true);
    const toastId = toast.loading("Menyimpan perubahan...");

    const totalCost = mrOrdersTotal(mr.orders);

    const { users_with_profiles, cost_centers, ...restOfData } = mr as any;

    const updateData = {
      ...restOfData,
      cost_estimation: String(totalCost),
      prioritas: mr.prioritas,
      due_date: mr.due_date,
    };

    const { error: updateError } = await supabase
      .from("material_requests")
      .update(updateData)
      .eq("id", mr.id);

    setActionLoading(false);
    if (updateError) {
      toast.error("Gagal menyimpan perubahan", {
        id: toastId,
        description: updateError.message,
      });
      return false;
    } else {
      if (currentUser) {
        await logActivity(
          currentUser.id,
          "UPDATE_MR",
          "material_request",
          String(mr.id),
          `${userProfile?.role === "requester" ? "Requester" : "User"} ${userProfile?.nama || "Unknown"} memperbarui data MR ${mr.kode_mr}`,
          { total_items: mr.orders.length, cost_estimation: totalCost },
        );
      }

      toast.success("Perubahan berhasil disimpan!", { id: toastId });
      setIsEditing(false);
      await fetchMrData();
      return true;
    }
  };

  // Requester memperbaiki MR yang di-Hold lalu mengajukannya ulang ke validasi GA.
  const handleResubmit = async () => {
    if (!mr || !currentUser) return;
    if (
      !confirm(
        "Ajukan ulang MR ini untuk divalidasi GA? Pastikan perbaikan sudah sesuai arahan yang diberikan.",
      )
    )
      return;
    setActionLoading(true);
    const toastId = toast.loading("Mengajukan ulang MR...");

    const totalCost = mrOrdersTotal(mr.orders);

    const { users_with_profiles, cost_centers, ...restOfData } = mr as any;

    const newDiscussion: Discussion = {
      user_id: currentUser.id,
      user_name: userProfile?.nama || "Requester",
      message:
        "MR diperbaiki dan diajukan ulang oleh requester untuk validasi.",
      timestamp: new Date().toISOString(),
    };
    const updatedDiscussions = Array.isArray(mr.discussions)
      ? [...(mr.discussions as Discussion[]), newDiscussion]
      : [newDiscussion];

    const updateData = {
      ...restOfData,
      cost_estimation: String(totalCost),
      prioritas: mr.prioritas,
      due_date: mr.due_date,
      status: "Pending Validation",
      discussions: updatedDiscussions,
    };

    const { error: updateError } = await supabase
      .from("material_requests")
      .update(updateData)
      .eq("id", mr.id);

    setActionLoading(false);
    if (updateError) {
      toast.error("Gagal mengajukan ulang MR", {
        id: toastId,
        description: updateError.message,
      });
      return;
    }

    await logActivity(
      currentUser.id,
      "RESUBMIT_MR",
      "material_request",
      String(mr.id),
      `Requester ${userProfile?.nama || "Unknown"} memperbaiki & mengajukan ulang MR ${mr.kode_mr} untuk validasi.`,
    );

    notifyGAOnMRSubmit({
      actorId: currentUser.id,
      companyCode: mr.company_code,
      kodeMR: mr.kode_mr,
      mrId: mr.id,
    });

    toast.success("MR berhasil diajukan ulang!", { id: toastId });
    setIsEditing(false);
    await fetchMrData();
  };

  const handleApprovalAction = async (
    decision: "approved" | "rejected",
    rejectionNote?: string,
  ) => {
    if (!mr || !currentUser) return;

    if (isEditing && decision === "approved") {
      const saveSuccess = await handleSaveChanges();
      if (!saveSuccess) {
        toast.error("Persetujuan dibatalkan karena gagal menyimpan perubahan.");
        return;
      }
    }

    setActionLoading(true);
    try {
      await processMrApproval(
        mr.id as any,
        currentUser.id,
        decision,
        mr.approvals,
        rejectionNote,
      );

      // Notify next approver (if any) or creator
      const currentApprovals = mr.approvals || [];
      const myIndex = currentApprovals.findIndex(
        (a) => a.userid === currentUser.id && a.status === "pending",
      );
      const nextApprover =
        decision === "approved"
          ? currentApprovals.find(
              (a, i) => i > myIndex && a.status === "pending",
            )
          : undefined;
      await logActivity(
        currentUser.id,
        decision === "approved" ? "APPROVE_MR" : "REJECT_MR_APPROVER",
        "material_request",
        String(mr.id),
        `Approver ${userProfile?.nama || "Unknown"} ${decision === "approved" ? "menyetujui" : "menolak"} MR ${mr.kode_mr}${rejectionNote ? ` dengan catatan: ${rejectionNote}` : ""}`,
        { decision, approval_index: myIndex, rejection_note: rejectionNote || null },
      );

      notifyOnMRApproval({
        actorId: currentUser.id,
        creatorId: mr.userid,
        nextApproverId: nextApprover?.userid,
        decision,
        kodeMR: mr.kode_mr,
        mrId: mr.id,
        rejectionNote,
      });

      toast.success(
        `MR berhasil di-${decision === "approved" ? "setujui" : "tolak"}`,
      );
      await fetchMrData();
      setIsEditing(false);
    } catch (err: any) {
      toast.error("Aksi gagal", { description: err.message });
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm("Apakah Anda yakin ingin menghapus MR ini?")) return;
    try {
      const { error } = await supabase
        .from("material_requests")
        .delete()
        .eq("id", mrId);

      if (error) throw error;

      if (currentUser) {
        await logActivity(
          currentUser.id,
          "DELETE_MR",
          "material_request",
          String(mrId),
          `${userProfile?.role === "requester" ? "Requester" : "User"} ${userProfile?.nama || "Unknown"} menghapus MR ${mr?.kode_mr || mrId}`,
          { kode_mr: mr?.kode_mr, status: mr?.status },
        );
      }

      toast.success("MR berhasil dihapus");
      router.push("/material-request");
    } catch (error: any) {
      toast.error("Gagal menghapus MR", { description: error.message });
    }
  };

  // --- KELOLA STATUS & PO PER ITEM ---
  const handleOpenItemStatusDialog = (item: Order, index: number) => {
    setSelectedItemForStatus(item);
    setSelectedItemIndexForStatus(index);
    setItemStatusForm({
      status: item.status || "Pending",
      note: item.status_note || "",
    });
    setManualLinkPoCode("");
    setManualLinkQty("");
    setIsItemStatusOpen(true);
  };

  const handleSaveItemStatus = async () => {
    if (!mr?.id || !selectedItemForStatus || selectedItemIndexForStatus === null)
      return;

    const cumulativeQty = selectedItemForStatus.part_number
      ? (poBreakdown[selectedItemForStatus.part_number] || []).reduce(
          (sum, entry) => sum + (entry.qty || 0),
          0,
        )
      : 0;
    const requestedQty = Number(selectedItemForStatus.qty) || 0;
    // "PO Created" (dulu status terpisah utk "qty penuh ke-cover PO") sudah
    // dilebur ke "Processing" - jadi warning qty-belum-penuh ini sekarang
    // ikut dicek juga kalau admin manual set "Processing".
    const isFulfillingStatus = ["Processing", "Completed"].includes(
      itemStatusForm.status,
    );

    setSavingItemStatus(true);
    try {
      await updateMrItemStatus(
        mrId,
        selectedItemForStatus.part_number,
        { status: itemStatusForm.status, note: itemStatusForm.note },
        currentUser?.id || "",
        selectedItemIndexForStatus,
      );
      await recalculateMrStatus(mrId);

      if (currentUser) {
        await logActivity(
          currentUser.id,
          "UPDATE_ITEM_STATUS",
          "material_request",
          String(mrId),
          `${userProfile?.nama || "Unknown"} mengubah status barang "${selectedItemForStatus.name}" (${selectedItemForStatus.part_number}) pada MR ${mr.kode_mr} dari "${selectedItemForStatus.status || "Pending"}" menjadi "${itemStatusForm.status}"`,
          {
            part_number: selectedItemForStatus.part_number,
            old_status: selectedItemForStatus.status,
            new_status: itemStatusForm.status,
            note: itemStatusForm.note,
          },
        );
      }

      if (isFulfillingStatus && cumulativeQty < requestedQty) {
        toast.warning("Status disimpan, tapi qty PO belum penuh", {
          description: `Baru ${cumulativeQty} dari ${requestedQty} ${selectedItemForStatus.uom} yang sudah tercakup dalam PO.`,
        });
      } else {
        toast.success("Status barang berhasil diperbarui");
      }

      setIsItemStatusOpen(false);
      await fetchMrData();
      fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown);
    } catch (err: any) {
      toast.error("Gagal update status", { description: err.message });
    } finally {
      setSavingItemStatus(false);
    }
  };

  // --- KIRIM PAKAI STOK GA (penuhi item MR "Open 2" tanpa PO) ---
  // Sisa qty yang masih perlu "dipenuhi" (dari PO ATAU dari Stok GA) -
  // gabungan poBreakdown (qty sudah ke-cover PO) dengan stock_fulfillments
  // (qty sudah dipenuhi dari Stok GA). Dipakai baik utk nentuin tombol
  // "Kirim pakai Stok GA" muncul/tidak, maupun batas maksimal qty di dialog.
  const getItemRemainingQty = (item: Order): number => {
    const poQty = item.part_number
      ? (poBreakdown[item.part_number] || []).reduce(
          (sum, entry) => sum + (entry.qty || 0),
          0,
        )
      : 0;
    const stockQty = (item.stock_fulfillments || []).reduce(
      (sum, entry) => sum + (entry.qty || 0),
      0,
    );
    return Math.max(0, Number(item.qty) - poQty - stockQty);
  };

  const handleOpenUseStockDialog = async (item: Order, index: number) => {
    if (!item.barang_id || !mr?.company_code) return;
    setSelectedItemForStock(item);
    setSelectedItemIndexForStock(index);
    setUseStockQty("");
    setStockForItem(null);
    setIsUseStockOpen(true);
    setLoadingStockForItem(true);
    try {
      const stock = await fetchGaStockForBarang(
        item.barang_id,
        mr.company_code,
      );
      setStockForItem(stock);
    } catch (err: any) {
      toast.error("Gagal memuat stok GA", { description: err.message });
    } finally {
      setLoadingStockForItem(false);
    }
  };

  const handleSaveStockUsage = async () => {
    if (
      !mr?.id ||
      !selectedItemForStock ||
      selectedItemIndexForStock === null ||
      !stockForItem ||
      !currentUser
    )
      return;

    const remainingQty = getItemRemainingQty(selectedItemForStock);
    const maxQty = Math.min(stockForItem.quantity, remainingQty);
    const qty = Number(useStockQty);

    if (!qty || qty <= 0) {
      toast.error("Isi qty yang dipakai");
      return;
    }
    if (qty > maxQty) {
      toast.error(`Qty maksimal ${maxQty} ${selectedItemForStock.uom}`);
      return;
    }

    setSavingStockUsage(true);
    try {
      // Kurangi stok GA atomic DULU - kalau gagal (stok kepakai user lain
      // barusan), batalkan, jangan lanjut tulis apapun ke item MR.
      await decrementGaStock(stockForItem.id, qty);

      await addStockFulfillment(
        mrId,
        selectedItemForStock.part_number,
        {
          ga_stock_id: stockForItem.id,
          qty,
          fulfilled_at: new Date().toISOString(),
          fulfilled_by: currentUser.id,
        },
        currentUser.id,
        selectedItemIndexForStock,
      );

      const closedNow = remainingQty - qty <= 0;
      if (closedNow) {
        // Qty terpenuhi penuh (PO + Stok GA) - langsung selesai, skip
        // approval/info pengiriman/BAST sepenuhnya sesuai desain fitur ini.
        await updateMrItemStatus(
          mrId,
          selectedItemForStock.part_number,
          { status: "Completed", level: "Close" },
          currentUser.id,
          selectedItemIndexForStock,
        );
      }
      // Item LAIN di MR yang sama yang belum "linked" (belum ada PO/stok yg
      // menutupi) TIDAK ikut berubah - recalculateMrStatus cuma menaikkan
      // status keseluruhan MR kalau SEMUA item sudah linked.
      await recalculateMrStatus(mrId);

      await logActivity(
        currentUser.id,
        "USE_GA_STOCK",
        "material_request",
        String(mrId),
        `${userProfile?.nama || "Unknown"} memenuhi ${qty} ${selectedItemForStock.uom} barang "${selectedItemForStock.name}" (${selectedItemForStock.part_number || "-"}) pada MR ${mr.kode_mr} pakai Stok GA${closedNow ? " - item selesai" : ""}`,
        {
          part_number: selectedItemForStock.part_number,
          ga_stock_id: stockForItem.id,
          qty,
          closed: closedNow,
        },
      );

      toast.success(
        closedNow
          ? "Barang berhasil dipenuhi dari Stok GA - item selesai"
          : `${qty} ${selectedItemForStock.uom} dipenuhi dari Stok GA, sisa ${remainingQty - qty} ${selectedItemForStock.uom} masih perlu PO`,
      );

      setIsUseStockOpen(false);
      await fetchMrData();
      fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown);
    } catch (err: any) {
      toast.error("Gagal memakai Stok GA", { description: err.message });
    } finally {
      setSavingStockUsage(false);
    }
  };

  // Toggle "Payment Issue" (Open 3A <-> Open 3B) - independen dari form
  // status di atas, langsung tersimpan begitu diklik.
  const handleTogglePaymentIssue = async () => {
    if (!selectedItemForStatus?.part_number || !currentUser) return;
    const hasIssue = selectedItemForStatus.level !== "Open 3B";

    setSavingItemStatus(true);
    try {
      await setItemPaymentIssue(
        mrId,
        selectedItemForStatus.part_number,
        hasIssue,
        currentUser.id,
        undefined,
        selectedItemIndexForStatus ?? undefined,
      );

      await logActivity(
        currentUser.id,
        "TOGGLE_PAYMENT_ISSUE",
        "material_request",
        String(mrId),
        `${userProfile?.nama || "Unknown"} ${hasIssue ? "menandai" : "melepas"} Payment Issue pada barang "${selectedItemForStatus.name}" (${selectedItemForStatus.part_number}) di MR ${mr?.kode_mr || mrId}`,
        {
          part_number: selectedItemForStatus.part_number,
          has_payment_issue: hasIssue,
          new_level: hasIssue ? "Open 3B" : "Open 3A",
        },
      );

      toast.success(
        hasIssue
          ? "Item ditandai Payment Issue (Open 3B)"
          : "Payment Issue dilepas, kembali ke Open 3A",
      );

      const freshMr = await fetchMrData();
      const freshItem =
        selectedItemIndexForStatus !== null
          ? freshMr?.orders?.[selectedItemIndexForStatus]
          : freshMr?.orders.find(
              (o: Order) => o.part_number === selectedItemForStatus.part_number,
            );
      if (freshItem) setSelectedItemForStatus(freshItem);
    } catch (err: any) {
      toast.error("Gagal update payment issue", { description: err.message });
    } finally {
      setSavingItemStatus(false);
    }
  };

  // Status "lanjutan" yang ga boleh dimundurkan cuma gara-gara utak-atik
  // link PO manual (barang sudah diterima GA / dalam pengiriman / requester
  // sudah upload BAST / sudah dibatalkan/diganti secara sengaja).
  const ADVANCED_ITEM_STATUSES = [
    "Dikirim Vendor",
    "Retur Vendor",
    "Diterima GA",
    "On Delivery",
    "Pending BAST",
    "Completed",
    "Cancelled",
    "Replaced",
  ];

  const syncItemStatusFromBreakdown = async (
    item: Order,
    freshBreakdown: Record<string, PoQtyBreakdownEntry[]>,
    // Index baris item ini di `mr.orders` (kalau tau) - diteruskan ke
    // updateMrItemStatus supaya kalau ada baris duplikat (part_number sama
    // diminta 2x terpisah), baris yang benar yang ke-update, bukan selalu
    // kemunculan pertama part_number ini.
    itemIndex?: number,
  ) => {
    if (!item.part_number || !currentUser) return;
    if (ADVANCED_ITEM_STATUSES.includes(item.status || "")) return;

    const cumulative = (freshBreakdown[item.part_number] || []).reduce(
      (sum, e) => sum + (e.qty || 0),
      0,
    );
    const requested = Number(item.qty) || 0;
    // "PO Created" (dulu status terpisah utk qty penuh ke-cover) sudah
    // dilebur ke "Processing" - sinyal "penuh ke-cover" dipindah ke `level`
    // (Open 3A), sama seperti alur pembuatan PO normal di
    // purchaseOrderService.ts, supaya recalculateMrStatus (mrService.ts)
    // tetap bisa bedain item yang sudah penuh vs masih sebagian ke-cover.
    const isFulfilled = cumulative >= requested && requested > 0;
    const newStatus = cumulative > 0 ? "Processing" : "Pending";
    const newLevel =
      isFulfilled && item.level !== "Open 3B" ? "Open 3A" : undefined;

    if (newStatus !== item.status || (newLevel && newLevel !== item.level)) {
      await updateMrItemStatus(
        mrId,
        item.part_number,
        { status: newStatus, level: newLevel },
        currentUser.id,
        itemIndex,
      );
    }
  };

  const handleAddManualLink = async () => {
    if (!selectedItemForStatus?.part_number || !currentUser) return;
    const qty = Number(manualLinkQty);
    if (!manualLinkPoCode) {
      toast.error("Pilih PO terlebih dahulu");
      return;
    }
    if (!qty || qty <= 0) {
      toast.error("Qty harus lebih dari 0");
      return;
    }

    setSavingManualLink(true);
    try {
      await addManualPoLink(
        mrId,
        selectedItemForStatus.part_number,
        manualLinkPoCode,
        qty,
        currentUser.id,
        selectedItemIndexForStatus ?? undefined,
      );

      const freshBreakdown = await fetchPoQtyBreakdownForMr(mrId);
      setPoBreakdown(freshBreakdown);
      await syncItemStatusFromBreakdown(
        selectedItemForStatus,
        freshBreakdown,
        selectedItemIndexForStatus ?? undefined,
      );
      await recalculateMrStatus(mrId);

      await logActivity(
        currentUser.id,
        "ADD_MANUAL_PO_LINK",
        "material_request",
        String(mrId),
        `${userProfile?.nama || "Unknown"} menautkan PO ${manualLinkPoCode} (qty ${qty}) secara manual ke barang "${selectedItemForStatus.name}" (${selectedItemForStatus.part_number}) pada MR ${mr?.kode_mr || mrId}`,
        {
          part_number: selectedItemForStatus.part_number,
          kode_po: manualLinkPoCode,
          qty,
        },
      );

      toast.success("Link PO manual berhasil ditambahkan");
      setManualLinkPoCode("");
      setManualLinkQty("");

      const freshMr = await fetchMrData();
      const freshItem =
        selectedItemIndexForStatus !== null
          ? freshMr?.orders?.[selectedItemIndexForStatus]
          : freshMr?.orders.find(
              (o: Order) => o.part_number === selectedItemForStatus.part_number,
            );
      if (freshItem) setSelectedItemForStatus(freshItem);
    } catch (err: any) {
      toast.error("Gagal menambahkan link PO", { description: err.message });
    } finally {
      setSavingManualLink(false);
    }
  };

  const handleRemoveManualLink = async (kodePo: string) => {
    if (!selectedItemForStatus?.part_number || !currentUser) return;

    setSavingManualLink(true);
    try {
      await removeManualPoLink(
        mrId,
        selectedItemForStatus.part_number,
        kodePo,
        currentUser.id,
        selectedItemIndexForStatus ?? undefined,
      );

      const freshBreakdown = await fetchPoQtyBreakdownForMr(mrId);
      setPoBreakdown(freshBreakdown);
      await syncItemStatusFromBreakdown(
        selectedItemForStatus,
        freshBreakdown,
        selectedItemIndexForStatus ?? undefined,
      );
      await recalculateMrStatus(mrId);

      await logActivity(
        currentUser.id,
        "REMOVE_MANUAL_PO_LINK",
        "material_request",
        String(mrId),
        `${userProfile?.nama || "Unknown"} menghapus tautan PO ${kodePo} dari barang "${selectedItemForStatus.name}" (${selectedItemForStatus.part_number}) pada MR ${mr?.kode_mr || mrId}`,
        { part_number: selectedItemForStatus.part_number, kode_po: kodePo },
      );

      toast.success("Link PO manual dihapus");

      const freshMr = await fetchMrData();
      const freshItem =
        selectedItemIndexForStatus !== null
          ? freshMr?.orders?.[selectedItemIndexForStatus]
          : freshMr?.orders.find(
              (o: Order) => o.part_number === selectedItemForStatus.part_number,
            );
      if (freshItem) setSelectedItemForStatus(freshItem);
    } catch (err: any) {
      toast.error("Gagal menghapus link PO", { description: err.message });
    } finally {
      setSavingManualLink(false);
    }
  };

  // --- KONFIRMASI TERIMA BARANG (REQUESTER) ---
  // Requester bisa langsung mengonfirmasi barang yang sudah sampai walaupun
  // langkah GA/pembayaran di sistem belum jalan - lihat lib/requesterReceipt.ts.
  const receiptStates = useMemo(
    () => getReceiptItemStates(mr?.orders || [], receiptPos),
    [mr?.orders, receiptPos],
  );
  const confirmableStates = useMemo(
    () => receiptStates.filter((s) => s.canConfirm),
    [receiptStates],
  );

  const handleOpenReceiptDialog = (indices: number[] = []) => {
    setReceiptPreselected(indices);
    setIsReceiptDialogOpen(true);
  };

  const refreshAfterReceiptChange = async () => {
    await fetchMrData();
    await Promise.all([
      fetchTrackingPosForMr(mrId).then(setReceiptPos),
      fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown),
    ]);
    setReturnRefreshKey((k) => k + 1);
  };

  // Dipanggil panel retur sesudah requester memutuskan / melapor (data retur
  // sendiri sudah dimuat ulang oleh panel).
  const refreshAfterReturnChange = async () => {
    await fetchMrData();
    await Promise.all([
      fetchTrackingPosForMr(mrId).then(setReceiptPos),
      fetchPoQtyBreakdownForMr(mrId).then(setPoBreakdown),
      fetchActivityLogs("material_request", String(mrId)).then(setTrackingLogs),
    ]);
  };

  const handleSubmitReceipt = async ({
    items,
    files,
  }: RequesterReceiptSubmission) => {
    if (!mr || !currentUser) {
      toast.error("Sesi tidak valid, silakan muat ulang halaman");
      return;
    }
    for (const file of files) {
      const sizeError = getAttachmentSizeError(file);
      if (sizeError) {
        toast.error("Ukuran file terlalu besar", { description: sizeError });
        return;
      }
    }

    setSubmittingReceipt(true);
    try {
      // File diunggah sekali, lalu dilampirkan ke semua barang terpilih.
      const attachments: Attachment[] = [];
      for (const file of files) {
        const filePath = `${mr.kode_mr.replace(/\//g, "-")}/bast/multi-item/${Date.now()}_${file.name}`;
        const result = await uploadAttachmentDirect(file, filePath);
        if (!result.success) throw new Error(result.message);
        attachments.push({ name: file.name, url: result.url, type: "bast" });
      }

      const actorName = userProfile?.nama || currentUser.email || "Unknown";
      const plan = await confirmRequesterReceipt({
        mrId,
        entries: items.map((item) => ({ ...item, attachments })),
        actor: { id: currentUser.id, name: actorName },
        via: "requester",
      });

      await logActivity(
        currentUser.id,
        "CONFIRM_REQUESTER_RECEIPT",
        "material_request",
        String(mrId),
        `Requester ${actorName} mengonfirmasi penerimaan ${items.length} barang pada MR ${mr.kode_mr}`,
        {
          items: items.map(({ index, qty }) => ({
            name: mr.orders[index]?.name,
            part_number: mr.orders[index]?.part_number,
            qty,
          })),
          files: attachments.map((att) => att.name),
          po_updates: plan.poUpdates.map((po) => ({
            kode_po: po.kode_po,
            status: po.status,
          })),
        },
      );
      await Promise.all(
        plan.poUpdates.map((po) =>
          logActivity(
            currentUser.id,
            "RECEIVE_GOODS",
            "purchase_order",
            String(po.id),
            `Requester ${actorName} mengonfirmasi barang PO ${po.kode_po} sudah diterima lewat MR ${mr.kode_mr}`,
            { is_full_match: po.receive_record?.is_full_match },
          ),
        ),
      );
      if (plan.bypassedGaCount > 0 && mr.company_code) {
        notifyGAOnRequesterReceipt({
          actorId: currentUser.id,
          actorName,
          companyCode: mr.company_code,
          kodeMR: mr.kode_mr,
          mrId,
          itemCount: plan.bypassedGaCount,
        }).catch(console.error);
      }

      toast.success(
        plan.partialCount > 0
          ? `${plan.completedCount} barang selesai, ${plan.partialCount} barang diterima sebagian`
          : `${plan.completedCount} barang ditandai selesai`,
      );
      setIsReceiptDialogOpen(false);
      await refreshAfterReceiptChange();
    } catch (err: any) {
      toast.error("Gagal mengonfirmasi penerimaan", {
        description: getUploadErrorMessage(err),
      });
      // Bisa jadi gagal karena dokumen berubah - tampilkan kondisi terbaru.
      await refreshAfterReceiptChange();
    } finally {
      setSubmittingReceipt(false);
    }
  };

  const handleRemoveItemBast = async (item: Order, attachmentUrl: string) => {
    if (!currentUser) return;
    const itemIndex = mr?.orders.indexOf(item) ?? -1;
    try {
      await removeBastForMrItem(
        mrId,
        item.part_number,
        attachmentUrl,
        currentUser.id,
        itemIndex !== -1 ? itemIndex : undefined,
      );

      await logActivity(
        currentUser.id,
        "REMOVE_ITEM_BAST",
        "material_request",
        String(mrId),
        `Requester ${userProfile?.nama || "Unknown"} menghapus lampiran bukti penerimaan dari barang "${item.name}" (${item.part_number}) pada MR ${mr?.kode_mr || mrId}`,
        { part_number: item.part_number, attachment_url: attachmentUrl },
      );

      toast.success("Lampiran bukti penerimaan dihapus");
      setBastDetailItem(null);
      await refreshAfterReceiptChange();
    } catch (err: any) {
      toast.error("Gagal hapus lampiran bukti penerimaan", {
        description: err.message,
      });
    }
  };

  // --- ITEM MANAGEMENT (CRUD in Memory) ---

  const handleItemChange = (
    index: number,
    field: keyof Order,
    value: string | number,
  ) => {
    if (!mr) return;
    const newOrders = [...mr.orders];
    (newOrders[index] as any)[field] = value;
    setMr({ ...mr, orders: newOrders });
  };

  const [openItemDialog, setOpenItemDialog] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const [orderItem, setOrderItem] = useState<Partial<Order>>({
    name: "",
    qty: "1",
    uom: "Pcs",
    estimasi_harga: 0,
    url: "",
    note: "",
    status: "Pending",
    po_refs: [],
  });

  const handleOpenAddItemDialog = () => {
    setEditingIndex(null);
    setOrderItem({
      name: "",
      qty: "1",
      uom: "Pcs",
      estimasi_harga: 0,
      url: "",
      note: "",
      status: "Pending",
      po_refs: [],
    });
    setOpenItemDialog(true);
  };

  const handleOpenEditItemDialog = (index: number) => {
    if (!mr) return;
    setEditingIndex(index);
    setOrderItem({ ...mr.orders[index] });
    setOpenItemDialog(true);
  };

  // Isi nama/part number/UoM/harga dari barang master yang dipilih - item
  // baru WAJIB terhubung ke database barang (barang_id), konsisten dengan
  // alur tambah item waktu buat MR (material-request/buat/page.tsx).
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
  // diedit) - cegah duplikat.
  const isDuplicateItem =
    !!orderItem.barang_id &&
    !!mr &&
    mr.orders.some(
      (o, i) => o.barang_id === orderItem.barang_id && i !== editingIndex,
    );

  const handleSaveOrUpdateItem = () => {
    if (
      !orderItem.name?.trim() ||
      !String(orderItem.qty).trim() ||
      !orderItem.uom?.trim()
    ) {
      toast.error("Nama item, quantity, dan UoM harus diisi.");
      return;
    }
    // Item BARU wajib dipilih dari database barang. Item lama (legacy, dari
    // sebelum aturan ini ada) tetap boleh disimpan tanpa barang_id supaya
    // edit qty/harga item lama tidak terblokir - tapi combobox di atas tetap
    // tersedia untuk menghubungkannya kalau mau.
    if (editingIndex === null && !orderItem.barang_id) {
      toast.error("Wajib memilih barang dari database.");
      return;
    }
    if (isDuplicateItem) {
      toast.error(
        "Barang ini sudah ada di daftar. Edit item yang sudah ada, jangan tambah duplikat.",
      );
      return;
    }
    if (!mr) return;

    const itemToSave: Order = {
      name: orderItem.name || "",
      qty: String(orderItem.qty),
      uom: orderItem.uom || "Pcs",
      estimasi_harga: Number(orderItem.estimasi_harga) || 0,
      url: orderItem.url || "",
      note: orderItem.note || "",
      part_number: orderItem.part_number || null,
      barang_id: orderItem.barang_id || null,
      status: (orderItem.status as MrItemStatus) || "Pending",
      po_refs: orderItem.po_refs || [],
      status_note: orderItem.status_note || "",
    };

    const updatedOrders = [...mr.orders];
    if (editingIndex !== null) {
      updatedOrders[editingIndex] = itemToSave;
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

  // --- ATTACHMENT HANDLERS ---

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
      if (successfulUploads.length === 0) {
        toast.error("Semua file gagal diunggah.", {
          id: toastId,
          description: results.map((r) => r.error).filter(Boolean).join(" "),
        });
        return;
      }
      const updatedAttachments = [
        ...(mr.attachments || []),
        ...successfulUploads,
      ];
      const { error: updateError } = await supabase
        .from("material_requests")
        .update({ attachments: updatedAttachments })
        .eq("id", mr.id);
      if (updateError) {
        toast.error("Gagal menyimpan data lampiran", {
          id: toastId,
          description: updateError.message,
        });
      } else {
        if (currentUser) {
          await logActivity(
            currentUser.id,
            "UPLOAD_ATTACHMENT",
            "material_request",
            String(mr.id),
            `${userProfile?.nama || "Unknown"} mengunggah ${successfulUploads.length} lampiran pada MR ${mr.kode_mr}`,
            { files: successfulUploads.map((att) => att.name) },
          );
        }

        const failedCount = results.length - successfulUploads.length;
        toast.success(
          failedCount > 0
            ? `${successfulUploads.length} file berhasil diunggah, ${failedCount} gagal.`
            : `${successfulUploads.length} file berhasil diunggah & disimpan.`,
          { id: toastId },
        );
        await fetchMrData();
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
    if (userProfile?.role !== "admin") {
      toast.error("Hanya admin yang dapat menghapus lampiran.");
      return;
    }
    const attachmentToRemove = mr.attachments[indexToRemove];
    if (!attachmentToRemove) return;
    const updatedAttachments = mr.attachments.filter(
      (_, i) => i !== indexToRemove,
    );
    setMr({ ...mr, attachments: updatedAttachments });
    if (attachmentToRemove.is_link) {
      // Link eksternal - tidak ada file di storage yang perlu dihapus.
    } else if (attachmentToRemove.url.startsWith("http")) {
      removeAttachmentVps(attachmentToRemove.url);
    } else {
      supabase.storage.from("mr").remove([attachmentToRemove.url]);
    }
    supabase
      .from("material_requests")
      .update({ attachments: updatedAttachments })
      .eq("id", mr.id)
      .then(async ({ error }) => {
        if (error) {
          toast.error("Gagal menghapus lampiran dari DB");
          fetchMrData();
        } else {
          if (currentUser) {
            await logActivity(
              currentUser.id,
              "REMOVE_ATTACHMENT",
              "material_request",
              String(mr.id),
              `${userProfile?.nama || "Unknown"} menghapus lampiran "${attachmentToRemove.name}" dari MR ${mr.kode_mr}`,
              { file: attachmentToRemove.name, url: attachmentToRemove.url },
            );
          }
          toast.success(
            `Lampiran "${attachmentToRemove.name}" berhasil dihapus.`,
          );
        }
      });
  };


  // Dipanggil sebagai fungsi, bukan <Komponen />: komponen yang dibuat ulang tiap
  // render akan ikut menutup dialog konfirmasi Tolak di dalamnya.
  const renderApprovalActions = () => {
    if (!mr || !currentUser) return null;
    if (!isApprovalOpen || myApprovalIndex === -1)
      return (
        <p className="text-sm text-muted-foreground text-center">
          Tidak ada tindakan yang diperlukan.
        </p>
      );

    if (!isMyTurnForApproval)
      return (
        <p className="text-sm text-muted-foreground text-center">
          Menunggu persetujuan dari approver sebelumnya.
        </p>
      );

    return <ApprovalDecisionButtons decision={approvalDecision} />;
  };

  const getStatusBadge = (status: string) => {
    switch (status?.toLowerCase()) {
      case "approved":
        return <Badge variant="outline">Approved</Badge>;
      case "rejected":
        return <Badge variant="destructive">Rejected</Badge>;
      case "cancelled":
        return (
          <Badge
            variant="outline"
            className="border-slate-300 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300"
          >
            Cancelled
          </Badge>
        );
      case "pending approval":
        return <Badge variant="secondary">Pending Approval</Badge>;
      case "pending validation":
        return <Badge variant="secondary">Pending Validation</Badge>;
      case "on hold":
        return <Badge className="bg-orange-500 text-white">On Hold</Badge>;
      case "waiting po":
        return <Badge className="bg-blue-500 text-white">Waiting PO</Badge>;
      case "pending receive":
        return <Badge className="bg-yellow-500 text-white">Pending Receive</Badge>;
      case "partial receive":
        return <Badge className="bg-amber-500 text-white">Partial Receive</Badge>;
      case "full received":
        return <Badge className="bg-green-500 text-white">Full Received</Badge>;
      case "po open":
      case "on process":
        return <Badge className="bg-cyan-500 text-white">PO Open</Badge>;
      default:
        return <Badge>{status || "N/A"}</Badge>;
    }
  };

  const getApprovalStatusBadge = (
    status: "pending" | "approved" | "rejected" | string,
  ) => {
    switch (status) {
      case "approved":
        return (
          <Badge variant="outline" className="capitalize">
            {status}
          </Badge>
        );
      case "rejected":
        return (
          <Badge variant="destructive" className="capitalize">
            {status}
          </Badge>
        );
      default:
        return (
          <Badge variant="secondary" className="capitalize">
            {status}
          </Badge>
        );
    }
  };

  const getPriorityBadge = (p?: string | null) => {
    if (!p) return null;
    let colorClass = "";
    switch (p) {
      case "P0":
        colorClass =
          "border-red-500 text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-950/40";
        break;
      case "P1":
        colorClass =
          "border-orange-500 text-orange-600 bg-orange-50 dark:text-orange-400 dark:bg-orange-950/40";
        break;
      case "P2":
        colorClass =
          "border-yellow-500 text-yellow-600 bg-yellow-50 dark:text-yellow-400 dark:bg-yellow-950/40";
        break;
      case "P3":
        colorClass =
          "border-green-500 text-green-600 bg-green-50 dark:text-green-400 dark:bg-green-950/40";
        break;
      default:
        colorClass =
          "border-gray-300 text-gray-500 bg-gray-50 dark:text-gray-400 dark:bg-gray-900/40 dark:border-gray-600";
    }
    return (
      <Badge
        variant="outline"
        className={cn("px-2 py-0.5 text-xs", colorClass)}
      >
        {p}
      </Badge>
    );
  };

  const getCostCenterName = () => {
    const cc = mr?.cost_centers;
    if (Array.isArray(cc) && cc.length > 0) return cc[0].name;
    if (cc && typeof cc === "object" && "name" in cc) return (cc as any).name;
    return "-";
  };

  if (loading) return <DetailMRSkeleton />;
  if (error || !mr)
    return <Content className="col-span-12">Data tidak ditemukan</Content>;

  const currentTurnIndex = mr.approvals.findIndex(
    (app) => app.status === "pending",
  );
  const allPreviousApproved =
    currentTurnIndex === -1
      ? false
      : currentTurnIndex === 0 ||
        mr.approvals
          .slice(0, currentTurnIndex)
          .every((app) => app.status === "approved");

  const isOwner = currentUser?.id === mr.userid;

  // Retur: kode PO per id (keterangan baris) & baris yang bisa dilaporkan
  // requester ("Laporkan tidak sesuai").
  const returnKodePo = new Map(
    (returnData.ctx?.pos || []).map((p) => [p.id, p.kode_po] as [number, string]),
  );
  const reportableRows = new Set<number>(
    isOwner && !isEditing
      ? (mr.orders || [])
          .map((_, i) => i)
          .filter(
            (i) =>
              reportCandidatesForRow(returnData.ctx, returnData.bundle.cases, i)
                .length > 0,
          )
      : [],
  );

  const canDelete =
    isOwner && (mr.status === "Pending Validation" || mr.status === "Draft");

  // Lampiran: upload boleh oleh requester (pembuat MR), approver, & admin -
  // tanpa harus masuk mode edit. Hapus tetap khusus admin.
  const canUploadAttachment =
    isOwner ||
    userProfile?.role === "approver" ||
    userProfile?.role === "admin";
  const canDeleteAttachment = userProfile?.role === "admin";

  const isRevision = mr.status === "On Hold";

  const approvalDecision: ApprovalDecision = {
    docLabel: "MR",
    kode: mr.kode_mr,
    approveLabel: "Setujui",
    rejectLabel: "Tolak",
    loading: actionLoading,
    onApprove: () => handleApprovalAction("approved"),
    onReject: (note) => handleApprovalAction("rejected", note),
  };

  const tracking = buildMrTracking({
    mr,
    pos: receiptPos,
    logs: trackingLogs,
    isOwner,
    now: new Date(),
  });

  return (
    <>
      {/* Panel ringkasan cuma aktif selama mode edit (approver: Edit Rincian,
          requester: Perbaiki & Submit Ulang). */}
      <FormSummaryLayout
        enabled={isEditing}
        summary={{
          title: isRevision ? "Ringkasan Perbaikan MR" : "Ringkasan Perubahan MR",
          subtitle: <span className="font-mono">{mr.kode_mr}</span>,
          checks: buildMrEditChecks(mr),
          submitLabel: isRevision ? "Submit Ulang" : "Simpan",
          submittingLabel: isRevision ? "Mengajukan..." : "Menyimpan...",
          submitIcon: <Save className="mr-2 h-4 w-4" />,
          onSubmit: () => {
            if (isRevision) handleResubmit();
            else handleSaveChanges();
          },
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
        <div className="col-span-12">
          {/* `@container`: logo GMI/GIS pilih versi kotak/landscape dari
              lebar area konten (ikut buka-tutup sidebar), bukan lebar layar. */}
          <div className="@container flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-6">
            <div className="flex w-full min-w-0 items-center gap-3 md:w-auto md:flex-auto md:gap-4">
              <div className="min-w-0 flex-1 md:flex-initial">
                {/* <wbr> setelah tiap "/" - kalau kode MR harus turun baris
                    (mis. HP sempit + logo di sebelahnya), patahnya di garis
                    miring, bukan di tengah nomor. Teks yang di-copy tetap utuh. */}
                <div className="flex items-center gap-1">
                  <h1 className="min-w-0 text-3xl font-bold [overflow-wrap:anywhere]">
                    {mr.kode_mr.split("/").map((part, i) => (
                      <Fragment key={i}>
                        {i > 0 && (
                          <>
                            /<wbr />
                          </>
                        )}
                        {part}
                      </Fragment>
                    ))}
                  </h1>
                  <CopyTextButton text={mr.kode_mr} label="Salin kode MR" />
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  <span className="text-muted-foreground text-sm">
                    Dibuat pada {formatDateFriendly(mr.created_at)}
                  </span>
                  {getStatusBadge(mr.status)}
                  <span className="text-muted-foreground text-xs">
                    Umur:{" "}
                    {formatAge(
                      mr.created_at,
                      mr.full_received_at,
                      mr.status === "Full Received",
                    )}
                  </span>
                </div>
              </div>
              <CompanyLogoBadge companyCode={mr.company_code} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ActivityLogDialog
                resourceType="material_request"
                resourceId={String(mr.id)}
              />
              {canDelete && (
                <Button variant="destructive" size="sm" onClick={handleDelete}>
                  Hapus MR
                </Button>
              )}
              {canEdit && !isEditing && mr.status === "Pending Approval" && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsEditing(true)}
                >
                  <Edit className="mr-2 h-4 w-4" /> Edit Rincian
                </Button>
              )}
              {isAdmin && !isEditing && (
                <>
                  {mr.status !== "Full Received" &&
                    !INACTIVE_DOC_STATUSES.includes(mr.status) && (
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/mr-management/edit/${mr.id}`}>
                          <Edit className="mr-2 h-4 w-4" /> Edit MR
                        </Link>
                      </Button>
                    )}
                  <AdminDocumentActionsMenu
                    docType="mr"
                    docId={Number(mr.id)}
                    status={mr.status}
                    actor={
                      currentUser
                        ? {
                            id: currentUser.id,
                            name:
                              userProfile?.nama || currentUser.email || "Admin",
                          }
                        : null
                    }
                    disabled={actionLoading}
                    onDone={handleAdminActionDone}
                  />
                </>
              )}
              {isOwner && !isEditing && mr.status === "On Hold" && (
                <Button size="sm" onClick={() => setIsEditing(true)}>
                  <Edit className="mr-2 h-4 w-4" /> Perbaiki & Submit Ulang
                </Button>
              )}
              {isEditing && (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setIsEditing(false);
                      fetchMrData();
                    }}
                    disabled={actionLoading}
                  >
                    Batal
                  </Button>
                  {mr.status === "On Hold" ? (
                    <Button
                      size="sm"
                      onClick={handleResubmit}
                      disabled={actionLoading}
                    >
                      {actionLoading ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Save className="mr-2 h-4 w-4" />
                      )}{" "}
                      Submit Ulang
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      onClick={handleSaveChanges}
                      disabled={actionLoading}
                    >
                      {actionLoading ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Save className="mr-2 h-4 w-4" />
                      )}{" "}
                      Simpan
                    </Button>
                  )}
                </>
              )}
              <Badge variant="outline">{mr.level || "OPEN 1"}</Badge>
            </div>
          </div>

          {mr.status === DOC_STATUS_CANCELLED && (
            <CancelledDocumentNotice
              className="col-span-12"
              docLabel="MR"
              cancelledAt={mr.cancelled_at}
              reason={mr.cancel_reason}
            />
          )}

          {isApprovalTurn && (
            <ApprovalTurnPrompt
              className="mb-6"
              title="Giliran Anda menyetujui MR ini"
              hint={`Tahap ${myApprovalIndex + 1} dari ${mr.approvals.length}. Periksa isi MR, lalu pilih Setujui atau Tolak.`}
              decision={approvalDecision}
              actionsRef={approvalActionsRef}
            />
          )}

          {isOwner && !isEditing && (
            <RequesterReceiptBanner
              mrStatus={mr.status}
              states={receiptStates}
              onConfirm={() => handleOpenReceiptDialog()}
            />
          )}

          {!isEditing && (
            <MrReturnPanel
              data={returnData}
              profile={userProfile}
              userId={currentUser?.id || null}
              mrRequesterId={mr.userid}
              reportRow={reportRow}
              onReportRowChange={setReportRow}
              onChanged={refreshAfterReturnChange}
              className="mb-6"
            />
          )}

          {!isEditing && <MrTrackingCard tracking={tracking} className="mb-6" />}
        </div>

        <div
          className={cn(
            "col-span-12 space-y-6",
            isEditing ? "@4xl/form:col-span-8" : "lg:col-span-8",
          )}
        >
          <Content title="Informasi Utama">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 [&>*]:min-w-0">
              {/* 1. PEMBUAT (Selalu Read-Only) */}
              <div className="space-y-1">
                <Label>Pembuat</Label>
                <div className="flex items-center gap-2">
                  <CircleUser className="w-4 h-4 text-muted-foreground" />
                  {/* Kotak mirip input tapi bukan input */}
                  <div className="flex min-h-10 w-full min-w-0 items-center gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    <UserAvatar
                      userId={(mr as any).userid}
                      name={(mr as any).users_with_profiles?.nama}
                      className="h-6 w-6"
                      fallbackClassName="text-[10px]"
                    />
                    {(mr as any).users_with_profiles?.nama || "N/A"}
                  </div>
                </div>
              </div>

              {/* 2. DEPARTEMEN (Selalu Read-Only) */}
              <div className="space-y-1">
                <Label>Departemen</Label>
                <div className="flex items-center gap-2">
                  <Building className="w-4 h-4 text-muted-foreground" />
                  <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {mr.department}
                  </div>
                </div>
              </div>

              {/* 3. KATEGORI */}
              <div id={MR_EDIT_TARGETS.kategori} className="space-y-1 rounded-md">
                <Label>Kategori</Label>
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-muted-foreground" />
                  <div className="w-full">
                    {isEditing ? (
                      <Combobox
                        data={kategoriData}
                        onChange={(v) => setMr({ ...mr, kategori: v })}
                        defaultValue={mr.kategori}
                        disabled={actionLoading}
                        placeholder="Pilih Kategori"
                      />
                    ) : (
                      <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                        {mr.kategori}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 4. TANGGAL DIBUAT */}
              <div className="space-y-1">
                <Label>Tanggal Dibuat</Label>
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-muted-foreground" />
                  <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {formatDateFriendly(mr.created_at)}
                  </div>
                </div>
              </div>

              {/* 5. DUE DATE - sekarang selalu read-only, diturunkan dari
                  Prioritas yang dipilih di bawah (bukan diisi manual). */}
              <div className="space-y-1">
                <Label>Due Date (Target)</Label>
                <div className="flex items-center gap-2">
                  <CalendarIcon className="w-4 h-4 text-muted-foreground" />
                  <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {formatDateFriendly(mr.due_date)}
                  </div>
                </div>
                {isEditing && (
                  <p className="text-[10px] text-muted-foreground">
                    *Due date otomatis ditentukan dari prioritas di bawah.
                  </p>
                )}
              </div>

              {/* 6. PRIORITAS */}
              <div id={MR_EDIT_TARGETS.prioritas} className="space-y-1 rounded-md">
                <Label>Prioritas</Label>
                {isEditing ? (
                  <div className="grid grid-cols-5 gap-1.5 [&>*]:min-w-0">
                    {PRIORITY_OPTIONS.map((opt) => {
                      const selected = mr.prioritas === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() =>
                            setMr({
                              ...mr,
                              prioritas: opt.value,
                              due_date: getDueDateFromPriority(opt.value),
                            })
                          }
                          className={cn(
                            "flex flex-col items-center justify-center gap-0.5 rounded-md border px-1 py-2 text-center transition-colors",
                            selected
                              ? cn(
                                  getPriorityPickerColor(opt.value),
                                  "text-white border-transparent",
                                )
                              : "border-input hover:bg-muted",
                          )}
                        >
                          <span className="text-xs font-bold">{opt.value}</span>
                          <span className="text-[9px] leading-tight">
                            {opt.label}
                          </span>
                          <span className="text-[9px] leading-tight opacity-80">
                            {opt.days}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-muted-foreground" />
                    <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                      {getPriorityBadge(mr.prioritas)}
                    </div>
                  </div>
                )}
              </div>

              {/* 7. LEVEL */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <Label>Level</Label>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-4 w-4"
                    onClick={() => setIsLevelInfoOpen(true)}
                  >
                    <HelpCircle className="h-3 w-3 text-muted-foreground" />
                  </Button>
                </div>
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-muted-foreground" />
                  {isEditing ? (
                    <SearchableSelect
                      onValueChange={(v) => setMr({ ...mr, level: v as any })}
                      value={mr.level || ""}
                      disabled={actionLoading}
                    >
                      <SearchableSelectTrigger className="w-full bg-background">
                        <SearchableSelectValue placeholder="Pilih level..." />
                      </SearchableSelectTrigger>
                      <SearchableSelectContent>
                        {MR_LEVELS.map((lvl) => (
                          <SearchableSelectItem key={lvl.value} value={lvl.value}>
                            {lvl.label}
                          </SearchableSelectItem>
                        ))}
                      </SearchableSelectContent>
                    </SearchableSelect>
                  ) : (
                    <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                      {mr.level || "N/A"}
                    </div>
                  )}
                </div>
              </div>

              {/* 8. COST CENTER */}
              <div className="space-y-1">
                <Label>Cost Center</Label>
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-muted-foreground" />
                  <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                    {costCenterName
                      ? userProfile?.role === "requester"
                        ? costCenterName
                        : `${costCenterName} (Sisa: ${formatCurrency(
                            costCenterBudget ?? 0,
                          )})`
                      : "Belum Ditentukan GA"}
                  </div>
                </div>
              </div>

              {/* 9. TUJUAN SITE */}
              <div id={MR_EDIT_TARGETS.tujuan} className="space-y-1 rounded-md">
                <Label>Tujuan (Site)</Label>
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-muted-foreground" />
                  <div className="w-full">
                    {isEditing ? (
                      <Combobox
                        data={dataLokasi}
                        onChange={(v) => setMr({ ...mr, tujuan_site: v })}
                        defaultValue={mr.tujuan_site}
                        disabled={actionLoading}
                        placeholder="Pilih Site"
                      />
                    ) : (
                      <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere]">
                        {mr.tujuan_site || "N/A"}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 10. TOTAL ESTIMASI */}
              <div className="space-y-1">
                <Label>Total Estimasi Biaya</Label>
                <div className="flex items-center gap-2">
                  <DollarSign className="w-4 h-4 text-muted-foreground" />
                  <div className="flex min-h-10 w-full min-w-0 items-center rounded-md border border-input bg-transparent px-3 py-2 text-sm [overflow-wrap:anywhere] font-bold">
                    {formattedCost}
                  </div>
                </div>
              </div>

              {/* 11. REMARKS (Full Width) */}
              <div
                id={MR_EDIT_TARGETS.remarks}
                className="md:col-span-2 space-y-1 rounded-md"
              >
                <Label>Remarks</Label>
                {isEditing ? (
                  <RichMentionEditor
                    ref={remarksEditorRef}
                    initialContent={parseRichValue(mr.remarks)}
                    disabled={actionLoading}
                    onChange={() =>
                      setMr({
                        ...mr,
                        remarks: remarksEditorRef.current?.isEmpty()
                          ? ""
                          : stringifyRichContent(
                              remarksEditorRef.current?.getJSON() ?? {
                                type: "doc",
                              },
                            ),
                      })
                    }
                  />
                ) : mr.remarks ? (
                  <div className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm min-h-[80px] [overflow-wrap:anywhere]">
                    <RichContentView content={parseRichValue(mr.remarks)} />
                  </div>
                ) : (
                  <div className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm min-h-[80px] [overflow-wrap:anywhere]">
                    -
                  </div>
                )}
              </div>
            </div>
          </Content>

          {/* --- ORDER ITEMS SECTION --- */}
          <Content
            id={MR_EDIT_TARGETS.items}
            title="Daftar Barang (Item Request)"
            cardAction={
              <div className="flex flex-wrap items-center gap-2">
                {isOwner && !isEditing && confirmableStates.length > 1 && (
                  <Button
                    variant="outline"
                    onClick={() => handleOpenReceiptDialog()}
                  >
                    <PackageCheck className="mr-2 h-4 w-4" /> Konfirmasi Barang
                    Diterima
                  </Button>
                )}
                {isEditing && (
                  <Button
                    variant="outline"
                    onClick={handleOpenAddItemDialog}
                    disabled={actionLoading}
                  >
                    <Plus className="mr-2 h-4 w-4" /> Tambah Item
                  </Button>
                )}
              </div>
            }
          >
            <div className="rounded-md border overflow-x-auto">
              <Table className="min-w-[1000px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[30%]">Nama Barang</TableHead>
                    <TableHead className="w-[80px]">Qty</TableHead>
                    <TableHead className="w-[120px]">UoM</TableHead>
                    <TableHead>Estimasi Harga</TableHead>
                    <TableHead>Total Estimasi</TableHead>
                    <TableHead>Link</TableHead>
                    <TableHead className="w-[200px]">Status & Tracking</TableHead>
                    {isEditing && (
                      <TableHead className="w-[100px]">Aksi</TableHead>
                    )}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {mr.orders && mr.orders.length > 0 ? (
                    mr.orders.map((item, index) => {
                      const statusColor =
                        MR_ITEM_STATUS_COLORS[item.status || "Pending"] ||
                        MR_ITEM_STATUS_COLOR_DEFAULT;
                      const statusLabel =
                        MR_ITEM_STATUS_LABELS[item.status || "Pending"] ||
                        item.status;

                      return (
                        <TableRow key={index}>
                          <TableCell>
                            {isEditing ? (
                              <div className="space-y-1">
                                <div className="font-medium">{item.name}</div>
                                <div className="font-mono text-xs text-muted-foreground">
                                  {item.part_number || "-"}
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div className="font-medium flex items-center gap-2">
                                  {item.name}
                                  <AssetGoodsBadge
                                    isAsset={
                                      !!(
                                        item.barang_id &&
                                        barangAssetMap[item.barang_id]
                                      )
                                    }
                                  />
                                  <ItemLevelBadge level={item.level} />
                                </div>
                                {item.part_number && (
                                  <div className="text-xs text-muted-foreground font-mono mt-0.5">
                                    PN: {item.part_number}
                                  </div>
                                )}
                                {item.note && (
                                  <div className="text-xs text-muted-foreground mt-1 italic">
                                    &quot;<NoteWithLinks text={item.note} />&quot;
                                  </div>
                                )}
                                {item.status_note && (
                                  <div className="text-xs text-amber-600 mt-1 italic flex items-start gap-1">
                                    <Info className="w-3 h-3 mt-0.5" />
                                    <NoteWithLinks text={item.status_note} />
                                  </div>
                                )}
                                <MrRowReturnNote
                                  order={item}
                                  orderIndex={index}
                                  cases={returnData.bundle.cases}
                                  kodePoById={returnKodePo}
                                />
                              </div>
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
                              <>
                                {item.qty}
                                {item.qty_before_close &&
                                  item.qty_before_close !== item.qty && (
                                    <span
                                      className="block text-xs text-muted-foreground"
                                      title="Sisa ditutup admin (Aksi Admin > Tutup Sisa)"
                                    >
                                      semula {item.qty_before_close}
                                    </span>
                                  )}
                              </>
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
                                  handleItemChange(index, "estimasi_harga", value)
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
                                value={item.url}
                                onChange={(e) =>
                                  handleItemChange(index, "url", e.target.value)
                                }
                                disabled={actionLoading}
                                type="url"
                                placeholder="URL Link"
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

                          <TableCell>
                            <div className="flex flex-col items-start gap-2">
                              <div className="flex items-center gap-1">
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "capitalize font-normal",
                                    statusColor,
                                  )}
                                >
                                  {statusLabel}
                                </Badge>
                                {isPurchasing && (
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-6 w-6"
                                    onClick={() =>
                                      handleOpenItemStatusDialog(item, index)
                                    }
                                    title="Kelola status & PO"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </Button>
                                )}
                                {isGA &&
                                  item.level === "Open 2" &&
                                  item.barang_id &&
                                  item.status !== "Cancelled" &&
                                  item.status !== "Replaced" &&
                                  getItemRemainingQty(item) > 0 && (
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="h-6 w-6"
                                      onClick={() =>
                                        handleOpenUseStockDialog(item, index)
                                      }
                                      title="Kirim pakai Stok GA"
                                    >
                                      <PackageCheck className="h-3 w-3" />
                                    </Button>
                                  )}
                              </div>

                              {reportableRows.has(index) && (
                                <ReportMismatchButton
                                  onClick={() => setReportRow(index)}
                                />
                              )}

                              {(() => {
                                const linkedPos = item.part_number
                                  ? poBreakdown[item.part_number] || []
                                  : [];
                                if (linkedPos.length === 0) return null;
                                const cumulativeQty = linkedPos.reduce(
                                  (sum, entry) => sum + (entry.qty || 0),
                                  0,
                                );
                                const requestedQty = Number(item.qty) || 0;
                                return (
                                  <div className="flex flex-col gap-1">
                                    <div className="flex flex-wrap gap-1">
                                      {linkedPos.map((entry, idx) => (
                                        <Link
                                          key={idx}
                                          href={
                                            entry.po_id
                                              ? `/purchase-order/${entry.po_id}`
                                              : `/purchase-order?search=${encodeURIComponent(
                                                  entry.kode_po,
                                                )}`
                                          }
                                          target="_blank"
                                          rel="noopener noreferrer"
                                        >
                                          <Badge
                                            variant="outline"
                                            className={cn(
                                              "text-[10px] h-5 px-1.5 font-mono cursor-pointer hover:opacity-75 transition-opacity",
                                              PO_REF_STATUS_COLORS[
                                                entry.po_status
                                              ] || PO_REF_STATUS_COLOR_DEFAULT,
                                            )}
                                          >
                                            {entry.kode_po} ({entry.qty})
                                          </Badge>
                                        </Link>
                                      ))}
                                    </div>
                                    <span
                                      className={cn(
                                        "text-[10px]",
                                        cumulativeQty >= requestedQty
                                          ? "text-emerald-600"
                                          : "text-amber-600",
                                      )}
                                    >
                                      Qty ter-PO: {cumulativeQty} /{" "}
                                      {requestedQty} {item.uom}
                                    </span>
                                  </div>
                                );
                              })()}

                              {item.stock_fulfillments &&
                                item.stock_fulfillments.length > 0 && (
                                  <span className="text-[10px] bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300 px-2 py-0.5 rounded-sm flex items-center gap-1 w-fit">
                                    <PackageCheck className="w-3 h-3" />
                                    {item.stock_fulfillments.reduce(
                                      (sum, e) => sum + (e.qty || 0),
                                      0,
                                    )}{" "}
                                    {item.uom} dari Stok GA
                                  </span>
                                )}

                              {/* Info kirim dari GA - bandingin sama bukti
                                  BAST sebelum upload */}
                              {item.delivery_info && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-xs border-amber-200 text-amber-700 hover:text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-300 dark:hover:text-amber-200 dark:hover:bg-amber-950/40"
                                  onClick={() => setDeliveryDetailItem(item)}
                                >
                                  <Truck className="mr-1 h-3 w-3" /> Lihat Detail
                                  Pengiriman
                                </Button>
                              )}

                              {item.status !== "Completed" &&
                                getRequesterReceivedQty(item) > 0 && (
                                  <span className="text-[10px] text-amber-600">
                                    Diterima {getRequesterReceivedQty(item)} /{" "}
                                    {Number(item.qty) || 0} {item.uom}
                                  </span>
                                )}

                              {item.status === "Completed" &&
                                wasConfirmedBeforeGa(item) && (
                                  <span className="text-[10px] text-muted-foreground">
                                    Dikonfirmasi langsung oleh requester
                                  </span>
                                )}

                              {isOwner &&
                                !isEditing &&
                                receiptStates[index]?.canConfirm && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs"
                                    onClick={() =>
                                      handleOpenReceiptDialog([index])
                                    }
                                  >
                                    <PackageCheck className="mr-1 h-3 w-3" />{" "}
                                    Konfirmasi Terima
                                  </Button>
                                )}

                              {item.bast_attachments &&
                                item.bast_attachments.length > 0 && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 text-xs border-emerald-200 text-emerald-700 hover:text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:text-emerald-200 dark:hover:bg-emerald-950/40"
                                    onClick={() => setBastDetailItem(item)}
                                  >
                                    <FileText className="mr-1 h-3 w-3" /> Lihat
                                    Bukti Terima
                                  </Button>
                                )}
                            </div>
                          </TableCell>

                          {isEditing && (
                            <TableCell>
                              <div className="flex gap-1">
                                <Button
                                  variant="outline"
                                  size="icon"
                                  onClick={() => handleOpenEditItemDialog(index)}
                                  disabled={actionLoading}
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="destructive"
                                  size="icon"
                                  onClick={() => removeItem(index)}
                                  disabled={actionLoading}
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                      <TableCell
                        colSpan={isEditing ? 8 : 7}
                        className="text-center text-muted-foreground h-24"
                      >
                        Tidak ada barang.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </Content>
        </div>

        <div
          className={cn(
            "col-span-12 space-y-6",
            isEditing ? "@4xl/form:col-span-4" : "lg:col-span-4",
          )}
        >
          <Content
            title="Tindakan"
            className={cn(isApprovalTurn && APPROVAL_TURN_RING)}
            cardAction={isApprovalTurn ? <ApprovalTurnBadge /> : undefined}
          >
            <div ref={approvalActionsRef} className="flex flex-col gap-2">
              {!isEditing && renderApprovalActions()}
              {isEditing && (
                <p className="text-sm text-center text-muted-foreground">
                  Simpan perubahan atau setujui untuk melanjutkan.
                  <br />
                  {isMyTurnForApproval && (
                    <strong>(Menyetujui akan menyimpan otomatis)</strong>
                  )}
                </p>
              )}
            </div>
          </Content>

          <Content id={MR_EDIT_TARGETS.approvals} title="Jalur Approval">
            {mr.approvals.length > 0 ? (
              <ul className="space-y-2">
                {mr.approvals.map((approver, index) => {
                  const isMyTurn =
                    isApprovalOpen &&
                    currentTurnIndex === index &&
                    (currentTurnIndex === 0 || allPreviousApproved);
                  return (
                    <li
                      key={index}
                      className={cn(
                        "flex flex-col gap-2 p-3 rounded-md transition-all",
                        isMyTurn && "bg-primary/10 ring-2 ring-primary/50",
                      )}
                    >
                      <ApprovalStepHeader
                        approver={approver}
                        statusBadge={getApprovalStatusBadge(approver.status)}
                      />
                      {isMyTurn &&
                        approver.status === "pending" &&
                        currentUser?.id !== approver.userid && (
                          <div className="flex justify-end">
                            <FollowupApprovalButton
                              resourceType="material_request"
                              resourceId={mr.id}
                              kode={mr.kode_mr}
                              approverId={approver.userid}
                              approverName={approver.nama}
                              followups={mr.followup_requests || []}
                              currentUserId={currentUser?.id || ""}
                              currentUserName={
                                userProfile?.nama || currentUser?.email || "User"
                              }
                              onUpdated={(updated) =>
                                setMr({ ...mr, followup_requests: updated })
                              }
                            />
                          </div>
                        )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground text-center">
                Jalur approval belum ditentukan oleh GA.
              </p>
            )}
          </Content>
          <Content id={MR_EDIT_TARGETS.attachments} title="Lampiran">
            {canUploadAttachment && (
              <div className="space-y-2 mb-4">
                <Label htmlFor="attachments">Tambah Lampiran</Label>
                <FileDropzone
                  camera
                  id="attachments"
                  multiple
                  disabled={actionLoading || isUploading}
                  onFiles={handleAttachmentUpload}
                />
                {isUploading && (
                  <div className="flex items-center text-sm text-muted-foreground">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />{" "}
                    Mengunggah...
                  </div>
                )}
              </div>
            )}
            {(mr.attachments || []).length > 0 ? (
              <ul className="space-y-2">
                {(mr.attachments as Attachment[]).map((file, index) => (
                  <li
                    key={index}
                    className="flex items-center justify-between gap-2"
                  >
                    <Link
                      href={resolveAttachmentUrl(file.url)}
                      target="_blank"
                      className="flex items-center gap-2 text-sm text-primary hover:underline min-w-0"
                    >
                      {file.is_link ? (
                        <Link2 className="h-4 w-4 flex-shrink-0" />
                      ) : (
                        <Paperclip className="h-4 w-4 flex-shrink-0" />
                      )}
                      <span className="truncate">{file.name}</span>
                      <ExternalLink className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                    </Link>
                    {canDeleteAttachment && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-6 w-6 flex-shrink-0"
                        disabled={actionLoading || isUploading}
                        onClick={() => removeAttachment(index)}
                        title="Hapus lampiran (admin)"
                      >
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Tidak ada lampiran.</p>
            )}

            {(() => {
              const bastAttachments = (mr.orders || []).flatMap(
                (orderItem) =>
                  (orderItem.bast_attachments || []).map((att, idx) => ({
                    ...att,
                    itemName: orderItem.name,
                    orderItem,
                    attIdx: idx,
                  })),
              );
              if (bastAttachments.length === 0) return null;
              return (
                <div className="mt-4 pt-4 border-t">
                  <Label className="text-sm text-muted-foreground">
                    Lampiran Bukti Penerimaan
                  </Label>
                  <ul className="space-y-2 mt-2">
                    {bastAttachments.map((att, i) => (
                      <li
                        key={i}
                        className="flex items-center justify-between text-sm p-2 bg-muted/50 rounded gap-2"
                      >
                        <Link
                          href={resolveAttachmentUrl(att.url)}
                          target="_blank"
                          className="flex items-center gap-2 text-primary hover:underline truncate min-w-0"
                        >
                          <FileText className="h-4 w-4 flex-shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </Link>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <Badge
                            variant="outline"
                            className="text-[10px] bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800"
                          >
                            Bukti Terima
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            {att.itemName}
                          </Badge>
                          {isOwner && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-6 w-6"
                              onClick={() =>
                                handleRemoveItemBast(att.orderItem, att.url)
                              }
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}
          </Content>
        </div>

        <div className="col-span-12">
          <DiscussionSection
            mrId={String(mr.id)}
            initialDiscussions={mr.discussions as Discussion[]}
          />
        </div>

        {isApprovalTurn && <ApprovalTurnSpacer />}
      </FormSummaryLayout>

      {/* Dialog Item (Updated with Part Number & Status Preservation) */}
      <Dialog open={openItemDialog} onOpenChange={setOpenItemDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingIndex !== null ? "Edit Order Item" : "Tambah Order Item"}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="space-y-2">
              <Label className="text-right">
                Cari Barang {editingIndex === null && "(Wajib)"}
              </Label>
              <BarangSearchCombobox onSelect={handleSelectBarang} />
              {orderItem.name && (
                <div className="text-xs text-muted-foreground mt-1 p-2 bg-muted rounded border [overflow-wrap:anywhere]">
                  Terpilih: <strong>{orderItem.name}</strong>
                  {orderItem.part_number && ` (${orderItem.part_number})`}
                </div>
              )}
              {isDuplicateItem && (
                <p className="text-xs text-destructive mt-1">
                  Barang ini sudah ada di daftar item. Edit item yang sudah
                  ada, jangan tambah duplikat.
                </p>
              )}
              {editingIndex !== null && !orderItem.barang_id && (
                <p className="text-xs text-amber-600 mt-1">
                  Item lama ini belum terhubung ke database barang. Cari &amp;
                  pilih di atas untuk menghubungkannya (opsional).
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
                className="col-span-3"
                value={orderItem.uom}
                onChange={(e) =>
                  setOrderItem({ ...orderItem, uom: e.target.value })
                }
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="estimasi_harga" className="text-right">
                Estimasi Harga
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
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="itemUrlDlg" className="text-right">
                Link Ref.
              </Label>
              <Input
                id="itemUrlDlg"
                type="url"
                className="col-span-3"
                value={orderItem.url}
                onChange={(e) =>
                  setOrderItem({ ...orderItem, url: e.target.value })
                }
                placeholder="(Opsional)"
              />
            </div>
            <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
              <Label htmlFor="itemNoteDlg" className="text-right">
                Catatan
              </Label>
              <Textarea
                id="itemNoteDlg"
                className="col-span-3"
                value={orderItem.note}
                onChange={(e) =>
                  setOrderItem({ ...orderItem, note: e.target.value })
                }
                placeholder="(Opsional)"
              />
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSaveOrUpdateItem}>
              {editingIndex !== null ? "Simpan Perubahan" : "Tambah"}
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
              {MR_LEVELS.filter((l) => l.group === "OPEN").map((level) => (
                <li key={level.value}>
                  <strong>{level.value}:</strong> {level.description}
                </li>
              ))}
            </ul>
            <h4 className="font-semibold">
              Level CLOSE (Barang Sudah Diterima Site)
            </h4>
            <ul className="list-disc pl-5 space-y-2 text-sm">
              {MR_LEVELS.filter((l) => l.group === "CLOSE").map((level) => (
                <li key={level.value}>
                  <strong>{level.value}:</strong> {level.description}
                </li>
              ))}
            </ul>
          </div>
          <DialogFooter>
            <Button onClick={() => setIsLevelInfoOpen(false)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Kelola Status & PO per Item */}
      <Dialog
        open={!!deliveryDetailItem}
        onOpenChange={(open) => !open && setDeliveryDetailItem(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Truck className="h-5 w-5" /> Detail Pengiriman
            </DialogTitle>
            <DialogDescription>
              {deliveryDetailItem?.name}
            </DialogDescription>
          </DialogHeader>
          {deliveryDetailItem?.delivery_info && (
            <div className="space-y-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Jenis Kirim</p>
                <p className="font-medium">
                  {getDeliveryTypeLabel(
                    deliveryDetailItem.delivery_info.delivery_type,
                  )}
                  {deliveryDetailItem.delivery_info.courier &&
                    ` - ${deliveryDetailItem.delivery_info.courier}`}
                </p>
              </div>
              {deliveryDetailItem.delivery_info.tracking_number && (
                <div>
                  <p className="text-xs text-muted-foreground">No. Resi</p>
                  <p className="font-medium">
                    {deliveryDetailItem.delivery_info.tracking_number}
                  </p>
                </div>
              )}
              <div>
                <p className="text-xs text-muted-foreground">Qty Dikirim</p>
                <p className="font-medium">
                  {deliveryDetailItem.delivery_info.qty_sent}{" "}
                  {deliveryDetailItem.uom}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Tanggal Kirim</p>
                <p className="font-medium">
                  {formatDateWithTime(deliveryDetailItem.delivery_info.sent_at)}
                </p>
              </div>
              {deliveryDetailItem.delivery_info.note && (
                <div>
                  <p className="text-xs text-muted-foreground">Catatan</p>
                  <p className="italic">
                    &quot;
                    <NoteWithLinks text={deliveryDetailItem.delivery_info.note} />
                    &quot;
                  </p>
                </div>
              )}
              {deliveryDetailItem.delivery_info.attachments &&
                deliveryDetailItem.delivery_info.attachments.length > 0 && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">
                      Lampiran Bukti Kirim
                    </p>
                    <div className="flex flex-col gap-1">
                      {deliveryDetailItem.delivery_info.attachments.map(
                        (att, i) => (
                          <Link
                            key={i}
                            href={resolveAttachmentUrl(att.url)}
                            target="_blank"
                            className="hover:underline flex items-center gap-1 text-primary"
                          >
                            <FileText className="w-3 h-3" />
                            {att.name}
                          </Link>
                        ),
                      )}
                    </div>
                  </div>
                )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeliveryDetailItem(null)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Bukti Terima (BAST) per Item */}
      <Dialog
        open={!!bastDetailItem}
        onOpenChange={(open) => !open && setBastDetailItem(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" /> Bukti Terima Barang
            </DialogTitle>
            <DialogDescription>{bastDetailItem?.name}</DialogDescription>
          </DialogHeader>
          <ul className="space-y-2">
            {bastDetailItem?.bast_attachments?.map((att, idx) => (
              <li
                key={idx}
                className="flex items-center justify-between text-sm p-2 bg-muted/50 rounded"
              >
                <Link
                  href={resolveAttachmentUrl(att.url)}
                  target="_blank"
                  className="flex items-center gap-2 text-primary hover:underline truncate min-w-0"
                >
                  <FileText className="h-4 w-4 flex-shrink-0" />
                  <span className="truncate">{att.name}</span>
                  <ExternalLink className="h-3 w-3 text-muted-foreground flex-shrink-0" />
                </Link>
                {isOwner && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 flex-shrink-0"
                    onClick={() =>
                      bastDetailItem &&
                      handleRemoveItemBast(bastDetailItem, att.url)
                    }
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBastDetailItem(null)}>
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isItemStatusOpen} onOpenChange={setIsItemStatusOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Kelola Status & PO Barang</DialogTitle>
            <DialogDescription>
              Ubah status barang{" "}
              <strong>{selectedItemForStatus?.name}</strong> secara manual,
              atau cek PO mana saja yang sudah meng-cover item ini.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            {selectedItemForStatus && !selectedItemForStatus.part_number && (
              <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                <AlertTriangle className="h-4 w-4 flex-shrink-0 mt-0.5" />
                <p>
                  Barang ini tidak punya Part Number, sehingga info Breakdown PO
                  &amp; Link PO Manual di bawah tidak bisa ditampilkan. Kalau
                  ini seharusnya barang dari Master Data, perbaiki Part
                  Number-nya lewat &quot;{isAdmin ? "Edit MR" : "Edit Rincian"}&quot; di
                  halaman ini.
                </p>
              </div>
            )}
            {selectedItemForStatus?.level && (
              <div className="flex items-center justify-between rounded-md border p-3">
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Level
                  </p>
                  <ItemLevelBadge
                    level={selectedItemForStatus.level}
                    className="mt-1 text-xs px-2 py-0.5"
                  />
                </div>
                {canTogglePaymentIssue &&
                  (selectedItemForStatus.level === "Open 3A" ||
                    selectedItemForStatus.level === "Open 3B") && (
                    <Button
                      size="sm"
                      variant={
                        selectedItemForStatus.level === "Open 3B"
                          ? "destructive"
                          : "outline"
                      }
                      disabled={savingItemStatus}
                      onClick={handleTogglePaymentIssue}
                    >
                      {selectedItemForStatus.level === "Open 3B"
                        ? "Lepas Payment Issue"
                        : "Tandai Payment Issue"}
                    </Button>
                  )}
              </div>
            )}

            {selectedItemForStatus?.part_number && (
              <div className="rounded-md border p-3 space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  PO Terhubung
                </p>
                {(poBreakdown[selectedItemForStatus.part_number] || [])
                  .length > 0 ? (
                  <>
                    <ul className="space-y-1 text-sm">
                      {poBreakdown[selectedItemForStatus.part_number].map(
                        (entry, idx) => (
                          <li
                            key={idx}
                            className="flex items-center justify-between gap-2"
                          >
                            <Link
                              href={`/purchase-order?search=${encodeURIComponent(
                                entry.kode_po,
                              )}`}
                              className="hover:underline flex items-center gap-1"
                              target="_blank"
                            >
                              <LinkIcon className="w-3 h-3" />
                              {entry.kode_po}
                              {entry.is_manual && (
                                <Badge
                                  variant="outline"
                                  className="text-[9px] px-1 py-0 font-normal"
                                >
                                  manual
                                </Badge>
                              )}
                            </Link>
                            <span className="flex items-center gap-1 text-muted-foreground">
                              {entry.qty} {selectedItemForStatus.uom} •{" "}
                              {entry.po_status}
                              {entry.is_manual && (
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  className="h-5 w-5"
                                  disabled={savingManualLink}
                                  onClick={() =>
                                    handleRemoveManualLink(entry.kode_po)
                                  }
                                  title="Hapus link manual ini"
                                >
                                  <X className="h-3 w-3 text-destructive" />
                                </Button>
                              )}
                            </span>
                          </li>
                        ),
                      )}
                    </ul>
                    <p className="text-xs text-muted-foreground pt-1 border-t">
                      Total ter-PO:{" "}
                      {poBreakdown[selectedItemForStatus.part_number].reduce(
                        (sum, entry) => sum + (entry.qty || 0),
                        0,
                      )}{" "}
                      / {Number(selectedItemForStatus.qty) || 0}{" "}
                      {selectedItemForStatus.uom}
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Belum ada PO yang meng-cover item ini.
                  </p>
                )}
              </div>
            )}

            {selectedItemForStatus?.part_number && (
              <div className="rounded-md border p-3 space-y-2">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  Link Manual ke PO
                </p>
                <p className="text-xs text-muted-foreground">
                  Digunakan jika barang yang dibeli disubstitusi/diganti saat
                  pembelian (part_number PO berbeda dari part_number MR ini),
                  sehingga tidak terdeteksi otomatis.
                </p>
                <div className="flex gap-2">
                  <SearchableSelect
                    value={manualLinkPoCode}
                    onValueChange={setManualLinkPoCode}
                  >
                    <SearchableSelectTrigger className="flex-1">
                      <SearchableSelectValue placeholder="Pilih PO..." />
                    </SearchableSelectTrigger>
                    <SearchableSelectContent>
                      {posForMr.length === 0 && (
                        <div className="px-2 py-1.5 text-xs text-muted-foreground">
                          Belum ada PO di MR ini.
                        </div>
                      )}
                      {posForMr.map((po) => (
                        <SearchableSelectItem key={po.id} value={po.kode_po}>
                          {po.kode_po} ({po.status})
                        </SearchableSelectItem>
                      ))}
                    </SearchableSelectContent>
                  </SearchableSelect>
                  <Input
                    type="number"
                    min="1"
                    placeholder="Qty"
                    className="w-24"
                    value={manualLinkQty}
                    onChange={(e) => setManualLinkQty(e.target.value)}
                  />
                  <Button
                    size="sm"
                    onClick={handleAddManualLink}
                    disabled={savingManualLink}
                  >
                    {savingManualLink ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      "Tambah"
                    )}
                  </Button>
                </div>
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="item-status">Status Barang</Label>
              <SearchableSelect
                value={itemStatusForm.status}
                onValueChange={(val) =>
                  setItemStatusForm({ ...itemStatusForm, status: val })
                }
              >
                <SearchableSelectTrigger id="item-status">
                  <SearchableSelectValue placeholder="Pilih Status" />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  {Object.entries(MR_ITEM_STATUS_LABELS).map(
                    ([key, label]) => (
                      <SearchableSelectItem key={key} value={key}>
                        {label}
                      </SearchableSelectItem>
                    ),
                  )}
                </SearchableSelectContent>
              </SearchableSelect>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="item-status-note">Catatan / Alasan</Label>
              <Textarea
                id="item-status-note"
                placeholder="Contoh: Stok habis, diganti dengan tipe X..."
                value={itemStatusForm.note}
                onChange={(e) =>
                  setItemStatusForm({
                    ...itemStatusForm,
                    note: e.target.value,
                  })
                }
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsItemStatusOpen(false)}
              disabled={savingItemStatus}
            >
              Batal
            </Button>
            <Button onClick={handleSaveItemStatus} disabled={savingItemStatus}>
              {savingItemStatus && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Simpan Perubahan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Kirim pakai Stok GA - penuhi item "Open 2" langsung dari
          ga_stocks tanpa PO/approval/info pengiriman/BAST. */}
      <Dialog open={isUseStockOpen} onOpenChange={setIsUseStockOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kirim pakai Stok GA</DialogTitle>
            <DialogDescription>
              Penuhi <strong>{selectedItemForStock?.name}</strong> langsung
              dari Stok GA - tidak perlu PO, approval, atau info pengiriman.
              Qty yang dipakai langsung dianggap selesai.
            </DialogDescription>
          </DialogHeader>
          {loadingStockForItem ? (
            <div className="flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : !stockForItem || stockForItem.quantity <= 0 ? (
            <p className="text-sm text-muted-foreground py-4">
              Tidak ada Stok GA untuk barang ini di perusahaan {mr?.company_code}.
            </p>
          ) : (
            selectedItemForStock && (
              <div className="space-y-4 py-2">
                <div className="grid grid-cols-2 gap-4 text-sm [&>*]:min-w-0">
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Stok Tersedia
                    </p>
                    <p className="font-semibold">
                      {stockForItem.quantity} {selectedItemForStock.uom}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground text-xs">
                      Sisa Qty Dibutuhkan
                    </p>
                    <p className="font-semibold">
                      {getItemRemainingQty(selectedItemForStock)}{" "}
                      {selectedItemForStock.uom}
                    </p>
                  </div>
                </div>
                <div>
                  <Label htmlFor="use-stock-qty">
                    Qty yang Dipakai <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="use-stock-qty"
                    type="number"
                    min={1}
                    max={Math.min(
                      stockForItem.quantity,
                      getItemRemainingQty(selectedItemForStock),
                    )}
                    value={useStockQty}
                    onChange={(e) => setUseStockQty(e.target.value)}
                    className="mt-2"
                    disabled={savingStockUsage}
                  />
                </div>
              </div>
            )
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsUseStockOpen(false)}
              disabled={savingStockUsage}
            >
              Batal
            </Button>
            <Button
              onClick={handleSaveStockUsage}
              disabled={
                savingStockUsage ||
                loadingStockForItem ||
                !stockForItem ||
                stockForItem.quantity <= 0
              }
            >
              {savingStockUsage && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Kirim
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <RequesterReceiptDialog
        open={isReceiptDialogOpen}
        onOpenChange={setIsReceiptDialogOpen}
        states={confirmableStates}
        preselectedIndices={receiptPreselected}
        submitting={submittingReceipt}
        onSubmit={handleSubmitReceipt}
      />
    </>
  );
}

// Status MR yang barangnya sedang berjalan - sebelum ini belum ada PO, sesudah
// ini tidak ada lagi yang perlu dikerjakan requester.
const RECEIPT_ACTIVE_MR_STATUSES = [
  "Waiting PO",
  "On Process",
  PO_STATUS_PENDING_RECEIVE,
  PO_STATUS_PARTIAL_RECEIVE,
];

// Memberi tahu requester langkah berikutnya, supaya status dokumen yang belum
// bergerak tidak terbaca sebagai jalan buntu.
const RequesterReceiptBanner = ({
  mrStatus,
  states,
  onConfirm,
}: {
  mrStatus: string;
  states: ReceiptItemState[];
  onConfirm: () => void;
}) => {
  if (!RECEIPT_ACTIVE_MR_STATUSES.includes(mrStatus)) return null;

  const confirmableCount = states.filter((s) => s.canConfirm).length;
  const waiting = new Map<string, number>();
  for (const state of states) {
    if (state.stage === "done" || state.stage === "closed") continue;
    waiting.set(state.message, (waiting.get(state.message) || 0) + 1);
  }
  // Posisi barang yang belum bisa dikonfirmasi sudah tampil di Lacak MR.
  if (waiting.size === 0 || confirmableCount === 0) return null;

  return (
    <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/40">
      <div className="flex items-start gap-3 min-w-0">
        <Truck className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div className="min-w-0">
          <p className="text-sm font-medium">
            Barang sudah sampai? Anda bisa langsung mengonfirmasi
          </p>
          <p className="text-xs text-muted-foreground">
            Tidak perlu menunggu proses GA atau status pembayaran PO.
          </p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {[...waiting].map(([message, count]) => (
              <li key={message}>
                {count} barang: {message}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <Button className="shrink-0" onClick={onConfirm}>
        <PackageCheck className="mr-2 h-4 w-4" /> Konfirmasi Barang Diterima
      </Button>
    </div>
  );
};

const DetailMRSkeleton = () => (
  <>
    <div className="col-span-12">
      <Skeleton className="h-12 w-1/2" />
    </div>
    <Content className="col-span-12 lg:col-span-8">
      <Skeleton className="h-64 w-full" />
    </Content>
    <Content className="col-span-12 lg:col-span-4">
      <Skeleton className="h-64 w-full" />
    </Content>
  </>
);

export default function DetailMRPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const resolvedParams = use(params);
  return (
    <Suspense fallback={<DetailMRSkeleton />}>
      <DetailMRPageContent params={resolvedParams} />
    </Suspense>
  );
}

const InfoItem = ({
  icon: Icon,
  label,
  value,
  isBlock = false,
}: {
  icon: React.ElementType;
  label: string;
  value: React.ReactNode;
  isBlock?: boolean;
}) => (
  <div
    className={cn(
      isBlock ? "flex flex-col gap-1" : "grid grid-cols-3 gap-x-2 items-start",
    )}
  >
    <div className="text-sm text-muted-foreground col-span-1 flex items-center gap-2 mt-0.5">
      <Icon className="h-4 w-4 flex-shrink-0" />
      {label}
    </div>
    <div className="min-w-0 text-sm font-semibold col-span-2 whitespace-pre-wrap [overflow-wrap:anywhere]">
      {value}
    </div>
  </div>
);
