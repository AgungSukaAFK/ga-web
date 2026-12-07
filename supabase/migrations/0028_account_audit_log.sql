-- ========================================================================
-- Riwayat Perubahan Akun
-- ========================================================================
-- Mencatat setiap perubahan data akun: data profil (nama, NRP, role, lokasi,
-- departemen, company, sapaan, status aktif, foto), email login, password
-- (ganti sendiri vs direset admin), dan pembuatan akun.
--
-- Pencatatan dilakukan TRIGGER di database (profiles & auth.users), bukan di
-- kode aplikasi, supaya perubahan lewat jalur apa pun ikut tercatat - termasuk
-- yang dilakukan langsung dari browser/console dengan supabase-js.
--
-- Siapa pelakunya (actor):
--   1. auth.uid()  -> perubahan lewat sesi user (client supabase-js/RPC).
--   2. account_audit_context -> perubahan dari server action yang memakai
--      service role (Tambah User, Ganti Email, Reset Password). Server action
--      mengisi baris konteks (target, actor) sebelum mengubah data, lalu
--      menghapusnya sesudahnya. Baris kedaluwarsa otomatis 2 menit.
--   3. Password/email berubah tanpa 1 & 2 (GoTrue tidak membawa JWT ke
--      trigger) -> dianggap dilakukan pemilik akun sendiri (/profile).
--   Selain itu actor NULL = sistem/maintenance.
--
-- Hak akses: tabel hanya bisa DIBACA (pemilik akun & admin yang boleh
-- mengelola user tsb). Tidak ada yang bisa insert/update/delete dari client;
-- penulisan hanya lewat trigger (security definer) & service role.
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama). Idempotent.

-- ------------------------------------------------------------------------
-- 1. Tabel
-- ------------------------------------------------------------------------
create table if not exists public.account_audit_logs (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  actor_id    uuid references auth.users(id) on delete set null,
  -- Snapshot nama pelaku saat kejadian (tetap terbaca walau akun pelaku
  -- dihapus / namanya berubah).
  actor_name  text,
  action      text not null check (action in (
                'created', 'profile_updated', 'email_changed',
                'password_changed', 'password_reset')),
  -- { "<kolom>": { "old": ..., "new": ... } }
  changes     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists account_audit_logs_user_created_idx
  on public.account_audit_logs (user_id, created_at desc);

create table if not exists public.account_audit_context (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  actor_id   uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '2 minutes')
);

alter table public.account_audit_logs enable row level security;
alter table public.account_audit_context enable row level security;

-- Supabase memberi GRANT ALL default ke anon/authenticated untuk tabel baru
-- di schema public - cabut, sisakan SELECT log untuk authenticated (RLS).
revoke all on public.account_audit_logs from anon, authenticated;
revoke all on public.account_audit_context from anon, authenticated;
grant select on public.account_audit_logs to authenticated;
grant all on public.account_audit_logs to service_role;
grant all on public.account_audit_context to service_role;

-- ------------------------------------------------------------------------
-- 2. Helper
-- ------------------------------------------------------------------------

-- Pelaku perubahan untuk target tertentu (lihat urutan di header).
create or replace function public.account_audit_actor(p_user uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
begin
  if v_actor is not null then
    return v_actor;
  end if;
  select actor_id into v_actor
    from public.account_audit_context
   where user_id = p_user
     and expires_at > now();
  return v_actor;
end;
$$;

create or replace function public.account_audit_actor_name(p_actor uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(p.nama), ''), p.email, u.email)
    from auth.users u
    left join public.profiles p on p.id = u.id
   where u.id = p_actor;
$$;

