-- 0039_petty_cash_tarik_minggu_tujuan.sql
--
-- Tarik Dana baru bisa mulai MINGGU TUJUAN Voucher, yaitu minggu tempat
-- needed_date jatuh (Senin s.d. Minggu, WIB - rumus minggu di 0037). Tarikan
-- yang terlambat tetap boleh & memotong budget minggu saat ditarik.
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama), SETELAH
-- 0038_petty_cash_budget_satu_company.sql. Script IDEMPOTENT.

create or replace function public.check_petty_cash_draw_week()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start date;
begin
  select public._pc_week_start(v.needed_date) into v_start
  from public.petty_cash_voucher v where v.id = new.voucher_id;

  if v_start > public._pc_today() then
    raise exception 'Dana Voucher ini dialokasikan untuk minggu % s.d. %. Tarik Dana baru bisa mulai tanggal %.',
      to_char(v_start, 'DD/MM/YYYY'), to_char(v_start + 6, 'DD/MM/YYYY'), to_char(v_start, 'DD/MM/YYYY');
  end if;
  return new;
end;
$$;

drop trigger if exists on_petty_cash_sub_voucher_check_week on public.petty_cash_sub_voucher;
create trigger on_petty_cash_sub_voucher_check_week
  before insert on public.petty_cash_sub_voucher
  for each row execute function public.check_petty_cash_draw_week();
