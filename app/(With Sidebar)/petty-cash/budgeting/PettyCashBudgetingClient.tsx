// src/app/(With Sidebar)/petty-cash/budgeting/PettyCashBudgetingClient.tsx
//
// "Budgeting" Petty Cash (GA/Admin only) - kelola pool budget per
// PERUSAHAAN (GMI/GIS/LOURDES) yang mencakup satu atau lebih DEPARTEMEN &
// SITE (dipilih lewat checkbox), AUTO-terisi ke Input Pengajuan baru (lihat
// komentar PettyCashBudget di type/index.ts & resolveAutoBudget).
// Pola & tampilannya SENGAJA dibuat identik dengan
// app/(With Sidebar)/cost-center-management/CostCenterClient.tsx (cost
// center milik MR/PO) supaya konsisten - search + pagination + filter
// "Perusahaan" khusus admin company LOURDES - bedanya di sini TIDAK ada
// kolom "Kode" seperti Cost Center, karena Budget Petty Cash tidak
// memakainya.

"use client";

import { Fragment, useCallback, useEffect, useState, useTransition } from "react";
import { Content } from "@/components/content";
import { ListSearchInput } from "@/components/list-search-input";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { StickyHeaderTable } from "@/components/sticky-header-table";
import { TablePaginationFooter } from "@/components/table-pagination-footer";
import {
  SortableTableHead,
  resolveSort,
  type SortColumnConfig,
} from "@/components/sortable-table-head";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CheckboxGroupField } from "@/components/checkbox-group-field";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import {
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { isGADepartment } from "@/lib/constants/departments";
import { cn, formatCurrency } from "@/lib/utils";
import { dataDepartment, dataLokasi } from "@/type/comboboxData";
import { toast } from "@/lib/toast";
import { PettyCashBudget, Profile } from "@/type";
import {
  fetchBudgets,
  fetchBudgetWeekUsage,
  createBudget,
  updateAnnualBudget,
  updateBudgetScope,
  setBudgetActiveStatus,
  deleteBudget,
} from "@/services/pettyCashBudgetService";
import { PcAdminDeleteDialog } from "@/components/petty-cash/PcAdminDeleteDialog";
import {
  CalendarRange,
  Copy,
  Loader2,
  Plus,
  Edit,
  History,
  Power,
  PowerOff,
  Trash2,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { pushQueryUrl } from "@/lib/query-url";
import { User } from "@supabase/supabase-js";
import { LIMIT_OPTIONS } from "@/type/enum";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { ActiveFilter, FilterPanel } from "@/components/filter-panel";
import { BudgetHistoryDialog } from "@/components/budget-history-dialog";
import { loadPcBudgetHistory } from "@/lib/pcBudgetHistory";
import { PcBudgetCurrentPeriod } from "@/components/petty-cash/PcBudgetCurrentPeriod";
import { PcBudgetPeriodDialog } from "@/components/petty-cash/PcBudgetPeriodDialog";
import {
  buildBudgetMonths,
  getBudgetYear,
  getJakartaToday,
  WeekUsageMap,
} from "@/lib/pcBudgetPeriod";
import { sumMoney } from "@/lib/money";

function BudgetDialog({
  open,
  onOpenChange,
  onSave,
  adminUser,
  budget,
  copyFrom,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
  adminUser: User | null;
  budget: PettyCashBudget | null; // null = Create, not null = Edit
  // Create dgn isian awal dari budget ini, utk tahun berikutnya.
  copyFrom: PettyCashBudget | null;
}) {
  const isCreateMode = !budget;
  const [name, setName] = useState("");
  const [departments, setDepartments] = useState<string[]>([]);
  const [sites, setSites] = useState<string[]>([]);
  const [companyCode, setCompanyCode] = useState("");
  const [initialBudget, setInitialBudget] = useState(0);
  const [year, setYear] = useState(getBudgetYear);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const source = budget ?? copyFrom;
    if (source) {
      setName(source.name);
      setDepartments(source.departments ?? []);
      setSites(source.sites ?? []);
      setCompanyCode(source.company_code || "");
      setInitialBudget(Number(source.initial_budget));
      setYear(budget ? source.year : source.year + 1);
    } else {
      setName("");
      setDepartments([]);
      setSites([]);
      setCompanyCode("");
      setInitialBudget(0);
      setYear(getBudgetYear());
    }
    setReason("");
  }, [budget, copyFrom, open]);

  const months = buildBudgetMonths(initialBudget, year);
  const weekly = months.flatMap((m) => m.weeks.map((w) => w.amount));
  // Sisa budget setelah disimpan = sisa sekarang + selisih budget tahunan.
  const nextRemaining = budget
    ? sumMoney([budget.current_budget, initialBudget, -budget.initial_budget])
    : null;

  const handleSubmit = async () => {
    if (!adminUser) {
      toast.error("Sesi admin tidak ditemukan.");
      return;
    }
    if (departments.length === 0) {
      toast.error("Pilih minimal 1 departemen.");
      return;
    }
    // Budget lama tanpa site (utk requester yang belum punya site) boleh
    // tetap tanpa site; budget baru wajib pilih site.
    if (!(initialBudget > 0)) {
      toast.error("Budget tahunan harus lebih dari 0.");
      return;
    }
    if (nextRemaining != null && nextRemaining < Number(budget?.reserved_budget ?? 0)) {
      toast.error(
        "Budget tahunan lebih kecil dari yang sudah terpakai & menunggu dibayar.",
      );
      return;
    }
    if (sites.length === 0 && !copyFrom && (isCreateMode || (budget?.sites ?? []).length > 0)) {
      toast.error("Pilih minimal 1 site/lokasi.");
      return;
    }
    setLoading(true);
    try {
      if (budget) {
        const amountChanged = initialBudget !== Number(budget.initial_budget);
        if (amountChanged && !reason.trim()) {
          toast.error("Alasan penyesuaian budget wajib diisi.");
          setLoading(false);
          return;
        }
        // Cakupan dulu: kalau beririsan dgn budget lain, trigger DB menolak
        // sebelum nominal ikut berubah.
        await updateBudgetScope(budget, departments, sites, adminUser.id);
        if (amountChanged) {
          await updateAnnualBudget(budget.id, initialBudget, reason);
        }
        toast.success(`Budget "${budget.name}" berhasil diperbarui.`);
      } else {
        if (!name.trim() || !companyCode) {
          toast.error("Nama dan Perusahaan wajib diisi.");
          setLoading(false);
          return;
        }
        await createBudget(
          {
            name: name.trim(),
            departments,
            sites,
            company_code: companyCode,
            year,
            initial_budget: initialBudget,
          },
          adminUser.id,
        );
        toast.success(`Budget "${name}" ${year} berhasil dibuat.`);
      }
      onSave();
      onOpenChange(false);
    } catch (err: any) {
      toast.error("Gagal menyimpan data", { description: err.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isCreateMode
              ? copyFrom
                ? `Salin Budget ke ${year}`
                : "Buat Budget Baru"
              : `Edit Budget: ${budget?.name} ${budget?.year}`}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-2">
            <Label htmlFor="name">Nama</Label>
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              disabled={!isCreateMode}
              placeholder="Ex: Budget GA"
            />
          </div>
          <CheckboxGroupField
            label="Departemen"
            options={dataDepartment}
            value={departments}
            onChange={setDepartments}
          />
          <CheckboxGroupField
            label="Site/Lokasi"
            options={dataLokasi}
            value={sites}
            onChange={setSites}
            hint={
              !isCreateMode && sites.length === 0
                ? "Budget ini untuk requester yang belum punya site."
                : undefined
            }
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-2">
              <Label>Perusahaan</Label>
              <SearchableSelect
                onValueChange={setCompanyCode}
                value={companyCode}
                disabled={!isCreateMode}
              >
                <SearchableSelectTrigger className="w-full">
                  <SearchableSelectValue placeholder="Pilih Perusahaan..." />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  <SearchableSelectItem value="GMI">GMI</SearchableSelectItem>
                  <SearchableSelectItem value="GIS">GIS</SearchableSelectItem>
                  <SearchableSelectItem value="LOURDES">LOURDES</SearchableSelectItem>
                </SearchableSelectContent>
              </SearchableSelect>
            </div>
            <div className="space-y-2">
              <Label>Tahun</Label>
              <SearchableSelect
                onValueChange={(v) => setYear(Number(v))}
                value={String(year)}
                disabled={!isCreateMode}
              >
                <SearchableSelectTrigger className="w-full">
                  <SearchableSelectValue placeholder="Pilih Tahun..." />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  {[
                    ...new Set([
                      getBudgetYear(),
                      getBudgetYear() + 1,
                      year,
                    ]),
                  ]
                    .sort()
                    .map((y) => (
                      <SearchableSelectItem key={y} value={String(y)}>
                        {y}
                      </SearchableSelectItem>
                    ))}
                </SearchableSelectContent>
              </SearchableSelect>
            </div>
            <div className="space-y-2">
              <Label htmlFor="budget">Budget Tahunan</Label>
              <CurrencyInput
                id="budget"
                value={initialBudget}
                onValueChange={setInitialBudget}
                placeholder="Rp 0"
              />
            </div>
          </div>
          <dl className="grid grid-cols-1 gap-2 rounded-md border bg-muted/30 p-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs text-muted-foreground">Per bulan</dt>
              <dd className="font-semibold tabular-nums">
                {formatCurrency(months[0].amount)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                Per minggu (5 / 4 minggu)
              </dt>
              <dd className="font-semibold tabular-nums">
                {formatCurrency(Math.min(...weekly))} -{" "}
                {formatCurrency(Math.max(...weekly))}
              </dd>
            </div>
            {nextRemaining != null && (
              <div>
                <dt className="text-xs text-muted-foreground">
                  Sisa budget tahunan
                </dt>
                <dd
                  className={cn(
                    "font-semibold tabular-nums",
                    nextRemaining < 0 && "text-destructive",
                  )}
                >
                  {formatCurrency(nextRemaining)}
                </dd>
              </div>
            )}
          </dl>
          <p className="text-xs text-muted-foreground">
            Pengajuan dari requester yang departemen DAN site-nya tercentang
            di sini (dan perusahaannya sama) otomatis memakai budget ini.
            Satu kombinasi departemen + site hanya boleh dipakai satu budget
            aktif per tahun. Budget bulanan & mingguan otomatis mengikuti
            budget tahunan, dan Tarik Dana ditolak kalau melewati budget
            mingguan.
          </p>
          {!isCreateMode && (
            <div className="space-y-2">
              <Label htmlFor="reason">
                Alasan Update{" "}
                <span className="font-normal text-muted-foreground">
                  (wajib kalau nominal diubah)
                </span>
              </Label>
              <Textarea
                id="reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Mis: Top-up budget Q4..."
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            Batal
          </Button>
          <Button onClick={handleSubmit} disabled={loading}>
            {loading ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              "Simpan"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// Daftar departemen/site budget - ringkas: 3 pertama + "+N lagi".
function ScopeChips({
  values,
  empty = "-",
}: {
  values: string[] | null | undefined;
  empty?: string;
}) {
  const list = values ?? [];
  if (list.length === 0)
    return <span className="text-muted-foreground">{empty}</span>;
  const shown = list.slice(0, 3);
  return (
    <div className="flex flex-wrap gap-1" title={list.join(", ")}>
      {shown.map((v) => (
        <Badge key={v} variant="outline" className="font-normal">
          {v}
        </Badge>
      ))}
      {list.length > shown.length && (
        <Badge variant="secondary" className="font-normal">
          +{list.length - shown.length} lagi
        </Badge>
      )}
    </div>
  );
}

function HistoryDialog({
  open,
  onOpenChange,
  budget,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  budget: PettyCashBudget | null;
}) {
  return (
    <BudgetHistoryDialog
      open={open}
      onOpenChange={onOpenChange}
      name={budget?.name}
      sourceKey={budget?.id ?? null}
      load={() => (budget ? loadPcBudgetHistory(budget.id) : Promise.resolve([]))}
      meta={[
        { label: "Departemen", value: budget?.departments?.join(", ") },
        { label: "Site", value: budget?.sites?.join(", ") || "Tanpa site" },
        { label: "Perusahaan", value: budget?.company_code },
      ]}
      isActive={budget?.is_active}
      initialBudget={budget?.initial_budget}
      currentBudget={budget?.current_budget}
      exportFileName={`Riwayat_Budget_PC_${budget?.name ?? ""}`}
    />
  );
}

// Kolom yang bisa di-sort lewat klik header tabel (key = nilai di URL).
const DEFAULT_SORT = "department.asc";
const SORTABLE_COLUMNS: Record<string, SortColumnConfig> = {
  name: { column: "name" },
  year: { column: "year" },
  department: { column: "department" },
  site: { column: "site" },
  company_code: { column: "company_code" },
  is_active: { column: "is_active" },
  initial_budget: { column: "initial_budget" },
  current_budget: { column: "current_budget" },
};

const SEARCH_FIELDS = [
  "Nama",
  "Departemen",
  "Site/Lokasi",
];

export function PettyCashBudgetingClientContent() {
  const s = createClient();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [data, setData] = useState<PettyCashBudget[]>([]);
  // Pemakaian mingguan per budget id, dimuat setelah tabelnya tampil.
  const [weekUsage, setWeekUsage] = useState<Map<number, WeekUsageMap>>(
    new Map(),
  );
  const [totalItems, setTotalItems] = useState(0);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [adminProfile, setAdminProfile] = useState<Profile | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);

  const currentPage = Number(searchParams.get("page") || "1");
  const limit = Number(searchParams.get("limit") || 25);
  const searchTerm = searchParams.get("search") || "";
  const sortFilter = searchParams.get("sort") || DEFAULT_SORT;
  const companyFilter = searchParams.get("company") || "";
  const yearFilter = searchParams.get("year") || "";

  // Push ke URL hanya dari ketikan user - lihat hooks/use-url-search-input.ts
  const [searchInput, setSearchInput, resetSearchInput] = useUrlSearchInput(
    searchTerm,
    (value) =>
      startTransition(() => {
        pushQueryUrl(`${pathname}?${createQueryString({ search: value })}`);
      }),
  );

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [selectedBudget, setSelectedBudget] = useState<PettyCashBudget | null>(
    null,
  );
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [copySource, setCopySource] = useState<PettyCashBudget | null>(null);
  const [periodTarget, setPeriodTarget] = useState<PettyCashBudget | null>(
    null,
  );
  const [deleteTarget, setDeleteTarget] = useState<PettyCashBudget | null>(
    null,
  );

  const createQueryString = useCallback(
    (paramsToUpdate: Record<string, string | number | undefined>) => {
      const params = new URLSearchParams(searchParams.toString());
      Object.entries(paramsToUpdate).forEach(([name, value]) => {
        if (
          value !== undefined &&
          value !== null &&
          String(value).trim() !== ""
        ) {
          params.set(name, String(value));
        } else {
          params.delete(name);
        }
      });
      if (Object.keys(paramsToUpdate).some((k) => k !== "page")) {
        params.set("page", "1");
      }
      return params.toString();
    },
    [searchParams],
  );

  const handlePageChange = (page: number) => {
    startTransition(() => {
      pushQueryUrl(`${pathname}?${createQueryString({ page })}`);
    });
  };

  const loadData = useCallback(() => {
    async function fetchData() {
      setLoading(true);
      const {
        data: { user },
      } = await s.auth.getUser();
      if (!user) {
        router.push("/auth/login");
        return;
      }
      setAuthUser(user);

      const { data: profileData } = await s
        .from("users_with_profiles")
        .select("*")
        .eq("id", user.id)
        .single();

      const isAllowed =
        profileData?.role === "admin" ||
        isGADepartment(profileData?.department) ||
        profileData?.department === "General Manager";
      if (!profileData || !isAllowed) {
        toast.error("Akses ditolak.");
        router.push("/dashboard");
        return;
      }
      setAdminProfile(profileData);

      try {
        const { data: budgetData, count } = await fetchBudgets(
          currentPage,
          limit,
          searchTerm,
          companyFilter,
          profileData,
          resolveSort(sortFilter, SORTABLE_COLUMNS, DEFAULT_SORT),
          Number(yearFilter) || null,
        );
        setData(budgetData);
        setTotalItems(count);
        const ids = budgetData.map((b) => b.id);
        fetchBudgetWeekUsage(ids)
          .then((rows) =>
            setWeekUsage(
              (prev) =>
                new Map([
                  ...prev,
                  ...ids.map((id): [number, WeekUsageMap] => [
                    id,
                    new Map(
                      rows
                        .filter((r) => r.budget_id === id)
                        .map((r) => [r.week_start, r]),
                    ),
                  ]),
                ]),
            ),
          )
          .catch((err: any) =>
            toast.error("Gagal memuat pemakaian budget", {
              description: err.message,
            }),
          );
      } catch (err: any) {
        toast.error("Gagal memuat budget", { description: err.message });
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [s, currentPage, limit, searchTerm, sortFilter, companyFilter, yearFilter, router]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleFilterChange = (
    updates: Record<string, string | number | undefined>,
  ) => {
    startTransition(() => {
      pushQueryUrl(`${pathname}?${createQueryString(updates)}`);
    });
  };

  const handleOpenNew = () => {
    setSelectedBudget(null);
    setCopySource(null);
    setIsFormOpen(true);
  };

  const handleOpenCopy = (b: PettyCashBudget) => {
    setSelectedBudget(null);
    setCopySource(b);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (b: PettyCashBudget) => {
    setCopySource(null);
    setSelectedBudget(b);
    setIsFormOpen(true);
  };

  const handleOpenHistory = (b: PettyCashBudget) => {
    setSelectedBudget(b);
    setIsHistoryOpen(true);
  };

  const handleToggleActive = async (b: PettyCashBudget) => {
    if (!authUser) {
      toast.error("Sesi admin tidak ditemukan.");
      return;
    }
    const willDeactivate = b.is_active !== false;

    setTogglingId(b.id);
    try {
      await setBudgetActiveStatus(b.id, !willDeactivate, authUser.id);
      toast.success(
        willDeactivate
          ? `Budget "${b.name}" dinonaktifkan.`
          : `Budget "${b.name}" diaktifkan.`,
      );
      loadData();
    } catch (err: any) {
      toast.error("Gagal mengubah status budget", {
        description: err.message,
      });
    } finally {
      setTogglingId(null);
    }
  };

  // Hapus permanen (admin only) - pengecekan dokumen aktif, snapshot nama
  // budget ke dokumen & audit log semuanya di RPC
  // admin_delete_petty_cash_budget (0035_petty_cash_budget_delete.sql).
  // Error dilempar ke PcAdminDeleteDialog (toast, dialog tetap terbuka).
  const isAdmin = adminProfile?.role === "admin";
  const handleDelete = async (b: PettyCashBudget, reason: string) => {
    const res = await deleteBudget(b.id, reason);
    const docCount = res.pengajuan_terdampak + res.voucher_terdampak;
    toast.success(`Budget "${b.name}" dihapus permanen.`, {
      description: docCount
        ? `${res.pengajuan_terdampak} Pengajuan & ${res.voucher_terdampak} Voucher tetap menyimpan nama budget ini.`
        : undefined,
    });
    loadData();
  };

  // --- Chip filter aktif ---
  const activeFilters: ActiveFilter[] = [];
  if (searchTerm)
    activeFilters.push({
      key: "search",
      label: "Cari",
      value: searchTerm,
      onRemove: () => {
        resetSearchInput();
        handleFilterChange({ search: undefined });
      },
    });
  if (companyFilter && companyFilter !== "all")
    activeFilters.push({
      key: "company",
      label: "Perusahaan",
      value: companyFilter,
      onRemove: () => handleFilterChange({ company: undefined }),
    });

  if (yearFilter)
    activeFilters.push({
      key: "year",
      label: "Tahun",
      value: yearFilter,
      onRemove: () => handleFilterChange({ year: undefined }),
    });

  const today = getJakartaToday();
  const yearOptions = [-1, 0, 1].map((d) => String(getBudgetYear(today) + d));

  const clearFilters = () => {
    resetSearchInput();
    handleFilterChange({
      search: undefined,
      company: undefined,
      year: undefined,
    });
  };

  return (
    <>
      <Content
        title="Budgeting Petty Cash"
        description="Kelola budget tahunan per perusahaan untuk satu atau beberapa departemen & site - otomatis diterapkan ke Input Pengajuan baru sesuai requester."
        cardAction={
          <Button onClick={handleOpenNew}>
            <Plus className="mr-2 h-4 w-4" /> Tambah Budget
          </Button>
        }
        className="col-span-12"
      >
        <div className="flex flex-col gap-4 mb-6">
          <ListSearchInput
            placeholder="Cari nama, departemen, site..."
            value={searchInput}
            onChange={setSearchInput}
            searchableFields={SEARCH_FIELDS}
          />
          <FilterPanel activeFilters={activeFilters} onReset={clearFilters}>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-sm font-medium">Tahun</label>
                <SearchableSelect
                  onValueChange={(value) =>
                    handleFilterChange({
                      year: value === "all" ? undefined : value,
                    })
                  }
                  value={yearFilter || "all"}
                >
                  <SearchableSelectTrigger>
                    <SearchableSelectValue placeholder="Filter tahun" />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    <SearchableSelectItem value="all">Semua Tahun</SearchableSelectItem>
                    {yearOptions.map((y) => (
                      <SearchableSelectItem key={y} value={y}>{y}</SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </div>
              {adminProfile?.company === "LOURDES" && (
                <div className="flex flex-col gap-2">
                  <label className="text-sm font-medium">Perusahaan</label>
                  <SearchableSelect
                    onValueChange={(value) =>
                      handleFilterChange({
                        company: value === "all" ? undefined : value,
                      })
                    }
                    value={companyFilter || "all"}
                  >
                    <SearchableSelectTrigger>
                      <SearchableSelectValue placeholder="Filter perusahaan" />
                    </SearchableSelectTrigger>
                    <SearchableSelectContent>
                      <SearchableSelectItem value="all">Semua Perusahaan</SearchableSelectItem>
                      <SearchableSelectItem value="GMI">GMI</SearchableSelectItem>
                      <SearchableSelectItem value="GIS">GIS</SearchableSelectItem>
                      <SearchableSelectItem value="LOURDES">LOURDES</SearchableSelectItem>
                    </SearchableSelectContent>
                  </SearchableSelect>
                </div>
              )}
            </div>
          </FilterPanel>
        </div>

        <StickyHeaderTable
          containerClassName="border rounded-md overflow-x-auto"
          header={
            <TableRow>
              <SortableTableHead
              sortKey="name"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Nama
            </SortableTableHead>
              <SortableTableHead
              sortKey="year"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
            >
              Tahun
            </SortableTableHead>
              <SortableTableHead
              sortKey="department"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Departemen
            </SortableTableHead>
              <SortableTableHead
              sortKey="site"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Site/Lokasi
            </SortableTableHead>
              <SortableTableHead
              sortKey="company_code"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Perusahaan
            </SortableTableHead>
              <SortableTableHead
              sortKey="is_active"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
            >
              Status
            </SortableTableHead>
              <SortableTableHead
              sortKey="initial_budget"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
              className="text-right"
            >
              Budget Tahunan
            </SortableTableHead>
              <SortableTableHead
              sortKey="current_budget"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
              className="text-right"
            >
              Sisa Budget
            </SortableTableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading || isPending ? (
              <TableRow>
                <TableCell colSpan={9} className="text-center h-24">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin" />
                </TableCell>
              </TableRow>
            ) : data.length > 0 ? (
              data.map((item) => {
                const isInactive = item.is_active === false;
                const dimClass = isInactive ? "opacity-50" : "";
                return (
                  <Fragment key={item.id}>
                  <TableRow
                    className="cursor-pointer border-b-0"
                    onClick={() => setPeriodTarget(item)}
                  >
                    <TableCell className={cn("font-medium", dimClass)}>
                      {/* Klik ikut ditangani baris; tombol utk keyboard. */}
                      <button
                        type="button"
                        className="text-left hover:underline"
                        aria-label={`Detail budget ${item.name}`}
                      >
                        {item.name}
                      </button>
                    </TableCell>
                    <TableCell className={dimClass}>{item.year}</TableCell>
                    <TableCell className={cn("max-w-[260px]", dimClass)}>
                      <ScopeChips values={item.departments} />
                    </TableCell>
                    <TableCell className={cn("max-w-[260px] text-sm", dimClass)}>
                      <ScopeChips values={item.sites} empty="Tanpa site" />
                    </TableCell>
                    <TableCell className={dimClass}>
                      <Badge variant="outline">
                        {item.company_code || "-"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {isInactive ? (
                        <Badge variant="secondary">Nonaktif</Badge>
                      ) : (
                        <Badge className="bg-green-500 text-white">
                          Aktif
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className={cn("text-right", dimClass)}>
                      {formatCurrency(item.initial_budget)}
                    </TableCell>
                    <TableCell
                      className={cn("text-right font-bold", dimClass)}
                    >
                      {formatCurrency(item.current_budget)}
                      {Number(item.reserved_budget) > 0 && (
                        <p className="text-xs font-normal text-muted-foreground">
                          {formatCurrency(item.reserved_budget)} menunggu bayar
                        </p>
                      )}
                    </TableCell>
                    <TableCell
                      className="text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <RowActionsMenu>
                        <DropdownMenuItem onSelect={() => setPeriodTarget(item)}>
                          <CalendarRange className="mr-2 h-4 w-4" /> Detail
                          Budget
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => handleOpenHistory(item)}>
                          <History className="mr-2 h-4 w-4" /> Riwayat
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => handleOpenEdit(item)}>
                          <Edit className="mr-2 h-4 w-4" /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => handleOpenCopy(item)}>
                          <Copy className="mr-2 h-4 w-4" /> Salin ke{" "}
                          {item.year + 1}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={togglingId === item.id}
                          className={isInactive ? undefined : "text-destructive focus:text-destructive"}
                          onSelect={() =>
                            setConfirmAction({
                              title: isInactive
                                ? `Aktifkan Budget: ${item.name}`
                                : `Nonaktifkan Budget: ${item.name}`,
                              description: isInactive
                                ? `Aktifkan kembali Budget "${item.name}"?`
                                : `Nonaktifkan Budget "${item.name}"? Budget ini tidak akan lagi otomatis dipasangkan ke Pengajuan baru dari departemen & site yang dicakupnya.`,
                              confirmText: isInactive ? "Aktifkan" : "Nonaktifkan",
                              cancelText: "Batal",
                              onConfirm: () => handleToggleActive(item),
                            })
                          }
                        >
                          {isInactive ? (
                            <Power className="mr-2 h-4 w-4" />
                          ) : (
                            <PowerOff className="mr-2 h-4 w-4" />
                          )}
                          {isInactive ? "Aktifkan" : "Nonaktifkan"}
                        </DropdownMenuItem>
                        {isAdmin && (
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDeleteTarget(item)}
                          >
                            <Trash2 className="mr-2 h-4 w-4" /> Hapus Permanen
                          </DropdownMenuItem>
                        )}
                      </RowActionsMenu>
                    </TableCell>
                  </TableRow>
                  <TableRow
                    className="cursor-pointer"
                    onClick={() => setPeriodTarget(item)}
                  >
                    <TableCell
                      colSpan={9}
                      className={cn("whitespace-normal bg-muted/30 pl-6", dimClass)}
                    >
                      <PcBudgetCurrentPeriod
                        budget={item}
                        usage={weekUsage.get(item.id)}
                      />
                    </TableCell>
                  </TableRow>
                  </Fragment>
                );
              })
            ) : (
              <TableRow>
                <TableCell colSpan={9} className="text-center h-24">
                  Belum ada budget - tambah budget pertama utk sebuah
                  departemen.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </StickyHeaderTable>

        <ConfirmDialog
          open={!!confirmAction}
          onOpenChange={(open) => !open && setConfirmAction(null)}
          title={confirmAction?.title ?? ""}
          description={confirmAction?.description ?? ""}
          confirmText={confirmAction?.confirmText}
          cancelText={confirmAction?.cancelText}
          onConfirm={() => confirmAction?.onConfirm()}
        />
        <TablePaginationFooter
          currentPage={currentPage}
          totalItems={totalItems}
          limit={limit}
          limitOptions={LIMIT_OPTIONS}
          itemLabel="budget"
          onPageChange={handlePageChange}
          onLimitChange={(value) => handleFilterChange({ limit: value })}
          className="mt-6"
        />
      </Content>

      <BudgetDialog
        open={isFormOpen}
        onOpenChange={setIsFormOpen}
        onSave={() => loadData()}
        adminUser={authUser}
        budget={selectedBudget}
        copyFrom={copySource}
      />

      <PcBudgetPeriodDialog
        budget={periodTarget}
        onOpenChange={(open) => !open && setPeriodTarget(null)}
      />

      <PcAdminDeleteDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        docLabel="Budget"
        kode={deleteTarget?.name ?? ""}
        impactWarning={'Budget & SELURUH riwayat mutasinya (top-up, potongan tarikan, penyesuaian) akan dihapus permanen. Pengajuan/Voucher yang pernah memakai budget ini tetap menyimpan namanya (ditandai "dihapus"). Penghapusan ditolak selama masih ada Pengajuan/Voucher yang belum selesai memakai budget ini - nonaktifkan saja kalau cuma ingin berhenti dipakai.'}
        onConfirm={(reason) =>
          deleteTarget ? handleDelete(deleteTarget, reason) : Promise.resolve()
        }
      />

      <HistoryDialog
        open={isHistoryOpen}
        onOpenChange={setIsHistoryOpen}
        budget={selectedBudget}
      />
    </>
  );
}

export const PettyCashBudgetingSkeleton = () => (
  <Content title="Budgeting Petty Cash" size="lg" className="col-span-12">
    <div className="flex flex-col gap-4 mb-6">
      <div className="flex flex-col md:flex-row gap-4">
        <Skeleton className="h-10 w-full md:w-1/2" />
        <Skeleton className="h-10 w-full md:w-auto px-6" />
      </div>
    </div>
    <Skeleton className="h-96 w-full rounded-lg" />
    <div className="mt-6 flex justify-between items-center">
      <Skeleton className="h-8 w-32" />
      <Skeleton className="h-9 w-64" />
    </div>
  </Content>
);