-- Boleh lihat riwayat akun p_user? Pemilik akun, atau admin yang company-nya
-- sama / LOURDES / kosong (sama dengan filter halaman Manajemen User).
create or replace function public.can_view_account_audit(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null and (
    auth.uid() = p_user
    or exists (
      select 1
        from public.profiles me
       where me.id = auth.uid()
         and me.role = 'admin'
         and coalesce(me.is_active, true)
         and (
           me.company is null
           or me.company = 'LOURDES'
           or me.company = (select t.company from public.profiles t where t.id = p_user)
         )
    )
  );
$$;

revoke all on function public.account_audit_actor(uuid) from public, anon, authenticated;
revoke all on function public.account_audit_actor_name(uuid) from public, anon, authenticated;
revoke all on function public.can_view_account_audit(uuid) from public, anon;
grant execute on function public.can_view_account_audit(uuid) to authenticated;

drop policy if exists account_audit_logs_select on public.account_audit_logs;
create policy account_audit_logs_select on public.account_audit_logs
  for select to authenticated
  using (public.can_view_account_audit(user_id));

-- ------------------------------------------------------------------------
-- 3. Trigger profiles (perubahan data profil)
-- ------------------------------------------------------------------------
create or replace function public.trg_profiles_account_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changes jsonb := '{}'::jsonb;
  v_actor uuid;
  v_auth_email text;
  v_col text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := to_jsonb(new);
begin
  -- Hanya kolom yang memang data akun (whitelist, supaya kolom teknis yang
  -- ditambah belakangan tidak membanjiri log).
  foreach v_col in array array[
    'nama', 'nrp', 'role', 'lokasi', 'department', 'company', 'sapaan',
    'is_active'
  ] loop
    if (v_old -> v_col) is distinct from (v_new -> v_col) then
      v_changes := v_changes || jsonb_build_object(
        v_col, jsonb_build_object('old', v_old -> v_col, 'new', v_new -> v_col));
    end if;
  end loop;

  -- Foto: URL tidak disimpan, cukup ada/tidak.
  if old.avatar_url is distinct from new.avatar_url then
    v_changes := v_changes || jsonb_build_object('avatar_url', jsonb_build_object(
      'old', case when old.avatar_url is null then null else 'ada' end,
      'new', case when new.avatar_url is null then null else 'ada' end));
  end if;

  -- profiles.email: dipakai login via NRP. Sinkronisasi ke email login yang
  -- baru (sudah tercatat oleh trigger auth.users) tidak dicatat dobel; yang
  -- dicatat hanya kalau isinya BEDA dari email login (data tidak sinkron).
  if old.email is distinct from new.email then
    select email into v_auth_email from auth.users where id = new.id;
    if new.email is distinct from v_auth_email then
      v_changes := v_changes || jsonb_build_object('profile_email',
        jsonb_build_object('old', old.email, 'new', new.email));
    end if;
  end if;

  if v_changes = '{}'::jsonb then
    return new;
  end if;

  v_actor := public.account_audit_actor(new.id);
  insert into public.account_audit_logs (user_id, actor_id, actor_name, action, changes)
  values (new.id, v_actor, public.account_audit_actor_name(v_actor),
          'profile_updated', v_changes);
  return new;
exception when others then
  -- Pencatatan riwayat tidak boleh menggagalkan perubahan datanya.
  raise warning 'profiles_account_audit gagal: %', sqlerrm;
  return new;
end;
$$;

drop trigger if exists profiles_account_audit on public.profiles;
create trigger profiles_account_audit
  after update on public.profiles
  for each row execute function public.trg_profiles_account_audit();

-- ------------------------------------------------------------------------
-- 4. Trigger auth.users (pembuatan akun, email login, password)
-- ------------------------------------------------------------------------
create or replace function public.trg_auth_users_account_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid;
begin
  if tg_op = 'INSERT' then
    -- Actor diisi belakangan oleh server action Tambah User; NULL = daftar
    -- sendiri (sign-up) / sistem.
    v_actor := public.account_audit_actor(new.id);
    insert into public.account_audit_logs (user_id, actor_id, actor_name, action, changes)
    values (new.id, v_actor, public.account_audit_actor_name(v_actor), 'created',
            jsonb_build_object('email', jsonb_build_object('old', null, 'new', new.email)));
    return new;
  end if;

  -- UPDATE
  if new.email is distinct from old.email then
    v_actor := coalesce(public.account_audit_actor(new.id), new.id);
    insert into public.account_audit_logs (user_id, actor_id, actor_name, action, changes)
    values (new.id, v_actor, public.account_audit_actor_name(v_actor), 'email_changed',
            jsonb_build_object('email', jsonb_build_object('old', old.email, 'new', new.email)));
  end if;

  if new.encrypted_password is distinct from old.encrypted_password then
    v_actor := coalesce(public.account_audit_actor(new.id), new.id);
    insert into public.account_audit_logs (user_id, actor_id, actor_name, action, changes)
    values (new.id, v_actor, public.account_audit_actor_name(v_actor),
            case when v_actor = new.id then 'password_changed' else 'password_reset' end,
            '{}'::jsonb);
  end if;

  return new;
exception when others then
  -- JANGAN sampai error pencatatan menggagalkan sign-up/login/ganti password.
  raise warning 'auth_users_account_audit gagal: %', sqlerrm;
  return new;
end;
$$;

revoke all on function public.trg_profiles_account_audit() from public, anon, authenticated;
revoke all on function public.trg_auth_users_account_audit() from public, anon, authenticated;

drop trigger if exists on_auth_user_account_audit_insert on auth.users;
create trigger on_auth_user_account_audit_insert
  after insert on auth.users
  for each row execute function public.trg_auth_users_account_audit();

drop trigger if exists on_auth_user_account_audit_update on auth.users;
create trigger on_auth_user_account_audit_update
  after update of email, encrypted_password on auth.users
  for each row execute function public.trg_auth_users_account_audit();
