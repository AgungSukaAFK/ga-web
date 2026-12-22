// src/services/userService.ts

import { createClient } from "@/lib/supabase/client";
import {
  SignInWithPasswordCredentials,
  SignUpWithPasswordCredentials,
} from "@supabase/supabase-js";
import { User } from "@/type";

const supabase = createClient();

/**
 * Cari user aktif untuk fitur tag/mention (@) di kolom diskusi.
 * Bisa dicari lewat nama, email, atau role - dibatasi 10 hasil biar ringan.
 */
export const searchUsersForMention = async (
  query: string,
): Promise<User[]> => {
  // Buang karakter yang bisa merusak syntax filter .or() Supabase.
  const q = query.trim().replace(/[,()"%]/g, "");

  let request = supabase
    .from("profiles")
    .select("id, nama, email, role, department")
    .eq("is_active", true)
    .order("nama", { ascending: true })
    .limit(10);

  if (q) {
    request = request.or(
      `nama.ilike."%${q}%",email.ilike."%${q}%",role.ilike."%${q}%"`,
    );
  }

  const { data, error } = await request;

  if (error) {
    console.error("Error searching users for mention:", error);
    return [];
  }
  return (data as User[]) ?? [];
};

/**
 * Fungsi utama untuk login.
 * Menerima email ATAU NRP sebagai identifier.
 */
export const signInWithEmailOrNrp = async (
  identifier: string,
  password: string
) => {
  // Buang spasi di awal/akhir: beberapa perangkat (keyboard HP, autofill)
  // menambahkan spasi sehingga email dianggap salah. Email juga
  // dinormalisasi ke huruf kecil. Password sengaja TIDAK di-trim karena
  // spasi bisa jadi bagian sah dari password.
  const cleanIdentifier = identifier.trim();
  let emailToUse = cleanIdentifier.toLowerCase();

  // Cek apakah identifier BUKAN format email
  if (!cleanIdentifier.includes("@") && cleanIdentifier !== "") {
    const nrp = cleanIdentifier;
    console.log(
      `Identifier looks like NRP: ${nrp}. Looking up associated email...`
    );

    // Cari email berdasarkan NRP di tabel profiles
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("email") // Hanya butuh email
      .eq("nrp", nrp)
      .maybeSingle(); // Gunakan maybeSingle() untuk handle jika NRP tidak ditemukan

    if (profileError) {
      console.error("Error fetching profile by NRP:", profileError.message);
      throw new Error("Terjadi kesalahan saat mencari data user.");
    }

    if (!profile || !profile.email) {
      console.log(`NRP ${nrp} not found or has no associated email.`);
      throw new Error("NRP atau password salah."); // Pesan error generik
    }

    emailToUse = profile.email;
    console.log(`Email found for NRP ${nrp}: ${emailToUse}`);
  } else {
    console.log(`Identifier looks like Email: ${identifier}`);
  }

  // Lanjutkan login menggunakan email (baik asli atau hasil lookup NRP)
  console.log(`Attempting sign in with email: ${emailToUse}`);
  const { data, error: signInError } = await supabase.auth.signInWithPassword({
    email: emailToUse,
    password,
  });

  if (signInError) {
    console.error("Supabase sign-in error:", signInError.message);
    // Berikan pesan error yang lebih umum untuk keamanan
    if (signInError.message.includes("Invalid login credentials")) {
      throw new Error("Email/NRP atau password salah.");
    }
    throw new Error("Gagal melakukan login."); // Pesan fallback
  }

  // Tolak login jika akun telah dinonaktifkan (soft delete).
  const userId = data.user?.id;
  if (userId) {
    const { data: profileStatus } = await supabase
      .from("profiles")
      .select("is_active")
      .eq("id", userId)
      .single();

    if (profileStatus && profileStatus.is_active === false) {
      // Pastikan sesi yang sudah terbuat langsung dibatalkan.
      await supabase.auth.signOut();
      throw new Error(
        "Akun Anda telah dinonaktifkan. Silakan hubungi administrator.",
      );
    }
  }

  console.log("Sign in successful for:", emailToUse);
  return data;
};

/**
 * Fungsi untuk pendaftaran user baru.
 * Hanya menerima email dan password.
 */
export const signUpUser = async (
  credentials: SignUpWithPasswordCredentials
) => {
  // Opsi bisa dikosongkan jika tidak perlu email konfirmasi bawaan Supabase
  const { data, error } = await supabase.auth.signUp(credentials);

  if (error) {
    console.error("Supabase sign-up error:", error.message);
    // Berikan pesan yang lebih user-friendly jika memungkinkan
    if (error.message.includes("User already registered")) {
      throw new Error(
        "Email ini sudah terdaftar. Silakan login atau gunakan email lain."
      );
    }
    throw new Error("Gagal melakukan pendaftaran.");
  }

  // Kembalikan data user (meskipun belum ada session), berguna untuk menampilkan pesan
  return { user: data.user };
};
