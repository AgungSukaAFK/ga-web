// src/app/(With Sidebar)/petty-cash/barang/PettyCashBarangClient.tsx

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
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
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
  DialogDescription,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Combobox, ComboboxData } from "@/components/combobox";
import { createClient } from "@/lib/supabase/client";
import { isGADepartment } from "@/lib/constants/departments";
import { Loader2, Edit, Plus, Trash2, Box } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { pushQueryUrl } from "@/lib/query-url";
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "@/lib/toast";
import { PettyCashBarang, Profile } from "@/type";
import {
  fetchPettyCashBarang,
  fetchPettyCashBarangCoaOptions,
  createPettyCashBarang,
  updatePettyCashBarang,
  deletePettyCashBarang,
  PettyCashBarangFormInput,
} from "@/services/pettyCashBarangService";
import { PcCoaCombobox } from "@/components/petty-cash/PcCoaCombobox";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  LIMIT_OPTIONS,
  PC_COA_OPTIONS,
  PETTY_CASH_BARANG_KATEGORI_OPTIONS_BY_COA,
  UOM_OPTIONS,
} from "@/type/enum";
import { formatCurrency } from "@/lib/utils";
import { format } from "date-fns";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";

// Saran COA satu company = daftar baku (PETTY_CASH_BARANG_KATEGORI_OPTIONS_BY_COA,
// type/enum.ts) + COA yang sudah dipakai barang lain di company itu,
// diurutkan A-Z biar gampang di-scan. GA tetap bisa ketik COA baru lewat
// PcCoaCombobox.
const coaOptionsFor = (
  company: "GMI" | "GIS",
  used: Record<"GMI" | "GIS", string[]>,
): string[] =>
  [
    ...new Set([
      ...PETTY_CASH_BARANG_KATEGORI_OPTIONS_BY_COA[company],
      ...used[company],
    ]),
  ].sort((a, b) => a.localeCompare(b));
const UOM_COMBOBOX_DATA: ComboboxData = [...UOM_OPTIONS]
  .sort((a, b) => a.localeCompare(b))
  .map((u) => ({ value: u, label: u }));

const EMPTY_FORM: PettyCashBarangFormInput = {
  part_number: "",
  part_name: "",
  uom: "",
  vendor: "",
  last_purchase_price: 0,
  link: "",
  description: "",
  coa_gmi: "",
  coa_gis: "",
};

// Badge "Nonaktif" utk COA kosong di tabel - barang tidak muncul di Input
// Pengajuan company tsb.
const CoaValue = ({ text }: { text: string | null }) =>
  text ? (
    <div className="truncate max-w-[160px]" title={text}>
      {text}
    </div>
  ) : (
    <Badge
      variant="outline"
      className="text-[10px] px-1.5 py-0 font-normal text-muted-foreground border-dashed"
    >
      Nonaktif
    </Badge>
  );

