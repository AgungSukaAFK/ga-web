"use client";

import { useState } from "react";
import { Edit, Loader2, Power, PowerOff, X } from "lucide-react";
import { toast } from "@/lib/toast";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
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
import {
  SearchableSelect,
  SearchableSelectTrigger,
  SearchableSelectValue,
  SearchableSelectContent,
  SearchableSelectItem,
} from "@/components/ui/searchable-select";

export type SelectedUser = {
  id: string;
  nama: string | null;
  email: string;
  is_active?: boolean | null;
};

// Nilai penanda: field tidak diubah (default semua field di dialog).
const KEEP = "__keep__";
// Sapaan kosong disimpan NULL (sama dengan halaman detail user).
const SAPAAN_NONE = "__none__";

const dataSapaan = [
  { label: "Tanpa sapaan", value: SAPAAN_NONE },
  { label: "Bapak", value: "Bapak" },
  { label: "Ibu", value: "Ibu" },
  { label: "Mas", value: "Mas" },
  { label: "Mba", value: "Mba" },
  { label: "Kak", value: "Kak" },
];

const dataCompany = [
  { label: "GIS (Global Inti Sejati)", value: "GIS" },
  { label: "GMI (Garuda Mart Indonesia)", value: "GMI" },
  { label: "LOURDES (Korporat)", value: "LOURDES" },
];

type FieldKey = "sapaan" | "company" | "role" | "lokasi" | "department";

const FIELD_LABEL: Record<FieldKey, string> = {
  sapaan: "Sapaan",
  company: "Perusahaan",
  role: "Role",
  lokasi: "Lokasi",
  department: "Departemen",
};

const emptyForm: Record<FieldKey, string> = {
  sapaan: KEEP,
  company: KEEP,
  role: KEEP,
  lokasi: KEEP,
  department: KEEP,
};

type Option = { label: string; value: string };

