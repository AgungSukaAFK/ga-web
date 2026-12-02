-- 0027_money_decimal_rounding.sql
--
-- Fitur: nominal uang mendukung desimal s.d. 3 digit (planning-harga-desimal.md).
--
-- Latar belakang: client sekarang menghitung subtotal baris sebagai
-- round(qty × harga, 3) (lib/money.ts `lineTotal`, aritmatika desimal eksak,
-- half-up menjauhi nol - sama dgn round(numeric, 3) Postgres), dan total
-- Voucher = jumlah subtotal yang sudah dibulatkan itu.
--
-- Dua RPC Petty Cash di bawah menghitung ULANG qty × unit_price di server TANPA
-- pembulatan. Dengan qty pecahan + harga berdesimal, hasil server bisa punya
-- >3 digit desimal & lebih besar dari total Voucher (mis. 0,7 × 18.000,359 =
-- 12.600,2513 vs total Voucher 12.600,251) -> Tarik Dana penuh DITOLAK
-- "Nominal tarikan melebihi sisa Voucher".
--
-- Perbaikan: subtotal per baris di server = round(qty × unit_price, 3), sama
-- persis dengan client. Selain baris yang ditandai "0027:", isi fungsi
-- IDENTIK dengan versi terakhirnya:
--   - create_petty_cash_sub_voucher   -> versi 0015_petty_cash_revisi.sql
--   - admin_force_update_sub_voucher  -> versi 0004_petty_cash.sql
--
-- Data lama tidak disentuh. Untuk qty bulat / harga tanpa desimal (semua data
-- sebelum fitur ini), round(..., 3) tidak mengubah hasil apa pun.

-- Tarik Dana - REPLACES versi di 0015_petty_cash_revisi.sql.
create or replace function public.create_petty_cash_sub_voucher(
  p_id bigint,
  p_kode_sub_voucher text,
  p_voucher_id bigint,
  p_draws jsonb, -- [{"item_index": 0, "qty": 3}, ...]
  p_notes text
)
returns public.petty_cash_sub_voucher
language plpgsql
security definer
set search_path = public
as $$
declare
  v_voucher public.petty_cash_voucher%rowtype;
  v_items jsonb;
  v_item jsonb;
  v_draw jsonb;
  v_idx int;
  v_qty numeric;
  v_orig_qty numeric;
  v_unit_price numeric;
  v_line_total numeric; -- 0027: subtotal baris yang sudah dibulatkan
  v_already_drawn numeric;
  v_drawn_map jsonb;
  v_new_items jsonb := '[]'::jsonb;
  v_amount numeric := 0;
  v_already_total numeric;
  v_new_budget numeric;
  v_row public.petty_cash_sub_voucher%rowtype;
