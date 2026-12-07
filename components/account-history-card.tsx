"use client";

// Riwayat Perubahan Akun - dipakai di /profile (akun sendiri) dan di detail
// Manajemen User. Data dicatat trigger DB (supabase/migrations/
// 0028_account_audit_log.sql); siapa yang boleh membaca diatur RLS di sana
// (pemilik akun & admin yang boleh mengelola user tsb).

import { useCallback, useEffect, useState } from "react";
import {
  History,
  KeyRound,
  Loader2,
  Mail,
  ShieldCheck,
  UserPen,
  UserPlus,
} from "lucide-react";
import { Content } from "@/components/content";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

const PAGE_SIZE = 20;

type AuditAction =
  | "created"
  | "profile_updated"
  | "email_changed"
  | "password_changed"
  | "password_reset";

type AuditLog = {
  id: number;
  user_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: AuditAction;
  changes: Record<string, { old: unknown; new: unknown }>;
  created_at: string;
};

const FIELD_LABELS: Record<string, string> = {
  nama: "Nama",
  nrp: "NRP",
  role: "Role",
  lokasi: "Lokasi",
  department: "Departemen",
  company: "Perusahaan",
  sapaan: "Sapaan",
  is_active: "Status akun",
  avatar_url: "Foto profil",
  email: "Email",
  profile_email: "Email profil (login NRP)",
};

const FIELD_ORDER = Object.keys(FIELD_LABELS);

const ACTION_META: Record<
  AuditAction,
  { title: string; icon: typeof History }
> = {
  created: { title: "Akun dibuat", icon: UserPlus },
  profile_updated: { title: "Data profil diubah", icon: UserPen },
  email_changed: { title: "Email login diganti", icon: Mail },
  password_changed: { title: "Password diganti", icon: KeyRound },
  password_reset: { title: "Password direset admin", icon: ShieldCheck },
};

function formatValue(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (field === "is_active") return value ? "Aktif" : "Nonaktif";
  return String(value);
}

function describeChange(field: string, change: { old: unknown; new: unknown }) {
  if (field === "avatar_url") {
    if (!change.old) return "Foto profil ditambahkan";
    if (!change.new) return "Foto profil dihapus";
    return "Foto profil diganti";
  }
  return null;
}

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function AccountHistoryCard({
  userId,
  viewerId,
  refreshKey = 0,
}: {
  userId: string;
  /** Id user yang sedang login - untuk label "Anda". */
  viewerId?: string | null;
  /** Naikkan untuk memuat ulang setelah ada perubahan di halaman. */
  refreshKey?: number;
}) {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (before?: number) => {
      const supabase = createClient();
      let q = supabase
        .from("account_audit_logs")
        .select("id, user_id, actor_id, actor_name, action, changes, created_at")
        .eq("user_id", userId)
        .order("id", { ascending: false })
        .limit(PAGE_SIZE + 1);
      if (before) q = q.lt("id", before);
      const { data, error } = await q;
      if (error) throw error;
      const rows = (data ?? []) as AuditLog[];
      return { rows: rows.slice(0, PAGE_SIZE), more: rows.length > PAGE_SIZE };
    },
    [userId],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchPage()
      .then(({ rows, more }) => {
        if (cancelled) return;
        setLogs(rows);
        setHasMore(more);
      })
      .catch((e) => {
        if (cancelled) return;
        console.error("Gagal memuat riwayat akun:", e);
        setError("Riwayat perubahan belum bisa dimuat.");
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [fetchPage, refreshKey]);

  const loadMore = async () => {
    const last = logs.at(-1);
    if (!last) return;
    setLoadingMore(true);
    try {
      const { rows, more } = await fetchPage(last.id);
      setLogs((prev) => [...prev, ...rows]);
      setHasMore(more);
    } catch (e) {
      console.error("Gagal memuat riwayat akun:", e);
    } finally {
      setLoadingMore(false);
    }
  };

  const actorLabel = (log: AuditLog) => {
    if (log.actor_id && log.actor_id === viewerId) return "Anda";
    if (log.actor_id && log.actor_id === log.user_id) return "pemilik akun";
    if (log.actor_name) return log.actor_name;
    if (log.action === "created") return "daftar sendiri / sistem";
    return "sistem";
  };

  return (
    <Content
      size="lg"
      title="Riwayat Perubahan Akun"
      description="Semua perubahan data akun: profil, email, password, status."
    >
      {loading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Memuat riwayat...
        </div>
      ) : error ? (
        <p className="py-6 text-sm text-muted-foreground">{error}</p>
      ) : logs.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          Belum ada riwayat perubahan yang tercatat.
        </p>
      ) : (
        <ol className="relative space-y-5 border-l pl-6">
          {logs.map((log) => {
            const meta = ACTION_META[log.action] ?? {
              title: log.action,
              icon: History,
            };
            const Icon = meta.icon;
            const fields = Object.keys(log.changes ?? {}).sort(
              (a, b) => FIELD_ORDER.indexOf(a) - FIELD_ORDER.indexOf(b),
            );
            return (
              <li key={log.id} className="relative">
                <span className="absolute -left-[37px] flex h-7 w-7 items-center justify-center rounded-full border bg-background">
                  <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                </span>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <p className="text-sm font-medium">{meta.title}</p>
                  <time
                    className="text-xs text-muted-foreground"
                    dateTime={log.created_at}
                  >
                    {formatWhen(log.created_at)}
                  </time>
                </div>
                <p className="text-xs text-muted-foreground">
                  oleh {actorLabel(log)}
                </p>
                {log.action !== "created" && fields.length > 0 && (
                  <ul className="mt-2 space-y-1 text-sm">
                    {fields.map((field) => {
                      const change = log.changes[field];
                      const special = describeChange(field, change);
                      return (
                        <li key={field} className="break-words">
                          {special ?? (
                            <>
                              <span className="text-muted-foreground">
                                {FIELD_LABELS[field] ?? field}:{" "}
                              </span>
                              <span className="line-through decoration-muted-foreground/60">
                                {formatValue(field, change.old)}
                              </span>
                              {" → "}
                              <span className="font-medium">
                                {formatValue(field, change.new)}
                              </span>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {log.action === "created" && log.changes?.email?.new ? (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {String(log.changes.email.new)}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
      {!loading && hasMore && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Muat lebih banyak
          </Button>
        </div>
      )}
    </Content>
  );
}
