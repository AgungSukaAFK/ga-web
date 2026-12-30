// src/app/(With Sidebar)/purchase-order/edit/PoEditForm.tsx
//
// Form edit PO yang dipakai bersama oleh:
// - mode "user"  -> purchase-order/edit/[id] (dibuka dari detail PO)
// - mode "admin" -> po-management/edit/[id] (Manajemen PO)
// Fitur & perhitungan (PPN/PPH/DP, lampiran, PO Aset) sama persis di kedua
// mode; mode admin cuma menambah kontrol khusus admin: ubah Status PO, ubah
// status Jalur Approval, edit bebas nama/UoM item, dan ubah segmen
// departemen/lokasi pada kode PO.

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Content } from "@/components/content";
import { Button } from "@/components/ui/button";
import { FileDropzone } from "@/components/file-dropzone";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  RichMentionEditor,
  RichMentionEditorHandle,
} from "@/components/rich-mention-editor";
import { parseRichValue, stringifyRichContent } from "@/lib/rich-content";
import { RichContentView } from "@/components/rich-content-view";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/lib/toast";
import {
  fetchPurchaseOrderById,
  updatePurchaseOrder,
} from "@/services/purchaseOrderService";
import {
  applyMrSyncPlan,
  planMrSyncForPoEdit,
  syncRenamedPoCodeToMr,
} from "@/services/mrPoSyncService";
import { formatDateWithTime, formatCurrency } from "@/lib/utils";
import { getCodeIdentifierOptions } from "@/services/mrService";
import { withAssetMarker } from "@/lib/poAssetMarker";
import {
  extractIdentifierFromMrCode,
  getPoIdentifier,
  renamePoInOrders,
  withPoIdentifier,
} from "@/lib/poCode";
import { lineTotal, moneyEquals, roundMoney, sumMoney } from "@/lib/money";
import { computePoFinancials, poSubtotal } from "@/lib/po-calc";
import {
  AlertTriangle,
  Loader2,
  Save,
  Trash2,
  CircleUser,
  Building,
  Tag,
  DollarSign,
  Info,
  Truck,
  Building2,
  Link as LinkIcon,
  Paperclip,
  ChevronsUpDown,
  Plus,
  Eye,
  ArrowLeftRight,
  FileText,
  Edit as EditIcon,
  ExternalLink,
  Undo2,
} from "lucide-react";
import { hasReturnLedger } from "@/lib/poReturn";
import { createClient } from "@/lib/supabase/client";
import { User } from "@supabase/supabase-js";
import { logActivity } from "@/services/logService";
import { diffPoChanges } from "@/lib/document-change-log";
import { removeAttachmentVps } from "@/services/storageService";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import {
  resolveAttachmentUrl,
  getAttachmentSizeError,
  getUploadErrorMessage,
} from "@/lib/attachments";
import { BarangSearchCombobox } from "../BarangSearchCombobox";
import {
  PurchaseOrderDetail,
  POItem,
  Barang,
  PurchaseOrderPayload,
  Attachment,
  Approval,
  Order,
  Vendor,
  PoConversionRecord,
} from "@/type";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import { Checkbox } from "@/components/ui/checkbox";
import { CurrencyInput } from "@/components/ui/currency-input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Combobox, ComboboxData } from "@/components/combobox";
import { searchVendors } from "@/services/vendorService";
import {
  VendorQuickEditDialog,
  toStoredVendorDetails,
} from "@/components/vendor-quick-edit-dialog";
import {
  VendorReturnBadge,
  VendorReturnHint,
  useVendorReturnStats,
} from "@/components/po-return/VendorReturnIndicator";
import {
  APPROVAL_TYPE_RECEIVER,
  DOC_STATUS_CANCELLED,
  isMarketplaceVendor,
} from "@/type/enum";
import { AdminDocumentActionsMenu } from "@/components/admin-document-actions/AdminDocumentActionsMenu";
import {
  applyAdminPoApprovalEffects,
  computePoStatusAfterApprovalChange,
  isPoStatusBehindApprovals,
  planAdminPoApprovalUpdate,
} from "@/services/adminApprovalOverrideService";
import { AdminApprovalNote } from "@/components/admin-approval-note";
import { UserAvatar } from "@/components/user-avatar";
import {
  FormSummaryLayout,
  useUnsavedChanges,
  type FormSummaryCheck,
} from "@/components/form-summary-panel";

export type PoEditMode = "user" | "admin";

// --- KONFIGURASI PPH ---
const PPH_OPTIONS = [
  { label: "Tidak Ada PPH", value: "none", rate: 0 },
  { label: "PPH 21 (NPWP) - 1%", value: "pph21_npwp", rate: 1.0 },
  { label: "PPH 21 (Tanpa NPWP) - 1.5%", value: "pph21_non_npwp", rate: 1.5 },
  { label: "PPH 23 (NPWP) - 2%", value: "pph23_npwp", rate: 2.0 },
  { label: "PPH 23 (Tanpa NPWP) - 4%", value: "pph23_non_npwp", rate: 4.0 },
];

// --- Khusus mode admin ---
const dataUoM: ComboboxData = [
  { label: "Pcs", value: "Pcs" },
  { label: "Unit", value: "Unit" },
  { label: "Set", value: "Set" },
  { label: "Box", value: "Box" },
  { label: "Rim", value: "Rim" },
  { label: "Roll", value: "Roll" },
];

const PO_STATUS_OPTIONS: PurchaseOrderPayload["status"][] = [
  "Pending Validation",
  "Pending Approval",
  "Pending Payment",
  "Pending Receive",
  "Partial Receive",
  "Full Received",
  "Rejected",
  "Draft",
  "Ordered",
];
const APPROVAL_STATUS_OPTIONS: Approval["status"][] = [
  "pending",
  "approved",
  "rejected",
];

type DpBpShippingType = "ship_after_dp" | "ship_after_full_payment";

// Komponen helper kecil untuk menampilkan info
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
    className={
      isBlock
        ? "flex flex-col gap-1"
        : "grid grid-cols-[max-content_1fr] gap-x-3 items-start"
    }
  >
    <dt className="text-sm text-muted-foreground flex items-center gap-2 mt-0.5 whitespace-nowrap">
      <Icon className="h-4 w-4 flex-shrink-0" />
      {label}
    </dt>
    <dd className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{value}</dd>
  </div>
);