begin
  if p_draws is null or jsonb_typeof(p_draws) <> 'array' or jsonb_array_length(p_draws) = 0 then
    raise exception 'Pilih minimal 1 barang untuk ditarik.';
  end if;

  select * into v_voucher from public.petty_cash_voucher where id = p_voucher_id for update;
  if not found then
    raise exception 'Voucher tidak ditemukan.';
  end if;
  if v_voucher.user_id <> auth.uid() then
    raise exception 'Anda bukan pemilik Voucher ini.';
  end if;
  if v_voucher.status <> 'Approved' then
    raise exception 'Voucher belum/sudah tidak berstatus Approved, tidak bisa ditarik.';
  end if;
  if v_voucher.budget_id is null then
    raise exception 'Voucher ini belum punya Budget yang ditetapkan - hubungi GA/Admin.';
  end if;
  if exists (
    select 1 from public.petty_cash_pembatalan
    where pengajuan_id = v_voucher.pengajuan_id
      and status = 'Menunggu Persetujuan'
  ) then
    raise exception 'Pengajuan ini sedang diajukan pembatalan - Tarik Dana ditahan sampai Finance memprosesnya.';
  end if;

  v_items := v_voucher.items;

  select coalesce(jsonb_object_agg(item_index, total_qty), '{}'::jsonb)
  into v_drawn_map
  from (
    select (elem->>'item_index')::int as item_index, sum((elem->>'qty')::numeric) as total_qty
    from public.petty_cash_sub_voucher sv, jsonb_array_elements(sv.items) elem
    where sv.voucher_id = p_voucher_id
      and sv.status <> 'Dibatalkan'
    group by (elem->>'item_index')::int
  ) t;

  for v_draw in select * from jsonb_array_elements(p_draws)
  loop
    v_idx := (v_draw->>'item_index')::int;
    v_qty := (v_draw->>'qty')::numeric;

    if v_idx is null or v_idx < 0 or v_idx >= jsonb_array_length(v_items) then
      raise exception 'Index barang tidak valid.';
    end if;
    if v_qty is null or v_qty <= 0 then
      raise exception 'Qty tarikan harus lebih dari 0.';
    end if;

    v_item := v_items -> v_idx;
    v_orig_qty := (v_item->>'qty')::numeric;
    v_unit_price := (v_item->>'unit_price')::numeric;
    v_already_drawn := coalesce((v_drawn_map->>(v_idx::text))::numeric, 0);

    if v_qty > (v_orig_qty - v_already_drawn) then
      raise exception 'Qty tarikan utk "%" melebihi sisa (sisa %).',
        v_item->>'part_name', (v_orig_qty - v_already_drawn);
    end if;

    v_line_total := round(v_qty * v_unit_price, 3); -- 0027

    v_new_items := v_new_items || jsonb_build_array(jsonb_build_object(
      'item_index', v_idx,
      'barang_id', v_item->'barang_id',
      'part_name', v_item->'part_name',
      'category', v_item->'category',
      'uom', v_item->'uom',
      'qty', v_qty,
      'unit_price', v_unit_price,
      'subtotal', v_line_total, -- 0027 (sebelumnya: v_qty * v_unit_price)
      'note', v_item->'note',
      'coa', v_item->'coa'
    ));
    v_amount := v_amount + v_line_total; -- 0027 (sebelumnya: v_qty * v_unit_price)

    v_drawn_map := jsonb_set(v_drawn_map, array[v_idx::text], to_jsonb(v_already_drawn + v_qty));
  end loop;

  select coalesce(sum(amount), 0) into v_already_total
  from public.petty_cash_sub_voucher
  where voucher_id = p_voucher_id
    and status <> 'Dibatalkan';

  if v_amount > (v_voucher.total_amount - v_already_total) then
    raise exception 'Nominal tarikan melebihi sisa Voucher.';
  end if;

  update public.petty_cash_budget
  set current_budget = current_budget - v_amount
  where id = v_voucher.budget_id
    and current_budget >= v_amount
  returning current_budget into v_new_budget;

  if v_new_budget is null then
    raise exception 'Sisa budget departemen tidak mencukupi untuk tarikan ini.';
  end if;

  insert into public.petty_cash_sub_voucher (
    id, kode_sub_voucher, voucher_id, user_id, amount, items, notes, status
  )
  values (
    p_id, p_kode_sub_voucher, p_voucher_id, auth.uid(), v_amount, v_new_items, p_notes,
    'Menunggu Pembayaran'
  )
  returning * into v_row;

  insert into public.petty_cash_budget_history (
    budget_id, ref_type, ref_id, user_id, change_amount, previous_budget, new_budget, description
  ) values (
    v_voucher.budget_id, 'deduction', v_row.id, auth.uid(), -v_amount,
    v_new_budget + v_amount, v_new_budget,
    'Tarikan Sub-Voucher ' || p_kode_sub_voucher
  );

  return v_row;
end;
$$;

grant execute on function public.create_petty_cash_sub_voucher(bigint, text, bigint, jsonb, text) to authenticated;

