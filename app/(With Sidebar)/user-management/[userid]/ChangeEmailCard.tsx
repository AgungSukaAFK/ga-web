"use client";

// Kartu ganti email di halaman detail user - khusus admin departemen IT
// (isITAdmin), dicek ulang di server (updateUserEmailByITAdmin).

import { useState } from "react";
import { Loader2, Mail } from "lucide-react";
import { toast } from "@/lib/toast";
import { Content } from "@/components/content";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
import { updateUserEmailByITAdmin } from "@/services/userAdminService";

export function ChangeEmailCard({
  userId,
  userName,
  currentEmail,
  onChanged,
}: {
  userId: string;
  userName: string;
  currentEmail: string;
  onChanged: (email: string) => void;
}) {
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const normalized = email.trim().toLowerCase();

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (normalized === currentEmail.toLowerCase()) {
      toast.error("Email baru sama dengan email saat ini.");
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirm = async () => {
    setConfirmOpen(false);
    setSaving(true);
    try {
      const result = await updateUserEmailByITAdmin(userId, normalized);
      if (!result.ok) throw new Error(result.error);
      toast.success("Email berhasil diganti", {
        description: `${userName} sekarang login dengan ${result.data.email} (password tetap sama).`,
      });
      setEmail("");
      onChanged(result.data.email);
    } catch (error: any) {
      toast.error("Gagal mengganti email", { description: error.message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Content
      size="lg"
      title="Ganti Email"
      description="Email baru langsung aktif untuk login, tanpa konfirmasi ke inbox. Password tidak berubah."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <Label htmlFor="change-email" className="mb-2 block font-medium">
            Email Baru
          </Label>
          <Input
            id="change-email"
            type="email"
            required
            maxLength={254}
            autoComplete="off"
            placeholder={currentEmail}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={saving}
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" disabled={saving || !normalized}>
            {saving ? (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            ) : (
              <Mail className="mr-2 h-4 w-4" />
            )}
            {saving ? "Menyimpan..." : "Ganti Email"}
          </Button>
        </div>
      </form>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ganti email login?</AlertDialogTitle>
            <AlertDialogDescription>
              Email {userName} akan diganti dari <b>{currentEmail}</b> menjadi{" "}
              <b>{normalized}</b>. Email lama tidak bisa dipakai login lagi.
              Pastikan alamat baru sudah benar.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={handleConfirm}>
              Ya, Ganti Email
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Content>
  );
}
