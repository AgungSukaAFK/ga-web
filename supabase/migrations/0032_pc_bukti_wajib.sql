-- 0032_pc_bukti_wajib.sql
--
-- Bukti Petty Cash wajib dilampirkan:
--   - pembayaran tarikan oleh Finance: wajib utk SEMUA metode, termasuk Cash
--     (sebelumnya opsional, lihat 0015_petty_cash_revisi.sql),
--   - Deklarasi: bukti struk/nota wajib saat dibuat, dan tidak bisa
--     dikosongkan lagi sesudahnya.
-- Data lama tanpa bukti tidak diubah dan tetap bisa diproses.
--
-- Jalankan SEKALI lewat SQL Editor Supabase, setelah 0031. Idempotent.

begin;

-- REPLACES versi di 0015_petty_cash_revisi.sql - yang berubah hanya
-- pengecekan bukti.
create or replace function public.mark_petty_cash_sub_voucher_paid(
  p_id bigint,
  p_payment_proof jsonb,
  p_payment_method text default null,
  p_bank_name text default null,
  p_bank_account_number text default null,
  p_bank_account_holder_name text default null
)
returns public.petty_cash_sub_voucher
language plpgsql
security definer
set search_path = public
as $$
declare
  v_department text;
  v_role text;
  v_sv public.petty_cash_sub_voucher%rowtype;
  v_voucher public.petty_cash_voucher%rowtype;
  v_method text;
  v_bank_name text;
  v_bank_number text;
  v_bank_holder text;
  v_row public.petty_cash_sub_voucher%rowtype;
begin
  select department, role into v_department, v_role
  from public.profiles where id = auth.uid();

  if not (
    v_role = 'admin'
    or (v_department = 'Finance' and v_role = 'approver')
  ) then
    raise exception 'Anda tidak berwenang menyelesaikan pembayaran Petty Cash.';
  end if;

  select * into v_sv from public.petty_cash_sub_voucher where id = p_id for update;
  if not found or v_sv.status <> 'Menunggu Pembayaran' then
    raise exception 'Sub-Voucher tidak ditemukan atau sudah tidak menunggu pembayaran.';
  end if;

  select * into v_voucher from public.petty_cash_voucher where id = v_sv.voucher_id;

  if exists (
    select 1 from public.petty_cash_pembatalan pb
    where pb.pengajuan_id = v_voucher.pengajuan_id
      and pb.status = 'Menunggu Persetujuan'
  ) then
    raise exception 'Pengajuan tarikan ini sedang diajukan pembatalan - proses dulu permintaan pembatalannya.';
  end if;

  v_method := coalesce(p_payment_method, v_voucher.payment_method, 'Transfer');
  if v_method not in ('Transfer', 'Cash', 'Overbook') then
    raise exception 'Metode pencairan tidak valid.';
  end if;

  if p_payment_proof is null or jsonb_typeof(p_payment_proof) <> 'array' or jsonb_array_length(p_payment_proof) = 0 then
    raise exception 'Bukti % wajib dilampirkan.', lower(v_method);
  end if;

  if v_method = 'Transfer' then
    if p_payment_method is null then
      v_bank_name := v_voucher.bank_name;
      v_bank_number := v_voucher.bank_account_number;
      v_bank_holder := v_voucher.bank_account_holder_name;
    else
      v_bank_name := nullif(trim(p_bank_name), '');
      v_bank_number := nullif(trim(p_bank_account_number), '');
      v_bank_holder := nullif(trim(p_bank_account_holder_name), '');
    end if;
  end if;

  -- Pemanggil lama (tanpa metode) atas Voucher lama tanpa rekening: tetap
  -- diterima, metodenya dicatat tanpa rekening daripada gagal constraint.
  if v_method = 'Transfer' and p_payment_method is not null
    and (v_bank_name is null or v_bank_number is null or v_bank_holder is null)
  then
    raise exception 'Rekening tujuan transfer wajib diisi (bank, nomor, atas nama).';
  end if;
  if v_method = 'Transfer' and (v_bank_name is null or v_bank_number is null or v_bank_holder is null) then
    v_method := null;
  end if;

  update public.petty_cash_sub_voucher
  set status = 'Selesai',
      payment_proof = p_payment_proof,
      payment_method = v_method,
      bank_name = v_bank_name,
      bank_account_number = v_bank_number,
      bank_account_holder_name = v_bank_holder,
      paid_at = now(),
      paid_by = auth.uid(),
      updated_at = now()
  where id = p_id
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.mark_petty_cash_sub_voucher_paid(bigint, jsonb, text, text, text, text) to authenticated;

create or replace function public.check_petty_cash_deklarasi_bukti()
returns trigger
language plpgsql
as $$
declare
  v_empty boolean := coalesce(new.attachments, '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb);
begin
  if not v_empty then
    return new;
  end if;
  -- Deklarasi lama yang memang tanpa bukti tetap bisa di-update.
  if tg_op = 'UPDATE'
    and coalesce(old.attachments, '[]'::jsonb) in ('[]'::jsonb, 'null'::jsonb)
  then
    return new;
  end if;
  raise exception 'Bukti struk/nota Deklarasi wajib dilampirkan.';
end;
$$;

drop trigger if exists on_petty_cash_deklarasi_check_bukti on public.petty_cash_deklarasi;
create trigger on_petty_cash_deklarasi_check_bukti
  before insert or update of attachments on public.petty_cash_deklarasi
  for each row execute function public.check_petty_cash_deklarasi_bukti();

commit;
