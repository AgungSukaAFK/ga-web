// src/app/(With Sidebar)/petty-cash/input-pengajuan/InputPengajuanClient.tsx
//
// Form "Input Pengajuan" Petty Cash - alur BARU berbasis item (barang dari
// katalog petty_cash_barang atau manual), terpisah dari /petty-cash/buat
// (alur lama lump-sum Reimbursement/Cash Advance). Begitu disubmit, jalur
// approval-nya OTOMATIS diambil dari Template Approval Petty Cash sesuai
// departemen requester (lihat services/pcApprovalTemplateService.ts).
//
// Company baris item (field `coa`, lihat PcItemsEditor,
// components/petty-cash/) - requester non-Lourdes dikunci ke company sendiri
// (coaMode="locked", combobox katalog otomatis cuma nampilin barang yang
// COA-nya terisi di company itu). Akun Lourdes wajib pilih SATU company
// (GMI/GIS) dulu utk SELURUH pengajuan ini (lourdesCoa di bawah) SEBELUM
// bisa nambah barang - bukan per baris lagi - biar konsisten sama requester
// company lain & combobox katalognya ikut terfilter ke company itu.
//
// `?ulang=<id>` = "Ajukan Ulang" Pengajuan yang ditolak: barang, catatan, &
// lampiran Pengajuan lama dimuat ke form, requester tinggal memperbaiki lalu
// mengirimnya sbg Pengajuan BARU (kode & jalur approval baru - Pengajuan lama
// tetap "Rejected" sbg riwayat). Tanggal & minggu dibutuhkan diisi ulang.
//
// ESKALASI (departemen GA & role admin saja, lihat canEscalatePettyCash):
// checkbox "Tandai sebagai Eskalasi". Kalau requester GA/admin masih punya
// tarikan yang belum dideklarasikan, form TETAP bisa diisi (pengecualian
// aturan no. 3 checkPengajuanEligibility) tapi checkbox-nya otomatis
// tercentang & terkunci. Eskalasi tidak ikut dicetak.

"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { replaceQueryUrl } from "@/lib/query-url";
import Link from "next/link";
import { format } from "date-fns";
import { id as localeId } from "date-fns/locale";
import Image from "next/image";
import { COMPANY_LOGOS } from "@/components/company-logo-badge";
import { Content } from "@/components/content";
import { Button } from "@/components/ui/button";
import { FileDropzone } from "@/components/file-dropzone";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DatePicker } from "@/components/date-picker";
import {
  FormSummaryCheck,
  FormSummaryLayout,
} from "@/components/form-summary-panel";
import {
  RichMentionEditor,
  RichMentionEditorHandle,
} from "@/components/rich-mention-editor";
import {
  extractPlainText,
  parseRichValue,
  stringifyRichContent,
} from "@/lib/rich-content";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import { createClient } from "@/lib/supabase/client";
import { uploadAttachmentDirect } from "@/lib/uploadDirect";
import {
  getAttachmentSizeError,
  getUploadErrorMessage,
} from "@/lib/attachments";
import { toast } from "@/lib/toast";
import {
  checkPengajuanEligibility,
  createPettyCashPengajuan,
  fetchPengajuanById,
  PengajuanEligibility,
} from "@/services/pettyCashPengajuanService";
import { fetchPengajuanTemplateById } from "@/services/pettyCashPengajuanTemplateService";
import {
  fetchPettyCashBarangCoaByIds,
  pettyCashBarangCoaFor,
} from "@/services/pettyCashBarangService";
import { resolveAutoBudget } from "@/services/pettyCashBudgetService";
import {
  PettyCashBudget,
  PettyCashPengajuan,
  PettyCashPengajuanItem,
} from "@/type";
import {
  PcItemsEditor,
  hasUnresolvedCoa,
} from "@/components/petty-cash/PcItemsEditor";
import { PcCoaBreakdown } from "@/components/petty-cash/PcCoaBreakdown";
import { PcBudgetWarning } from "@/components/petty-cash/PcBudgetWarning";
import { PcPengajuanTemplatePicker } from "@/components/petty-cash/PcPengajuanTemplatePicker";
import {
  PcPenggunaBudget,
  PcPenggunaBudgetField,
} from "@/components/petty-cash/PcPenggunaBudgetField";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { canEscalatePettyCash } from "@/lib/constants/departments";
import {
  formatSelectableWeek,
  getEarliestNeededDate,
  getSelectableWeeks,
} from "@/lib/weekOfMonth";
import {
  getBudgetYear,
  getWeekStart,
} from "@/lib/pcBudgetPeriod";
import {
  PcWeekBudgetWarning,
  useBudgetWeekOutlook,
} from "@/components/petty-cash/PcWeekBudgetWarning";
import { cn, formatCurrency, getLocalDateString } from "@/lib/utils";
import { lineTotal, sumMoney } from "@/lib/money";
import { getAvailableBudget } from "@/lib/pcBudget";
import {
  Loader2,
  Send,
  Info,
  CalendarClock,
  AlertTriangle,
  Building2,
  FileStack,
  Paperclip,
  Siren,
  Trash2,
} from "lucide-react";

