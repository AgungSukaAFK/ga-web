-- 0029_admin_change_po_creator.sql
--
-- Aksi Admin "Ganti Pembuat PO" (PO Management > Aksi Admin) - lihat
-- previewChangePoCreator / runAdminDocumentAction di
-- services/adminDocumentActionService.ts.
--
-- purchase_orders.user_id = pembuat PO. Dipakai untuk: penerima notifikasi
-- alur PO (ditolak GA, approval, bayar, aksi admin), filter & kolom "Pembuat
-- PO" di daftar PO, dan hak lihat di global search. company_code PO diambil
-- dari company pembuatnya saat PO dibuat, jadi pembuat baru WAJIB satu
-- company dengan PO (company_code tidak ikut berubah).
--
--  1. RPC admin_change_po_creator - khusus admin. Mengecek ulang di server:
--     pembuat lama belum berubah sejak dialog dibuka (DOC_CHANGED), pembuat
--     baru aktif, satu company dengan PO, dan berhak membuat PO (approver
--     departemen Purchasing atau admin - sama dengan syarat tombol Buat PO).
--     Ganti + catat activity_logs (riwayat PO, dan riwayat MR terkait kalau
--     PO-nya dari MR) dalam SATU transaksi.
--  2. Trigger guard_po_creator_change - user_id PO hanya boleh berubah lewat
--     RPC di atas (atau service role / SQL Editor). Menutup jalur update
--     langsung dari client (RLS purchase_orders terbuka untuk authenticated)
--     dan form edit lama yang mengirim ulang user_id lama.
--
-- Jalankan SEKALI lewat SQL Editor Supabase. Idempotent.

-- 1) RPC ---------------------------------------------------------------------

create or replace function public.admin_change_po_creator(
  p_po_id bigint,
  p_expected_user_id uuid,
  p_new_user_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor uuid := auth.uid();
  v_actor_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_po public.purchase_orders%rowtype;
  v_old public.profiles%rowtype;
  v_new public.profiles%rowtype;
  v_old_name text;
begin
  if v_actor is null then
    raise exception 'Not authenticated';
  end if;
  select coalesce(nullif(btrim(p.nama), ''), p.email, 'Admin') into v_actor_name
  from public.profiles p
  where p.id = v_actor and p.role = 'admin';
  if not found then
    raise exception 'Hanya admin yang boleh menjalankan aksi ini.';
  end if;
  if v_reason is null then
    raise exception 'Alasan wajib diisi.';
  end if;
  if p_new_user_id is null then
    raise exception 'Pilih akun pembuat PO yang baru.';
  end if;

  select * into v_po
  from public.purchase_orders
  where id = p_po_id
  for update;
  if not found then
    raise exception 'PO % tidak ditemukan.', p_po_id;
  end if;
  if v_po.user_id is distinct from p_expected_user_id then
    raise exception 'DOC_CHANGED: Pembuat PO % sudah berubah sejak dialog dibuka.',
      v_po.kode_po;
  end if;
  if v_po.user_id = p_new_user_id then
    raise exception 'Akun yang dipilih sudah menjadi pembuat PO %.', v_po.kode_po;
  end if;

  select * into v_new from public.profiles where id = p_new_user_id;
  if not found then
    raise exception 'Akun pembuat baru tidak ditemukan.';
  end if;
  if not v_new.is_active then
    raise exception 'Akun % sudah dinonaktifkan.', coalesce(v_new.nama, v_new.email);
  end if;
  if v_new.company is distinct from v_po.company_code then
    raise exception 'Akun % (company %) tidak satu company dengan PO % (%).',
      coalesce(v_new.nama, v_new.email), coalesce(v_new.company, '-'),
      v_po.kode_po, v_po.company_code;
  end if;
  if not (
    v_new.role = 'admin'
    or (v_new.role = 'approver' and v_new.department = 'Purchasing')
  ) then
    raise exception 'Akun % tidak berhak membuat PO (harus approver Purchasing atau admin).',
      coalesce(v_new.nama, v_new.email);
  end if;

  select * into v_old from public.profiles where id = v_po.user_id;
  v_old_name := coalesce(nullif(btrim(v_old.nama), ''), v_old.email, v_po.user_id::text);

  perform set_config('app.allow_po_creator_change', 'on', true);
  update public.purchase_orders
  set user_id = p_new_user_id,
      updated_at = now()
  where id = v_po.id;
  perform set_config('app.allow_po_creator_change', 'off', true);

  insert into public.activity_logs
    (user_id, action_type, resource_type, resource_id, description, metadata)
  values (
    v_actor,
    'ADMIN_CHANGE_PO_CREATOR',
    'purchase_order',
    v_po.id::text,
    format('Admin %s mengganti pembuat PO %s dari %s menjadi %s. Alasan: %s',
      v_actor_name, v_po.kode_po, v_old_name,
      coalesce(nullif(btrim(v_new.nama), ''), v_new.email), v_reason),
    jsonb_build_object(
      'reason', v_reason,
      'old_user_id', v_po.user_id,
      'new_user_id', p_new_user_id,
      'changes', jsonb_build_array(jsonb_build_object(
        'label', 'Pembuat PO',
        'from', v_old_name,
        'to', coalesce(nullif(btrim(v_new.nama), ''), v_new.email)
      ))
    )
  );

  -- Riwayat MR terkait juga mencatatnya (pola sama dengan log edit PO).
  if v_po.mr_id is not null then
    insert into public.activity_logs
      (user_id, action_type, resource_type, resource_id, description, metadata)
    values (
      v_actor,
      'ADMIN_CHANGE_PO_CREATOR',
      'material_request',
      v_po.mr_id::text,
      format('Admin %s mengganti pembuat PO %s yang terkait MR ini dari %s menjadi %s. Alasan: %s',
        v_actor_name, v_po.kode_po, v_old_name,
        coalesce(nullif(btrim(v_new.nama), ''), v_new.email), v_reason),
      jsonb_build_object(
        'reason', v_reason,
        'po_id', v_po.id,
        'kode_po', v_po.kode_po,
        'old_user_id', v_po.user_id,
        'new_user_id', p_new_user_id,
        'changes', jsonb_build_array(jsonb_build_object(
          'label', 'Pembuat PO ' || v_po.kode_po,
          'from', v_old_name,
          'to', coalesce(nullif(btrim(v_new.nama), ''), v_new.email)
        ))
      )
    );
  end if;
end;
$$;

revoke all on function public.admin_change_po_creator(bigint, uuid, uuid, text) from public;
grant execute on function public.admin_change_po_creator(bigint, uuid, uuid, text) to authenticated;

-- 2) Guard -------------------------------------------------------------------
-- auth.uid() null = service role / SQL Editor / script maintenance - dibiarkan.

create or replace function public.guard_po_creator_change()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.user_id is distinct from old.user_id
     and auth.uid() is not null
     and coalesce(current_setting('app.allow_po_creator_change', true), '') <> 'on' then
    raise exception 'Pembuat PO hanya bisa diganti lewat Aksi Admin "Ganti Pembuat PO".';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_po_creator_change on public.purchase_orders;
create trigger guard_po_creator_change
  before update of user_id on public.purchase_orders
  for each row execute function public.guard_po_creator_change();
