-- 0038_petty_cash_budget_satu_company.sql
--
-- Budget yang menanggung Pengajuan/Voucher Petty Cash wajib dari company yang
-- SAMA dengan dokumennya (mencabut "boleh lintas company" di 0036). Antar
-- departemen tetap boleh. Berlaku utk semua orang, termasuk admin.
--
--  1. Memasang budget company lain ke Pengajuan/Voucher ditolak. Budget lama
--     yang sudah terpasang tidak memblokir perubahan lain di dokumen itu.
--  2. Tarik Dana ditolak selama Voucher masih memakai budget company lain
--     (data lama, atau company dokumen diganti lewat Edit Paksa) - admin
--     mengganti budgetnya dulu lewat "Ubah Budget".
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama), SETELAH
-- 0037_petty_cash_budget_tahunan.sql. Script IDEMPOTENT.

-- Semua id budget sebuah dokumen.
create or replace function public._pc_doc_budget_ids(p_budget_id bigint, p_allocations jsonb)
returns bigint[]
language sql
immutable
set search_path = public
as $$
  select array(
    select p_budget_id where p_budget_id is not null
    union
    select (e->>'budget_id')::bigint
    from jsonb_array_elements(
      case when jsonb_typeof(p_allocations) = 'array' then p_allocations else '[]'::jsonb end
    ) e
  );
$$;

create or replace function public.check_petty_cash_budget_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids bigint[] := public._pc_doc_budget_ids(new.budget_id, new.budget_allocations);
  v_name text;
  v_company text;
begin
  if tg_op = 'UPDATE' then
    -- Hanya budget yang BARU dipasang.
    v_ids := array(
      select unnest(v_ids)
      except
      select unnest(public._pc_doc_budget_ids(old.budget_id, old.budget_allocations))
    );
    -- Pengajuan yang sudah punya Voucher cuma mencerminkan budget Voucher-nya
    -- (admin_set_petty_cash_budget); yang memotong budget adalah Voucher.
    if tg_table_name = 'petty_cash_pengajuan' and exists (
      select 1 from public.petty_cash_voucher v
      where v.pengajuan_id = new.id and v.status not in ('Rejected', 'Dibatalkan')
    ) then
      return new;
    end if;
  end if;

  select b.name, b.company_code into v_name, v_company
  from public.petty_cash_budget b
  where b.id = any (v_ids) and b.company_code is distinct from new.company_code
  limit 1;

  if found then
    raise exception 'Budget "%" milik company %, tidak bisa dipakai untuk dokumen company %. Pilih budget dari company yang sama.',
      v_name, coalesce(v_company, '-'), coalesce(new.company_code, '-');
  end if;
  return new;
end;
$$;

-- Nama trigger sengaja setelah "..._sync_budget" (urut abjad): Voucher baru
-- menyalin pembagian budget Pengajuan di trigger itu.
drop trigger if exists on_petty_cash_pengajuan_validate_budget on public.petty_cash_pengajuan;
create trigger on_petty_cash_pengajuan_validate_budget
  before insert or update of budget_id, budget_allocations on public.petty_cash_pengajuan
  for each row execute function public.check_petty_cash_budget_company();

drop trigger if exists on_petty_cash_voucher_validate_budget on public.petty_cash_voucher;
create trigger on_petty_cash_voucher_validate_budget
  before insert or update of budget_id, budget_allocations on public.petty_cash_voucher
  for each row execute function public.check_petty_cash_budget_company();

create or replace function public.check_petty_cash_draw_budget_company()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
  v_budget_company text;
  v_doc_company text;
begin
  select b.name, b.company_code, v.company_code
  into v_name, v_budget_company, v_doc_company
  from public.petty_cash_voucher v
  join public.petty_cash_budget b
    on b.id = any (public._pc_doc_budget_ids(v.budget_id, v.budget_allocations))
  where v.id = new.voucher_id and b.company_code is distinct from v.company_code
  limit 1;

  if found then
    raise exception 'Voucher company % ini masih memakai budget "%" milik company %. Minta Admin mengganti budgetnya dulu.',
      coalesce(v_doc_company, '-'), v_name, coalesce(v_budget_company, '-');
  end if;
  return new;
end;
$$;

drop trigger if exists on_petty_cash_sub_voucher_check_budget_company on public.petty_cash_sub_voucher;
create trigger on_petty_cash_sub_voucher_check_budget_company
  before insert on public.petty_cash_sub_voucher
  for each row execute function public.check_petty_cash_draw_budget_company();

revoke execute on function public._pc_doc_budget_ids(bigint, jsonb) from public, anon, authenticated;