export default function InputPengajuanClient() {
  const notesEditorRef = useRef<RichMentionEditorHandle>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const templateId = searchParams.get("template");
  const ulangId = searchParams.get("ulang");
  const supabase = createClient();

  const [profile, setProfile] = useState<{
    id: string;
    company: string;
    department: string;
    nama: string;
    lokasi: string | null;
    role: string | null;
  } | null>(null);
  const canEscalate = canEscalatePettyCash(profile);
  const [isEskalasi, setIsEskalasi] = useState(false);

  // Paling cepat Senin minggu depan (lihat lib/weekOfMonth.ts). Dicek ulang
  // tiap menit supaya form yang dibiarkan terbuka melewati pergantian minggu
  // ikut maju tanpa refresh halaman.
  const [minDate, setMinDate] = useState(() => getEarliestNeededDate());
  const [neededDate, setNeededDate] = useState(minDate);
  useEffect(() => {
    const interval = setInterval(
      () => setMinDate(getEarliestNeededDate()),
      60_000,
    );
    return () => clearInterval(interval);
  }, []);
  useEffect(() => {
    setNeededDate((prev) => (prev < minDate ? minDate : prev));
  }, [minDate]);
  // Minggu selalu mengikuti tanggal; memilih minggu memindahkan tanggalnya.
  const selectableWeeks = getSelectableWeeks(neededDate);
  const selectedWeek = selectableWeeks.find(
    (w) => w.start === getWeekStart(neededDate),
  );
  const [notes, setNotes] = useState("");
  // Pengguna Budget - default requester sendiri, lihat PcPenggunaBudgetField.
  const [penggunaIsSelf, setPenggunaIsSelf] = useState(true);
  const [penggunaBudget, setPenggunaBudget] = useState<PcPenggunaBudget | null>(
    null,
  );
  const [items, setItems] = useState<PettyCashPengajuanItem[]>([]);
  const [attachments, setAttachments] = useState<
    { url: string; name: string }[]
  >([]);

  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  // Cek kelayakan SEBELUM requester mulai mengisi form (bukan baru ketahuan
  // sebagai error setelah form diisi penuh & disubmit) - lihat komentar
  // checkPengajuanEligibility, services/pettyCashPengajuanService.ts.
  const [eligibility, setEligibility] = useState<PengajuanEligibility | null>(
    null,
  );
  const [eligibilityLoading, setEligibilityLoading] = useState(true);

  useEffect(() => {
    const fetchInitialData = async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (!user) throw new Error("User tidak terautentikasi.");

        const { data: userProfile, error } = await supabase
          .from("profiles")
          .select("company, department, nama, lokasi, role")
          .eq("id", user.id)
          .single();
        if (error) throw error;
        setProfile({ id: user.id, ...userProfile });

        const eligibilityResult = await checkPengajuanEligibility(
          user.id,
          userProfile.department,
          userProfile.lokasi ?? null,
          userProfile.company,
          canEscalatePettyCash(userProfile),
        );
        setEligibility(eligibilityResult);
        if (eligibilityResult.requiresEskalasi) setIsEskalasi(true);
      } catch (error: any) {
        toast.error("Gagal memuat data awal", { description: error.message });
      } finally {
        setEligibilityLoading(false);
      }
    };
    fetchInitialData();
  }, []);

  // Preview budget yang BAKAL auto-terisi sesuai departemen & site (resolusi
  // sebenarnya terjadi lagi di createPettyCashPengajuan saat submit, ini
  // cuma tampilan transparansi ke requester sebelum kirim) - null = belum
  // ada budget aktif utk kombinasi ini (TIDAK memblokir submit, lihat
  // komentar resolveAutoBudget, services/pettyCashBudgetService.ts).
  const [resolvedBudget, setResolvedBudget] = useState<PettyCashBudget | null>(
    null,
  );
  useEffect(() => {
    if (!profile?.department || !profile?.company) return;
    let active = true;
    resolveAutoBudget(
      profile.department,
      profile.lokasi ?? null,
      profile.company,
      neededDate,
    )
      .then((b) => active && setResolvedBudget(b))
      .catch(() => active && setResolvedBudget(null));
    return () => {
      active = false;
    };
  }, [profile?.department, profile?.lokasi, profile?.company, neededDate]);
  // Kondisi budget di minggu tujuan, termasuk antrean dokumen lain.
  const { outlook: weekOutlook, failed: weekOutlookFailed } =
    useBudgetWeekOutlook(resolvedBudget?.id, neededDate);

  const isLourdes = profile?.company === "LOURDES";
  // COA (GMI/GIS) yang berlaku utk SELURUH pengajuan ini - cuma dipilih
  // akun Lourdes (lihat komentar di atas file ini). Reset daftar barang
  // begitu dipilih ulang lewat `key={lourdesCoa}` di PcItemsEditor -
  // barang yang sudah ditambah bisa jadi tidak relevan lagi dengan COA
  // baru, jadi dianggap sebagai pengajuan baru daripada disinkron manual.
  const [lourdesCoa, setLourdesCoa] = useState<"GMI" | "GIS" | null>(null);
  const itemsCoa: "GMI" | "GIS" | null = isLourdes
    ? lourdesCoa
    : ((profile?.company as "GMI" | "GIS" | undefined) ?? null);
  const totalAmount = sumMoney(items.map((it) => it.subtotal));
  const weekShort =
    !!weekOutlook &&
    (weekOutlook.available <= 0 || totalAmount > weekOutlook.available);
  const weekRemainingText = weekOutlook
    ? formatCurrency(Math.max(0, weekOutlook.available))
    : weekOutlookFailed
      ? "Gagal dimuat"
      : "-";

  // Terapkan Template Pengajuan (?template=<id>, lihat
  // PettyCashPengajuanTemplateClient.tsx) - `coa` tiap item template
  // SENGAJA diabaikan di sini, diresolusi ulang ke currentLockedCoa di
  // bawah pas dioper sebagai initialItems ke PcItemsEditor (lihat komentar
  // di type/index.ts: COA tidak boleh dibekukan dari saat template dibuat).
  const [templateItems, setTemplateItems] = useState<PettyCashPengajuanItem[]>(
    [],
  );
  // COA katalog per company tiap barang di templateItems - `category` baris
  // diresolusi ulang ke COA itemsCoa (sama alasannya dengan `coa` di atas).
  // Gagal ambil = pakai category tersimpan apa adanya.
  const [templateCatalogCoa, setTemplateCatalogCoa] = useState<
    Awaited<ReturnType<typeof fetchPettyCashBarangCoaByIds>>
  >({});
  const loadTemplateCatalogCoa = (items: PettyCashPengajuanItem[]) =>
    fetchPettyCashBarangCoaByIds(
      items.flatMap((it) => (it.barang_id ? [it.barang_id] : [])),
    )
      .catch(() => ({}))
      .then(setTemplateCatalogCoa);
  const [templateLoading, setTemplateLoading] = useState(!!templateId);
  const [appliedTemplateName, setAppliedTemplateName] = useState<
    string | null
  >(null);

  useEffect(() => {
    if (!templateId) return;
    setTemplateLoading(true);
    fetchPengajuanTemplateById(Number(templateId))
      .then(async (tpl) => {
        await loadTemplateCatalogCoa(tpl.items || []);
        setTemplateItems(tpl.items || []);
        setAppliedTemplateName(tpl.nama_template);
        toast.success(
          `Template "${tpl.nama_template}" diterapkan - ${
            tpl.items?.length ?? 0
          } barang dimuat.`,
        );
      })
      .catch((error: any) => {
        toast.error("Gagal memuat template", { description: error.message });
      })
      .finally(() => setTemplateLoading(false));
  }, [templateId]);

  // Ajukan Ulang (?ulang=<id>) - lihat komentar di atas file ini. Barang
  // lewat jalur yang sama dgn template (templateItems -> initialItems), COA
  // dibawa dari Pengajuan lama supaya akun Lourdes tidak perlu memilih ulang.
  const [ulangSource, setUlangSource] = useState<PettyCashPengajuan | null>(
    null,
  );
  const [ulangLoading, setUlangLoading] = useState(!!ulangId);

  useEffect(() => {
    if (!ulangId) return;
    setUlangLoading(true);
    (async () => {
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        const src = await fetchPengajuanById(Number(ulangId));
        if (src.user_id !== user?.id) {
          throw new Error("Pengajuan ini bukan milik Anda.");
        }
        if (src.status !== "Rejected") {
          throw new Error("Hanya Pengajuan yang ditolak yang bisa diajukan ulang.");
        }
        const coa = src.items?.find((it) => it.coa)?.coa ?? null;
        if (coa) setLourdesCoa(coa);
        await loadTemplateCatalogCoa(src.items || []);
        setTemplateItems(src.items || []);
        setNotes(src.notes || "");
        setAttachments(src.attachments || []);
        if (src.pengguna_budget_id && src.pengguna_budget_id !== user?.id) {
          setPenggunaIsSelf(false);
          setPenggunaBudget({
            id: src.pengguna_budget_id,
            nama: src.pengguna_budget_nama || "",
            department: src.pengguna_budget_department,
          });
        }
        setUlangSource(src);
        toast.success(
          `Data dari ${src.kode_pengajuan} dimuat - perbaiki lalu kirim sebagai Pengajuan baru.`,
        );
      } catch (error: any) {
        toast.error("Gagal memuat Pengajuan yang ditolak", {
          description: error.message,
        });
      } finally {
        setUlangLoading(false);
      }
    })();
  }, [ulangId]);

  const handleFileUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;

    const sizeError = getAttachmentSizeError(file);
    if (sizeError) {
      return toast.error("Ukuran file terlalu besar", {
        description: sizeError,
      });
    }

    setUploading(true);
    try {
      const fileExt = file.name.split(".").pop();
      const fileName = `${Date.now()}-${Math.random().toString(36).substring(2)}.${fileExt}`;
      const filePath = `petty-cash-pengajuan/${fileName}`;

      const result = await uploadAttachmentDirect(file, filePath);
      if (!result.success) throw new Error(result.message);

      setAttachments((prev) => [...prev, { url: result.url, name: file.name }]);
      toast.success("Lampiran berhasil diunggah");
    } catch (error: any) {
      toast.error("Gagal mengunggah file", {
        description: getUploadErrorMessage(error),
      });
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = (index: number) =>
    setAttachments((prev) => prev.filter((_, i) => i !== index));

  // "Pakai Template" - lewat ?template=<id> yang sama dgn tombol "Gunakan" di
  // halaman Template Pengajuan; param lain (mis. ?ulang=) dipertahankan.
  const applyTemplate = (id: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("template", String(id));
    replaceQueryUrl(`/petty-cash/input-pengajuan?${params.toString()}`);
  };

  const handleSubmit = async () => {
    // Dicek ulang pakai jam SAAT INI (minDate bisa telat sampai semenit).
    if (neededDate < getEarliestNeededDate()) {
      return toast.error(
        "Tanggal Dibutuhkan paling cepat minggu depan - minggu ini dan yang sudah lewat tidak bisa dipilih.",
      );
    }
    if (isLourdes && !lourdesCoa) {
      return toast.error("Pilih company (GMI/GIS) untuk pengajuan ini dulu.");
    }
    if (items.length === 0) {
      return toast.error("Tambahkan minimal 1 barang.");
    }
    if (items.some((it) => !it.part_name.trim())) {
      return toast.error("Nama barang wajib diisi untuk semua baris.");
    }
    if (items.some((it) => !it.qty || it.qty <= 0)) {
      return toast.error("Qty setiap barang wajib diisi dan lebih dari 0.");
    }
    if (hasUnresolvedCoa(items)) {
      return toast.error(
        "Setiap barang wajib punya company (GMI/GIS) - lengkapi dulu baris yang belum dipilih.",
      );
    }
    if (!penggunaIsSelf && !penggunaBudget) {
      return toast.error(
        "Pilih user Pengguna Budget, atau centang \"Saya sendiri\".",
      );
    }
    if (!profile?.company || !profile?.department) {
      return toast.error("Data profil (Company/Departemen) tidak lengkap.");
    }

    setLoading(true);
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Sesi login berakhir.");

      const newPengajuan = await createPettyCashPengajuan(
        {
          company_code: profile.company,
          department: profile.department,
          needed_date: neededDate,
          site: profile.lokasi ?? null,
          pengguna_budget:
            !penggunaIsSelf && penggunaBudget
              ? penggunaBudget
              : {
                  id: user.id,
                  nama: profile.nama,
                  department: profile.department,
                },
          is_eskalasi:
            canEscalate && (isEskalasi || !!eligibility?.requiresEskalasi),
          notes,
          items,
          attachments,
        },
        user.id,
      );

      toast.success(
        `Pengajuan ${newPengajuan.kode_pengajuan} berhasil dikirim dan masuk jalur approval.`,
      );
      router.push("/petty-cash/pengajuan-saya");
    } catch (error: any) {
      toast.error("Gagal mengirim pengajuan", { description: error.message });
    } finally {
      setLoading(false);
    }
  };

  // Nilai "YYYY-MM-DD" diparse sebagai jam lokal (bukan UTC) utk DatePicker.
  const neededDateValue = new Date(`${neededDate}T00:00:00`);
  const minDateValue = new Date(`${minDate}T00:00:00`);
  const calendarEndMonth = new Date(minDateValue.getFullYear() + 1, 11, 1);

  const notesText = extractPlainText(notes);
  const incompleteItemCount = items.filter(
    (it) => !it.part_name.trim() || !it.qty || it.qty <= 0 || !it.coa,
  ).length;

  const summaryChecks: FormSummaryCheck[] = [
    ...(isLourdes
      ? [
          {
            id: "company",
            label: "Company pengajuan",
            status: lourdesCoa ? "done" : "todo",
            value: lourdesCoa ?? undefined,
            hint: lourdesCoa ? undefined : "Pilih GMI atau GIS",
            targetId: "pc-field-company",
          } satisfies FormSummaryCheck,
        ]
      : []),
    {
      id: "tanggal",
      label: "Tanggal dibutuhkan",
      status: neededDate >= minDate ? "done" : "todo",
      value: format(neededDateValue, "dd MMM yyyy", { locale: localeId }),
      targetId: "pc-field-tanggal",
    },
    {
      id: "minggu",
      label: "Minggu ke-",
      status: selectedWeek ? "done" : "todo",
      value: selectedWeek ? `Minggu ke-${selectedWeek.no}` : undefined,
      targetId: "pc-field-minggu",
    },
    {
      id: "pengguna",
      label: "Pengguna budget",
      status: penggunaIsSelf || penggunaBudget ? "done" : "todo",
      value: penggunaIsSelf
        ? "Saya sendiri"
        : (penggunaBudget?.nama ?? undefined),
      hint: penggunaIsSelf || penggunaBudget ? undefined : "Pilih user",
      targetId: "pc-field-pengguna",
    },
    ...(canEscalate && (isEskalasi || eligibility?.requiresEskalasi)
      ? [
          {
            id: "eskalasi",
            label: "Eskalasi",
            status: "done",
            value: "Ditandai eskalasi",
            targetId: "pc-field-eskalasi",
          } satisfies FormSummaryCheck,
        ]
      : []),
    {
      id: "items",
      label: "Daftar barang",
      status: items.length > 0 && incompleteItemCount === 0 ? "done" : "todo",
      value: items.length > 0 ? `${items.length} barang` : undefined,
      hint:
        items.length === 0
          ? "Minimal 1 barang"
          : incompleteItemCount > 0
            ? `${incompleteItemCount} barang belum lengkap (nama/qty/company)`
            : undefined,
      targetId: "pc-section-items",
    },
    {
      id: "catatan",
      label: "Catatan tambahan",
      status: notes ? "done" : "optional",
      value: notesText ? (
        <span className="font-normal text-muted-foreground">{notesText}</span>
      ) : undefined,
      targetId: "pc-field-catatan",
    },
    {
      id: "lampiran",
      label: "Lampiran",
      status: attachments.length > 0 ? "done" : "optional",
      value:
        attachments.length > 0 ? `${attachments.length} file` : undefined,
      targetId: "pc-section-attachments",
    },
  ];

  if (eligibilityLoading) {
    return (
      <Content title="Input Pengajuan Petty Cash">
        <div className="flex items-center justify-center h-64">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      </Content>
    );
  }

  if (eligibility && !eligibility.eligible) {
    return (
      <Content
        title="Input Pengajuan Petty Cash"
        description="Ajukan kebutuhan barang Petty Cash - pilih dari katalog atau tambah manual."
      >
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Belum bisa membuat Pengajuan baru</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4 space-y-1">
              {eligibility.reasons.map((reason, i) => (
                <li key={i}>{reason}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
        <div className="mt-4">
          <Button variant="outline" onClick={() => router.push("/petty-cash/pengajuan-saya")}>
            Kembali ke Pengajuan Saya
          </Button>
        </div>
      </Content>
    );
  }

  return (
    <FormSummaryLayout
      summary={{
        title: "Ringkasan Pengajuan",
        subtitle: [itemsCoa ?? profile?.company, profile?.department]
          .filter(Boolean)
          .join(" · "),
        checks: summaryChecks,
        submitLabel: "Kirim Pengajuan",
        submittingLabel: "Mengirim...",
        submitIcon: <Send className="mr-2 h-4 w-4" />,
        onSubmit: handleSubmit,
        submitting: loading,
        disabled: uploading || templateLoading || ulangLoading,
        children: (
          <div className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                Total pengajuan
              </span>
              <span className="text-lg font-bold tabular-nums">
                {formatCurrency(totalAmount)}
              </span>
            </div>
            <PcCoaBreakdown items={items} />
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="text-muted-foreground">Sisa budget</span>
              <span className="font-medium tabular-nums">
                {resolvedBudget
                  ? formatCurrency(resolvedBudget.current_budget)
                  : "-"}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="text-muted-foreground">
                Sisa budget minggu tujuan
              </span>
              <span
                className={cn(
                  "font-medium tabular-nums",
                  weekShort && "text-amber-700 dark:text-amber-400",
                )}
              >
                {weekRemainingText}
              </span>
            </div>
            <PcBudgetWarning
              amount={totalAmount}
              budgetRemaining={
                resolvedBudget && getAvailableBudget(resolvedBudget)
              }
              budgetName={resolvedBudget?.name}
            />
            <PcWeekBudgetWarning amount={totalAmount} outlook={weekOutlook} />
          </div>
        ),
      }}
    >
      <Content
        title="Input Pengajuan Petty Cash"
        description="Ajukan kebutuhan barang Petty Cash. Setelah dikirim, pengajuan otomatis masuk jalur approval sesuai Template Approval departemen Anda."
      >
        <div className="grid grid-cols-12 gap-4 [&>*]:min-w-0">
          {ulangSource && (
            <Alert className="col-span-12">
              <Info className="h-4 w-4" />
              <AlertTitle>
                Mengajukan ulang {ulangSource.kode_pengajuan} yang ditolak
              </AlertTitle>
              <AlertDescription>
                <p>
                  Barang, catatan, dan lampiran sudah dimuat dari Pengajuan
                  lama. Perbaiki sesuai alasan penolakan (
                  <Link
                    href={`/petty-cash/pengajuan/${ulangSource.id}`}
                    target="_blank"
                    className="text-primary hover:underline"
                  >
                    lihat detail
                  </Link>
                  ), pilih ulang tanggal dibutuhkan, lalu kirim sebagai
                  Pengajuan baru.
                </p>
              </AlertDescription>
            </Alert>
          )}

          <div className="col-span-12 flex flex-col gap-2 rounded-lg border border-dashed p-3 sm:flex-row sm:items-center sm:justify-between">
            {appliedTemplateName ? (
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <FileStack className="h-4 w-4 shrink-0 text-primary" />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  Menggunakan template <strong>{appliedTemplateName}</strong>.
                  Semua isian tetap bisa diedit.
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <FileStack className="h-4 w-4 shrink-0" />
                Pengajuan rutin? Pakai Template Pengajuan supaya tidak perlu
                input barang satu per satu.
              </div>
            )}
            <div className="flex shrink-0">
              <PcPengajuanTemplatePicker
                hasItems={items.length > 0}
                onSelect={applyTemplate}
              />
            </div>
          </div>

          {isLourdes && (
            <div
              id="pc-field-company"
              className="col-span-12 flex flex-col gap-2 rounded-md"
            >
              <Label className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-primary" />
                Company Pengajuan <span className="text-red-500">*</span>
              </Label>
              <div className="grid grid-cols-2 gap-3 [&>*]:min-w-0">
                {(["GMI", "GIS"] as const).map((company) => {
                  const logo = COMPANY_LOGOS[company].landscape;
                  return (
                    <button
                      key={company}
                      type="button"
                      onClick={() => setLourdesCoa(company)}
                      className={cn(
                        "flex flex-col items-center gap-2 px-3 py-3 rounded-lg border-2 font-bold text-lg transition-all",
                        lourdesCoa === company
                          ? "border-primary bg-primary/10 text-primary shadow-sm"
                          : "border-border hover:border-primary/40 text-muted-foreground",
                      )}
                    >
                      {/* Tinggi tetap supaya label kedua tombol sejajar
                          walau rasio logo GMI & GIS beda jauh. */}
                      <span className="flex h-12 w-full items-center justify-center">
                        <Image
                          src={logo.src}
                          alt={`Logo ${company}`}
                          width={logo.width}
                          height={logo.height}
                          className={cn(
                            "h-auto w-auto max-w-full",
                            logo.className,
                          )}
                        />
                      </span>
                      {company}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {lourdesCoa ? (
                  <>
                    Pengajuan ini dicatat untuk company{" "}
                    <strong>{lourdesCoa}</strong> dan katalog barang mengikuti
                    company tersebut.{" "}
                  </>
                ) : (
                  "Katalog barang yang muncul mengikuti company yang dipilih. "
                )}
                Mengganti company akan mengosongkan daftar barang.
              </p>
            </div>
          )}

          <div className="flex flex-col gap-2 col-span-12 md:col-span-6">
            <Label>Nama Pemohon</Label>
            <Input readOnly disabled value={profile?.nama || "Memuat..."} />
          </div>
          <div className="flex flex-col gap-2 col-span-12 md:col-span-6">
            <Label>Budget</Label>
            <Input
              readOnly
              disabled
              value={
                resolvedBudget
                  ? `${resolvedBudget.name} ${resolvedBudget.year} (Sisa ${formatCurrency(resolvedBudget.current_budget)})`
                  : `Belum ada budget ${getBudgetYear(neededDate)} yang aktif untuk departemen ini`
              }
            />
          </div>
          {/* Baris sendiri, lebarnya disamakan dgn kolom kiri (md:w-1/2 +
              setengah gap) supaya sejajar dengan "Nama Pemohon". */}
          <div id="pc-field-pengguna" className="col-span-12 rounded-md">
            <div className="md:w-1/2 md:pr-2">
              <PcPenggunaBudgetField
                isSelf={penggunaIsSelf}
                onIsSelfChange={setPenggunaIsSelf}
                selected={penggunaBudget}
                onSelect={setPenggunaBudget}
                selfId={profile?.id}
              />
            </div>
          </div>
          {canEscalate && (
            <div
              id="pc-field-eskalasi"
              className={cn(
                "col-span-12 rounded-md border p-3",
                isEskalasi || eligibility?.requiresEskalasi
                  ? "border-rose-200 bg-rose-50/60 dark:border-rose-900 dark:bg-rose-950/30"
                  : "border-dashed",
              )}
            >
              <label className="flex items-start gap-2 text-sm cursor-pointer">
                <Checkbox
                  className="mt-0.5"
                  checked={isEskalasi || !!eligibility?.requiresEskalasi}
                  disabled={!!eligibility?.requiresEskalasi}
                  onCheckedChange={(checked) => setIsEskalasi(checked === true)}
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Siren className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                    Tandai sebagai Eskalasi
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {eligibility?.requiresEskalasi
                      ? `Anda masih punya tarikan yang belum dideklarasikan (${eligibility.pendingSubVoucherKodes.join(", ")}). Sebagai GA/Admin Anda tetap bisa mengajukan, dan Pengajuan ini otomatis ditandai Eskalasi.`
                      : "Khusus GA/Admin - untuk kebutuhan mendesak. Penanda ini terlihat oleh approver & di laporan, tapi tidak ikut dicetak."}
                  </span>
                </span>
              </label>
            </div>
          )}
          <div className="flex flex-col gap-2 col-span-12 md:col-span-4">
            <Label>Perusahaan</Label>
            <Input readOnly disabled value={profile?.company || "Memuat..."} />
          </div>
          <div className="flex flex-col gap-2 col-span-12 md:col-span-4">
            <Label>Departemen</Label>
            <Input
              readOnly
              disabled
              value={profile?.department || "Memuat..."}
            />
          </div>
          <div className="flex flex-col gap-2 col-span-12 md:col-span-4">
            <Label>Site</Label>
            <Input readOnly disabled value={profile?.lokasi || "-"} />
          </div>

          <div
            id="pc-field-tanggal"
            className="flex flex-col gap-2 col-span-12 md:col-span-6 rounded-md"
          >
            <Label>
              Tanggal Dibutuhkan <span className="text-red-500">*</span>
            </Label>
            <DatePicker
              value={neededDateValue}
              onChange={(date) => date && setNeededDate(getLocalDateString(date))}
              minDate={minDateValue}
              endMonth={calendarEndMonth}
            />
            <p className="text-xs text-muted-foreground">
              Paling cepat minggu depan. Minggu ke- otomatis mengikuti tanggal
              ini.
            </p>
          </div>
          <div
            id="pc-field-minggu"
            className="flex flex-col gap-2 col-span-12 md:col-span-6 rounded-md"
          >
            <Label className="flex items-center gap-1.5">
              <CalendarClock className="h-3.5 w-3.5" />
              Minggu ke- <span className="text-red-500">*</span>
            </Label>
            <SearchableSelect
              value={selectedWeek?.start ?? ""}
              onValueChange={(start) => {
                if (start && start !== selectedWeek?.start) setNeededDate(start);
              }}
            >
              <SearchableSelectTrigger>
                <SearchableSelectValue placeholder="Pilih minggu" />
              </SearchableSelectTrigger>
              <SearchableSelectContent>
                {selectableWeeks.map((w) => (
                  <SearchableSelectItem key={w.start} value={w.start}>
                    {formatSelectableWeek(w)}
                  </SearchableSelectItem>
                ))}
              </SearchableSelectContent>
            </SearchableSelect>
            <p className="text-xs text-muted-foreground">
              Minggu Senin-Minggu, sama dengan pembagian budget mingguan. Minggu
              ini dan yang sudah lewat tidak bisa dipilih; di akhir bulan
              otomatis lanjut ke minggu pertama bulan berikutnya.
            </p>
            {weekOutlook && (
              <p
                className={cn(
                  "flex items-center gap-1 text-xs",
                  weekShort
                    ? "font-medium text-amber-700 dark:text-amber-400"
                    : "text-muted-foreground",
                )}
              >
                {weekShort && <AlertTriangle className="h-3 w-3 shrink-0" />}
                Sisa budget minggu tersebut {weekRemainingText} dari{" "}
                {formatCurrency(weekOutlook.limit)}
                {weekShort &&
                  (weekOutlook.available <= 0 ? " - habis" : " - tidak cukup")}
              </p>
            )}
          </div>

          <div
            id="pc-field-catatan"
            className="flex flex-col gap-2 col-span-12 rounded-md"
          >
            <Label>
              Catatan Tambahan{" "}
              <span className="text-xs font-normal text-muted-foreground">
                (Opsional)
              </span>
            </Label>
            <RichMentionEditor
              key={ulangSource ? `ulang-${ulangSource.id}` : "new"}
              ref={notesEditorRef}
              initialContent={
                ulangSource ? parseRichValue(ulangSource.notes) : undefined
              }
              placeholder="Konteks/keterangan tambahan untuk pengajuan ini..."
              onChange={() =>
                setNotes(
                  notesEditorRef.current?.isEmpty()
                    ? ""
                    : stringifyRichContent(
                        notesEditorRef.current?.getJSON() ?? {
                          type: "doc",
                        },
                      ),
                )
              }
            />
            <p className="text-xs text-muted-foreground">
              Gunakan @ (orang), # (barang), $ (vendor), / (dokumen) untuk
              menandai (tag).
            </p>
          </div>
        </div>
      </Content>

      <Content
        id="pc-section-items"
        title="Daftar Barang"
        description="Cari dari katalog Barang Petty Cash, atau tambahkan Barang Manual jika belum ada di katalog. Barang manual yang sering diajukan sebaiknya diminta ke GA untuk ditambahkan ke katalog."
      >
        {templateLoading || ulangLoading ? (
          <p className="text-sm text-muted-foreground italic flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />{" "}
            {ulangLoading ? "Memuat Pengajuan lama..." : "Memuat template..."}
          </p>
        ) : isLourdes && !lourdesCoa ? (
          <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
            Pilih Company Pengajuan (GMI/GIS) terlebih dahulu sebelum
            menambahkan barang.
          </div>
        ) : (
          <PcItemsEditor
            key={`${isLourdes ? lourdesCoa : "fixed"}-${
              templateId ?? (ulangSource ? `ulang-${ulangSource.id}` : "blank")
            }`}
            initialItems={templateItems.map((it) => {
              const catalog = it.barang_id
                ? templateCatalogCoa[it.barang_id]
                : undefined;
              return {
                ...it,
                coa: itemsCoa,
                category:
                  (catalog &&
                    itemsCoa &&
                    pettyCashBarangCoaFor(catalog, itemsCoa)) ||
                  it.category,
                subtotal: lineTotal(it.qty, it.unit_price),
              };
            })}
            onChange={setItems}
            coaMode="locked"
            lockedCoa={itemsCoa}
            coaSearchFilter={itemsCoa}
          />
        )}
      </Content>

      <Content
        id="pc-section-attachments"
        title="Lampiran File"
        description="Opsional - referensi pendukung, misalnya quotation atau link produk. Format JPG, PNG, PDF, maksimal 5MB."
      >
        <div className="flex flex-col gap-4">
          <FileDropzone camera onFiles={handleFileUpload} disabled={uploading} />
          {uploading && (
            <p className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Mengunggah lampiran...
            </p>
          )}
          {attachments.length > 0 && (
            <ul className="space-y-2">
              {attachments.map((file, index) => (
                <li
                  key={index}
                  className="flex justify-between items-center gap-2 p-2 bg-muted rounded text-sm"
                >
                  <a
                    href={file.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-2 min-w-0 hover:underline"
                  >
                    <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{file.name}</span>
                  </a>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => removeAttachment(index)}
                  >
                    <Trash2 className="h-4 w-4 text-destructive" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Content>
    </FormSummaryLayout>
  );
}