function FieldSelect({
  label,
  value,
  onChange,
  options,
  disabled,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      <SearchableSelect value={value} onValueChange={onChange} disabled={disabled}>
        <SearchableSelectTrigger>
          <SearchableSelectValue />
        </SearchableSelectTrigger>
        <SearchableSelectContent>
          <SearchableSelectItem value={KEEP}>— Tidak diubah —</SearchableSelectItem>
          {options.map((o) => (
            <SearchableSelectItem key={o.value} value={o.value}>
              {o.label}
            </SearchableSelectItem>
          ))}
        </SearchableSelectContent>
      </SearchableSelect>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Aksi massal untuk user yang dicentang di tabel Manajemen User:
 * edit (sapaan, perusahaan, role, lokasi, departemen) dan aktif/nonaktifkan.
 * Semua aksi lewat konfirmasi Ya/Tidak dulu. Update memakai client Supabase
 * (RLS admin), sama seperti halaman detail user, sehingga trigger Riwayat
 * Perubahan Akun mencatat admin yang login sebagai pelaku.
 */
export function BulkUserActions({
  selected,
  currentUserId,
  adminCompany,
  roles,
  lokasiOptions,
  departmentOptions,
  onClear,
  onDone,
}: {
  selected: SelectedUser[];
  currentUserId: string | null | undefined;
  adminCompany: string | null | undefined;
  roles: string[];
  lokasiOptions: string[];
  departmentOptions: string[];
  onClear: () => void;
  onDone: () => void;
}) {
  const [editOpen, setEditOpen] = useState(false);
  const [confirmEditOpen, setConfirmEditOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<boolean | null>(null); // true = aktifkan
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);

  // Admin non-LOURDES tidak boleh memindahkan user ke perusahaan lain
  // (konsisten dengan dialog Tambah User).
  const companyLocked = !!adminCompany && adminCompany !== "LOURDES";

  const count = selected.length;
  const activeUsers = selected.filter((u) => u.is_active !== false);
  const inactiveUsers = selected.filter((u) => u.is_active === false);
  // Akun sendiri tidak boleh dinonaktifkan (sama dengan halaman detail).
  const deactivatable = activeUsers.filter((u) => u.id !== currentUserId);
  const selfSelected = selected.some((u) => u.id === currentUserId);

  const changes = (Object.keys(form) as FieldKey[]).filter(
    (k) => form[k] !== KEEP,
  );

  const displayValue = (k: FieldKey) => {
    const v = form[k];
    if (k === "sapaan") return v === SAPAAN_NONE ? "Tanpa sapaan" : v;
    if (k === "company") return dataCompany.find((c) => c.value === v)?.label ?? v;
    return v;
  };

  const openEdit = () => {
    setForm(emptyForm);
    setEditOpen(true);
  };

  const requestSave = () => {
    if (changes.length === 0) {
      toast.warning("Pilih minimal satu field yang ingin diubah.");
      return;
    }
    if (selfSelected && form.role !== KEEP && form.role !== "admin") {
      toast.error("Akun Anda sendiri ikut terpilih", {
        description:
          "Role akun sendiri tidak bisa diturunkan dari sini. Hapus centang akun Anda lalu coba lagi.",
      });
      return;
    }
    setConfirmEditOpen(true);
  };

  const runUpdate = async (
    ids: string[],
    patch: Record<string, string | boolean | null>,
  ) => {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("profiles")
      .update(patch)
      .in("id", ids)
      .select("id");
    if (error) throw error;
    return data?.length ?? 0;
  };

  const handleSaveEdit = async () => {
    const patch: Record<string, string | null> = {};
    for (const k of changes) {
      patch[k] = k === "sapaan" && form[k] === SAPAAN_NONE ? null : form[k];
    }
    setSaving(true);
    try {
      const updated = await runUpdate(
        selected.map((u) => u.id),
        patch,
      );
      if (updated < count) {
        toast.warning(`${updated} dari ${count} user berhasil diperbarui.`, {
          description: "Sebagian user tidak bisa diubah (hak akses).",
        });
      } else {
        toast.success(`${updated} user berhasil diperbarui.`);
      }
      setConfirmEditOpen(false);
      setEditOpen(false);
      onDone();
    } catch (error: any) {
      toast.error("Gagal memperbarui user", { description: error.message });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async () => {
    if (statusTarget === null) return;
    const targets = statusTarget ? inactiveUsers : deactivatable;
    if (targets.length === 0) return;
    setSaving(true);
    try {
      const updated = await runUpdate(
        targets.map((u) => u.id),
        { is_active: statusTarget },
      );
      toast.success(
        `${updated} akun berhasil ${statusTarget ? "diaktifkan" : "dinonaktifkan"}.`,
      );
      setStatusTarget(null);
      onDone();
    } catch (error: any) {
      toast.error("Gagal mengubah status akun", { description: error.message });
    } finally {
      setSaving(false);
    }
  };

  if (count === 0) return null;

  const statusTargets = statusTarget ? inactiveUsers : deactivatable;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 mb-4">
        <span className="text-sm font-medium mr-auto">
          {count} user dipilih
        </span>
        <Button size="sm" onClick={openEdit} disabled={saving}>
          <Edit className="mr-2 h-4 w-4" /> Edit
        </Button>
        {deactivatable.length > 0 && (
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setStatusTarget(false)}
            disabled={saving}
          >
            <PowerOff className="mr-2 h-4 w-4" />
            Nonaktifkan terpilih ({deactivatable.length})
          </Button>
        )}
        {inactiveUsers.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => setStatusTarget(true)}
            disabled={saving}
          >
            <Power className="mr-2 h-4 w-4" />
            Aktifkan terpilih ({inactiveUsers.length})
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClear} disabled={saving}>
          <X className="mr-2 h-4 w-4" /> Batal pilih
        </Button>
      </div>

      {/* --- Dialog Edit Massal --- */}
      <Dialog open={editOpen} onOpenChange={(o) => !saving && setEditOpen(o)}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit {count} User</DialogTitle>
            <DialogDescription>
              Hanya field yang dipilih yang akan diubah. Field &quot;Tidak
              diubah&quot; dibiarkan seperti data masing-masing user.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FieldSelect
                label="Sapaan"
                value={form.sapaan}
                onChange={(v) => setForm((f) => ({ ...f, sapaan: v }))}
                options={dataSapaan}
              />
              <FieldSelect
                label="Perusahaan"
                value={form.company}
                onChange={(v) => setForm((f) => ({ ...f, company: v }))}
                options={dataCompany}
                disabled={companyLocked}
                hint={
                  companyLocked
                    ? "Hanya admin LOURDES yang bisa mengubah perusahaan."
                    : undefined
                }
              />
              <FieldSelect
                label="Role"
                value={form.role}
                onChange={(v) => setForm((f) => ({ ...f, role: v }))}
                options={roles.map((r) => ({ label: r, value: r }))}
              />
              <FieldSelect
                label="Lokasi"
                value={form.lokasi}
                onChange={(v) => setForm((f) => ({ ...f, lokasi: v }))}
                options={lokasiOptions.map((l) => ({ label: l, value: l }))}
              />
            </div>
            <FieldSelect
              label="Departemen"
              value={form.department}
              onChange={(v) => setForm((f) => ({ ...f, department: v }))}
              options={departmentOptions.map((d) => ({ label: d, value: d }))}
            />
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setEditOpen(false)}
              disabled={saving}
            >
              Batal
            </Button>
            <Button onClick={requestSave} disabled={saving || changes.length === 0}>
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* --- Konfirmasi Edit --- */}
      <AlertDialog
        open={confirmEditOpen}
        onOpenChange={(o) => !saving && setConfirmEditOpen(o)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Simpan perubahan untuk {count} user?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>Field berikut akan diganti untuk semua user terpilih:</p>
                <ul className="list-disc pl-5 text-foreground">
                  {changes.map((k) => (
                    <li key={k}>
                      {FIELD_LABEL[k]}: <b>{displayValue(k)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Tidak</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault(); // tutup manual setelah selesai
                handleSaveEdit();
              }}
              disabled={saving}
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Ya, Simpan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* --- Konfirmasi Aktif / Nonaktif --- */}
      <AlertDialog
        open={statusTarget !== null}
        onOpenChange={(o) => !o && !saving && setStatusTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {statusTarget
                ? `Aktifkan ${statusTargets.length} akun?`
                : `Nonaktifkan ${statusTargets.length} akun?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm text-muted-foreground">
                <p>
                  {statusTarget
                    ? "Akun berikut akan dapat login kembali dan muncul lagi di sistem."
                    : "Akun berikut tidak akan bisa login dan disembunyikan dari sistem. Bisa diaktifkan kembali kapan saja."}
                </p>
                <ul className="list-disc pl-5 max-h-40 overflow-y-auto text-foreground">
                  {statusTargets.map((u) => (
                    <li key={u.id}>{u.nama || u.email}</li>
                  ))}
                </ul>
                {!statusTarget && selfSelected && (
                  <p className="text-amber-600">
                    Akun Anda sendiri dilewati (tidak bisa dinonaktifkan).
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>Tidak</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleToggleStatus();
              }}
              disabled={saving}
              className={
                statusTarget
                  ? undefined
                  : "bg-destructive text-white hover:bg-destructive/90"
              }
            >
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {statusTarget ? "Ya, Aktifkan" : "Ya, Nonaktifkan"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