// --- Dialog Tambah / Edit Barang Petty Cash ---
function BarangDialog({
  open,
  onOpenChange,
  onSave,
  initialData,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: () => void;
  initialData: PettyCashBarang | null; // null = Mode Tambah
}) {
  const [formData, setFormData] =
    useState<PettyCashBarangFormInput>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [usedCoa, setUsedCoa] = useState<Record<"GMI" | "GIS", string[]>>({
    GMI: [],
    GIS: [],
  });
  const isCreateMode = !initialData;

  useEffect(() => {
    if (!open) return;
    fetchPettyCashBarangCoaOptions()
      .then(setUsedCoa)
      .catch(() => setUsedCoa({ GMI: [], GIS: [] }));
  }, [open]);

  useEffect(() => {
    if (initialData) {
      setFormData({
        part_number: initialData.part_number ?? "",
        part_name: initialData.part_name ?? "",
        uom: initialData.uom ?? "",
        vendor: initialData.vendor ?? "",
        last_purchase_price: initialData.last_purchase_price ?? 0,
        link: initialData.link ?? "",
        description: initialData.description ?? "",
        coa_gmi: initialData.coa_gmi ?? "",
        coa_gis: initialData.coa_gis ?? "",
      });
    } else {
      setFormData(EMPTY_FORM);
    }
  }, [initialData, open]);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleSubmit = async () => {
    if (!formData.part_name?.trim()) {
      toast.error("Nama Barang wajib diisi.");
      return;
    }
    if (!formData.coa_gmi?.trim() && !formData.coa_gis?.trim()) {
      toast.error("Isi minimal satu COA (GMI atau GIS).");
      return;
    }

    setLoading(true);
    try {
      const payload: PettyCashBarangFormInput = {
        ...formData,
        part_number: formData.part_number?.trim() || null,
        coa_gmi: formData.coa_gmi?.trim() || null,
        coa_gis: formData.coa_gis?.trim() || null,
        uom: formData.uom?.trim() || null,
        vendor: formData.vendor?.trim() || null,
        link: formData.link?.trim() || null,
        description: formData.description?.trim() || "",
      };

      if (initialData) {
        await updatePettyCashBarang(initialData.id, payload);
        toast.success(`Barang "${formData.part_name}" berhasil diperbarui.`);
      } else {
        await createPettyCashBarang(payload);
        toast.success(`Barang "${formData.part_name}" berhasil ditambahkan.`);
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
    // modal={false}: Radix Dialog secara default mengunci scroll di body,
    // yang juga mem-block wheel-scroll di dalam Popover (Combobox COA/
    // Satuan) yang di-portal terpisah - nonaktifkan lock itu supaya list
    // combobox tetap bisa di-scroll saat dialog ini terbuka.
    <Dialog open={open} onOpenChange={onOpenChange} modal={false}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {isCreateMode
              ? "Tambah Barang Petty Cash"
              : `Edit Barang: ${initialData?.part_name}`}
          </DialogTitle>
          <DialogDescription>
            Katalog barang ini khusus dipakai untuk pengajuan Petty Cash,
            terpisah dari master barang MR/PO.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2 max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid gap-2">
            <Label htmlFor="part_name">
              Nama Barang <span className="text-red-500">*</span>
            </Label>
            <Input
              id="part_name"
              name="part_name"
              value={formData.part_name || ""}
              onChange={handleInputChange}
              disabled={loading}
              placeholder="Ex: Konsumsi Acara"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="part_number">
                Kode Barang{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  (Opsional)
                </span>
              </Label>
              <Input
                id="part_number"
                name="part_number"
                value={formData.part_number || ""}
                onChange={handleInputChange}
                disabled={loading}
                placeholder="Ex: PC-001"
                className="font-mono"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="uom">Satuan (UoM)</Label>
              <Combobox
                id="uom"
                data={UOM_COMBOBOX_DATA}
                defaultValue={formData.uom || ""}
                onChange={(val) =>
                  setFormData((prev) => ({ ...prev, uom: val }))
                }
                placeholder="Cari satuan..."
                disabled={loading}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <div className="grid grid-cols-2 gap-4">
              {PC_COA_OPTIONS.map((company) => {
                const field = company === "GMI" ? "coa_gmi" : "coa_gis";
                return (
                  <div key={company} className="grid gap-2">
                    <Label htmlFor={field}>COA {company}</Label>
                    <PcCoaCombobox
                      id={field}
                      value={formData[field] || ""}
                      onChange={(val) =>
                        setFormData((prev) => ({ ...prev, [field]: val }))
                      }
                      options={coaOptionsFor(company, usedCoa)}
                      placeholder="Nonaktif"
                      disabled={loading}
                    />
                  </div>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              COA sekaligus menjadi kategori barang di company tsb (mis. GMI
              &quot;Kebutuhan Dapur&quot;, GIS &quot;Pantry&quot;). Kosongkan
              jika barang tidak digunakan di company tersebut - barang hanya
              muncul di Input Pengajuan company yang COA-nya terisi. Minimal
              satu wajib diisi.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="last_purchase_price">Harga Referensi</Label>
              <CurrencyInput
                value={formData.last_purchase_price || 0}
                onValueChange={(val) =>
                  setFormData((prev) => ({
                    ...prev,
                    last_purchase_price: val,
                  }))
                }
                disabled={loading}
                placeholder="Rp 0"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="vendor">
                Vendor / Toko{" "}
                <span className="text-xs font-normal text-muted-foreground">
                  (Opsional)
                </span>
              </Label>
              <Input
                id="vendor"
                name="vendor"
                value={formData.vendor || ""}
                onChange={handleInputChange}
                disabled={loading}
                placeholder="Ex: Indomaret"
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="link">
              Link Referensi{" "}
              <span className="text-xs font-normal text-muted-foreground">
                (Opsional)
              </span>
            </Label>
            <Input
              id="link"
              name="link"
              value={formData.link || ""}
              onChange={handleInputChange}
              disabled={loading}
              placeholder="https://..."
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="description">Catatan</Label>
            <Textarea
              id="description"
              name="description"
              value={formData.description || ""}
              onChange={handleInputChange}
              disabled={loading}
              rows={3}
              placeholder="Spesifikasi atau catatan tambahan..."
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

// Kolom yang bisa di-sort lewat klik header tabel (key = nilai di URL).
const DEFAULT_SORT = "part_name.asc";
const SORTABLE_COLUMNS: Record<string, SortColumnConfig> = {
  part_number: { column: "part_number" },
  part_name: { column: "part_name" },
  coa_gmi: { column: "coa_gmi" },
  coa_gis: { column: "coa_gis" },
  uom: { column: "uom" },
  last_purchase_price: { column: "last_purchase_price" },
  updated_at: { column: "updated_at" },
};

const SEARCH_FIELDS = [
  "Nama Barang",
  "Kode",
  "COA GMI",
  "COA GIS",
  "Vendor",
];

export default function PettyCashBarangClient() {
  const supabase = createClient();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isPending, startTransition] = useTransition();

  const [data, setData] = useState<PettyCashBarang[]>([]);
  const [totalItems, setTotalItems] = useState(0);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<PettyCashBarang | null>(
    null,
  );

  const currentPage = Number(searchParams.get("page") || "1");
  const limit = Number(searchParams.get("limit") || 25);
  const searchTerm = searchParams.get("search") || "";
  const sortFilter = searchParams.get("sort") || DEFAULT_SORT;
  // Push ke URL hanya dari ketikan user - lihat hooks/use-url-search-input.ts
  const [searchInput, setSearchInput, resetSearchInput] = useUrlSearchInput(
    searchTerm,
    (value) =>
      startTransition(() => {
        pushQueryUrl(`${pathname}?${createQueryString({ search: value })}`);
      }),
  );

  const canModify =
    !!profile &&
    (profile.role === "admin" || isGADepartment(profile.department));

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

  const handleFilterChange = (
    updates: Record<string, string | number | undefined>,
  ) => {
    startTransition(() => {
      pushQueryUrl(`${pathname}?${createQueryString(updates)}`);
    });
  };

  const loadData = useCallback(() => {
    async function fetchData() {
      setLoading(true);
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const { data: profileData } = await supabase
            .from("profiles")
            .select("*")
            .eq("id", user.id)
            .single();
          setProfile(profileData);
        }

        const { data: rows, count } = await fetchPettyCashBarang(
          currentPage,
          limit,
          searchTerm,
          resolveSort(sortFilter, SORTABLE_COLUMNS, DEFAULT_SORT),
        );
        setData(rows);
        setTotalItems(count);
      } catch (err: any) {
        toast.error("Gagal memuat data barang", { description: err.message });
      } finally {
        setLoading(false);
      }
    }
    fetchData();
  }, [supabase, currentPage, limit, searchTerm, sortFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleOpenNew = () => {
    setSelectedItem(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (item: PettyCashBarang) => {
    setSelectedItem(item);
    setIsFormOpen(true);
  };

  const handleDelete = async (item: PettyCashBarang) => {
    const toastId = toast.loading("Menghapus barang...");
    try {
      await deletePettyCashBarang(item.id);
      toast.success("Barang berhasil dihapus.", { id: toastId });
      loadData();
    } catch (err: any) {
      toast.error("Gagal menghapus barang", {
        id: toastId,
        description: err.message,
      });
    }
  };

  return (
    <>
      <Content
        title="Barang Petty Cash"
        description="Katalog barang khusus Petty Cash - terpisah dari master barang MR/PO. Hanya GA & Admin yang bisa menambah/mengubah/menghapus."
        cardAction={
          canModify && (
            <Button onClick={handleOpenNew}>
              <Plus className="mr-2 h-4 w-4" /> Tambah Barang
            </Button>
          )
        }
      >
        <div className="flex flex-col gap-4 mb-6">
          <ListSearchInput
            placeholder="Cari barang, kode, atau COA..."
            value={searchInput}
            onChange={setSearchInput}
            searchableFields={SEARCH_FIELDS}
          />
        </div>

        <StickyHeaderTable
          className="min-w-[1000px]"
          containerClassName="border rounded-md overflow-x-auto"
          header={
            <TableRow>
              <TableHead className="w-[50px]">No</TableHead>
              <SortableTableHead
              sortKey="part_number"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              className="w-[120px]"
            >
              Kode
            </SortableTableHead>
              <SortableTableHead
              sortKey="part_name"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
            >
              Nama Barang
            </SortableTableHead>
              <SortableTableHead
              sortKey="coa_gmi"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              className="w-[150px]"
            >
              COA GMI
            </SortableTableHead>
              <SortableTableHead
              sortKey="coa_gis"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              className="w-[150px]"
            >
              COA GIS
            </SortableTableHead>
              <SortableTableHead
              sortKey="uom"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              className="w-[90px]"
            >
              UoM
            </SortableTableHead>
              <TableHead className="w-[140px] text-right">
                Harga Ref
              </TableHead>
              <SortableTableHead
              sortKey="updated_at"
              currentSort={sortFilter}
              onSortChange={(sort) => handleFilterChange({ sort })}
              defaultDirection="desc"
              className="w-[160px]"
            >
              Terakhir Diubah
            </SortableTableHead>
              {canModify && (
                <TableHead className="w-[110px] text-right">Aksi</TableHead>
              )}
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
              data.map((item, index) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">
                    {(currentPage - 1) * limit + index + 1}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {item.part_number || (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{item.part_name}</div>
                    {item.description && (
                      <div
                        className="text-xs text-muted-foreground truncate max-w-[280px]"
                        title={item.description}
                      >
                        {item.description}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    <CoaValue text={item.coa_gmi} />
                  </TableCell>
                  <TableCell>
                    <CoaValue text={item.coa_gis} />
                  </TableCell>
                  <TableCell>
                    {item.uom || (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs">
                    {item.last_purchase_price
                      ? formatCurrency(item.last_purchase_price)
                      : "-"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    <div>{item.updated_by_profile?.nama || "-"}</div>
                    <div>
                      {format(new Date(item.updated_at), "dd/MM/yyyy HH:mm")}
                    </div>
                  </TableCell>
                  {canModify && (
                    <TableCell className="text-right">
                      <RowActionsMenu>
                        <DropdownMenuItem onSelect={() => handleOpenEdit(item)}>
                          <Edit className="mr-2 h-4 w-4" /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          className="text-destructive focus:text-destructive"
                          onSelect={() =>
                            setConfirmAction({
                              title: `Hapus Barang: ${item.part_name}`,
                              description:
                                "Apakah Anda yakin ingin menghapus barang ini dari katalog Petty Cash? Tindakan ini tidak dapat dibatalkan.",
                              onConfirm: () => handleDelete(item),
                            })
                          }
                        >
                          <Trash2 className="mr-2 h-4 w-4" /> Hapus
                        </DropdownMenuItem>
                      </RowActionsMenu>
                    </TableCell>
                  )}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={9}
                  className="text-center h-24 text-muted-foreground"
                >
                  <div className="flex flex-col items-center gap-2">
                    <Box className="h-6 w-6" />
                    Belum ada data barang Petty Cash.
                  </div>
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
          itemLabel="barang"
          onPageChange={handlePageChange}
          onLimitChange={(value) => handleFilterChange({ limit: value })}
          className="mt-6"
        />
      </Content>

      <BarangDialog
        open={isFormOpen}
        onOpenChange={setIsFormOpen}
        onSave={() => loadData()}
        initialData={selectedItem}
      />
    </>
  );
}
