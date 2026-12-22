// src/app/(With Sidebar)/petty-cash/template-approval/PcApprovalTemplateClient.tsx
//
// Kelola template approval KHUSUS Petty Cash (tabel `pc_approval_templates`,
// terpisah dari `approval_templates` milik MR/PO - lihat
// services/pcApprovalTemplateService.ts). Hanya admin & departemen GA yang
// bisa membuka halaman ini maupun menambah/mengubah/menghapus template
// (lihat supabase/migrations/0003_petty_cash_master.sql (asal: pc_approval_templates_access_setup.sql) untuk RLS-nya).

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isGADepartment } from "@/lib/constants/departments";
import { Content } from "@/components/content";
import {
  ActiveFilter,
  FilterField,
  FilterFields,
  FilterPanel,
} from "@/components/filter-panel";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ListSearchInput } from "@/components/list-search-input";
import { RowActionsMenu } from "@/components/row-actions-menu";
import { SortableTableHead } from "@/components/sortable-table-head";
import { StickyHeaderTable } from "@/components/sticky-header-table";
import { TablePaginationFooter } from "@/components/table-pagination-footer";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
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
import { toast } from "@/lib/toast";
import {
  PcApprovalTemplate,
  PcTemplateFormInput,
  createPcTemplate,
  deletePcTemplate,
  fetchPcTemplates,
  setPcTemplateActive,
  updatePcTemplate,
  groupPcAutoRules,
} from "@/services/pcApprovalTemplateService";
import { PcApprovalType } from "@/type";
import {
  LIMIT_OPTIONS,
  PC_APPROVAL_TYPE_OPTIONS,
  PC_APPROVAL_TYPE_COLORS,
  PC_APPROVAL_TYPE_DEKLARASI,
  PC_APPROVAL_TYPE_COLOR_DEFAULT,
} from "@/type/enum";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import { PcApprovalTemplateForm } from "./PcApprovalTemplateForm";
import { PcApprovalLevelBadge } from "@/components/petty-cash/PcApprovalLevelBadge";
import {
  getPcApprovalLevel,
  hasFinanceApprover,
} from "@/lib/pcApprovalFlow";
import { Loader2, Plus, Trash2, Edit, Copy, Power, PowerOff } from "lucide-react";
import { format } from "date-fns";
import { useListUrlParams } from "@/hooks/use-list-url-params";
import { useUrlSearchInput } from "@/hooks/use-url-search-input";
import { paginateRows, sortRows } from "@/lib/client-list";
import { cn } from "@/lib/utils";

const SEARCH_FIELDS = ["Nama template", "Nama approver"];

const SORT_ACCESSORS: Record<
  string,
  (template: PcApprovalTemplate) => string | number
> = {
  nama: (template) => template.template_name,
  tipe: (template) => template.approval_type,
  status: (template) => (template.is_active ? 1 : 0),
  approver: (template) => template.approval_path.length,
  diubah: (template) => new Date(template.updated_at).getTime(),
};

// Satu nilai ditampilkan apa adanya, lebih dari itu cukup jumlahnya (daftar
// lengkap di tooltip badge).
const summarizeScope = (values: string[], unit: string) =>
  values.length > 1 ? `${values.length} ${unit}` : values[0] || "-";