// --- Vendor Search Component ---
function VendorSearchCombobox({
  poForm,
  setPoForm,
  onVendorSelected,
  onQuickEdit,
}: {
  poForm: any;
  setPoForm: React.Dispatch<React.SetStateAction<any>>;
  // Dipanggil begitu user MEMILIH vendor (bukan pas initial load) - dipakai
  // parent buat auto-set default PPN (marketplace = 0%, lainnya = inclusive
  // 11%). Taruh di sini (bukan useEffect watching vendor_id) supaya gak
  // ke-trigger pas data lama di-load ulang.
  onVendorSelected?: (vendor: Vendor) => void;
  onQuickEdit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [results, setResults] = useState<Vendor[]>([]);
  // Riwayat retur 12 bulan per vendor di hasil pencarian (badge "N retur").
  const returnStats = useVendorReturnStats(results.map((v) => v.id));

  useEffect(() => {
    const handler = setTimeout(() => {
      searchVendors(searchQuery).then(setResults);
    }, 300);
    return () => clearTimeout(handler);
  }, [searchQuery]);

  const handleSelect = (vendor: Vendor) => {
    setPoForm((prev: any) => ({
      ...prev,
      vendor_details: toStoredVendorDetails(vendor),
    }));
    onVendorSelected?.(vendor);
    setOpen(false);
    setSearchQuery("");
  };

  return (
    <div className="space-y-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between"
            title={poForm.vendor_details?.nama_vendor}
          >
            <span className="min-w-0 truncate">
              {poForm.vendor_details?.nama_vendor ||
                "Cari Nama atau Kode Vendor..."}
            </span>
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[min(400px,calc(100vw-2rem))] p-0"
          align="start"
        >
          <Command shouldFilter={false}>
            <CommandInput
              placeholder="Ketik untuk mencari vendor..."
              value={searchQuery}
              onValueChange={setSearchQuery}
            />
            <CommandList>
              {results.length === 0 && searchQuery.length > 0 && (
                <CommandEmpty>Vendor tidak ditemukan.</CommandEmpty>
              )}
              <CommandGroup>
                {results.map((vendor) => (
                  <CommandItem
                    key={vendor.id}
                    value={String(vendor.id)}
                    onSelect={() => handleSelect(vendor)}
                  >
                    <div className="flex flex-col">
                      <span className="font-semibold [overflow-wrap:anywhere]">
                        {vendor.nama_vendor}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        {vendor.kode_vendor}
                        <VendorReturnBadge stat={returnStats.get(vendor.id)} />
                      </span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {poForm.vendor_details && !poForm.vendor_details.tipe_vendor && (
        <p className="text-xs font-medium text-red-600 dark:text-red-400">
          Vendor ini belum diset Tipe Vendor-nya (HO/Branch/Site).{" "}
          <button
            type="button"
            onClick={onQuickEdit}
            className="underline underline-offset-2"
          >
            Lengkapi sekarang
          </button>
        </p>
      )}
      <VendorReturnHint
        vendorId={poForm.vendor_details?.vendor_id}
        vendorName={poForm.vendor_details?.nama_vendor}
      />
    </div>
  );
}

// Daftar lampiran satu jenis (dipakai Lampiran PO / Finance / Purchasing).
function AttachmentList({
  items,
  allAttachments,
  emptyText,
  disabled,
  onRemove,
  showTypeBadge = false,
}: {
  items: Attachment[];
  allAttachments: Attachment[];
  emptyText: string;
  disabled: boolean;
  onRemove: (index: number) => void;
  showTypeBadge?: boolean;
}) {
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground text-center pt-2">
        {emptyText}
      </p>
    );
  }
  return (
    <ul className="space-y-2 mt-2">
      {items.map((att) => {
        const originalIndex = allAttachments.findIndex((a) => a.url === att.url);
        if (originalIndex === -1) return null;
        return (
          <li
            key={originalIndex}
            className="flex items-center justify-between gap-2 text-sm p-2 bg-muted/50 rounded"
          >
            <div className="flex min-w-0 items-center gap-2">
              {showTypeBadge && (
                <Badge variant="outline" className="shrink-0 text-[10px]">
                  {att.type === "invoice" ? "Invoice" : "Quotation"}
                </Badge>
              )}
              <a
                href={resolveAttachmentUrl(att.url)}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-w-0 items-center gap-2 hover:underline text-primary"
              >
                <Paperclip className="h-4 w-4 flex-shrink-0" />
                <span className="truncate">{att.name}</span>
              </a>
            </div>
            <Button
              variant="ghost"
              size="icon"
              className="h-6 w-6 flex-shrink-0"
              onClick={() => onRemove(originalIndex)}
              disabled={disabled}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function PoEditForm({ poId, mode }: { poId: number; mode: PoEditMode }) {
  const router = useRouter();
  const isAdmin = mode === "admin";
  const notesEditorRef = useRef<RichMentionEditorHandle>(null);

  const [poForm, setPoForm] = useState<PurchaseOrderDetail | null>(null);
  // Snapshot jenis PO (Aset/Biasa) + kode_po saat halaman dimuat, buat dicatat
  // ke riwayat aktivitas kalau jenisnya diubah di halaman ini.
  const originalAssetRef = useRef<{ is_asset: boolean; kode_po: string } | null>(
    null,
  );
  // Approvals & status PO saat dimuat - pembanding override approval admin
  // (lihat planAdminPoApprovalUpdate).
  const approvalBaselineRef = useRef<{
    approvals: Approval[];
    status: string;
  } | null>(null);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [isUploadingPO, setIsUploadingPO] = useState(false);
  const [isUploadingFinance, setIsUploadingFinance] = useState(false);
  const [isUploadingPurchasing, setIsUploadingPurchasing] = useState(false);
  // Jenis lampiran yang mau diupload ke "Lampiran Purchasing" - wajib
  // dipilih dulu (Quotation/Invoice) sebelum file bisa diunggah.
  const [purchasingAttachmentType, setPurchasingAttachmentType] = useState<
    "quotation" | "invoice" | ""
  >("");
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Dialog States
  const [isVendorQuickEditOpen, setIsVendorQuickEditOpen] = useState(false);
  const [isReplaceDialogOpen, setIsReplaceDialogOpen] = useState(false);
  const [replacingIndex, setReplacingIndex] = useState<number | null>(null);
  const [isAddItemDialogOpen, setIsAddItemDialogOpen] = useState(false);
  const [isViewItemOpen, setIsViewItemOpen] = useState(false);
  const [viewItemIndex, setViewItemIndex] = useState<number | null>(null);
  const [historyViewIndex, setHistoryViewIndex] = useState<number | null>(null);
  // Data saat form dibuka, pembanding rincian Riwayat Aktivitas.
  const changeBaselineRef = useRef<Record<string, any> | null>(null);
  // Edit UoM/qty/harga item (khusus admin). Nama & part number harus sesuai
  // master barang, jadi cuma bisa diganti lewat Konversi Barang.
  const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
  const [itemFormData, setItemFormData] = useState<POItem>({
    barang_id: 0,
    part_number: "",
    name: "",
    qty: 1,
    uom: "Pcs",
    price: 0,
    total_price: 0,
    vendor_name: "",
  });

  // Payment Term Logic
  const [paymentTermType, setPaymentTermType] = useState("Termin");
  const [paymentTermDays, setPaymentTermDays] = useState("30");
  const [dpPercentage, setDpPercentage] = useState<number>(30);
  // Varian pengiriman khusus DP & Pelunasan. PO lama yang belum punya nilai
  // (null) diperlakukan "kirim setelah pelunasan" - sama dengan tafsiran di
  // purchase-order/[id]/page.tsx.
  const [dpBpShippingType, setDpBpShippingType] = useState<DpBpShippingType>(
    "ship_after_full_payment",
  );

  // Tax States
  const [taxMode, setTaxMode] = useState<"percentage" | "manual">("percentage");
  const [taxPercentage, setTaxPercentage] = useState<number>(11);
  const [isTaxIncluded, setIsTaxIncluded] = useState<boolean>(false);

  // PPH State
  const [pphType, setPphType] = useState<string>("none");

  const { dirty, resetBaseline } = useUnsavedChanges(poForm, !loading && !!poForm);
  // Dinaikkan setelah Aksi Admin berhasil - memuat ulang PO dari DB.
  const [reloadKey, setReloadKey] = useState(0);

  // Helper Cost Center Name
  const getCostCenterName = (mrData: any) => {
    if (!mrData) return "N/A";
    const cc = mrData.cost_centers;
    if (cc && typeof cc === "object" && "name" in cc) {
      return cc.name;
    }
    if (Array.isArray(cc) && cc.length > 0) {
      return cc[0].name;
    }
    return (
      mrData.cost_center ||
      `ID: ${mrData.cost_center_id} (Data tidak ditemukan)`
    );
  };

  useEffect(() => {
    const loadUser = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        if (isAdmin) router.push("/auth/login");
        return;
      }
      setCurrentUser(user);
      const { data: profile } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .single();
      if (isAdmin && (!profile || profile.role !== "admin")) {
        toast.error("Akses ditolak.");
        router.push("/dashboard");
        return;
      }
      setUserProfile(profile);
    };
    loadUser();
  }, [isAdmin, router]);

  useEffect(() => {
    if (isNaN(poId)) {
      setError("ID Purchase Order tidak valid.");
      setLoading(false);
      return;
    }

    fetchPurchaseOrderById(poId)
      .then((data) => {
        if (!data) {
          setError("Data PO tidak ditemukan.");
          setLoading(false);
          return;
        }
        const initialData = {
          ...data,
          attachments: Array.isArray(data.attachments) ? data.attachments : [],
          approvals: Array.isArray(data.approvals) ? data.approvals : [],
          vendor_details: data.vendor_details || {
            vendor_id: 0,
            kode_vendor: "",
            nama_vendor: "",
            alamat: "",
            contact_person: "",
            email: "",
          },
        };
        setPoForm(initialData as any);
        resetBaseline();
        changeBaselineRef.current = JSON.parse(JSON.stringify(initialData));
        originalAssetRef.current = {
          is_asset: !!initialData.is_asset,
          kode_po: initialData.kode_po,
        };
        approvalBaselineRef.current = {
          approvals: JSON.parse(JSON.stringify(initialData.approvals)),
          status: initialData.status,
        };

        // --- Init Payment Term ---
        if (initialData.payment_term) {
          if (initialData.payment_term.toLowerCase() === "cash") {
            setPaymentTermType("Cash");
            setPaymentTermDays("");
          } else if (initialData.payment_term.startsWith("DP")) {
            // Parse "DP 30% - Pelunasan 70%"
            setPaymentTermType("DP_BP");
            const match = initialData.payment_term.match(/DP (\d+)%/);
            if (match) setDpPercentage(parseInt(match[1]));
          } else {
            setPaymentTermType("Termin");
            const days = initialData.payment_term.match(/\d+/);
            setPaymentTermDays(days ? days[0] : "30");
          }
        }
        if (initialData.dp_bp_shipping_type) {
          setDpBpShippingType(initialData.dp_bp_shipping_type);
        }

        // --- Init PPH ---
        if (initialData.pph_type) {
          setPphType(initialData.pph_type);
        }

        // --- Init PPN ---
        if (initialData.ppn_rate != null) {
          // PO ini udah disimpan pakai field tax_included/ppn_rate yang
          // beneran ke-persist (bukan PO lama) - percaya langsung, gak
          // perlu nebak2 lagi kayak di bawah.
          setIsTaxIncluded(!!initialData.tax_included);
          setTaxMode("percentage");
          setTaxPercentage(initialData.ppn_rate);
        } else if (initialData.tax === 0 && initialData.items.length > 0) {
          // PO lama (dibuat sebelum ppn_rate ada) - tax 0 tapi ada item,
          // kemungkinan besar inclusive. Tetap nebak kayak sebelumnya.
          setIsTaxIncluded(true);
          setTaxMode("manual");
        } else {
          setIsTaxIncluded(false);
          const subtotalSaatLoad = poSubtotal(initialData.items);
          if (
            subtotalSaatLoad > 0 &&
            Math.abs((initialData.tax ?? 0) - subtotalSaatLoad * 0.11) < 1
          ) {
            setTaxMode("percentage");
            setTaxPercentage(11);
          } else {
            setTaxMode("manual");
          }
        }
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [poId, reloadKey]);

  // --- Logika Kalkulasi Pajak/Total ---
  useEffect(() => {
    if (!poForm) return;

    const selectedPph =
      PPH_OPTIONS.find((opt) => opt.value === pphType) || PPH_OPTIONS[0];

    setPoForm((prev) => {
      if (!prev) return null;
      // Subtotal -> DPP -> PPN -> PPh -> grand total (lib/po-calc.ts).
      // Mode manual: nominal PPN dari input user (prev.tax).
      const {
        tax: calculatedTax,
        pph_amount: pphAmount,
        total_price: grandTotal,
      } = computePoFinancials({
        items: prev.items,
        discount: prev.discount,
        postage: prev.postage,
        taxIncluded: isTaxIncluded,
        ppnRate: taxMode === "percentage" ? taxPercentage : null,
        manualTax: prev.tax,
        pphRate: selectedPph.rate,
      });

      // Update only if changed to avoid infinite loop. Nominal dibandingkan
      // setelah dibulatkan: nilai dari DB (mis. 20166.3) vs hasil hitung
      // tidak boleh dianggap "berubah" hanya karena sampah float.
      const newTax =
        taxMode !== "manual" || isTaxIncluded ? calculatedTax : prev.tax;
      const newPpnRate =
        isTaxIncluded || taxMode === "percentage" ? taxPercentage : null;

      if (
        !moneyEquals(prev.tax, newTax) ||
        !moneyEquals(prev.total_price, grandTotal) ||
        prev.pph_type !== (pphType === "none" ? null : pphType) ||
        !moneyEquals(prev.pph_amount, pphAmount) ||
        prev.tax_included !== isTaxIncluded ||
        prev.ppn_rate !== newPpnRate
      ) {
        return {
          ...prev,
          tax: newTax,
          total_price: grandTotal,
          pph_type: pphType === "none" ? null : pphType,
          pph_rate: selectedPph.rate,
          pph_amount: pphAmount,
          tax_included: isTaxIncluded,
          ppn_rate: newPpnRate,
        };
      }
      return prev;
    });
  }, [
    poForm?.items,
    poForm?.discount,
    poForm?.postage,
    taxMode,
    taxPercentage,
    isTaxIncluded,
    pphType,
  ]);

  // Handle Manual Tax Override
  useEffect(() => {
    if (!poForm || taxMode !== "manual" || isTaxIncluded) return;

    const selectedPph =
      PPH_OPTIONS.find((opt) => opt.value === pphType) || PPH_OPTIONS[0];
    const { total_price: grandTotal } = computePoFinancials({
      items: poForm.items,
      discount: poForm.discount,
      postage: poForm.postage,
      taxIncluded: false,
      ppnRate: null,
      manualTax: poForm.tax,
      pphRate: selectedPph.rate,
    });

    if (!moneyEquals(poForm.total_price, grandTotal)) {
      setPoForm((prev) => (prev ? { ...prev, total_price: grandTotal } : null));
    }
  }, [
    poForm?.tax,
    taxMode,
    isTaxIncluded,
    pphType,
    poForm?.items,
    poForm?.discount,
    poForm?.postage,
  ]);

  // Update Payment Term String (+ varian pengiriman DP & Pelunasan)
  useEffect(() => {
    if (!poForm) return;
    let newPaymentTerm = "";
    if (paymentTermType === "Cash") {
      newPaymentTerm = "Cash";
    } else if (paymentTermType === "Termin") {
      newPaymentTerm = `Termin ${paymentTermDays} Hari`;
    } else if (paymentTermType === "DP_BP") {
      const validDp = Math.min(100, Math.max(0, dpPercentage));
      const bp = 100 - validDp;
      newPaymentTerm = `DP ${validDp}% - Pelunasan ${bp}%`;
    }
    const newShippingType =
      paymentTermType === "DP_BP" ? dpBpShippingType : null;

    if (
      poForm.payment_term !== newPaymentTerm ||
      (poForm.dp_bp_shipping_type ?? null) !== newShippingType
    ) {
      setPoForm((p) =>
        p
          ? {
              ...p,
              payment_term: newPaymentTerm,
              dp_bp_shipping_type: newShippingType,
            }
          : null,
      );
    }
  }, [
    paymentTermType,
    paymentTermDays,
    dpPercentage,
    dpBpShippingType,
    poForm?.payment_term,
    poForm?.dp_bp_shipping_type,
  ]);

  const handleItemChange = (
    index: number,
    field: keyof POItem,
    value: string | number,
  ) => {
    if (!poForm) return;
    const newItems = [...poForm.items];
    const itemToUpdate = { ...newItems[index] };

    if (field === "qty" || field === "price")
      (itemToUpdate[field] as number) = Number(value) < 0 ? 0 : Number(value);
    else (itemToUpdate[field] as string) = String(value);

    itemToUpdate.total_price = lineTotal(itemToUpdate.qty, itemToUpdate.price);
    newItems[index] = itemToUpdate;
    setPoForm((prev) => (prev ? { ...prev, items: newItems } : null));
  };

  // Item baru WAJIB dipilih dari database barang (konsisten dengan halaman
  // buat MR/PO) - tidak ada opsi tambah item manual/blank.
  const handleAddItemFromDB = (barang: Barang) => {
    if (!poForm) return;
    setPoForm((prev) =>
      prev
        ? {
            ...prev,
            items: [
              ...prev.items,
              {
                barang_id: barang.id,
                part_number: barang.part_number,
                name: barang.part_name || "",
                qty: 1,
                uom: barang.uom || "Pcs",
                price: barang.last_purchase_price || 0,
                total_price: lineTotal(1, barang.last_purchase_price || 0),
                vendor_name: "",
                is_asset: barang.is_asset,
              },
            ],
          }
        : null,
    );
    setIsAddItemDialogOpen(false);
    toast.success("Barang ditambahkan ke PO.");
  };

  const removeItem = (index: number) => {
    if (!poForm) return;
    setPoForm((prev) =>
      prev
        ? { ...prev, items: prev.items.filter((_, i) => i !== index) }
        : null,
    );
  };

  const handleOpenReplaceDialog = (index: number) => {
    setReplacingIndex(index);
    setIsReplaceDialogOpen(true);
  };

  const handleOpenViewItemDialog = (index: number) => {
    setViewItemIndex(index);
    setIsViewItemOpen(true);
  };

  const handleReplaceItem = (barang: Barang) => {
    if (replacingIndex === null || !poForm || !currentUser) return;

    const newItems = [...poForm.items];
    const item = { ...newItems[replacingIndex] };
    if (barang.id === item.barang_id) {
      toast.error("Barang yang dipilih sama dengan barang saat ini.");
      return;
    }

    const conversionRecord: PoConversionRecord = {
      from_barang_id: item.barang_id || null,
      from_part_number: item.part_number || null,
      from_name: item.name,
      to_barang_id: barang.id,
      to_part_number: barang.part_number,
      to_name: barang.part_name || item.name,
      converted_at: new Date().toISOString(),
      converted_by: currentUser.id,
      converted_by_name: userProfile?.nama || currentUser.email || "Admin",
    };
    item.conversion_history = [
      ...(item.conversion_history || []),
      conversionRecord,
    ];

    item.barang_id = barang.id;
    item.part_number = barang.part_number;
    item.name = barang.part_name || item.name;
    item.uom = barang.uom || item.uom;
    item.is_asset = barang.is_asset;

    if (barang.last_purchase_price && barang.last_purchase_price > 0) {
      item.price = barang.last_purchase_price;
      item.total_price = lineTotal(item.qty, item.price);
      toast.success("Barang diganti & harga diperbarui.");
    } else {
      toast.success("Barang diganti (Harga tetap).");
    }
    newItems[replacingIndex] = item;

    setPoForm({ ...poForm, items: newItems });
    setIsReplaceDialogOpen(false);
    setReplacingIndex(null);
  };

  // --- Edit item (admin) ---
  const handleOpenEditItemDialog = (index: number) => {
    if (!poForm) return;
    setEditingItemIndex(index);
    setItemFormData(poForm.items[index]);
  };

  const handleSaveItemChanges = () => {
    if (!poForm || editingItemIndex === null) return;
    if (
      !itemFormData.name.trim() ||
      itemFormData.qty <= 0 ||
      !itemFormData.uom.trim() ||
      itemFormData.price < 0
    ) {
      toast.error("Data item tidak valid.");
      return;
    }
    const updatedItems = [...poForm.items];
    updatedItems[editingItemIndex] = {
      ...itemFormData,
      total_price: lineTotal(itemFormData.qty, itemFormData.price),
    };
    setPoForm({ ...poForm, items: updatedItems });
    setEditingItemIndex(null);
  };

  // --- Approval & Status (admin) ---
  const handleApprovalStatusChange = (
    index: number,
    newStatus: Approval["status"],
  ) => {
    if (!poForm || !Array.isArray(poForm.approvals)) return;
    const updatedApprovals = [...poForm.approvals];
    if (updatedApprovals[index]) {
      updatedApprovals[index] = { ...updatedApprovals[index], status: newStatus };
      // Status PO ikut jalur approval, dihitung dari kondisi saat dimuat
      // (sama seperti approver menekan Setujui/Tolak) - divalidasi ulang
      // saat simpan.
      const baseline = approvalBaselineRef.current;
      const nextStatus = baseline
        ? computePoStatusAfterApprovalChange({
            currentStatus: baseline.status,
            baselineApprovals: baseline.approvals,
            nextApprovals: updatedApprovals,
            receiveRecord: poForm.receive_record,
          })
        : poForm.status;
      setPoForm({
        ...poForm,
        approvals: updatedApprovals,
        status: nextStatus as PurchaseOrderPayload["status"],
      });
    }
  };

  const handlePoStatusChange = (newStatus: PurchaseOrderPayload["status"]) => {
    if (!poForm) return;
    setPoForm({ ...poForm, status: newStatus });
  };

  const handleSubmit = async () => {
    if (!poForm) return;
    // Validasi Vendor Utama
    if (!poForm.vendor_details || !poForm.vendor_details.vendor_id) {
      toast.error("Vendor Utama wajib dipilih.");
      return;
    }
    if (!poForm.vendor_details.tipe_vendor) {
      setIsVendorQuickEditOpen(true);
      return;
    }

    const payload: Partial<PurchaseOrderPayload> = {
      ...poForm,
      vendor_details: poForm.vendor_details!,
      attachments: Array.isArray(poForm.attachments) ? poForm.attachments : [],
    };

    // Hapus property relasi agar tidak dikirim ke Supabase update
    delete (payload as any).material_requests;
    delete (payload as any).users_with_profiles;
    delete (payload as any).created_at;
    delete (payload as any).updated_at;
    delete (payload as any).id;
    // Pembuat PO tidak diedit di form ini - hanya lewat Aksi Admin "Ganti
    // Pembuat PO" (RPC admin_change_po_creator). Jangan kirim nilai lama form:
    // ditolak trigger guard_po_creator_change kalau pembuatnya sudah diganti
    // selagi form terbuka.
    delete (payload as any).user_id;
    // Kolom workflow (pembayaran & penerimaan) tidak diedit di form ini -
    // jangan ditimpa nilai lama form kalau approver/GA memprosesnya selagi
    // form terbuka. Approvals & status: mode admin lewat
    // planAdminPoApprovalUpdate, mode user tidak menyentuhnya.
    delete payload.receive_record;
    delete payload.dp_paid;
    delete payload.bp_paid;
    delete payload.full_received_at;
    // Data retur diturunkan DB (0034_po_returns) - tidak pernah dari form.
    // Item PO yang punya riwayat retur terkunci: jangan kirim ulang supaya
    // tidak ditolak trigger guard_po_return karena beda format JSON.
    delete (payload as any).return_ledger;
    delete (payload as any).return_summary;
    if (hasReturnLedger(poForm)) delete payload.items;
    if (!isAdmin) {
      delete payload.approvals;
      delete payload.status;
      // Kolom aksi admin (batal & tutup sisa) - jangan ditimpa nilai lama form
      // kalau admin memprosesnya selagi form non-admin terbuka.
      delete (payload as any).cancelled_at;
      delete (payload as any).cancelled_by;
      delete (payload as any).cancel_reason;
      delete (payload as any).cancelled_from_status;
      delete (payload as any).refund_note;
      delete (payload as any).closed_remainder;
    }

    // Kode PO cuma dikirim kalau memang diubah di form ini (departemen/lokasi
    // atau penanda Aset), supaya tidak menimpa perubahan dari sesi lain.
    const oldKodePo = originalAssetRef.current?.kode_po ?? poForm.kode_po;
    const kodePoChanged = poForm.kode_po !== oldKodePo;
    if (!kodePoChanged) delete payload.kode_po;

    setActionLoading(true);
    const toastId = toast.loading(`Memperbarui PO...`);
    try {
      if (kodePoChanged) {
        const { data: current, error: codeError } = await createClient()
          .from("purchase_orders")
          .select("kode_po")
          .eq("id", poId)
          .single();
        if (codeError) throw codeError;
        if (current.kode_po !== oldKodePo) {
          throw new Error(
            `Kode PO sudah diubah jadi ${current.kode_po} oleh pengguna lain. Muat ulang halaman lalu coba lagi.`,
          );
        }
      }

      const approvalPlan =
        isAdmin && approvalBaselineRef.current && currentUser
          ? await planAdminPoApprovalUpdate(poId, {
              baselineApprovals: approvalBaselineRef.current.approvals,
              nextApprovals: poForm.approvals ?? [],
              baselineStatus: approvalBaselineRef.current.status,
              requestedStatus: poForm.status,
              actor: {
                userid: currentUser.id,
                nama: userProfile?.nama || currentUser.email || "Unknown",
              },
            })
          : null;
      if (approvalPlan) {
        Object.assign(payload, {
          approvals: approvalPlan.approvals,
          status: approvalPlan.status,
          ...approvalPlan.extraPayload,
        });
      }

      // Item MR ikut PO: barang dihapus/qty dikurangi -> item MR dilepas
      // (parsial / balik Menunggu PO), barang ditambah -> ditautkan. Divalidasi
      // dulu sebelum PO disimpan (qty diterima, kelebihan qty MR, dsb) - lihat
      // services/mrPoSyncService.ts.
      const mrSyncPlan = currentUser
        ? await planMrSyncForPoEdit(
            poId,
            poForm.items,
            (payload.status as string) ?? poForm.status,
            currentUser.id,
          )
        : null;
      if (mrSyncPlan?.blockers.length) {
        toast.error("PO tidak bisa disimpan", {
          id: toastId,
          description: mrSyncPlan.blockers.join(" "),
        });
        return;
      }

      await updatePurchaseOrder(poId, payload);

      // Item MR menyimpan kode PO sebagai teks. Ganti dulu di rencana sync
      // supaya status MR dihitung dengan kode baru.
      if (kodePoChanged && mrSyncPlan) {
        mrSyncPlan.orders = renamePoInOrders(
          mrSyncPlan.orders,
          oldKodePo,
          poForm.kode_po,
        );
      }

      if (mrSyncPlan && currentUser) {
        try {
          await applyMrSyncPlan(mrSyncPlan, {
            actorId: currentUser.id,
            actorName: `${isAdmin ? "Admin " : ""}${userProfile?.nama || currentUser.email || "Unknown"}`,
            source: `edit PO ${poForm.kode_po}`,
            writeOrders: true,
          });
        } catch (syncErr: any) {
          toast.warning("PO tersimpan, tapi item MR gagal disinkronkan", {
            description: syncErr.message,
          });
        }
        if (mrSyncPlan.warnings.length) {
          toast.warning(mrSyncPlan.warnings.join(" "));
        }
      }

      if (kodePoChanged && poForm.mr_id) {
        try {
          await syncRenamedPoCodeToMr(poForm.mr_id, oldKodePo, poForm.kode_po);
        } catch (syncErr: any) {
          toast.warning("PO tersimpan, tapi kode PO di item MR gagal diperbarui", {
            description: syncErr.message,
          });
        }
      }

      if (approvalPlan && currentUser) {
        await applyAdminPoApprovalEffects(approvalPlan, {
          poId,
          kodePo: poForm.kode_po,
          creatorId: poForm.user_id,
          actorId: currentUser.id,
          actorName: userProfile?.nama || currentUser.email || "Unknown",
        });
      }

      if (currentUser) {
        const actor = `${isAdmin ? "Admin " : ""}${userProfile?.nama || currentUser.email || "Unknown"}`;
        const changes = changeBaselineRef.current
          ? diffPoChanges(changeBaselineRef.current, {
              ...poForm,
              ...payload,
            })
          : [];
        if (changes.length > 0) {
          await logActivity(
            currentUser.id,
            "UPDATE_PO",
            "purchase_order",
            String(poId),
            `${actor} mengubah ${changes.length} data Purchase Order ${poForm.kode_po}`,
            { changes, mode },
          );
        }
        const original = originalAssetRef.current;
        if (original && original.is_asset !== !!poForm.is_asset) {
          const label = (isAsset: boolean) => (isAsset ? "PO Aset" : "PO Biasa");
          await logActivity(
            currentUser.id,
            "CHANGE_PO_TYPE",
            "purchase_order",
            String(poId),
            `${actor} mengubah jenis PO dari ${label(original.is_asset)} (${original.kode_po}) menjadi ${label(!!poForm.is_asset)} (${poForm.kode_po})`,
            {
              before: { is_asset: original.is_asset, kode_po: original.kode_po },
              after: { is_asset: !!poForm.is_asset, kode_po: poForm.kode_po },
            },
          );
        }
        // Ganti jenis PO sudah mencatat kode lama/barunya di atas; log ini
        // untuk perubahan segmen departemen/lokasi.
        const oldIdentifier = getPoIdentifier(oldKodePo);
        const newIdentifier = getPoIdentifier(poForm.kode_po);
        if (kodePoChanged && oldIdentifier !== newIdentifier) {
          const description = `${actor} mengubah kode PO dari ${oldKodePo} menjadi ${poForm.kode_po}`;
          const metadata = {
            po_id: poId,
            old_kode_po: oldKodePo,
            new_kode_po: poForm.kode_po,
          };
          await logActivity(
            currentUser.id,
            "CHANGE_PO_CODE",
            "purchase_order",
            String(poId),
            description,
            metadata,
          );
          if (poForm.mr_id) {
            await logActivity(
              currentUser.id,
              "CHANGE_PO_CODE",
              "material_request",
              String(poForm.mr_id),
              description,
              metadata,
            );
          }
        }
        if (poForm.mr_id && changes.length > 0) {
          await logActivity(
            currentUser.id,
            "UPDATE_PO",
            "material_request",
            String(poForm.mr_id),
            `${actor} mengubah ${changes.length} data Purchase Order ${poForm.kode_po} yang terkait MR ini`,
            { po_id: poId, changes, mode },
          );
        }
      }

      toast.success("Purchase Order berhasil diperbarui!", { id: toastId });
      router.push(isAdmin ? "/po-management" : `/purchase-order/${poId}`);
      router.refresh();
    } catch (err: any) {
      toast.error("Gagal memperbarui PO", {
        id: toastId,
        description:
          err.code === "23505" && kodePoChanged
            ? `Kode PO ${poForm.kode_po} sudah dipakai PO lain.`
            : err.message,
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleAttachmentUpload = async (
    files: File[],
    type: "po" | "finance" | "invoice" | "quotation",
  ) => {
    const file = files[0];
    if (!file || !poForm) return;

    const sizeError = getAttachmentSizeError(file);
    if (sizeError) {
      toast.error("Ukuran file terlalu besar", { description: sizeError });
      return;
    }

    const setIsLoading =
      type === "po"
        ? setIsUploadingPO
        : type === "finance"
          ? setIsUploadingFinance
          : setIsUploadingPurchasing;
    setIsLoading(true);

    const toastId = toast.loading(
      `Mengunggah lampiran ${type.toUpperCase()}...`,
    );
    const filePath = `po/${poForm.kode_po}/${type}/${Date.now()}_${file.name}`;

    try {
      const uploadResult = await uploadAttachmentDirect(file, filePath);

      if (!uploadResult.success) {
        toast.error(`Gagal mengunggah file ${type.toUpperCase()}`, {
          id: toastId,
          description: uploadResult.message,
        });
        return;
      }

      const newAttachment: Attachment = {
        name: file.name,
        url: uploadResult.url,
        type: type,
      };

      setPoForm((prev) =>
        prev
          ? {
              ...prev,
              attachments: [
                ...(Array.isArray(prev.attachments) ? prev.attachments : []),
                newAttachment,
              ],
            }
          : null,
      );
      toast.success(`Lampiran ${type.toUpperCase()} berhasil diunggah!`, {
        id: toastId,
      });
    } catch (err: any) {
      toast.error(`Gagal mengunggah file ${type.toUpperCase()}`, {
        id: toastId,
        description: getUploadErrorMessage(err),
      });
    } finally {
      setIsLoading(false);
    }
  };

  // Wrapper khusus "Lampiran Purchasing" - jenis lampirannya (Quotation/
  // Invoice) wajib dipilih dulu lewat Select sebelum file bisa diunggah.
  const handlePurchasingAttachmentUpload = (files: File[]) => {
    if (!purchasingAttachmentType) {
      toast.error("Pilih jenis lampiran (Quotation/Invoice) terlebih dahulu.");
      return;
    }
    handleAttachmentUpload(files, purchasingAttachmentType);
  };

  const removeAttachment = (indexToRemove: number) => {
    if (!poForm || !Array.isArray(poForm.attachments)) return;
    const attachmentToRemove = poForm.attachments?.[indexToRemove];
    if (!attachmentToRemove) return;

    setPoForm((prev) =>
      prev
        ? {
            ...prev,
            attachments: prev.attachments?.filter(
              (_, index) => index !== indexToRemove,
            ),
          }
        : null,
    );

    if (attachmentToRemove.url.startsWith("http")) {
      removeAttachmentVps(attachmentToRemove.url);
    } else {
      const supabase = createClient();
      supabase.storage.from("mr").remove([attachmentToRemove.url]);
    }

    toast.info(
      `Lampiran "${attachmentToRemove.name}" dihapus. Perubahan akan tersimpan saat Anda menekan 'Simpan Perubahan'.`,
    );
  };

  if (loading)
    return (
      <div className="col-span-12">
        <Skeleton className="h-[80vh] w-full" />
      </div>
    );
  if (error || !poForm)
    return (
      <Content className="col-span-12">
        <div className="flex flex-col items-center justify-center h-96 text-center">
          <AlertTriangle className="w-16 h-16 text-destructive mb-4" />
          <h1 className="text-2xl font-bold">Data Tidak Ditemukan</h1>
          <p className="text-muted-foreground">
            {error || "Data PO tidak ditemukan."}
          </p>
          <Button asChild variant="outline" className="mt-6">
            <Link href={isAdmin ? "/po-management" : "/purchase-order"}>
              Kembali ke Daftar PO
            </Link>
          </Button>
        </div>
      </Content>
    );

  const allAttachments = Array.isArray(poForm.attachments)
    ? poForm.attachments
    : [];
  const poAttachments = allAttachments.filter(
    (att) => !att.type || att.type === "po",
  );
  const financeAttachments = allAttachments.filter(
    (att) => att.type === "finance",
  );
  const purchasingAttachments = allAttachments.filter(
    (att) => att.type === "invoice" || att.type === "quotation",
  );
  const approvals = Array.isArray(poForm.approvals) ? poForm.approvals : [];

  const subtotal = poSubtotal(poForm.items);
  const isBusy =
    actionLoading || isUploadingPO || isUploadingFinance || isUploadingPurchasing;

  // --- Checklist kelengkapan (panel ringkasan) ---
  // Validasi simpan cuma mewajibkan vendor (lihat handleSubmit), jadi hanya
  // vendor yang `todo`; sisanya `suggested` - kelihatan tapi tidak memblok.
  const mrRef = poForm.material_requests;
  // PO dengan riwayat retur: item dikunci (DB juga menolak lewat trigger
  // guard_po_return) - perubahan barang lewat kartu Retur di detail PO.
  const itemsLockedByReturn = hasReturnLedger(poForm);
  // Segmen departemen/lokasi pada kode PO (admin). Nilai yang tidak ada di
  // daftar singkatan (data lama) tetap ditampilkan sebagai pilihan.
  const poIdentifier = getPoIdentifier(poForm.kode_po);
  const mrIdentifier = mrRef?.kode_mr
    ? extractIdentifierFromMrCode(mrRef.kode_mr)
    : undefined;
  const originalKodePo = originalAssetRef.current?.kode_po ?? poForm.kode_po;
  const identifierOptions = getCodeIdentifierOptions();
  for (const value of [getPoIdentifier(originalKodePo), mrIdentifier]) {
    if (value && !identifierOptions.some((o) => o.value === value)) {
      identifierOptions.unshift({ value, label: value });
    }
  }
  const handleIdentifierChange = (identifier: string) =>
    setPoForm((prev) =>
      prev
        ? { ...prev, kode_po: withPoIdentifier(prev.kode_po, identifier) }
        : null,
    );
  const hasVendor = !!poForm.vendor_details?.vendor_id;
  const vendorTypeMissing = hasVendor && !poForm.vendor_details?.tipe_vendor;
  const purchasingTypes = Array.from(
    new Set(
      purchasingAttachments.map((a) =>
        a.type === "invoice" ? "Invoice" : "Quotation",
      ),
    ),
  );
  const approvedCount = approvals.filter((a) => a.status === "approved").length;
  // Status PO yang nyangkut di belakang approval-nya (mis. approver terakhir
  // sudah approve tapi status masih "Pending Approval") - pilih status yang
  // disarankan lalu simpan untuk melanjutkan workflow.
  const poStatusBehind = isPoStatusBehindApprovals(
    poForm.status,
    approvals,
    poForm.receive_record,
  );

  const summaryChecks: FormSummaryCheck[] = [
    {
      id: "source",
      label: "Referensi MR",
      status: mrRef ? "done" : "warning",
      value: mrRef ? (
        <span className="font-mono text-xs">{mrRef.kode_mr}</span>
      ) : undefined,
      hint: mrRef ? undefined : "Direct PO (tanpa MR)",
      targetId: "po-section-source",
    },
    {
      id: "items",
      label: "Item PO",
      status: poForm.items.length > 0 ? "done" : "suggested",
      value:
        poForm.items.length > 0 ? `${poForm.items.length} item` : undefined,
      hint: poForm.items.length > 0 ? undefined : "Belum ada item",
      targetId: "po-section-items",
    },
    {
      id: "vendor",
      label: "Vendor",
      status: hasVendor && !vendorTypeMissing ? "done" : "todo",
      value: hasVendor ? poForm.vendor_details?.nama_vendor : undefined,
      hint: vendorTypeMissing
        ? "Tipe vendor (HO/Branch/Site) belum diset"
        : hasVendor
          ? undefined
          : "Pilih vendor utama",
      targetId: "po-section-vendor",
    },
    {
      id: "payment",
      label: "Payment term",
      status: "done",
      value: poForm.payment_term || undefined,
      targetId: "po-section-vendor",
    },
    {
      id: "purchasing-attachment",
      label: "Quotation / Invoice",
      status: purchasingAttachments.length > 0 ? "done" : "suggested",
      value:
        purchasingAttachments.length > 0
          ? purchasingTypes.join(", ")
          : undefined,
      hint:
        purchasingAttachments.length > 0 ? undefined : "Belum ada lampiran",
      targetId: "po-section-attachments",
    },
    ...(isAdmin
      ? ([
          {
            id: "status",
            label: "Status PO",
            status: "done",
            value: poForm.status,
            targetId: "po-section-header",
          },
          {
            id: "approvals",
            label: "Jalur approval",
            status: approvals.length > 0 ? "done" : "suggested",
            value:
              approvals.length > 0
                ? `${approvedCount}/${approvals.length} approved`
                : undefined,
            hint: approvals.length > 0 ? undefined : "Belum ditentukan",
            targetId: "po-section-approvals",
          },
        ] satisfies FormSummaryCheck[])
      : []),
  ];

  return (
    <>
      <FormSummaryLayout
        summary={{
          title: "Ringkasan Perubahan PO",
          subtitle: <span className="font-mono">{poForm.kode_po}</span>,
          checks: summaryChecks,
          submitLabel: isAdmin ? "Simpan Semua Perubahan" : "Simpan Perubahan",
          submittingLabel: "Menyimpan...",
          submitIcon: <Save className="mr-2 h-4 w-4" />,
          onSubmit: handleSubmit,
          submitting: actionLoading,
          disabled: isUploadingPO || isUploadingFinance || isUploadingPurchasing,
          dirty,
          children: (
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  Subtotal ({poForm.items.length} item)
                </span>
                <span className="tabular-nums">{formatCurrency(subtotal)}</span>
              </div>

              {(poForm.discount || 0) > 0 && (
                <div className="flex justify-between text-destructive">
                  <span>- Diskon</span>
                  <span className="tabular-nums">
                    ({formatCurrency(poForm.discount)})
                  </span>
                </div>
              )}

              {(poForm.pph_amount || 0) > 0 && (
                <div className="flex justify-between text-destructive">
                  <span>
                    - PPH ({PPH_OPTIONS.find((o) => o.value === pphType)?.rate}
                    %)
                  </span>
                  <span className="tabular-nums">
                    ({formatCurrency(poForm.pph_amount || 0)})
                  </span>
                </div>
              )}

              {!isTaxIncluded && (poForm.tax || 0) > 0 && (
                <div className="flex justify-between text-primary">
                  <span>+ PPN ({taxPercentage}%)</span>
                  <span className="tabular-nums">
                    {formatCurrency(poForm.tax || 0)}
                  </span>
                </div>
              )}

              {isTaxIncluded && (
                <div className="flex justify-between gap-2 text-muted-foreground italic">
                  <span>PPN ({taxPercentage}%, sudah termasuk harga)</span>
                  <span className="tabular-nums">
                    {formatCurrency(roundMoney((subtotal * taxPercentage) / 100))}
                  </span>
                </div>
              )}

              {(poForm.postage || 0) > 0 && (
                <div className="flex justify-between text-primary">
                  <span>+ Ongkir</span>
                  <span className="tabular-nums">
                    {formatCurrency(poForm.postage || 0)}
                  </span>
                </div>
              )}

              <div className="border-t pt-2 mt-2">
                <div className="flex items-baseline justify-between gap-2 font-bold">
                  <span>Grand Total</span>
                  <span className="text-lg tabular-nums">
                    {formatCurrency(poForm.total_price)}
                  </span>
                </div>
                {(poForm.pph_amount || 0) > 0 && (
                  <p className="text-[10px] text-muted-foreground text-right mt-1 italic">
                    *Net Payable (setelah potong PPH)
                  </p>
                )}
              </div>
            </div>
          ),
        }}
      >
        {/* --- HEADER --- */}
        <div
          id="po-section-header"
          className="col-span-12 flex flex-wrap justify-between items-center gap-4 rounded-md"
        >
          <div>
            <h1 className="text-3xl font-bold [overflow-wrap:anywhere]">
              Edit Purchase Order{isAdmin && " (Admin)"}
            </h1>
            <p className="text-muted-foreground [overflow-wrap:anywhere]">
              PO:{" "}
              <span className="font-semibold text-primary">
                {poForm.kode_po}
              </span>
              {mrRef && (
                <>
                  {" | Ref. MR: "}
                  <Link
                    href={`/material-request/${poForm.mr_id}`}
                    className="text-primary hover:underline"
                    target="_blank" data-pwa-new-window
                  >
                    {mrRef.kode_mr} <LinkIcon className="inline h-3 w-3" />
                  </Link>
                </>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-1">
              <Checkbox
                id="is-asset-po"
                checked={!!poForm.is_asset}
                onCheckedChange={(c) =>
                  setPoForm((prev) =>
                    prev
                      ? {
                          ...prev,
                          is_asset: c as boolean,
                          kode_po: withAssetMarker(prev.kode_po, c as boolean),
                        }
                      : null,
                  )
                }
              />
              <label
                htmlFor="is-asset-po"
                className="text-sm font-medium cursor-pointer select-none"
              >
                Ini adalah PO Aset
              </label>
              {poForm.is_asset && (
                <Badge className="bg-purple-600 hover:bg-purple-600 text-white">
                  PO Asset
                </Badge>
              )}
            </div>
            {isAdmin && poIdentifier !== null && (
              <div className="mt-3 max-w-sm space-y-1">
                <Label htmlFor="po-identifier">
                  Departemen / Lokasi di Kode PO
                </Label>
                <Combobox
                  id="po-identifier"
                  data={identifierOptions}
                  defaultValue={poIdentifier}
                  onChange={handleIdentifierChange}
                  disabled={actionLoading}
                />
                {mrIdentifier && mrIdentifier !== poIdentifier && (
                  <p className="text-xs text-muted-foreground">
                    Berbeda dengan kode MR ({mrIdentifier}).{" "}
                    <button
                      type="button"
                      className="text-primary underline underline-offset-2"
                      onClick={() => handleIdentifierChange(mrIdentifier)}
                      disabled={actionLoading}
                    >
                      Samakan dengan MR
                    </button>
                  </p>
                )}
                {poForm.kode_po !== originalKodePo && (
                  <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    Kode PO akan berubah dari {originalKodePo} menjadi{" "}
                    {poForm.kode_po}. Dokumen yang sudah dicetak atau dikirim
                    ke vendor masih memakai kode lama.
                  </p>
                )}
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin && (
              <div className="flex items-center gap-1">
                <Label className="text-sm font-medium">Status PO:</Label>
                <SearchableSelect
                  value={poForm.status}
                  onValueChange={handlePoStatusChange}
                  disabled={poForm.status === DOC_STATUS_CANCELLED}
                >
                  <SearchableSelectTrigger className="w-[180px]">
                    <SearchableSelectValue placeholder="Ubah Status PO..." />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    {PO_STATUS_OPTIONS.map((status) => (
                      <SearchableSelectItem key={status} value={status}>
                        {status}
                      </SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </div>
            )}
            {isAdmin && (
              <AdminDocumentActionsMenu
                docType="po"
                docId={poForm.id}
                status={poForm.status}
                actor={
                  currentUser
                    ? {
                        id: currentUser.id,
                        name: userProfile?.nama || currentUser.email || "Admin",
                      }
                    : null
                }
                disabled={isBusy}
                hasUnsavedChanges={dirty}
                onDone={() => setReloadKey((k) => k + 1)}
              />
            )}
            {isAdmin && poStatusBehind && (
              <p className="text-xs text-destructive basis-full text-right">
                Status tertinggal dari jalur approval - seharusnya &quot;
                {poStatusBehind}&quot;.
              </p>
            )}
            <Button onClick={handleSubmit} disabled={isBusy}>
              {actionLoading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Save className="mr-2 h-4 w-4" />
              )}
              {isAdmin ? "Simpan Semua Perubahan" : "Simpan Perubahan"}
            </Button>
          </div>
        </div>

        {/* --- REFERENSI MR / DIRECT PO --- */}
        {mrRef ? (
          <Content
            id="po-section-source"
            title={`Informasi Referensi dari ${mrRef.kode_mr}`}
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4 [&>*]:min-w-0">
              <InfoItem
                icon={CircleUser}
                label="Pembuat MR"
                value={mrRef.users_with_profiles?.nama || "N/A"}
              />
              <InfoItem
                icon={Building}
                label="Departemen MR"
                value={mrRef.department}
              />
              <InfoItem icon={Tag} label="Kategori MR" value={mrRef.kategori} />
              <InfoItem
                icon={DollarSign}
                label="Estimasi Biaya MR"
                value={formatCurrency(mrRef.cost_estimation)}
              />
              <InfoItem
                icon={Building2}
                label="Cost Center"
                value={getCostCenterName(mrRef)}
              />
              <InfoItem
                icon={Truck}
                label="Tujuan Site (MR)"
                value={mrRef.tujuan_site || "N/A"}
              />
              <div className="md:col-span-2">
                <InfoItem
                  icon={Info}
                  label="Remarks MR"
                  value={
                    mrRef.remarks ? (
                      <RichContentView content={parseRichValue(mrRef.remarks)} />
                    ) : (
                      "-"
                    )
                  }
                  isBlock
                />
              </div>
              <div className="md:col-span-2 border-t pt-2 mt-2">
                <Link
                  href={`/material-request/${poForm.mr_id}`}
                  target="_blank" data-pwa-new-window
                  className="text-xs text-primary hover:underline flex items-center gap-1 w-fit"
                >
                  Buka Halaman Detail MR Lengkap{" "}
                  <ExternalLink className="h-3 w-3" />
                </Link>
              </div>
            </div>
          </Content>
        ) : (
          <Content
            id="po-section-source"
            className="bg-muted/40 border-dashed border-2"
          >
            <div className="flex items-center gap-4 text-muted-foreground p-4">
              <Info className="h-8 w-8" />
              <div>
                <h4 className="font-semibold text-foreground">Direct PO</h4>
                <p className="text-sm">
                  PO ini dibuat tanpa referensi Material Request.
                </p>
              </div>
            </div>
          </Content>
        )}

        {mrRef && (
          <Content title="Item Referensi dari MR">
            <div className="rounded-md border overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nama Item</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead className="text-right">Estimasi Harga</TableHead>
                    <TableHead className="text-right">Total Estimasi</TableHead>
                    <TableHead>Link</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(mrRef.orders as Order[]).map((order, index) => (
                    <TableRow key={index}>
                      <TableCell className="min-w-[160px] max-w-[320px] whitespace-normal [overflow-wrap:anywhere] font-medium">{order.name}</TableCell>
                      <TableCell>
                        {order.qty} {order.uom}
                      </TableCell>
                      <TableCell className="text-right">
                        {formatCurrency(order.estimasi_harga)}
                      </TableCell>
                      <TableCell className="text-right font-medium">
                        {formatCurrency(lineTotal(order.qty, order.estimasi_harga))}
                      </TableCell>
                      <TableCell>
                        {order.url && (
                          <Button asChild variant={"outline"} size="sm">
                            <Link
                              href={order.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <LinkIcon className="h-3 w-3" />
                            </Link>
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </Content>
        )}

        {/* --- ITEM PO --- */}
        <Content
          id="po-section-items"
          title="Detail Item Pesanan (PO)"
          cardAction={
            !itemsLockedByReturn && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsAddItemDialogOpen(true)}
              >
                <Plus className="mr-2 h-4 w-4" /> Tambah Item
              </Button>
            )
          }
        >
          {itemsLockedByReturn && (
            <div className="mb-3 flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">
              <Undo2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Item terkunci karena PO ini punya riwayat retur barang - qty
                diterima, diretur & ditutup sudah tercatat per baris. Perubahan
                barang (ganti barang, tutup qty, terima apa adanya) dilakukan
                lewat kartu{" "}
                <Link
                  href={`/purchase-order/${poForm.id}#retur`}
                  className="font-medium underline underline-offset-2"
                >
                  Retur Barang di detail PO
                </Link>
                . Vendor, pajak, lampiran & catatan tetap bisa diubah.
              </span>
            </div>
          )}
          <div className="overflow-x-auto border rounded-md">
            <Table className="min-w-[700px]">
              <TableHeader>
                <TableRow>
                  <TableHead>Nama Barang</TableHead>
                  <TableHead>Qty</TableHead>
                  <TableHead>Harga</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead className="text-right">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {poForm.items.length === 0 && (
                  <TableRow>
                    <TableCell
                      colSpan={5}
                      className="text-center h-24 text-muted-foreground"
                    >
                      Belum ada item.
                    </TableCell>
                  </TableRow>
                )}
                {poForm.items.map((item, index) => (
                  <TableRow key={index}>
                    <TableCell className="min-w-[160px] max-w-[320px] whitespace-normal [overflow-wrap:anywhere]">
                      <div className="font-medium">{item.name}</div>
                      <div className="text-xs text-muted-foreground font-mono mt-1">
                        {item.part_number}
                      </div>
                      {!item.barang_id && (
                        <span className="text-[10px] text-amber-600 bg-amber-100 dark:text-amber-300 dark:bg-amber-900/40 px-1 rounded inline-block mt-1">
                          Manual Input
                        </span>
                      )}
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
                      <Input
                        type="number"
                        value={item.qty}
                        onChange={(e) =>
                          handleItemChange(index, "qty", e.target.value)
                        }
                        className="w-20"
                        min="1"
                        disabled={itemsLockedByReturn}
                      />
                    </TableCell>
                    <TableCell>
                      <CurrencyInput
                        value={item.price}
                        onValueChange={(numValue) =>
                          handleItemChange(index, "price", numValue)
                        }
                        placeholder="Rp 0"
                        className="w-32"
                        disabled={itemsLockedByReturn}
                      />
                    </TableCell>
                    <TableCell>{formatCurrency(item.total_price)}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Lihat Detail"
                          onClick={() => handleOpenViewItemDialog(index)}
                        >
                          <Eye className="h-4 w-4 text-muted-foreground" />
                        </Button>
                        {!itemsLockedByReturn && (
                          <>
                            {isAdmin && (
                              <Button
                                variant="ghost"
                                size="icon"
                                title="Edit UoM/Qty/Harga Item"
                                onClick={() => handleOpenEditItemDialog(index)}
                              >
                                <EditIcon className="h-4 w-4" />
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Konversi Barang"
                              onClick={() => handleOpenReplaceDialog(index)}
                            >
                              <ArrowLeftRight className="h-4 w-4 text-primary" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              title="Hapus Item"
                              onClick={() => removeItem(index)}
                            >
                              <Trash2 className="h-4 w-4 text-destructive" />
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Content>

        {/* --- VENDOR & PEMBAYARAN --- */}
        <Content id="po-section-vendor" title="Vendor Utama & Pengiriman">
          <div className="grid gap-6 md:grid-cols-2 [&>*]:min-w-0">
            <div className="min-w-0 space-y-4">
              <div>
                <Label className="mb-1 block">Pilih Vendor Utama</Label>
                <VendorQuickEditDialog
                  open={isVendorQuickEditOpen}
                  onOpenChange={setIsVendorQuickEditOpen}
                  vendorId={poForm.vendor_details?.vendor_id ?? null}
                  onSaved={(vendor) =>
                    setPoForm((prev: any) => ({
                      ...prev,
                      vendor_details: toStoredVendorDetails(vendor),
                    }))
                  }
                />
                <VendorSearchCombobox
                  poForm={poForm}
                  setPoForm={setPoForm}
                  onQuickEdit={() => setIsVendorQuickEditOpen(true)}
                  onVendorSelected={(vendor) => {
                    if (isMarketplaceVendor(vendor.nama_vendor)) {
                      setIsTaxIncluded(false);
                      setTaxMode("percentage");
                      setTaxPercentage(0);
                    } else {
                      setIsTaxIncluded(true);
                      setTaxMode("percentage");
                      setTaxPercentage(11);
                    }
                  }}
                />
              </div>
              <div className="p-3 bg-muted/50 rounded-md space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">Kontak:</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">
                    {poForm.vendor_details?.contact_person || "-"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="shrink-0 text-muted-foreground">Email:</span>
                  <span className="min-w-0 text-right [overflow-wrap:anywhere]">
                    {poForm.vendor_details?.email || "-"}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-1">
                    Alamat:
                  </span>
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                    {poForm.vendor_details?.alamat || "-"}
                  </p>
                </div>
              </div>
            </div>

            <div className="min-w-0 space-y-4">
              <div>
                <Label className="text-sm font-medium">Payment Term</Label>
                <div className="flex flex-col gap-3 mt-1">
                  <SearchableSelect
                    value={paymentTermType}
                    onValueChange={(value) => setPaymentTermType(value)}
                  >
                    <SearchableSelectTrigger className="w-full">
                      <SearchableSelectValue placeholder="Pilih tipe..." />
                    </SearchableSelectTrigger>
                    <SearchableSelectContent>
                      <SearchableSelectItem value="Termin">
                        Termin (Jangka Waktu)
                      </SearchableSelectItem>
                      <SearchableSelectItem value="Cash">
                        Cash (Tunai)
                      </SearchableSelectItem>
                      <SearchableSelectItem value="DP_BP">
                        DP & Pelunasan (DP & Balance)
                      </SearchableSelectItem>
                    </SearchableSelectContent>
                  </SearchableSelect>

                  {paymentTermType === "Termin" && (
                    <div className="relative">
                      <Input
                        type="number"
                        value={paymentTermDays}
                        onChange={(e) => setPaymentTermDays(e.target.value)}
                        placeholder="... hari"
                        className="pr-12"
                        min="0"
                      />
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                        Hari
                      </span>
                    </div>
                  )}

                  {paymentTermType === "DP_BP" && (
                    <div className="space-y-3 p-3 bg-muted/30 rounded-md border">
                      <div>
                        <Label className="text-xs text-muted-foreground mb-1 block">
                          Kapan Barang Dikirim?
                        </Label>
                        <SearchableSelect
                          value={dpBpShippingType}
                          onValueChange={(v) =>
                            setDpBpShippingType(v as DpBpShippingType)
                          }
                        >
                          <SearchableSelectTrigger className="w-full">
                            <SearchableSelectValue />
                          </SearchableSelectTrigger>
                          <SearchableSelectContent>
                            <SearchableSelectItem value="ship_after_dp">
                              Kirim Setelah DP
                            </SearchableSelectItem>
                            <SearchableSelectItem value="ship_after_full_payment">
                              Kirim Setelah Pelunasan
                            </SearchableSelectItem>
                          </SearchableSelectContent>
                        </SearchableSelect>
                        <p className="text-xs text-muted-foreground mt-1">
                          {dpBpShippingType === "ship_after_dp"
                            ? "Vendor kirim barang begitu DP dibayar. Pelunasan (BP) menyusul belakangan, dilacak terpisah setelah PO berjalan."
                            : "Vendor baru kirim barang setelah DP dan Pelunasan (BP) lunas semua."}
                        </p>
                      </div>

                      <div>
                        <Label className="text-xs text-muted-foreground mb-1 block">
                          Persentase Down Payment (DP)
                        </Label>
                        <div className="relative">
                          <Input
                            type="number"
                            value={dpPercentage}
                            onChange={(e) =>
                              setDpPercentage(Number(e.target.value))
                            }
                            className="pr-8"
                            min="0"
                            max="100"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                            %
                          </span>
                        </div>
                      </div>

                      <div className="text-sm space-y-1 pt-1">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">
                            Nominal DP ({dpPercentage}%):
                          </span>
                          <span className="font-medium text-primary">
                            {formatCurrency(
                              roundMoney((poForm.total_price * dpPercentage) / 100),
                            )}
                          </span>
                        </div>
                        <div className="flex justify-between border-t pt-1 mt-1">
                          <span className="text-muted-foreground">
                            Pelunasan ({100 - dpPercentage}%):
                          </span>
                          <span className="font-medium text-green-600">
                            {formatCurrency(
                              sumMoney([
                                poForm.total_price,
                                -roundMoney((poForm.total_price * dpPercentage) / 100),
                              ]),
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <div>
                <Label className="text-sm font-medium">Alamat Pengiriman</Label>
                <Textarea
                  className="mt-1"
                  value={poForm.shipping_address || ""}
                  onChange={(e) =>
                    setPoForm((p) =>
                      p ? { ...p, shipping_address: e.target.value } : null,
                    )
                  }
                />
              </div>
            </div>
          </div>
        </Content>

        {/* --- PAJAK & BIAYA TAMBAHAN --- */}
        <Content
          id="po-section-costs"
          title="Pajak & Biaya Tambahan"
          description="Grand total dihitung otomatis di panel ringkasan."
        >
          <div className="grid gap-x-8 gap-y-4 md:grid-cols-2 [&>*]:min-w-0">
            <div className="min-w-0 space-y-4">
              <div className="flex justify-between items-center gap-3">
                <Label className="text-xs">Diskon (Rp)</Label>
                <CurrencyInput
                  value={poForm.discount}
                  onValueChange={(numValue) =>
                    setPoForm((p) => (p ? { ...p, discount: numValue } : null))
                  }
                  className="w-40 h-9 text-right"
                  disabled={actionLoading}
                />
              </div>
              <div className="flex justify-between items-center gap-3">
                <Label className="text-xs">Ongkir / Lain-lain</Label>
                <CurrencyInput
                  value={poForm.postage}
                  onValueChange={(numValue) =>
                    setPoForm((p) => (p ? { ...p, postage: numValue } : null))
                  }
                  className="w-40 h-9 text-right"
                  disabled={actionLoading}
                />
              </div>
              <div className="space-y-2 border-t border-dashed pt-3">
                <Label className="text-xs font-semibold">
                  PPH (Pajak Penghasilan)
                </Label>
                <SearchableSelect value={pphType} onValueChange={setPphType}>
                  <SearchableSelectTrigger className="h-9 text-xs">
                    <SearchableSelectValue placeholder="Pilih PPH..." />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    {PPH_OPTIONS.map((opt) => (
                      <SearchableSelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </div>
            </div>

            <div className="space-y-2 md:border-l md:pl-8 border-t border-dashed pt-3 md:border-t-0 md:pt-0">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="include-tax-edit"
                  checked={isTaxIncluded}
                  onCheckedChange={(c) => setIsTaxIncluded(c as boolean)}
                  disabled={actionLoading}
                />
                <Label
                  htmlFor="include-tax-edit"
                  className="text-xs font-medium leading-none cursor-pointer"
                >
                  Harga Item Sudah Termasuk PPN?
                </Label>
              </div>
              {!isTaxIncluded && (
                <div className="pl-6 space-y-3 pt-2 animate-in fade-in">
                  <div className="flex gap-2">
                    <SearchableSelect
                      value={taxMode}
                      onValueChange={(v) => setTaxMode(v as any)}
                      disabled={actionLoading}
                    >
                      <SearchableSelectTrigger className="w-full h-9 text-xs">
                        <SearchableSelectValue placeholder="Metode PPN" />
                      </SearchableSelectTrigger>
                      <SearchableSelectContent>
                        <SearchableSelectItem value="percentage">
                          Persentase (%)
                        </SearchableSelectItem>
                        <SearchableSelectItem value="manual">
                          Manual (Rp)
                        </SearchableSelectItem>
                      </SearchableSelectContent>
                    </SearchableSelect>
                    {taxMode === "percentage" && (
                      <div className="relative w-20">
                        <Input
                          type="number"
                          value={taxPercentage}
                          onChange={(e) =>
                            setTaxPercentage(Number(e.target.value) || 0)
                          }
                          className="text-right pr-6 h-9 text-xs"
                          step="0.01"
                          disabled={actionLoading}
                        />
                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                          %
                        </span>
                      </div>
                    )}
                  </div>
                  {taxMode === "manual" && (
                    <CurrencyInput
                      value={poForm.tax}
                      onValueChange={(numValue) =>
                        setPoForm((p) => (p ? { ...p, tax: numValue } : null))
                      }
                      className="w-full h-9 text-right"
                      disabled={actionLoading}
                    />
                  )}
                </div>
              )}
              {isTaxIncluded && (
                <div className="pl-6 space-y-2 pt-2 animate-in fade-in">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs text-muted-foreground">
                      Persentase PPN (info saja)
                    </Label>
                    <div className="relative w-20">
                      <Input
                        type="number"
                        value={taxPercentage}
                        onChange={(e) =>
                          setTaxPercentage(Number(e.target.value) || 0)
                        }
                        className="text-right pr-6 h-9 text-xs"
                        step="0.01"
                        disabled={actionLoading}
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                        %
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-muted-foreground italic">
                    Harga item sudah termasuk PPN - tarif ini hanya digunakan
                    untuk menampilkan informasi PPN (subtotal x tarif), harga &
                    total tidak berubah.
                  </p>
                </div>
              )}
            </div>
          </div>
        </Content>

        {/* --- LAMPIRAN --- */}
        <Content id="po-section-attachments" title="Lampiran">
          <div className="space-y-5">
            <div>
              <Label>Lampiran Purchasing (Quotation/Invoice)</Label>
              <div className="flex flex-col sm:flex-row gap-2 mt-2">
                <SearchableSelect
                  value={purchasingAttachmentType}
                  onValueChange={(v) =>
                    setPurchasingAttachmentType(v as "quotation" | "invoice")
                  }
                >
                  <SearchableSelectTrigger className="w-full sm:w-40">
                    <SearchableSelectValue placeholder="Jenis lampiran" />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    <SearchableSelectItem value="quotation">
                      Quotation
                    </SearchableSelectItem>
                    <SearchableSelectItem value="invoice">
                      Invoice
                    </SearchableSelectItem>
                  </SearchableSelectContent>
                </SearchableSelect>
                <FileDropzone
                  camera
                  id="purchasing-attachment-upload"
                  className="flex-1"
                  onFiles={handlePurchasingAttachmentUpload}
                  disabled={isBusy}
                />
              </div>
              {isUploadingPurchasing && (
                <div className="flex items-center text-sm text-muted-foreground mt-2">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />{" "}
                  Mengunggah...
                </div>
              )}
              <AttachmentList
                items={purchasingAttachments}
                allAttachments={allAttachments}
                emptyText="Belum ada lampiran purchasing."
                disabled={isBusy}
                onRemove={removeAttachment}
                showTypeBadge
              />
            </div>

            <div className="grid gap-5 md:grid-cols-2 border-t pt-5 [&>*]:min-w-0">
              <div>
                <Label htmlFor="po-attachment-upload">Lampiran PO</Label>
                <FileDropzone
                  camera
                  id="po-attachment-upload"
                  className="mt-1"
                  onFiles={(files) => handleAttachmentUpload(files, "po")}
                  disabled={isBusy}
                />
                {isUploadingPO && (
                  <div className="flex items-center text-sm text-muted-foreground mt-2">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />{" "}
                    Mengunggah...
                  </div>
                )}
                <AttachmentList
                  items={poAttachments}
                  allAttachments={allAttachments}
                  emptyText="Belum ada lampiran PO."
                  disabled={isBusy}
                  onRemove={removeAttachment}
                />
              </div>
              <div>
                <Label htmlFor="finance-attachment-upload">
                  Lampiran Finance
                </Label>
                <FileDropzone
                  camera
                  id="finance-attachment-upload"
                  className="mt-1"
                  onFiles={(files) => handleAttachmentUpload(files, "finance")}
                  disabled={isBusy}
                />
                {isUploadingFinance && (
                  <div className="flex items-center text-sm text-muted-foreground mt-2">
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />{" "}
                    Mengunggah...
                  </div>
                )}
                <AttachmentList
                  items={financeAttachments}
                  allAttachments={allAttachments}
                  emptyText="Belum ada lampiran finance."
                  disabled={isBusy}
                  onRemove={removeAttachment}
                />
              </div>
            </div>
          </div>
        </Content>

        {/* --- JALUR APPROVAL (admin) --- */}
        {isAdmin && (
          <Content id="po-section-approvals" title="Jalur Approval">
            {approvals.length > 0 ? (
              <div className="space-y-2">
                <Label className="text-xs text-muted-foreground">
                  Admin dapat mengubah status approval:
                </Label>
                {approvals.map((approver, index) => (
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
                        {approver.type} ({approver.role})
                      </p>
                      <AdminApprovalNote step={approver} />
                    </div>
                    <SearchableSelect
                      value={approver.status}
                      onValueChange={(newStatus) =>
                        handleApprovalStatusChange(
                          index,
                          newStatus as Approval["status"],
                        )
                      }
                    >
                      <SearchableSelectTrigger className="w-[120px] flex-shrink-0 capitalize">
                        <SearchableSelectValue placeholder="Status..." />
                      </SearchableSelectTrigger>
                      <SearchableSelectContent>
                        {APPROVAL_STATUS_OPTIONS.map((opt) => (
                          <SearchableSelectItem
                            key={opt}
                            value={opt}
                            className="capitalize"
                            // Receiver wajib lewat checklist Terima Barang
                            // (lihat planAdminPoApprovalUpdate).
                            disabled={
                              opt === "approved" &&
                              approver.type === APPROVAL_TYPE_RECEIVER &&
                              approvalBaselineRef.current?.approvals[index]
                                ?.status !== "approved"
                            }
                          >
                            {opt}
                          </SearchableSelectItem>
                        ))}
                      </SearchableSelectContent>
                    </SearchableSelect>
                    {approver.type === APPROVAL_TYPE_RECEIVER &&
                      approver.status !== "approved" && (
                        <p className="basis-full text-xs text-muted-foreground">
                          Step Receiver di-approve lewat tombol &quot;Terima
                          Barang&quot; di halaman detail PO (checklist qty
                          barang diterima).
                        </p>
                      )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center">
                Jalur approval belum ditentukan/kosong.
              </p>
            )}
          </Content>
        )}

        {/* --- CATATAN --- */}
        <Content title="Catatan Internal">
          <RichMentionEditor
            ref={notesEditorRef}
            initialContent={parseRichValue(poForm.notes)}
            placeholder="Masukkan catatan internal..."
            onChange={() =>
              setPoForm((p) =>
                p
                  ? {
                      ...p,
                      notes: notesEditorRef.current?.isEmpty()
                        ? ""
                        : stringifyRichContent(
                            notesEditorRef.current?.getJSON() ?? {
                              type: "doc",
                            },
                          ),
                    }
                  : null,
              )
            }
          />
        </Content>
      </FormSummaryLayout>

      {/* --- DIALOG GANTI BARANG --- */}
      <Dialog open={isReplaceDialogOpen} onOpenChange={setIsReplaceDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Konversi Barang</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <BarangSearchCombobox onSelect={handleReplaceItem} />
            <p className="text-xs text-muted-foreground mt-2">
              Pilih barang dari database untuk menggantikan item ini. Part
              Number, Nama, dan UoM ikut diperbarui, dan perubahannya tercatat
              di riwayat konversi item.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsReplaceDialogOpen(false)}
            >
              Batal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* --- DIALOG TAMBAH ITEM (wajib dari database barang) --- */}
      <Dialog open={isAddItemDialogOpen} onOpenChange={setIsAddItemDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tambah Item ke PO</DialogTitle>
            <DialogDescription>
              Cari dan pilih barang dari database master.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <BarangSearchCombobox onSelect={handleAddItemFromDB} />
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setIsAddItemDialogOpen(false)}
            >
              Batal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* --- DIALOG EDIT ITEM (admin) --- */}
      {isAdmin && (
        <Dialog
          open={editingItemIndex !== null}
          onOpenChange={(open) => !open && setEditingItemIndex(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Edit Item PO</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
                <Label className="text-right">Part Number</Label>
                <p className="col-span-3 font-mono text-sm p-2 border rounded-md bg-muted/50">
                  {itemFormData.part_number || "-"}
                </p>
              </div>
              <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
                <Label className="text-right">Nama Item</Label>
                <p className="col-span-3 text-sm p-2 border rounded-md bg-muted/50">
                  {itemFormData.name}
                </p>
              </div>
              <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
                <Label htmlFor="itemUomDlg" className="text-right">
                  UoM
                </Label>
                <div className="col-span-3">
                  <Combobox
                    key={editingItemIndex ?? "none"}
                    data={dataUoM}
                    onChange={(v) =>
                      setItemFormData((prev) => ({ ...prev, uom: v }))
                    }
                    defaultValue={itemFormData.uom}
                    placeholder="Pilih UoM..."
                  />
                </div>
              </div>
              <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
                <Label htmlFor="itemQtyDlg" className="text-right">
                  Quantity
                </Label>
                <Input
                  id="itemQtyDlg"
                  className="col-span-3"
                  type="number"
                  value={itemFormData.qty}
                  onChange={(e) =>
                    setItemFormData((prev) => ({
                      ...prev,
                      qty: Number(e.target.value) || 0,
                    }))
                  }
                  min="1"
                />
              </div>
              <div className="grid grid-cols-4 items-center gap-4 [&>*]:min-w-0">
                <Label htmlFor="itemPriceDlg" className="text-right">
                  Harga Satuan
                </Label>
                <CurrencyInput
                  id="itemPriceDlg"
                  className="col-span-3"
                  value={itemFormData.price}
                  onValueChange={(value) =>
                    setItemFormData((prev) => ({ ...prev, price: value }))
                  }
                />
              </div>
            </div>
            <DialogFooter>
              <Button onClick={handleSaveItemChanges}>
                Simpan Perubahan Item
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* --- DIALOG RIWAYAT KONVERSI --- */}
      <Dialog
        open={historyViewIndex !== null}
        onOpenChange={(open) => !open && setHistoryViewIndex(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Riwayat Konversi Barang</DialogTitle>
          </DialogHeader>
          {historyViewIndex !== null && (
            <div className="space-y-3 max-h-96 overflow-y-auto">
              {(poForm.items[historyViewIndex]?.conversion_history || [])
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

      {/* --- DIALOG VIEW DETAIL ITEM --- */}
      <Dialog open={isViewItemOpen} onOpenChange={setIsViewItemOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" /> Detail Item Purchase
              Order
            </DialogTitle>
            <DialogDescription>
              Informasi lengkap mengenai item yang dipilih.
            </DialogDescription>
          </DialogHeader>

          {viewItemIndex !== null && poForm.items[viewItemIndex] && (
            <div className="py-4 space-y-4">
              <div className="grid grid-cols-2 gap-4 text-sm [&>*]:min-w-0">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Nama Barang
                  </Label>
                  <div className="font-semibold">
                    {poForm.items[viewItemIndex].name}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Part Number
                  </Label>
                  <div className="font-mono bg-muted/50 p-1 rounded w-fit px-2">
                    {poForm.items[viewItemIndex].part_number || "-"}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Kuantitas & UoM
                  </Label>
                  <div>
                    {poForm.items[viewItemIndex].qty}{" "}
                    {poForm.items[viewItemIndex].uom}
                  </div>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Harga Satuan
                  </Label>
                  <div>{formatCurrency(poForm.items[viewItemIndex].price)}</div>
                </div>
                <div className="space-y-1 col-span-2 border-t pt-2 mt-1">
                  <Label className="text-xs text-muted-foreground">
                    Total Harga Item
                  </Label>
                  <div className="text-lg font-bold text-green-600">
                    {formatCurrency(poForm.items[viewItemIndex].total_price)}
                  </div>
                </div>

                <div className="space-y-1 col-span-2">
                  <Label className="text-xs text-muted-foreground">
                    Status Database
                  </Label>
                  <div className="flex items-center gap-2">
                    {poForm.items[viewItemIndex].barang_id ? (
                      <span className="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full flex items-center gap-1 w-fit border border-green-200 dark:bg-green-900/40 dark:text-green-300 dark:border-green-800">
                        <Tag className="h-3 w-3" /> Terdaftar di Master Barang
                      </span>
                    ) : (
                      <span className="text-xs bg-amber-100 text-amber-700 px-2 py-1 rounded-full flex items-center gap-1 w-fit border border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800">
                        <Info className="h-3 w-3" /> Input Manual (Belum
                        Terlink)
                      </span>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button onClick={() => setIsViewItemOpen(false)}>Tutup</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
