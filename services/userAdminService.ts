"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { isITAdmin } from "@/lib/constants/departments";

export type CreateUserInput = {
  email: string;
  password: string;
  nama: string;
  nrp: string | null;
  role: string;
  lokasi: string | null;
  department: string | null;
  company: string | null;
};

const ALLOWED_ROLES = ["admin", "approver", "requester", "user", "announcer"];

async function requireAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, company")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "admin") {
    throw new Error("Akses ditolak: khusus admin.");
  }
  return { ...(profile as { role: string; company: string | null }), id: user.id };
}

/**
 * Riwayat Perubahan Akun (supabase/migrations/0028_account_audit_log.sql)
 * dicatat oleh trigger DB. Perubahan via service role tidak membawa JWT, jadi
 * pelakunya dititipkan lewat tabel account_audit_context selama `fn` berjalan.
 */
async function withAuditActor<T>(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  actorId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const { error } = await admin.from("account_audit_context").upsert({
    user_id: userId,
    actor_id: actorId,
    expires_at: new Date(Date.now() + 2 * 60 * 1000).toISOString(),
  });
  if (error) {
    // Jangan blokir aksi admin hanya karena pencatatan; riwayat tetap tercatat
    // (pelaku tampil sebagai sistem/pemilik akun).
    console.error("[withAuditActor] gagal set konteks", error);
  }
  try {
    return await fn();
  } finally {
    await admin.from("account_audit_context").delete().eq("user_id", userId);
  }
}

/**
 * Admin membuat akun baru langsung (tanpa sign-up & konfirmasi email).
 * Pakai service-role karena auth.admin.createUser butuh hak penuh. Row
 * profiles dibuat otomatis oleh trigger handle_new_user, lalu diisi di sini.
 */
