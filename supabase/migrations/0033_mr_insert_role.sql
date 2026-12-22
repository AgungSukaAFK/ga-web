-- 0033_mr_insert_role.sql
--
-- Hanya Requester & Admin yang boleh membuat Material Request. Approver
-- sengaja tidak boleh, supaya tidak ada MR yang di-approve oleh pembuatnya
-- sendiri (daftar approval MR diisi dari template departemen saat validasi
-- GA, dan pembuat MR tidak dikeluarkan dari daftar itu).
--
-- Policy RESTRICTIVE ini digabung (AND) dengan policy lama
-- "For all authenticated" (0001_baseline.sql), jadi hanya INSERT yang
-- dibatasi - SELECT/UPDATE/DELETE tetap seperti sebelumnya. Script yang
-- memakai service role / SQL Editor (seed, migrasi data) tidak terkena RLS.
--
-- Daftar role harus sama dengan MR_CREATOR_ROLES di lib/constants/mr.ts.
--
-- Jalankan SEKALI lewat SQL Editor Supabase, setelah 0032. Idempotent.

begin;

drop policy if exists "Only requester or admin can create MR" on public.material_requests;
create policy "Only requester or admin can create MR" on public.material_requests
  as restrictive
  for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = auth.uid() and p.role in ('requester', 'admin')
    )
  );

commit;