-- Edit paksa admin Sub-Voucher - REPLACES versi di 0004_petty_cash.sql.
create or replace function public.admin_force_update_sub_voucher(
  p_id bigint,
  p_items jsonb,
  p_notes text,
  p_status text,
  p_payment_proof jsonb,
  p_reason text
)
returns public.petty_cash_sub_voucher
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_old public.petty_cash_sub_voucher%rowtype;
  v_row public.petty_cash_sub_voucher%rowtype;
  v_voucher public.petty_cash_voucher%rowtype;
  v_new_amount numeric;
  v_delta numeric;
  v_new_budget numeric;
  v_old_indexes int[];
  v_new_indexes int[];
begin
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is distinct from 'admin' then
    raise exception 'Hanya admin yang boleh melakukan edit paksa Sub-Voucher.';
  end if;
  if p_reason is null or trim(p_reason) = '' then
    raise exception 'Alasan edit paksa wajib diisi.';
  end if;
  if p_status not in ('Menunggu Pembayaran', 'Selesai') then
    raise exception 'Status tidak valid: %', p_status;
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Minimal harus ada 1 barang.';
  end if;

  select * into v_old from public.petty_cash_sub_voucher where id = p_id for update;
  if not found then
    raise exception 'Sub-Voucher tidak ditemukan.';
  end if;

  select array_agg((elem->>'item_index')::int order by (elem->>'item_index')::int)
  into v_old_indexes from jsonb_array_elements(v_old.items) elem;
  select array_agg((elem->>'item_index')::int order by (elem->>'item_index')::int)
  into v_new_indexes from jsonb_array_elements(p_items) elem;

  if v_new_indexes is distinct from v_old_indexes then
    raise exception 'Baris barang tidak boleh ditambah/dihapus - admin cuma bisa menyesuaikan qty/harga baris yang sudah ada.';
  end if;

  -- 0027: dibulatkan per baris (sebelumnya tanpa round).
  select coalesce(sum(round(((elem->>'qty')::numeric) * ((elem->>'unit_price')::numeric), 3)), 0)
  into v_new_amount
  from jsonb_array_elements(p_items) elem;

  v_delta := v_new_amount - v_old.amount;

  select * into v_voucher from public.petty_cash_voucher where id = v_old.voucher_id for update;

  if v_delta <> 0 and v_voucher.budget_id is not null then
    update public.petty_cash_budget
    set current_budget = current_budget - v_delta
    where id = v_voucher.budget_id
      and (v_delta <= 0 or current_budget >= v_delta)
    returning current_budget into v_new_budget;

    if v_new_budget is null then
      raise exception 'Sisa budget departemen tidak mencukupi untuk kenaikan nominal ini.';
    end if;

    insert into public.petty_cash_budget_history (
      budget_id, ref_type, ref_id, user_id, change_amount, previous_budget, new_budget, description
    ) values (
      v_voucher.budget_id, 'adjustment', v_old.id, auth.uid(), -v_delta,
      v_new_budget + v_delta, v_new_budget,
      'Edit paksa admin Sub-Voucher ' || v_old.kode_sub_voucher || ' - alasan: ' || p_reason
    );
  end if;

  update public.petty_cash_sub_voucher
  set items = p_items,
      amount = v_new_amount,
      notes = p_notes,
      status = p_status,
      payment_proof = coalesce(p_payment_proof, payment_proof),
      updated_at = now()
  where id = p_id
  returning * into v_row;

  perform public._pc_admin_recheck_voucher_completion(v_old.voucher_id);

  insert into public.petty_cash_admin_audit_log (
    admin_id, action, doc_type, doc_id, kode, reason, detail
  ) values (
    auth.uid(), 'force_edit', 'sub_voucher', p_id, v_row.kode_sub_voucher, p_reason,
    jsonb_build_object(
      'amount_lama', v_old.amount, 'amount_baru', v_new_amount, 'status_baru', p_status
    )
  );

  return v_row;
end;
$$;

grant execute on function public.admin_force_update_sub_voucher(
  bigint, jsonb, text, text, jsonb, text
) to authenticated;
