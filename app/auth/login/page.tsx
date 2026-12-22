// src/app/auth/login/page.tsx

"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { toast } from "@/lib/toast";
import {
  Loader2,
  Building2,
  LockKeyhole,
  LogIn,
  UserRound,
} from "lucide-react";
import { signInWithEmailOrNrp } from "@/services/userService";
import { AuthShell } from "@/components/auth/auth-shell";
import { AuthInput } from "@/components/auth/auth-input";
import { AskDeptHeadNote } from "@/components/auth/chat-admin-info-dialog";
import { getSafeNextPath } from "@/lib/safe-next-path";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

export default function LoginPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isForgotPasswordOpen, setIsForgotPasswordOpen] = useState(false);

  // Tampilkan pesan jika user diarahkan ke sini karena akunnya dinonaktifkan.
  useEffect(() => {
    const reason = new URLSearchParams(window.location.search).get("reason");
    if (reason === "deactivated") {
      const message =
        "Akun Anda telah dinonaktifkan. Silakan minta bantuan ke Department Head Anda.";
      setError(message);
      toast.error("Akses Ditolak", { description: message });
    }
  }, []);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLoading(true);
    setError(null);

    const formData = new FormData(event.currentTarget);
    const identifier = formData.get("identifier") as string;
    const password = formData.get("password") as string;

    try {
      await signInWithEmailOrNrp(identifier, password);

      // Kembali ke halaman yang tadi dicegat login (mis. hasil scan QR
      // dokumen cetak) - dibawa middleware lewat ?next=. Tanpa itu baru ke
      // dashboard.
      const next = getSafeNextPath(
        new URLSearchParams(window.location.search).get("next"),
      );
      toast.success(
        next
          ? "Login berhasil! Melanjutkan ke halaman tujuan..."
          : "Login berhasil! Mengarahkan ke dashboard...",
      );
      router.replace(next ?? "/dashboard");
      router.refresh();
    } catch (error: any) {
      setError(error.message);
      toast.error("Login Gagal", { description: error.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Selamat datang kembali"
      description="Masuk dengan Email atau NRP Anda untuk melanjutkan."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="identifier">Email atau NRP</Label>
          <AuthInput
            icon={UserRound}
            id="identifier"
            name="identifier"
            type="text"
            required
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            placeholder="email@example.com atau 123456"
            disabled={loading}
          />
        </div>
        {/* "Lupa password?" ditaruh SETELAH input di DOM supaya Tab dari
            email langsung ke password; posisinya tetap di baris label lewat grid. */}
        <div className="grid grid-cols-[1fr_auto] items-center gap-y-2">
          <Label htmlFor="password">Password</Label>
          <div className="col-span-2">
            <AuthInput
              icon={LockKeyhole}
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              placeholder="••••••••"
              disabled={loading}
            />
          </div>
          <button
            type="button"
            onClick={() => setIsForgotPasswordOpen(true)}
            className="col-start-2 row-start-1 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Lupa password?
          </button>
        </div>
        {error && (
          <Alert variant="destructive">
            <AlertTitle>Login Gagal</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" disabled={loading} className="h-11 w-full">
          {loading ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <LogIn className="mr-2 h-4 w-4" />
          )}
          {loading ? "Memproses..." : "Masuk"}
        </Button>
      </form>
      <p className="mt-6 text-center text-sm text-muted-foreground">
        Belum punya akun?{" "}
        <Link
          href="/auth/sign-up"
          className="font-medium text-foreground underline underline-offset-4 hover:text-primary"
        >
          Daftar di sini
        </Link>
      </p>

      <Dialog open={isForgotPasswordOpen} onOpenChange={setIsForgotPasswordOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building2 className="h-5 w-5" /> Lupa Password?
            </DialogTitle>
            <DialogDescription>
              Reset password mandiri lewat email tidak tersedia untuk sistem
              ini.
            </DialogDescription>
          </DialogHeader>
          <AskDeptHeadNote />
          <DialogFooter>
            <Button onClick={() => setIsForgotPasswordOpen(false)}>
              Mengerti
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AuthShell>
  );
}
