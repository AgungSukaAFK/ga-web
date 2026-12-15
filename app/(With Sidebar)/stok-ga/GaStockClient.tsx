// src/app/(With Sidebar)/stok-ga/GaStockClient.tsx

"use client";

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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createClient } from "@/lib/supabase/client";
import { isGADepartment } from "@/lib/constants/departments";
import { Loader2, Plus, Edit, Trash2 } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { pushQueryUrl } from "@/lib/query-url";
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { Barang, GaStock, Profile } from "@/type";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LIMIT_OPTIONS } from "@/type/enum";
import { User } from "@supabase/supabase-js";
import { BarangSearchCombobox } from "../purchase-order/BarangSearchCombobox";
import {
  createGaStock,
  deleteGaStock,
  fetchGaStocks,
  updateGaStock,
} from "@/services/gaStockService";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { ActiveFilter, FilterPanel } from "@/components/filter-panel";

const COMPANY_OPTIONS = ["GMI", "GIS", "LOURDES"];

// --- Dialog Tambah / Edit Stok ---
function StockDialog({
  open,
  onOpenChange,
  onSave,
  authUser,
  adminProfile,
  stock,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
  authUser: User | null;
  adminProfile: Profile | null;
  stock: GaStock | null; // null = Mode Tambah
}) {
  const isCreate = !stock;
  const isLourdes = adminProfile?.company === "LOURDES";

  const [selectedBarang, setSelectedBarang] = useState<Barang | null>(null);
  const [companyCode, setCompanyCode] = useState("");
  // Disimpan sebagai string agar field bisa dikosongkan (hindari "0" yang lengket).
  const [quantity, setQuantity] = useState<string>("");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (stock) {
      setSelectedBarang(null);
      setCompanyCode(stock.company_code);
      setQuantity(String(Number(stock.quantity) || 0));
      setLocation(stock.location || "");
      setNote(stock.note || "");
    } else {
      setSelectedBarang(null);
      // Non-LOURDES otomatis terkunci ke perusahaannya
      setCompanyCode(isLourdes ? "" : adminProfile?.company || "");
      setQuantity("");
      setLocation("");
      setNote("");
    }
  }, [stock, open, isLourdes, adminProfile?.company]);

  const handleSubmit = async () => {
    if (!authUser) {
      toast.error("Sesi pengguna tidak ditemukan.");
      return;
    }
    if (isCreate && !selectedBarang) {
      toast.error("Pilih barang dari database terlebih dahulu.");
      return;
    }
    if (!companyCode) {
      toast.error("Perusahaan wajib dipilih.");
      return;
    }
    const qtyNum = Number(quantity);
    if (quantity.trim() === "" || Number.isNaN(qtyNum) || qtyNum < 0) {
      toast.error("Jumlah stok tidak valid.");
      return;
    }

    setLoading(true);
    try {
      if (isCreate) {
        await createGaStock(
          {
            barang_id: selectedBarang!.id,
            company_code: companyCode,
            quantity: qtyNum,
            location: location.trim() || null,
            note: note.trim() || null,
          },
          authUser.id,
        );
        toast.success("Stok berhasil ditambahkan.");
      } else {
        await updateGaStock(
          stock!.id,
          {
            quantity: qtyNum,
            location: location.trim() || null,
            note: note.trim() || null,
          },
          authUser.id,
        );
        toast.success("Stok berhasil diperbarui.");
      }
      onSave();
      onOpenChange(false);
    } catch (err: any) {
      toast.error("Gagal menyimpan stok", { description: err.message });
    } finally {
      setLoading(false);
    }
  };

  const barangLabel = isCreate
    ? selectedBarang
      ? `${selectedBarang.part_name || "-"} (${selectedBarang.part_number})`
      : "Belum dipilih"
    : `${stock?.barang?.part_name || "-"} (${stock?.barang?.part_number || "-"})`;

  const uom = isCreate ? selectedBarang?.uom : stock?.barang?.uom;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{isCreate ? "Tambah Stok GA" : "Edit Stok"}</DialogTitle>
          <DialogDescription>
            {isCreate
              ? "Pilih barang dari database, lalu masukkan jumlah stoknya."
              : "Perbarui jumlah, lokasi, atau catatan stok."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label>Barang</Label>
            {isCreate ? (
              <>
                <BarangSearchCombobox onSelect={setSelectedBarang} />
                <p className="text-sm text-muted-foreground">
                  Terpilih: <span className="font-medium">{barangLabel}</span>
                </p>
              </>
            ) : (
              <div className="flex h-10 w-full items-center rounded-md border bg-muted/40 px-3 py-2 text-sm">
                {barangLabel}
              </div>
            )}
          </div>

          <div className="grid gap-2">
            <Label>Perusahaan</Label>
            {isCreate && isLourdes ? (
              <SearchableSelect
                value={companyCode}
                onValueChange={setCompanyCode}
              >
                <SearchableSelectTrigger>
                  <SearchableSelectValue placeholder="Pilih perusahaan..." />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  {COMPANY_OPTIONS.map((c) => (
                    <SearchableSelectItem key={c} value={c}>
                      {c}
                    </SearchableSelectItem>
                  ))}
                </SearchableSelectContent>
              </SearchableSelect>
            ) : (
              <div className="flex h-10 w-full items-center rounded-md border bg-muted/40 px-3 py-2 text-sm">
                {companyCode || "-"}
              </div>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="qty">Jumlah Stok{uom ? ` (${uom})` : ""}</Label>
            <Input
              id="qty"
              type="number"
              min={0}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              placeholder="0"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="location">Lokasi Penyimpanan (opsional)</Label>
            <Input
              id="location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Mis: Gudang HO Rak A"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="note">Catatan (opsional)</Label>
            <Textarea
              id="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Catatan tambahan..."
            />
          </div>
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
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Simpan"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// --- Komponen Utama ---
// Kolom yang bisa di-sort lewat klik header tabel (key = nilai di URL).
const DEFAULT_SORT = "created_at.desc";
const SORTABLE_COLUMNS: Record<string, SortColumnConfig> = {
  created_at: { column: "created_at" },
  part_name: { column: "barang(part_name)" },
  part_number: { column: "barang(part_number)" },
  company_code: { column: "company_code" },
  quantity: { column: "quantity" },
  location: { column: "location" },
  note: { column: "note" },
};

const SEARCH_FIELDS = [
  "Part Number",
  "Nama Barang",
];

export function GaStockClientContent() {
  const s = createClient();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [data, setData] = useState<GaStock[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isPending, startTransition] = useTransition();
  const [adminProfile, setAdminProfile] = useState<Profile | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);

  const currentPage = Number(searchParams.get("page") || "1");
  const limit = Number(searchParams.get("limit") || 25);
  const searchTerm = searchParams.get("search") || "";
  const sortFilter = searchParams.get("sort") || DEFAULT_SORT;
  const companyFilter = searchParams.get("company") || "";

  // Push ke URL hanya dari ketikan user - lihat hooks/use-url-search-input.ts
  const [searchInput, setSearchInput, resetSearchInput] = useUrlSearchInput(
    searchTerm,
    (value) =>
      startTransition(() => {
        pushQueryUrl(`${pathname}?${createQueryString({ search: value })}`);
      }),
  );
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [selectedStock, setSelectedStock] = useState<GaStock | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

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
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .single();

      const isAllowed =
        profileData &&
        (isGADepartment(profileData.department) ||
          profileData.role === "admin");
      if (!isAllowed) {
        toast.error("Akses ditolak. Halaman ini khusus GA & Admin.");
        router.push("/dashboard");
        return;
      }
      setAdminProfile(profileData);

      try {
        const { data: rows, count } = await fetchGaStocks(
          currentPage,
          limit,
          searchTerm,
          companyFilter,
          profileData,
          resolveSort(sortFilter, SORTABLE_COLUMNS, DEFAULT_SORT),
        );
        setData(rows);
        setTotalItems(count);
      } catch (err: any) {
        toast.error("Gagal memuat stok", { description: err.message });
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [s, currentPage, limit, searchTerm, sortFilter, companyFilter, router]);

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
    setSelectedStock(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (stock: GaStock) => {
    setSelectedStock(stock);
    setIsFormOpen(true);
  };

  const handleDelete = async (stock: GaStock) => {
    if (
      !confirm(
        `Hapus stok untuk "${stock.barang?.part_name || stock.barang?.part_number || "barang ini"}" (${stock.company_code})?`,
      )
    )
      return;
    setDeletingId(stock.id);
    try {
      await deleteGaStock(stock.id);
      toast.success("Stok dihapus.");
      loadData();
    } catch (err: any) {
      toast.error("Gagal menghapus stok", { description: err.message });
    } finally {
      setDeletingId(null);
    }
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

  const clearFilters = () => {
    resetSearchInput();
    handleFilterChange({ search: undefined, company: undefined });
  };

  return (
    <>
      <Content
        title="Stok GA"
        description="Stok barang yang dikelola GA. Tidak semua barang punya stok."
        cardAction={
          <Button onClick={handleOpenNew}>
            <Plus className="mr-2 h-4 w-4" /> Tambah Stok
          </Button>
        }
        className="col-span-12"
      >
        <div className="flex flex-col gap-4 mb-6">
          <ListSearchInput
            placeholder="Cari part number atau nama..."
            value={searchInput}
            onChange={setSearchInput}
            searchableFields={SEARCH_FIELDS}
          />
          {adminProfile?.company === "LOURDES" && (
            <FilterPanel activeFilters={activeFilters} onReset={clearFilters}>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="flex flex-col gap-2">
                  <Label className="text-sm font-medium">Perusahaan</Label>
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
                      <SearchableSelectItem value="all">
                        Semua Perusahaan
                      </SearchableSelectItem>
                      {COMPANY_OPTIONS.map((c) => (
                        <SearchableSelectItem key={c} value={c}>
                          {c}
                        </SearchableSelectItem>
                      ))}
                    </SearchableSelectContent>
                  </SearchableSelect>
                </div>
              </div>
            </FilterPanel>
          )}
        </div>

        <StickyHeaderTable
          containerClassName="border rounded-md overflow-x-auto"
          header={
            <TableRow>
              <SortableTableHead
              sortKey="part_name"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Nama Barang
            </SortableTableHead>
              <SortableTableHead
              sortKey="part_number"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Part Number
            </SortableTableHead>
              <SortableTableHead
              sortKey="company_code"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Perusahaan
            </SortableTableHead>
              <SortableTableHead
              sortKey="quantity"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
              className="text-right"
            >
              Stok
            </SortableTableHead>
              <SortableTableHead
              sortKey="location"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Lokasi
            </SortableTableHead>
              <SortableTableHead
              sortKey="note"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Catatan
            </SortableTableHead>
              <TableHead className="text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading || isPending ? (
              <TableRow>
                <TableCell colSpan={7} className="text-center h-24">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin" />
                </TableCell>
              </TableRow>
            ) : data.length > 0 ? (
              data.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">
                    {item.barang?.part_name || "-"}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {item.barang?.part_number || "-"}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{item.company_code}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-bold">
                    {Number(item.quantity)}
                    {item.barang?.uom ? (
                      <span className="ml-1 text-xs font-normal text-muted-foreground">
                        {item.barang.uom}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="max-w-[180px] truncate">
                    {item.location || "-"}
                  </TableCell>
                  <TableCell className="max-w-[200px] truncate">
                    {item.note || "-"}
                  </TableCell>
                  <TableCell className="text-right">
                    <RowActionsMenu>
                      <DropdownMenuItem onSelect={() => handleOpenEdit(item)}>
                        <Edit className="mr-2 h-4 w-4" /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        disabled={deletingId === item.id}
                        onSelect={() => handleDelete(item)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" /> Hapus
                      </DropdownMenuItem>
                    </RowActionsMenu>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={7} className="text-center h-24">
                  Belum ada data stok.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </StickyHeaderTable>

        <TablePaginationFooter
          currentPage={currentPage}
          totalItems={totalItems}
          limit={limit}
          limitOptions={LIMIT_OPTIONS}
          itemLabel="item stok"
          onPageChange={handlePageChange}
          onLimitChange={(value) => handleFilterChange({ limit: value })}
          className="mt-6"
        />
      </Content>

      <StockDialog
        open={isFormOpen}
        onOpenChange={setIsFormOpen}
        onSave={() => loadData()}
        authUser={authUser}
        adminProfile={adminProfile}
        stock={selectedStock}
      />
    </>
  );
}
