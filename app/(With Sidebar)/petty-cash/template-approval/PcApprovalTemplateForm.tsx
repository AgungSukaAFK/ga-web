// src/app/(With Sidebar)/petty-cash/template-approval/PcApprovalTemplateForm.tsx
//
// Mirip TemplateForm.tsx (MR/PO, lihat approval-validation/templates/) tapi
// disederhanakan: tidak ada "jenis approval" per baris approver (alur Petty
// Cash cuma approve/reject sekuensial, tidak ada percabangan logic per jenis
// seperti Payment Validator/Receiver di PO). Auto-terapkan (auto_rules)
// dicocokkan per kombinasi departemen + site/lokasi + perusahaan (bukan
// document_type seperti MR/PO) - konsisten dengan pola resolveAutoBudget,
// lihat komentar PcAutoRule di services/pcApprovalTemplateService.ts.
//
// "Tipe Approval" di sini beda dari "jenis approval per baris" di atas - ini
// klasifikasi TEMPLATE-nya sendiri (satu dari 3 tahap alur Petty Cash, lihat
// PcApprovalType di type/index.ts), bukan per approver.
//
// "Level" per baris (Dicek/Disetujui/Dijalankan Oleh, lihat PcApprovalLevel)
// juga bukan percabangan logic - cuma label peran utk tampilan & kolom tanda
// tangan cetak. Urutannya wajib tidak mundur (findPcLevelOrderError).
//
// Tiap step boleh berisi BEBERAPA kandidat (user dan/atau departemen) dengan
// logika ATAU - cukup satu yang approve (lihat buildPcStep &
// isPcStepForUser, lib/pcApprovalFlow.ts). Kandidat departemen = approver/
// admin di departemen itu, satu perusahaan dengan dokumen.

"use client";

import { useEffect, useState } from "react";
import { User } from "@/type";
import { searchUsers } from "@/services/approvalTemplateService";
import {
  PcApprover,
  PcAutoRuleGroup,
  PcApprovalTemplate,
  PcTemplateFormInput,
  expandPcAutoRuleGroups,
  groupPcAutoRules,
} from "@/services/pcApprovalTemplateService";
import { PcApprovalCandidate, PcApprovalLevel, PcApprovalType } from "@/type";
import {
  PC_APPROVAL_LEVEL_OPTIONS,
  PC_APPROVAL_TYPE_DEKLARASI,
  PC_APPROVAL_TYPE_OPTIONS,
} from "@/type/enum";
import {
  buildPcStep,
  candidateKey,
  describePcCandidate,
  findPcLevelOrderError,
  getPcApprovalLevel,
  getPcStepCandidates,
  hasFinanceApprover,
} from "@/lib/pcApprovalFlow";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";
import { toast } from "@/lib/toast";
import {
  ArrowDown,
  ArrowUp,
  Building2,
  Loader2,
  Plus,
  Search,
  X,
  XCircle,
} from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { CheckboxGroupField } from "@/components/checkbox-group-field";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { dataDepartment, dataLokasi } from "@/type/comboboxData";
import { UserAvatar } from "@/components/user-avatar";

interface PcApprovalTemplateFormProps {
  initialData?: PcApprovalTemplate | null;
  onSave: (data: PcTemplateFormInput) => Promise<void>;
  onCancel: () => void;
}

// Sama seperti TemplateForm.tsx: butuh identitas baris yang stabil (React key
// + target move/remove) terlepas dari userid, karena user yang sama boleh
// muncul lebih dari sekali di jalur yang sama. Disimpan sebagai daftar
// kandidat, baru dibentuk jadi PcApprover saat simpan (buildPcStep).
type ApprovalRow = {
  _rowKey: string;
  level: PcApprovalLevel | null;
  candidates: PcApprovalCandidate[];
};
const NEW_STEP_TARGET = "__new__";
// Auto-terapkan dipilih lewat checkbox per perusahaan (sama dgn Budgeting),
// dijabarkan jadi satu rule per kombinasi saat simpan.
type AutoRuleRow = PcAutoRuleGroup & { _rowKey: string };

const makeRowKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;

// Template lama (sebelum ada level) diisi level fallback-nya
// (getPcApprovalLevel) supaya GA tinggal cek & simpan, bukan isi dari nol.
const toApprovalRows = (path: PcApprover[] | undefined): ApprovalRow[] =>
  (path || []).map((a, i, arr) => ({
    level: getPcApprovalLevel(arr, i),
    candidates: getPcStepCandidates(a),
    _rowKey: makeRowKey(),
  }));

const toApprovers = (rows: ApprovalRow[]): PcApprover[] =>
  rows.map((r) => buildPcStep(r.candidates, r.level));

export function PcApprovalTemplateForm({
  initialData,
  onSave,
  onCancel,
}: PcApprovalTemplateFormProps) {
  const [templateName, setTemplateName] = useState(
    initialData?.template_name || "",
  );
  const [description, setDescription] = useState(
    initialData?.description || "",
  );
  const [approvalType, setApprovalType] = useState<PcApprovalType>(
    initialData?.approval_type || PC_APPROVAL_TYPE_OPTIONS[0],
  );
  const [approvalPath, setApprovalPath] = useState<ApprovalRow[]>(
    toApprovalRows(initialData?.approval_path),
  );
  const [autoRules, setAutoRules] = useState<AutoRuleRow[]>(() =>
    groupPcAutoRules(initialData?.auto_rules || []).map((group) => ({
      ...group,
      _rowKey: makeRowKey(),
    })),
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<User[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  // Kandidat baru masuk ke step baru, atau jadi alternatif (ATAU) di step
  // yang sudah ada.
  const [addTarget, setAddTarget] = useState<string>(NEW_STEP_TARGET);
  const [deptToAdd, setDeptToAdd] = useState("");

  useEffect(() => {
    if (initialData) {
      setTemplateName(initialData.template_name);
      setDescription(initialData.description || "");
      setApprovalType(initialData.approval_type);
      setApprovalPath(toApprovalRows(initialData.approval_path));
    }
  }, [initialData]);

  // Kandidat yang muncul di lebih dari satu step (boleh, tapi ditandai).
  const duplicateKeys = new Set(
    approvalPath
      .flatMap((r) => [...new Set(r.candidates.map(candidateKey))])
      .filter((k, idx, arr) => arr.indexOf(k) !== idx),
  );
  const approversForRules = toApprovers(approvalPath);

  const handleSearch = async () => {
    setIsSearching(true);
    try {
      const results = await searchUsers(searchQuery, { includeAdmin: true });
      setSearchResults(results);
    } catch (error: any) {
      toast.error("Gagal mencari user", { description: error.message });
    } finally {
      setIsSearching(false);
    }
  };

  const addCandidate = (candidate: PcApprovalCandidate, label: string) => {
    const key = candidateKey(candidate);
    const target = approvalPath.find((r) => r._rowKey === addTarget);
    if (target) {
      if (target.candidates.some((c) => candidateKey(c) === key)) {
        toast.error(`${label} sudah ada di step ini.`);
        return;
      }
      setApprovalPath((prev) =>
        prev.map((r) =>
          r._rowKey === target._rowKey
            ? { ...r, candidates: [...r.candidates, candidate] }
            : r,
        ),
      );
    } else {
      if (approvalPath.some((r) => r.candidates.some((c) => candidateKey(c) === key))) {
        toast.warning(`${label} sudah ada di daftar approval ini.`, {
          description: "Tetap ditambahkan - cek urutannya.",
        });
      }
      setApprovalPath((prev) => [
        ...prev,
        {
          level: prev[prev.length - 1]?.level ?? PC_APPROVAL_LEVEL_OPTIONS[0],
          candidates: [candidate],
          _rowKey: makeRowKey(),
        },
      ]);
    }
  };

  const addApprover = (user: User) => {
    addCandidate(
      {
        kind: "user",
        userid: user.id,
        nama: user.nama || "",
        department: user.department || "",
        role: user.role || "",
      },
      user.nama || "User",
    );
    setSearchResults([]);
    setSearchQuery("");
  };

  const addDepartment = () => {
    if (!deptToAdd) return;
    addCandidate(
      { kind: "department", department: deptToAdd },
      `Dept. ${deptToAdd}`,
    );
    setDeptToAdd("");
  };

  const removeApprover = (rowKey: string) => {
    setApprovalPath((prev) => prev.filter((a) => a._rowKey !== rowKey));
    if (addTarget === rowKey) setAddTarget(NEW_STEP_TARGET);
  };

  // Hapus satu kandidat; step yang jadi kosong ikut terhapus.
  const removeCandidate = (rowKey: string, key: string) => {
    const row = approvalPath.find((r) => r._rowKey === rowKey);
    if (!row) return;
    if (row.candidates.length <= 1) return removeApprover(rowKey);
    setApprovalPath((prev) =>
      prev.map((r) =>
        r._rowKey === rowKey
          ? { ...r, candidates: r.candidates.filter((c) => candidateKey(c) !== key) }
          : r,
      ),
    );
  };

  const updateApproverLevel = (rowKey: string, level: PcApprovalLevel) =>
    setApprovalPath((prev) =>
      prev.map((a) => (a._rowKey === rowKey ? { ...a, level } : a)),
    );

  const levelOrderErrorIndex = findPcLevelOrderError(approvalPath);
  // Approval Deklarasi wajib dicek minimal 1 orang Finance (lihat
  // hasFinanceApprover, lib/pcApprovalFlow.ts - dicek ulang trigger DB).
  const missingFinance =
    approvalType === PC_APPROVAL_TYPE_DEKLARASI &&
    !hasFinanceApprover(approversForRules);

  const moveApprover = (index: number, direction: "up" | "down") => {
    const newArr = [...approvalPath];
    const newIndex = direction === "up" ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= newArr.length) return;
    [newArr[index], newArr[newIndex]] = [newArr[newIndex], newArr[index]];
    setApprovalPath(newArr);
  };

  const addAutoRule = () =>
    setAutoRules((prev) => [
      ...prev,
      { company_code: "", departments: [], sites: [], _rowKey: makeRowKey() },
    ]);

  const removeAutoRule = (rowKey: string) =>
    setAutoRules((prev) => prev.filter((r) => r._rowKey !== rowKey));

  const updateAutoRule = (rowKey: string, patch: Partial<PcAutoRuleGroup>) =>
    setAutoRules((prev) =>
      prev.map((r) => (r._rowKey === rowKey ? { ...r, ...patch } : r)),
    );

  const handleSave = async () => {
    if (!templateName.trim()) {
      toast.error("Nama template wajib diisi.");
      return;
    }
    if (approvalPath.length === 0) {
      toast.error("Jalur approval harus memiliki minimal satu step.");
      return;
    }
    if (levelOrderErrorIndex !== -1) {
      toast.error(
        `Urutan level tidak boleh mundur (baris ${levelOrderErrorIndex + 1}). Susun dari Dicek Oleh, lalu Disetujui Oleh, lalu Dijalankan Oleh.`,
      );
      return;
    }
    if (missingFinance) {
      toast.error(
        "Template Approval Deklarasi wajib memiliki minimal 1 approver dari departemen Finance.",
      );
      return;
    }
    if (
      autoRules.some(
        (r) => !r.company_code || !r.departments.length || !r.sites.length,
      )
    ) {
      toast.error(
        "Tiap kelompok auto-terapkan wajib pilih Perusahaan, minimal 1 Departemen, dan minimal 1 Site/Lokasi (atau hapus kelompoknya).",
      );
      return;
    }

    setIsSaving(true);
    await onSave({
      template_name: templateName,
      description,
      approval_type: approvalType,
      approval_path: approversForRules,
      auto_rules: expandPcAutoRuleGroups(autoRules),
    });
    setIsSaving(false);
  };

  return (
    <div className="w-full space-y-6">
      <div className="space-y-2">
        <Label htmlFor="pc-template-name">Nama Template</Label>
        <Input
          id="pc-template-name"
          value={templateName}
          onChange={(e) => setTemplateName(e.target.value)}
          placeholder="Contoh: Approval Kasbon Transport"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="pc-template-desc">Deskripsi (Opsional)</Label>
        <Textarea
          id="pc-template-desc"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Dipakai untuk pengajuan reimbursement transport, dll."
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="pc-template-approval-type">Tipe Approval</Label>
        <SearchableSelect
          value={approvalType}
          onValueChange={(value) => setApprovalType(value as PcApprovalType)}
        >
          <SearchableSelectTrigger id="pc-template-approval-type">
            <SearchableSelectValue placeholder="Pilih tipe approval..." />
          </SearchableSelectTrigger>
          <SearchableSelectContent>
            {PC_APPROVAL_TYPE_OPTIONS.map((type) => (
              <SearchableSelectItem key={type} value={type}>
                {type}
              </SearchableSelectItem>
            ))}
          </SearchableSelectContent>
        </SearchableSelect>
        <p className="text-xs text-muted-foreground">
          Menandakan template ini dipakai untuk tahap apa: Approval Pengajuan,
          Approval Voucher, atau Approval Deklarasi.
          {approvalType === PC_APPROVAL_TYPE_DEKLARASI &&
            " Approval Deklarasi wajib memiliki minimal 1 approver dari departemen Finance."}
        </p>
      </div>

      <div className="space-y-2 rounded-md border p-3">
        <div className="flex items-center justify-between">
          <Label>Auto-Terapkan Template (Opsional)</Label>
          <Button type="button" size="sm" variant="outline" onClick={addAutoRule}>
            <Plus className="mr-1 h-3.5 w-3.5" /> Tambah Kelompok
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Template ini otomatis diterapkan ke dokumen dari requester yang
          departemen DAN site-nya tercentang di sini (dan perusahaannya
          sama). Satu kombinasi departemen + site + perusahaan hanya boleh
          dipakai satu template per tipe approval. Tambah kelompok lagi untuk
          perusahaan lain, atau kalau pasangan departemen dan site-nya
          berbeda.
        </p>
        {autoRules.length === 0 ? (
          <p className="text-xs text-muted-foreground italic pt-1">
            Belum ada departemen/site yang auto-terapkan ke template ini.
          </p>
        ) : (
          <div className="space-y-3 pt-1">
            {autoRules.map((rule) => (
              <div key={rule._rowKey} className="space-y-4 rounded-md border p-3">
                <div className="flex items-end justify-between gap-2">
                  <div className="space-y-2">
                    <Label htmlFor={`auto-company-${rule._rowKey}`}>
                      Perusahaan
                    </Label>
                    <SearchableSelect
                      value={rule.company_code}
                      onValueChange={(value) =>
                        updateAutoRule(rule._rowKey, { company_code: value })
                      }
                    >
                      <SearchableSelectTrigger
                        id={`auto-company-${rule._rowKey}`}
                        className="w-56"
                      >
                        <SearchableSelectValue placeholder="Pilih Perusahaan..." />
                      </SearchableSelectTrigger>
                      <SearchableSelectContent>
                        <SearchableSelectItem value="GMI">GMI</SearchableSelectItem>
                        <SearchableSelectItem value="GIS">GIS</SearchableSelectItem>
                        <SearchableSelectItem value="LOURDES">LOURDES</SearchableSelectItem>
                      </SearchableSelectContent>
                    </SearchableSelect>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="w-9 h-9 shrink-0"
                    onClick={() => removeAutoRule(rule._rowKey)}
                    aria-label="Hapus kelompok auto-terapkan"
                  >
                    <XCircle className="h-4 w-4 text-destructive" />
                  </Button>
                </div>
                <CheckboxGroupField
                  label="Departemen"
                  options={dataDepartment}
                  value={rule.departments}
                  onChange={(departments) =>
                    updateAutoRule(rule._rowKey, { departments })
                  }
                />
                <CheckboxGroupField
                  label="Site/Lokasi"
                  options={dataLokasi}
                  value={rule.sites}
                  onChange={(sites) => updateAutoRule(rule._rowKey, { sites })}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3 rounded-md border p-3">
        <div className="space-y-1">
          <Label>Bangun Jalur Approval</Label>
          <p className="text-xs text-muted-foreground">
            Tiap step bisa berisi lebih dari satu user dan/atau departemen -
            cukup salah satu yang approve. Departemen berarti approver di
            departemen itu yang satu perusahaan dengan dokumen.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="pc-add-target" className="text-xs">
            Tambahkan ke
          </Label>
          <Select value={addTarget} onValueChange={setAddTarget}>
            <SelectTrigger id="pc-add-target" className="w-full sm:w-80">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NEW_STEP_TARGET}>Step baru</SelectItem>
              {approvalPath.map((row, i) => (
                <SelectItem key={row._rowKey} value={row._rowKey}>
                  Step {i + 1} - sebagai alternatif (atau)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="space-y-2">
            <Label className="text-xs">User</Label>
            <div className="flex gap-2">
              <Input
                placeholder="Cari nama approver / admin..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              />
              <Button
                type="button"
                variant="outline"
                onClick={handleSearch}
                disabled={isSearching}
                aria-label="Cari user"
              >
                {isSearching ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Search />
                )}
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            <Label className="text-xs">Departemen</Label>
            <div className="flex gap-2">
              <SearchableSelect value={deptToAdd} onValueChange={setDeptToAdd}>
                <SearchableSelectTrigger className="w-full">
                  <SearchableSelectValue placeholder="Pilih departemen..." />
                </SearchableSelectTrigger>
                <SearchableSelectContent>
                  {dataDepartment.map((d) => (
                    <SearchableSelectItem key={d.value} value={d.value}>
                      {d.label}
                    </SearchableSelectItem>
                  ))}
                </SearchableSelectContent>
              </SearchableSelect>
              <Button
                type="button"
                variant="outline"
                onClick={addDepartment}
                disabled={!deptToAdd}
                aria-label="Tambah departemen"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
        {searchResults.length > 0 && (
          <div className="space-y-2 border p-2 rounded-md max-h-48 overflow-y-auto">
            {searchResults.map((user) => (
              <div
                key={user.id}
                className="flex items-center gap-2 p-1 rounded hover:bg-accent"
              >
                <UserAvatar userId={user.id} name={user.nama} className="h-8 w-8" />
                <div className="flex-grow min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-medium truncate">{user.nama}</p>
                    <Badge variant="outline">{user.department}</Badge>
                    {user.role === "admin" && (
                      <Badge variant="secondary">Admin</Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground truncate">
                    {user.email}
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="h-8 w-8 flex-shrink-0"
                  onClick={() => addApprover(user)}
                  aria-label={`Tambah ${user.nama}`}
                >
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="overflow-x-auto rounded-md border">
        <Table className="min-w-[640px]">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[50px]">Urutan</TableHead>
              <TableHead>Approver</TableHead>
              <TableHead className="w-[170px]">Level</TableHead>
              <TableHead className="w-[140px]">Aksi</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {approvalPath.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="text-center h-24">
                  Belum ada approver ditambahkan.
                </TableCell>
              </TableRow>
            )}
            {approvalPath.map((row, i) => {
              const isTarget = row._rowKey === addTarget;
              return (
                <TableRow
                  key={row._rowKey}
                  className={cn(isTarget && "bg-primary/5 hover:bg-primary/10")}
                >
                  <TableCell>{i + 1}</TableCell>
                  <TableCell className="max-w-[320px]">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {row.candidates.map((c, ci) => {
                        const key = candidateKey(c);
                        const isDuplicate = duplicateKeys.has(key);
                        return (
                          <span key={key} className="contents">
                            {ci > 0 && (
                              <span className="text-xs text-muted-foreground">
                                atau
                              </span>
                            )}
                            <Badge
                              variant="outline"
                              className={cn(
                                "gap-1 pr-1 font-normal",
                                isDuplicate &&
                                  "border-amber-500 text-amber-700 dark:text-amber-400",
                              )}
                              title={
                                isDuplicate
                                  ? "Juga ada di step lain"
                                  : c.kind === "department"
                                    ? `Approver departemen ${c.department}`
                                    : `${c.nama} (${c.department})`
                              }
                            >
                              {c.kind === "department" && (
                                <Building2 className="h-3 w-3" />
                              )}
                              <span className="truncate max-w-[180px]">
                                {describePcCandidate(c)}
                              </span>
                              {c.kind === "user" && c.department && (
                                <span className="text-muted-foreground">
                                  ({c.department})
                                </span>
                              )}
                              <button
                                type="button"
                                className="rounded-sm p-0.5 hover:bg-muted"
                                onClick={() => removeCandidate(row._rowKey, key)}
                                aria-label={`Hapus ${describePcCandidate(c)}`}
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </Badge>
                          </span>
                        );
                      })}
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-xs text-muted-foreground"
                        onClick={() =>
                          setAddTarget(isTarget ? NEW_STEP_TARGET : row._rowKey)
                        }
                      >
                        {isTarget ? "Selesai" : "+ Alternatif"}
                      </Button>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Select
                      value={row.level ?? undefined}
                      onValueChange={(value) =>
                        updateApproverLevel(
                          row._rowKey,
                          value as PcApprovalLevel,
                        )
                      }
                    >
                      <SelectTrigger
                        className={cn(
                          "h-8 w-full",
                          i === levelOrderErrorIndex &&
                            "border-destructive text-destructive",
                        )}
                        aria-invalid={i === levelOrderErrorIndex}
                      >
                        <SelectValue placeholder="Pilih level" />
                      </SelectTrigger>
                      <SelectContent>
                        {PC_APPROVAL_LEVEL_OPTIONS.map((level) => (
                          <SelectItem key={level} value={level}>
                            {level}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => moveApprover(i, "up")}
                        disabled={i === 0}
                        aria-label="Naikkan"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => moveApprover(i, "down")}
                        disabled={i === approvalPath.length - 1}
                        aria-label="Turunkan"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        onClick={() => removeApprover(row._rowKey)}
                        aria-label="Hapus step"
                      >
                        <XCircle className="h-4 w-4 text-destructive" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <p
        className={cn(
          "text-xs",
          levelOrderErrorIndex !== -1
            ? "text-destructive"
            : "text-muted-foreground",
        )}
      >
        {levelOrderErrorIndex !== -1
          ? `Level baris ${levelOrderErrorIndex + 1} mundur dari baris sebelumnya - urutkan dari Dicek Oleh, lalu Disetujui Oleh, lalu Dijalankan Oleh.`
          : "Level menentukan label kolom tanda tangan di hasil cetak. Pengaju Budget (pembuat) dan Pengguna Budget otomatis tercantum di depan, tidak perlu ditambahkan di sini."}
      </p>
      {missingFinance && approvalPath.length > 0 && (
        <p className="text-xs text-destructive">
          Belum ada step Finance - tambahkan minimal 1 step yang semua
          approvernya dari Finance (user Finance atau Dept. Finance).
        </p>
      )}
      <div className="flex justify-end gap-2 pt-4">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Batal
        </Button>
        <Button type="button" onClick={handleSave} disabled={isSaving}>
          {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Simpan Template
        </Button>
      </div>
    </div>
  );
}