// Catatan: di build production Next.js menyamarkan pesan Error yang di-throw
// dari server action ("An error occurred in the Server Components render...").
// Karena itu fungsi publik di bawah MENGEMBALIKAN { error } alih-alih throw,
// supaya pesan aslinya sampai ke toast di client.
export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function runAction<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[${name}]`, e);
    return { ok: false, error: message };
  }
}

export async function createUserByAdmin(
  input: CreateUserInput,
): Promise<ActionResult<{ id: string }>> {
  return runAction("createUserByAdmin", () => createUserByAdminImpl(input));
}

async function createUserByAdminImpl(
  input: CreateUserInput,
): Promise<{ id: string }> {
  const adminProfile = await requireAdmin();

  const email = input.email.trim().toLowerCase();
  const nama = input.nama.trim();
  const nrp = input.nrp?.trim() || null;

  if (!email || !email.includes("@")) throw new Error("Email tidak valid.");
  if (!nama) throw new Error("Nama wajib diisi.");
  if (!input.password || input.password.length < 6) {
    throw new Error("Password minimal 6 karakter.");
  }
  if (!ALLOWED_ROLES.includes(input.role)) throw new Error("Role tidak valid.");

  // Admin non-LOURDES hanya boleh membuat user untuk company-nya sendiri
  // (konsisten dengan filter di halaman Manajemen User).
  const company =
    adminProfile.company && adminProfile.company !== "LOURDES"
      ? adminProfile.company
      : input.company || null;

  const admin = createAdminClient();

  // NRP dipakai untuk login (lihat signInWithEmailOrNrp), jadi harus unik.
  if (nrp) {
    const { data: existing } = await admin
      .from("profiles")
      .select("id")
      .eq("nrp", nrp)
      .maybeSingle();
    if (existing) throw new Error(`NRP ${nrp} sudah dipakai user lain.`);
  }

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
  });

  if (error || !data.user) {
    if (error?.message.toLowerCase().includes("already")) {
      throw new Error("Email ini sudah terdaftar.");
    }
    throw new Error("Gagal membuat akun: " + (error?.message ?? "unknown"));
  }

  const userId = data.user.id;

  // upsert (bukan update) supaya tetap jalan walau trigger belum membuat row.
  const { error: profileError } = await withAuditActor(
    admin,
    userId,
    adminProfile.id,
    async () =>
      await admin.from("profiles").upsert({
        id: userId,
        email,
        nama,
        nrp,
        role: input.role,
        lokasi: input.lokasi || null,
        department: input.department || null,
        company,
        is_active: true,
      }),
  );

  if (profileError) {
    // Rollback supaya tidak ada akun auth "yatim" tanpa profil lengkap.
    await admin.auth.admin.deleteUser(userId);
    throw new Error("Gagal menyimpan profil: " + profileError.message);
  }

  // Entri "Akun dibuat" ditulis trigger saat auth.users di-insert - sebelum
  // id-nya diketahui, jadi pelakunya diisi di sini.
  const { data: actorProfile } = await admin
    .from("profiles")
    .select("nama, email")
    .eq("id", adminProfile.id)
    .maybeSingle();
  const { error: auditError } = await admin
    .from("account_audit_logs")
    .update({
      actor_id: adminProfile.id,
      actor_name: actorProfile?.nama?.trim() || actorProfile?.email || null,
    })
    .eq("user_id", userId)
    .eq("action", "created")
    .is("actor_id", null);
  if (auditError) console.error("[createUserByAdmin] gagal isi pelaku", auditError);

  return { id: userId };
}

/**
 * Otorisasi bersama untuk aksi admin IT terhadap akun user lain: pemanggil
 * harus admin departemen IT, bukan dirinya sendiri, dan (untuk admin
 * non-LOURDES) target harus satu company. Mengembalikan service-role client
 * + profil target supaya pemanggil tidak query ulang.
 */
async function requireITAdminForTarget(userId: string, selfMessage: string) {
  if (typeof userId !== "string" || !UUID_RE.test(userId)) {
    throw new Error("User tidak ditemukan.");
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  const { data: adminProfile } = await supabase
    .from("profiles")
    .select("role, department, company")
    .eq("id", user.id)
    .single();

  if (!adminProfile || !isITAdmin(adminProfile)) {
    throw new Error("Akses ditolak: khusus admin departemen IT.");
  }
  if (userId === user.id) throw new Error(selfMessage);

  const admin = createAdminClient();

  const { data: target } = await admin
    .from("profiles")
    .select("company, email")
    .eq("id", userId)
    .maybeSingle();
  if (!target) throw new Error("User tidak ditemukan.");

  // Admin non-LOURDES hanya boleh mengelola user company-nya sendiri
  // (konsisten dengan filter di halaman Manajemen User).
  if (
    adminProfile.company &&
    adminProfile.company !== "LOURDES" &&
    target.company !== adminProfile.company
  ) {
    throw new Error("Akses ditolak: user dari perusahaan lain.");
  }

  return {
    admin,
    actorId: user.id,
    target: target as { company: string | null; email: string | null },
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Admin departemen IT (isITAdmin) mengganti password user lain - untuk user
 * yang lupa password (reset mandiri lewat email tidak tersedia, lihat dialog
 * "Lupa password" di /auth/login). Password sendiri tetap diganti lewat
 * /profile yang wajib verifikasi password lama.
 */
export async function resetUserPasswordByITAdmin(
  userId: string,
  newPassword: string,
): Promise<ActionResult> {
  return runAction("resetUserPasswordByITAdmin", async () => {
    await resetUserPasswordByITAdminImpl(userId, newPassword);
    return undefined;
  });
}

async function resetUserPasswordByITAdminImpl(
  userId: string,
  newPassword: string,
): Promise<void> {
  if (
    typeof newPassword !== "string" ||
    !newPassword ||
    newPassword.length < 6
  ) {
    throw new Error("Password minimal 6 karakter.");
  }

  const { admin, actorId } = await requireITAdminForTarget(
    userId,
    "Ganti password akun sendiri lewat halaman Profil.",
  );

  const { error } = await withAuditActor(admin, userId, actorId, () =>
    admin.auth.admin.updateUserById(userId, { password: newPassword }),
  );
  if (error) throw new Error("Gagal mereset password: " + error.message);
}

// Akun sistem yang dicari lewat email (lihat getPublicScanUserId di
// goodsReceiptService) - email-nya tidak boleh diubah, dan tidak boleh
// dipakai akun lain.
const RESERVED_EMAILS = ["public-scan@internal.garudamart.local"];

// Cukup ketat untuk menolak typo umum; validasi final tetap di Supabase Auth.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Admin departemen IT mengganti email login user lain. Email baru langsung
 * aktif (tanpa konfirmasi ke inbox), password tidak berubah.
 *
 * Email disimpan di dua tempat yang harus selalu sama:
 * - auth.users.email  -> dipakai login & view users_with_profiles
 * - profiles.email    -> dipakai login via NRP (signInWithEmailOrNrp)
 * Auth diubah dulu; kalau update profiles gagal, Auth dikembalikan ke email
 * lama supaya keduanya tidak pernah beda.
 */
export async function updateUserEmailByITAdmin(
  userId: string,
  newEmail: string,
): Promise<ActionResult<{ email: string }>> {
  return runAction("updateUserEmailByITAdmin", () =>
    updateUserEmailByITAdminImpl(userId, newEmail),
  );
}

async function updateUserEmailByITAdminImpl(
  userId: string,
  newEmail: string,
): Promise<{ email: string }> {
  if (typeof newEmail !== "string") throw new Error("Email tidak valid.");
  const email = newEmail.trim().toLowerCase();
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    throw new Error("Email tidak valid.");
  }
  if (RESERVED_EMAILS.includes(email)) {
    throw new Error("Email ini dipakai akun sistem.");
  }

  const { admin, actorId, target } = await requireITAdminForTarget(
    userId,
    "Email akun sendiri tidak bisa diganti dari sini.",
  );
  return withAuditActor(admin, userId, actorId, () =>
    changeEmail(admin, userId, email, target),
  );
}

async function changeEmail(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  email: string,
  target: { company: string | null; email: string | null },
): Promise<{ email: string }> {

  // Email lama diambil dari Auth (sumber kebenaran login), bukan profiles.
  const { data: authData, error: getError } =
    await admin.auth.admin.getUserById(userId);
  if (getError || !authData.user) throw new Error("User tidak ditemukan.");
  const oldEmail = authData.user.email ?? null;

  if (
    RESERVED_EMAILS.includes((oldEmail ?? "").toLowerCase()) ||
    RESERVED_EMAILS.includes((target.email ?? "").toLowerCase())
  ) {
    throw new Error("Email akun sistem tidak boleh diubah.");
  }
  if (oldEmail?.toLowerCase() === email) {
    throw new Error("Email baru sama dengan email saat ini.");
  }

  // Cek bentrok di profiles (case-insensitive; data lama bisa huruf besar).
  // Karakter wildcard ILIKE di-escape supaya dicocokkan apa adanya.
  const escaped = email.replace(/[\\%_]/g, (c) => "\\" + c);
  const { data: clash, error: clashError } = await admin
    .from("profiles")
    .select("id")
    .ilike("email", escaped)
    .neq("id", userId)
    .limit(1);
  if (clashError) throw new Error("Gagal memeriksa email: " + clashError.message);
  if (clash && clash.length > 0) {
    throw new Error("Email ini sudah dipakai user lain.");
  }

  const { error: authError } = await admin.auth.admin.updateUserById(userId, {
    email,
    email_confirm: true,
  });
  if (authError) {
    const msg = authError.message.toLowerCase();
    if (
      authError.code === "email_exists" ||
      msg.includes("already") ||
      msg.includes("registered")
    ) {
      throw new Error("Email ini sudah dipakai user lain.");
    }
    throw new Error("Gagal mengganti email: " + authError.message);
  }

  const { error: profileError } = await admin
    .from("profiles")
    .update({ email })
    .eq("id", userId);

  if (profileError) {
    // Rollback Auth ke email lama.
    const { error: rollbackError } = oldEmail
      ? await admin.auth.admin.updateUserById(userId, {
          email: oldEmail,
          email_confirm: true,
        })
      : { error: null };
    if (rollbackError) {
      console.error(
        "[updateUserEmailByITAdmin] ROLLBACK GAGAL - auth & profiles beda",
        { userId, oldEmail, newEmail: email, rollbackError },
      );
      throw new Error(
        `Gagal menyimpan email ke profil DAN gagal mengembalikan email login. ` +
          `Email login sekarang "${email}", di profil masih "${target.email ?? "-"}". ` +
          `Hubungi developer.`,
      );
    }
    if (profileError.code === "23505") {
      throw new Error("Email ini sudah dipakai user lain.");
    }
    throw new Error("Gagal menyimpan email ke profil: " + profileError.message);
  }

  return { email };
}
