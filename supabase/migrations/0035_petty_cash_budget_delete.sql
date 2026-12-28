-- 0035_petty_cash_budget_delete.sql
--
-- Hapus PERMANEN (hard delete) Budget Petty Cash - admin only, lewat RPC
-- `admin_delete_petty_cash_budget` (SECURITY DEFINER). Sengaja TIDAK ada
-- policy DELETE di petty_cash_budget: satu-satunya jalan hapus adalah RPC
-- ini, supaya pengecekan & snapshot di bawah tidak bisa dilewati client.
--
-- Aturan:
--  1. DIBLOKIR selama budget masih dipakai dokumen yang BELUM tuntas -
--     dokumen tsb masih butuh budget-nya (Tarik Dana / create_petty_cash_
--     sub_voucher gagal tanpa budget, konfirmasi Pengembalian juga):
--       - Pengajuan berstatus 'In Approval' / 'Approved' (Approved = masih
--         bisa dibuatkan Voucher yang menyalin budget_id-nya),
--       - Voucher berstatus 'In Approval' / 'Approved',
--       - Pengembalian 'Menunggu Konfirmasi' di bawah Voucher budget ini.
--     Dokumen 'Selesai' / 'Rejected' / 'Dibatalkan' TIDAK menghalangi.
--  2. Histori dokumen TETAP ada: sebelum dihapus, nama budget di-snapshot
--     ke kolom baru `budget_name_snapshot` di petty_cash_pengajuan &
--     petty_cash_voucher, lalu FK `budget_id ... on delete set null`
--     (0004) mengosongkan budget_id-nya. UI menampilkan snapshot ini
--     ("<nama> (dihapus)") kalau relasi petty_cash_budget sudah null -
--     lihat getPcBudgetName (lib/pcBudget.ts).
--  3. Riwayat mutasi budget (petty_cash_budget_history) IKUT terhapus
--     (FK on delete cascade, 0004) - memang hard delete. Jejaknya tetap
--     tercatat di petty_cash_admin_audit_log (doc_type 'budget', detail
--     berisi snapshot budget + jumlah baris riwayat yang ikut terhapus).
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama), SETELAH
-- 0034_po_returns.sql. Script IDEMPOTENT.

alter table public.petty_cash_pengajuan
  add column if not exists budget_name_snapshot text;

alter table public.petty_cash_voucher
  add column if not exists budget_name_snapshot text;

comment on column public.petty_cash_pengajuan.budget_name_snapshot is
  'Nama budget saat budget-nya dihapus admin (0035) - dipakai tampilan kalau budget_id sudah null.';
comment on column public.petty_cash_voucher.budget_name_snapshot is
  'Nama budget saat budget-nya dihapus admin (0035) - dipakai tampilan kalau budget_id sudah null.';

create or replace function public.admin_delete_petty_cash_budget(
  p_id bigint,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_budget public.petty_cash_budget%rowtype;
  v_blockers text[];
  v_pengajuan_count int;
  v_voucher_count int;
  v_history_count int;
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'admin' then
    raise exception 'Hanya admin yang boleh menghapus Budget Petty Cash.';
  end if;
  if p_reason is null or trim(p_reason) = '' then
    raise exception 'Alasan penghapusan wajib diisi.';
  end if;

  select * into v_budget from public.petty_cash_budget where id = p_id for update;
  if not found then
    raise exception 'Budget tidak ditemukan.';
  end if;

  -- 1) Dokumen yang belum tuntas memblokir penghapusan (maks 10 kode
  --    ditampilkan di pesan error supaya admin tahu apa yang harus
  --    diselesaikan/dipindah budget-nya dulu).
  select array_agg(kode order by kode) into v_blockers
  from (
    select pj.kode_pengajuan || ' (Pengajuan ' || pj.status || ')' as kode
    from public.petty_cash_pengajuan pj
    where pj.budget_id = p_id and pj.status in ('In Approval', 'Approved')
    union all
    select v.kode_voucher || ' (Voucher ' || v.status || ')'
    from public.petty_cash_voucher v
    where v.budget_id = p_id and v.status in ('In Approval', 'Approved')
    union all
    select pg.kode_pengembalian || ' (Pengembalian menunggu konfirmasi)'
    from public.petty_cash_pengembalian pg
    join public.petty_cash_voucher v on v.id = pg.voucher_id
    where v.budget_id = p_id and pg.status = 'Menunggu Konfirmasi'
  ) b;

  if v_blockers is not null then
    raise exception 'Budget "%" masih dipakai % dokumen yang belum selesai: %. Selesaikan/batalkan dokumen tsb atau ganti budget-nya dulu, atau nonaktifkan budget ini saja.',
      v_budget.name,
      array_length(v_blockers, 1),
      array_to_string(v_blockers[1:10], ', ')
        || case when array_length(v_blockers, 1) > 10 then ', dst.' else '' end;
  end if;

  -- 2) Snapshot nama budget ke dokumen yang memakainya (histori tetap
  --    terbaca setelah budget_id di-null-kan FK on delete set null).
  update public.petty_cash_pengajuan
  set budget_name_snapshot = v_budget.name
  where budget_id = p_id;
  get diagnostics v_pengajuan_count = row_count;

  update public.petty_cash_voucher
  set budget_name_snapshot = v_budget.name
  where budget_id = p_id;
  get diagnostics v_voucher_count = row_count;

  select count(*) into v_history_count
  from public.petty_cash_budget_history where budget_id = p_id;

  -- 3) Hapus - riwayat budget ikut terhapus (cascade), budget_id dokumen
  --    jadi null (set null).
  delete from public.petty_cash_budget where id = p_id;

  insert into public.petty_cash_admin_audit_log (
    admin_id, action, doc_type, doc_id, kode, reason, detail
  ) values (
    auth.uid(), 'delete', 'budget', p_id, v_budget.name, trim(p_reason),
    jsonb_build_object(
      'budget', to_jsonb(v_budget),
      'pengajuan_terdampak', v_pengajuan_count,
      'voucher_terdampak', v_voucher_count,
      'riwayat_terhapus', v_history_count
    )
  );

  return jsonb_build_object(
    'pengajuan_terdampak', v_pengajuan_count,
    'voucher_terdampak', v_voucher_count,
    'riwayat_terhapus', v_history_count
  );
end;
$$;

revoke execute on function public.admin_delete_petty_cash_budget(bigint, text) from public;
grant execute on function public.admin_delete_petty_cash_budget(bigint, text) to authenticated;