export default function PcApprovalTemplateClient() {
  const router = useRouter();
  const {
    searchParams,
    page,
    limit,
    sort: sortParam,
    setParams,
    setFilters,
  } = useListUrlParams();
  const [templates, setTemplates] = useState<PcApprovalTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingAccess, setCheckingAccess] = useState(true);

  const [activeForm, setActiveForm] = useState<
    "new" | PcApprovalTemplate | null
  >(null);
  const [detailTemplate, setDetailTemplate] =
    useState<PcApprovalTemplate | null>(null);

  const [isAlertOpen, setIsAlertOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const [toggleTarget, setToggleTarget] =
    useState<PcApprovalTemplate | null>(null);
  const [togglingId, setTogglingId] = useState<number | null>(null);

  const [duplicateSource, setDuplicateSource] =
    useState<PcApprovalTemplate | null>(null);
  const [duplicateName, setDuplicateName] = useState("");
  const [isDuplicating, setIsDuplicating] = useState(false);

  const searchQuery = searchParams.get("search") || "";
  const typeFilter = (searchParams.get("type") || "all") as
    | PcApprovalType
    | "all";
  const statusFilter = searchParams.get("status") || "all";
  const [searchInput, setSearchInput, resetSearchInput] = useUrlSearchInput(
    searchQuery,
    (value) => setFilters({ search: value }),
  );

  const filteredTemplates = templates.filter((template) => {
    if (typeFilter !== "all" && template.approval_type !== typeFilter)
      return false;
    if (
      statusFilter !== "all" &&
      template.is_active !== (statusFilter === "active")
    )
      return false;
    const query = searchQuery.trim().toLowerCase();
    if (!query) return true;
    const matchesName = template.template_name.toLowerCase().includes(query);
    const matchesApprover = template.approval_path.some((app) =>
      (app.nama || "").toLowerCase().includes(query),
    );
    return matchesName || matchesApprover;
  });
  const {
    rows: visibleTemplates,
    currentPage,
    offset,
  } = paginateRows(
    sortRows(filteredTemplates, sortParam, SORT_ACCESSORS),
    page,
    limit,
  );

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const data = await fetchPcTemplates();
      setTemplates(data);
    } catch (error: any) {
      toast.error("Gagal memuat template", { description: error.message });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const checkAccess = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) {
        router.push("/auth/login");
        return;
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("role, department")
        .eq("id", user.id)
        .single();

      const isAllowed =
        isGADepartment(profile?.department) || profile?.role === "admin";
      if (!isAllowed) {
        toast.error("Akses ditolak.", {
          description: "Halaman ini khusus untuk General Affair/Admin.",
        });
        router.push("/dashboard");
        return;
      }
      setCheckingAccess(false);
      loadTemplates();
    };
    checkAccess();
  }, []);

  const handleOpenCreate = () => setActiveForm("new");
  const handleOpenEdit = (template: PcApprovalTemplate) => {
    setDetailTemplate(null);
    setActiveForm(template);
  };
  const handleCancelForm = () => setActiveForm(null);

  const handleSaveTemplate = async (data: PcTemplateFormInput) => {
    const isEditing = activeForm && activeForm !== "new";
    const toastId = toast.loading(
      isEditing ? "Memperbarui template..." : "Menyimpan template baru...",
    );
    try {
      if (isEditing) {
        const current = activeForm as PcApprovalTemplate;
        await updatePcTemplate(current.id, data, current.is_active);
      } else {
        await createPcTemplate(data);
      }
      toast.success("Template berhasil disimpan!", { id: toastId });
      handleCancelForm();
      await loadTemplates();
    } catch (error: any) {
      toast.error("Gagal menyimpan template", {
        id: toastId,
        description: error.message,
      });
    }
  };

  const openDeleteConfirm = (id: number) => {
    setDetailTemplate(null);
    setDeletingId(id);
    setIsAlertOpen(true);
  };

  const handleDelete = async () => {
    if (!deletingId) return;
    const toastId = toast.loading("Menghapus template...");
    try {
      await deletePcTemplate(deletingId);
      toast.success("Template berhasil dihapus.", { id: toastId });
      await loadTemplates();
    } catch (error: any) {
      toast.error("Gagal menghapus template", {
        id: toastId,
        description: error.message,
      });
    } finally {
      setIsAlertOpen(false);
      setDeletingId(null);
    }
  };

  const handleToggleActive = async (template: PcApprovalTemplate) => {
    const nextActive = !template.is_active;
    setTogglingId(template.id);
    try {
      await setPcTemplateActive(template, nextActive);
      toast.success(
        `Template "${template.template_name}" ${nextActive ? "diaktifkan" : "dinonaktifkan"}.`,
      );
      await loadTemplates();
    } catch (error: any) {
      toast.error(
        nextActive
          ? "Gagal mengaktifkan template"
          : "Gagal menonaktifkan template",
        { description: error.message },
      );
    } finally {
      setTogglingId(null);
    }
  };

  // Duplikat template: salin nama+deskripsi+tipe approval+jalur approver ke
  // template baru (wajib nama beda, dicek client-side & juga dijaga unique
  // constraint DB kalau ternyata bentrok sama template lain). auto_rules
  // SENGAJA TIDAK ikut disalin - kalau ikut, langsung bentrok unique
  // constraint (department+site+company+approval_type) dengan template
  // asalnya. Habis dibuat, langsung buka form Edit template barunya supaya
  // admin bisa lanjut atur (termasuk auto-terapkannya sendiri).
  const openDuplicateDialog = (template: PcApprovalTemplate) => {
    setDetailTemplate(null);
    setDuplicateSource(template);
    setDuplicateName(`${template.template_name} (Copy)`);
  };

  const handleConfirmDuplicate = async () => {
    if (!duplicateSource) return;
    const name = duplicateName.trim();
    if (!name) {
      toast.error("Nama template baru wajib diisi.");
      return;
    }
    if (name === duplicateSource.template_name) {
      toast.error("Nama template baru harus berbeda dari template asal.");
      return;
    }
    setIsDuplicating(true);
    try {
      const created = await createPcTemplate({
        template_name: name,
        description: duplicateSource.description || "",
        approval_type: duplicateSource.approval_type,
        approval_path: duplicateSource.approval_path,
        auto_rules: [],
      });
      toast.success(`Template "${name}" berhasil dibuat dari duplikat.`);
      setDuplicateSource(null);
      await loadTemplates();
      setActiveForm(created);
    } catch (error: any) {
      toast.error("Gagal menduplikat template", {
        description: error.message,
      });
    } finally {
      setIsDuplicating(false);
    }
  };

  // Modal buat/edit tidak boleh ketutup gara-gara klik di luar atau Escape -
  // sama seperti TemplateForm MR/PO, biar progress nyusun approver ga ilang.
  const preventOutsideClose = (e: Event) => e.preventDefault();

  if (checkingAccess) {
    return (
      <Content title="Template Approval Petty Cash">
        <Skeleton className="h-96 w-full" />
      </Content>
    );
  }

  // --- Chip filter aktif ---
  const activeFilters: ActiveFilter[] = [];
  if (searchQuery.trim())
    activeFilters.push({
      key: "search",
      label: "Cari",
      value: searchQuery.trim(),
      onRemove: () => {
        resetSearchInput();
        setFilters({ search: undefined });
      },
    });
  if (typeFilter !== "all")
    activeFilters.push({
      key: "type",
      label: "Tipe Approval",
      value: typeFilter,
      onRemove: () => setFilters({ type: undefined }),
    });

  if (statusFilter !== "all")
    activeFilters.push({
      key: "status",
      label: "Status",
      value: statusFilter === "active" ? "Aktif" : "Nonaktif",
      onRemove: () => setFilters({ status: undefined }),
    });

  const clearFilters = () => {
    resetSearchInput();
    setFilters({ search: undefined, type: undefined, status: undefined });
  };
  const sortProps = {
    currentSort: sortParam,
    onSortChange: (sort: string | undefined) => setFilters({ sort }),
  };

  return (
    <>
      <Content
        title="Template Approval Petty Cash"
        description="Kelola jalur persetujuan standar khusus pengajuan Petty Cash - terpisah dari template approval MR/PO."
        cardAction={
          <Button onClick={handleOpenCreate}>
            <Plus className="mr-2 h-4 w-4" /> Buat Template Baru
          </Button>
        }
      >
        <div className="mb-6 flex flex-col gap-4">
          <ListSearchInput
            placeholder="Cari template atau approver..."
            value={searchInput}
            onChange={setSearchInput}
            searchableFields={SEARCH_FIELDS}
          />
          <FilterPanel activeFilters={activeFilters} onReset={clearFilters}>
            <FilterFields>
              <FilterField label="Tipe Approval">
                <SearchableSelect
                  value={typeFilter}
                  onValueChange={(value) =>
                    setFilters({ type: value === "all" ? undefined : value })
                  }
                >
                  <SearchableSelectTrigger>
                    <SearchableSelectValue placeholder="Filter tipe approval" />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    <SearchableSelectItem value="all">
                      Semua Tipe Approval
                    </SearchableSelectItem>
                    {PC_APPROVAL_TYPE_OPTIONS.map((type) => (
                      <SearchableSelectItem key={type} value={type}>
                        {type}
                      </SearchableSelectItem>
                    ))}
                  </SearchableSelectContent>
                </SearchableSelect>
              </FilterField>
              <FilterField label="Status">
                <SearchableSelect
                  value={statusFilter}
                  onValueChange={(value) =>
                    setFilters({ status: value === "all" ? undefined : value })
                  }
                >
                  <SearchableSelectTrigger>
                    <SearchableSelectValue placeholder="Filter status" />
                  </SearchableSelectTrigger>
                  <SearchableSelectContent>
                    <SearchableSelectItem value="all">
                      Semua Status
                    </SearchableSelectItem>
                    <SearchableSelectItem value="active">Aktif</SearchableSelectItem>
                    <SearchableSelectItem value="inactive">
                      Nonaktif
                    </SearchableSelectItem>
                  </SearchableSelectContent>
                </SearchableSelect>
              </FilterField>
            </FilterFields>
          </FilterPanel>
        </div>

        <StickyHeaderTable
          className="min-w-[1000px]"
          containerClassName="rounded-md border overflow-x-auto"
          header={
            <TableRow>
              <TableHead className="w-[50px]">No</TableHead>
              <SortableTableHead sortKey="nama" {...sortProps}>
                Nama Template
              </SortableTableHead>
              <SortableTableHead sortKey="tipe" className="w-[170px]" {...sortProps}>
                Tipe Approval
              </SortableTableHead>
              <SortableTableHead
                sortKey="status"
                defaultDirection="desc"
                className="w-[110px]"
                {...sortProps}
              >
                Status
              </SortableTableHead>
              <TableHead>Deskripsi</TableHead>
              <SortableTableHead
                sortKey="approver"
                defaultDirection="desc"
                className="w-[160px]"
                {...sortProps}
              >
                Jumlah Approver
              </SortableTableHead>
              <SortableTableHead
                sortKey="diubah"
                defaultDirection="desc"
                className="w-[170px]"
                {...sortProps}
              >
                Terakhir Diubah
              </SortableTableHead>
              <TableHead className="w-[70px] text-right">Aksi</TableHead>
            </TableRow>
          }
        >
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center">
                  <Loader2 className="mx-auto h-6 w-6 animate-spin" />
                </TableCell>
              </TableRow>
            ) : visibleTemplates.length > 0 ? (
              visibleTemplates.map((template, index) => (
                <TableRow
                  key={template.id}
                  className={cn(
                    "cursor-pointer hover:bg-muted/50 transition-colors",
                    !template.is_active && "text-muted-foreground",
                  )}
                  onClick={() => setDetailTemplate(template)}
                >
                  <TableCell>{offset + index + 1}</TableCell>
                <TableCell className="font-medium">
                  <div className="flex flex-col items-start gap-1">
                    {template.template_name}
                    {template.auto_rules.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {groupPcAutoRules(template.auto_rules).map((group, i) => (
                          <Badge
                            key={i}
                            variant="outline"
                            className="font-normal text-[10px] text-primary border-primary/40"
                            title={`${group.company_code || "-"}\nDepartemen: ${group.departments.join(", ")}\nSite: ${group.sites.join(", ") || "-"}`}
                          >
                            Auto: {summarizeScope(group.departments, "dept")} •{" "}
                            {summarizeScope(group.sites, "site")} •{" "}
                            {group.company_code || "-"}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <Badge
                    variant="outline"
                    className={cn(
                      "font-normal",
                      PC_APPROVAL_TYPE_COLORS[template.approval_type] ||
                        PC_APPROVAL_TYPE_COLOR_DEFAULT,
                    )}
                  >
                    {template.approval_type}
                  </Badge>
                </TableCell>
                <TableCell>
                  {template.is_active ? (
                    <Badge className="bg-green-500 text-white">Aktif</Badge>
                  ) : (
                    <Badge variant="secondary">Nonaktif</Badge>
                  )}
                </TableCell>
                <TableCell className="max-w-[320px] truncate text-muted-foreground">
                  {template.description || "-"}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant="outline" className="font-normal">
                      {template.approval_path.length} step
                    </Badge>
                    {template.approval_type === PC_APPROVAL_TYPE_DEKLARASI &&
                      !hasFinanceApprover(template.approval_path) && (
                        <Badge
                          variant="outline"
                          className="font-normal border-destructive/40 text-destructive"
                          title="Approval Deklarasi wajib memiliki minimal 1 step yang semua approvernya Finance - Deklarasi baru akan ditolak sampai template ini dilengkapi."
                        >
                          Belum ada Finance
                        </Badge>
                      )}
                  </div>
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  <div>{template.updated_by_profile?.nama || "-"}</div>
                  <div>
                    {format(
                      new Date(template.updated_at),
                      "dd/MM/yyyy HH:mm",
                    )}
                  </div>
                </TableCell>
                  <TableCell
                    className="text-right"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <RowActionsMenu>
                      <DropdownMenuItem onSelect={() => handleOpenEdit(template)}>
                        <Edit className="mr-2 h-4 w-4" /> Edit
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => openDuplicateDialog(template)}
                      >
                        <Copy className="mr-2 h-4 w-4" /> Duplikat
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={togglingId === template.id}
                        onSelect={() => setToggleTarget(template)}
                      >
                        {template.is_active ? (
                          <PowerOff className="mr-2 h-4 w-4" />
                        ) : (
                          <Power className="mr-2 h-4 w-4" />
                        )}
                        {template.is_active ? "Nonaktifkan" : "Aktifkan"}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-destructive focus:text-destructive"
                        onSelect={() => openDeleteConfirm(template.id)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" /> Hapus
                      </DropdownMenuItem>
                    </RowActionsMenu>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={8}
                  className="h-24 text-center text-muted-foreground"
                >
                  {searchQuery.trim() ||
                  typeFilter !== "all" ||
                  statusFilter !== "all"
                    ? "Tidak ada data ditemukan."
                    : "Belum ada template Petty Cash dibuat."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </StickyHeaderTable>

        <TablePaginationFooter
          currentPage={currentPage}
          totalItems={filteredTemplates.length}
          limit={limit}
          limitOptions={LIMIT_OPTIONS}
          itemLabel="template"
          onPageChange={(value) => setParams({ page: value })}
          onLimitChange={(value) => setFilters({ limit: value })}
          className="mt-6"
        />
      </Content>

      {/* Modal Buat/Edit Template */}
      {/* modal={false}: form ini punya Combobox (departemen auto-terapkan) -
          Dialog modal mengunci scroll body & ikut mem-block wheel-scroll di
          Popover Combobox yang di-portal terpisah, lihat komentar sama di
          PettyCashBarangClient.tsx. */}
      <Dialog
        open={activeForm !== null}
        onOpenChange={(open) => !open && handleCancelForm()}
        modal={false}
      >
        <DialogContent
          className="sm:max-w-2xl max-h-[85vh] overflow-y-auto"
          onInteractOutside={preventOutsideClose}
          onEscapeKeyDown={preventOutsideClose}
        >
          <DialogHeader>
            <DialogTitle>
              {activeForm === "new" ? "Buat Template Baru" : "Edit Template"}
            </DialogTitle>
            <DialogDescription>
              Susun urutan approver Petty Cash. Klik &quot;Batal&quot; atau
              &quot;X&quot; untuk menutup tanpa menyimpan.
            </DialogDescription>
          </DialogHeader>
          <PcApprovalTemplateForm
            key={activeForm === "new" ? "new" : activeForm?.id}
            initialData={activeForm === "new" ? null : activeForm}
            onSave={handleSaveTemplate}
            onCancel={handleCancelForm}
          />
        </DialogContent>
      </Dialog>

      {/* Modal Detail Jalur Approval */}
      <Dialog
        open={!!detailTemplate}
        onOpenChange={(open) => !open && setDetailTemplate(null)}
      >
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex flex-wrap items-center gap-2">
              {detailTemplate?.template_name}
              {detailTemplate && (
                <Badge
                  variant="outline"
                  className={cn(
                    "font-normal",
                    PC_APPROVAL_TYPE_COLORS[detailTemplate.approval_type] ||
                      PC_APPROVAL_TYPE_COLOR_DEFAULT,
                  )}
                >
                  {detailTemplate.approval_type}
                </Badge>
              )}
              {detailTemplate && !detailTemplate.is_active && (
                <Badge variant="secondary">Nonaktif</Badge>
              )}
            </DialogTitle>
            <DialogDescription>
              {detailTemplate?.description || "Tidak ada deskripsi."}
            </DialogDescription>
          </DialogHeader>

          <div className="border rounded-md">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[50px]">Urutan</TableHead>
                  <TableHead>Approver</TableHead>
                  <TableHead>Departemen</TableHead>
                  <TableHead>Level</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detailTemplate?.approval_path.map((app, i, arr) => (
                  <TableRow key={app.userid || i}>
                    <TableCell>{i + 1}</TableCell>
                    <TableCell className="font-medium">{app.nama}</TableCell>
                    <TableCell>{app.department || "-"}</TableCell>
                    <TableCell>
                      <PcApprovalLevelBadge level={getPcApprovalLevel(arr, i)} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <DialogFooter className="sm:justify-between flex-wrap gap-2">
            <Button
              variant="outline"
              className="text-destructive hover:text-destructive"
              onClick={() =>
                detailTemplate && openDeleteConfirm(detailTemplate.id)
              }
            >
              <Trash2 className="mr-2 h-4 w-4" /> Hapus
            </Button>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={
                  !!detailTemplate && togglingId === detailTemplate.id
                }
                onClick={() => {
                  if (!detailTemplate) return;
                  setToggleTarget(detailTemplate);
                  setDetailTemplate(null);
                }}
              >
                {detailTemplate?.is_active ? (
                  <PowerOff className="mr-2 h-4 w-4" />
                ) : (
                  <Power className="mr-2 h-4 w-4" />
                )}
                {detailTemplate?.is_active ? "Nonaktifkan" : "Aktifkan"}
              </Button>
              <Button
                variant="outline"
                onClick={() =>
                  detailTemplate && openDuplicateDialog(detailTemplate)
                }
              >
                <Copy className="mr-2 h-4 w-4" /> Duplikat
              </Button>
              <Button
                onClick={() => detailTemplate && handleOpenEdit(detailTemplate)}
              >
                <Edit className="mr-2 h-4 w-4" /> Edit Template
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Modal Duplikat: wajib isi nama baru sebelum template hasil
          duplikat dibuat - lihat handleConfirmDuplicate. */}
      <Dialog
        open={!!duplicateSource}
        onOpenChange={(open) => !open && setDuplicateSource(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Duplikat Template</DialogTitle>
            <DialogDescription>
              Membuat template baru dengan jalur approval yang sama seperti
              &quot;{duplicateSource?.template_name}&quot;. Auto-terapkan TIDAK
              ikut disalin (atur ulang sendiri supaya tidak bentrok). Nama wajib
              berbeda dari template asal.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="duplicate-name">Nama Template Baru</Label>
            <Input
              id="duplicate-name"
              value={duplicateName}
              onChange={(e) => setDuplicateName(e.target.value)}
              placeholder="Nama template baru..."
              autoFocus
            />
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setDuplicateSource(null)}
              disabled={isDuplicating}
            >
              Batal
            </Button>
            <Button onClick={handleConfirmDuplicate} disabled={isDuplicating}>
              {isDuplicating && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              Duplikat & Edit
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!toggleTarget}
        onOpenChange={(open) => !open && setToggleTarget(null)}
        title={`${toggleTarget?.is_active ? "Nonaktifkan" : "Aktifkan"} Template: ${toggleTarget?.template_name ?? ""}`}
        description={
          !toggleTarget?.is_active
            ? "Template akan dipasang lagi ke dokumen baru sesuai pengaturan auto-terapkannya."
            : toggleTarget.auto_rules.length > 0
              ? `Template ini tidak lagi dipasang ke dokumen baru. Departemen & site yang dicakupnya tidak bisa membuat dokumen tahap "${toggleTarget.approval_type}" sampai ada template aktif lain. Dokumen yang sudah berjalan tidak berubah.`
              : "Template ini tidak lagi dipakai untuk dokumen baru. Dokumen yang sudah berjalan tidak berubah."
        }
        confirmText={toggleTarget?.is_active ? "Nonaktifkan" : "Aktifkan"}
        cancelText="Batal"
        onConfirm={() => {
          if (toggleTarget) handleToggleActive(toggleTarget);
        }}
      />

      <AlertDialog open={isAlertOpen} onOpenChange={setIsAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Apakah Anda Yakin?</AlertDialogTitle>
            <AlertDialogDescription>
              Tindakan ini tidak dapat dibatalkan. Template akan dihapus secara
              permanen.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90 dark:bg-destructive/60 dark:hover:bg-destructive/50"
            >
              Ya, Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
