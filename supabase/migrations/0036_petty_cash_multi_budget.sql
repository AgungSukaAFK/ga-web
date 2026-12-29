-- 0036_petty_cash_multi_budget.sql
--
-- Petty Cash: satu Pengajuan/Voucher boleh ditanggung LEBIH DARI SATU budget
-- (mis. budget utama kurang, kekurangannya diambil dari budget lain, boleh
-- lintas company).
--
--  1. Kolom `budget_allocations` di Pengajuan & Voucher:
--     [{"budget_id": 1, "name": "...", "amount": 3000000}, ...], urut dari
--     budget utama. NULL = ditanggung satu budget (`budget_id`), seperti
--     sebelumnya. Diisi approver lewat "Edit & Setujui". Trigger menjaga
--     jumlahnya selalu = total dokumen & `budget_id` = budget pertama.
--  2. Tarik Dana memotong tiap budget sesuai jatahnya, urut dari budget utama.
--     Sumber dana tiap tarikan dibaca dari petty_cash_budget_history
--     (ref_id = id Sub-Voucher), jadi refund selalu kembali ke budget ASALNYA
--     walaupun budget dokumen sudah diganti sesudahnya.
--  3. Pengembalian dana atas tarikan yang memakai >1 budget: yang konfirmasi
--     (Finance approver / admin / GA) memilih dana kembali ke budget mana.
--  4. RPC `admin_set_petty_cash_budget`: admin mengganti/membagi budget kapan
--     saja, status apa pun. Potongan yang sudah terjadi ikut dipindahkan.
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama), SETELAH
-- 0035_petty_cash_budget_delete.sql & SEBELUM kode yang memakainya dideploy.
-- Script IDEMPOTENT.

alter table public.petty_cash_pengajuan
  add column if not exists budget_allocations jsonb;
alter table public.petty_cash_voucher
  add column if not exists budget_allocations jsonb;

comment on column public.petty_cash_pengajuan.budget_allocations is
  'Pembagian budget [{budget_id, name, amount}] kalau ditanggung >1 budget (0036); null = satu budget (budget_id).';
comment on column public.petty_cash_voucher.budget_allocations is
  'Pembagian budget [{budget_id, name, amount}] kalau ditanggung >1 budget (0036); null = satu budget (budget_id).';

-- ============================================================
-- 1. Konsistensi budget_allocations
-- ============================================================

create or replace function public.sync_petty_cash_budget_allocations()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pj record;
  v_changed boolean;
  v_sum numeric;
  v_diff numeric;
  v_last numeric;
  v_n int;
begin
  -- Voucher baru menyalin pembagian dari Pengajuan asalnya.
  if tg_op = 'INSERT' and tg_table_name = 'petty_cash_voucher'
    and new.budget_allocations is null then
    select budget_id, budget_allocations into v_pj
    from public.petty_cash_pengajuan where id = new.pengajuan_id;
    if v_pj.budget_id is not distinct from new.budget_id then
      new.budget_allocations := v_pj.budget_allocations;
    end if;
  end if;

  v_changed := tg_op = 'INSERT'
    or new.budget_allocations is distinct from old.budget_allocations;

  if jsonb_typeof(new.budget_allocations) = 'null' then
    new.budget_allocations := null;
  end if;
  if new.budget_allocations is null then
    return new;
  end if;

  if not v_changed then
    -- budget_id diganti sendirian = dokumen kembali ke satu budget. Kecuali
    -- jadi null: itu FK "on delete set null" (budget dihapus, 0035), histori
    -- pembagiannya dipertahankan.
    if new.budget_id is distinct from old.budget_id then
      if new.budget_id is not null then
        new.budget_allocations := null;
      end if;
      return new;
    end if;
    if new.total_amount is not distinct from old.total_amount then
      return new;
    end if;
  else
    if jsonb_typeof(new.budget_allocations) <> 'array' then
      raise exception 'Format pembagian budget tidak valid.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(new.budget_allocations) e
      where coalesce((e->>'budget_id')::bigint, 0) <= 0
         or coalesce((e->>'amount')::numeric, 0) <= 0
    ) then
      raise exception 'Setiap budget wajib dipilih dan nominalnya lebih dari 0.';
    end if;
    if (select count(distinct e->>'budget_id') from jsonb_array_elements(new.budget_allocations) e)
      <> jsonb_array_length(new.budget_allocations) then
      raise exception 'Budget yang sama tidak boleh dipilih dua kali.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(new.budget_allocations) e
      where not exists (
        select 1 from public.petty_cash_budget b where b.id = (e->>'budget_id')::bigint
      )
    ) then
      raise exception 'Salah satu budget yang dipilih sudah tidak ada.';
    end if;
    -- Nama selalu dari server (sekaligus snapshot kalau budget dihapus).
    select jsonb_agg(jsonb_build_object(
             'budget_id', b.id, 'name', b.name, 'amount', (e->>'amount')::numeric
           ) order by ord)
    into new.budget_allocations
    from jsonb_array_elements(new.budget_allocations) with ordinality t(e, ord)
    join public.petty_cash_budget b on b.id = (e->>'budget_id')::bigint;
    new.budget_id := (new.budget_allocations->0->>'budget_id')::bigint;
  end if;

  select coalesce(sum((e->>'amount')::numeric), 0) into v_sum
  from jsonb_array_elements(new.budget_allocations) e;
  v_diff := new.total_amount - v_sum;

  if v_diff <> 0 and v_changed and not (tg_op = 'INSERT' and tg_table_name = 'petty_cash_voucher') then
    raise exception 'Total pembagian budget (%) harus sama dengan total dokumen (%).',
      trim_scale(v_sum), trim_scale(new.total_amount);
  end if;

  -- Total dokumen berubah tanpa pembagian baru (mis. edit paksa admin):
  -- kenaikan ditanggung budget utama, penurunan mengurangi dari budget
  -- tambahan paling akhir dulu.
  if v_diff > 0 then
    new.budget_allocations := jsonb_set(
      new.budget_allocations, '{0,amount}',
      to_jsonb((new.budget_allocations->0->>'amount')::numeric + v_diff)
    );
  end if;
  while v_diff < 0 and jsonb_array_length(new.budget_allocations) > 0 loop
    v_n := jsonb_array_length(new.budget_allocations) - 1;
    v_last := (new.budget_allocations->v_n->>'amount')::numeric;
    if v_last > -v_diff then
      new.budget_allocations := jsonb_set(
        new.budget_allocations, array[v_n::text, 'amount'], to_jsonb(v_last + v_diff)
      );
      v_diff := 0;
    else
      new.budget_allocations := new.budget_allocations - v_n;
      v_diff := v_diff + v_last;
    end if;
  end loop;

  if jsonb_array_length(new.budget_allocations) <= 1 then
    new.budget_allocations := null;
  end if;
  return new;
end;
$$;

drop trigger if exists on_petty_cash_pengajuan_sync_budget on public.petty_cash_pengajuan;
create trigger on_petty_cash_pengajuan_sync_budget
  before insert or update of budget_id, budget_allocations, total_amount on public.petty_cash_pengajuan
  for each row execute function public.sync_petty_cash_budget_allocations();

drop trigger if exists on_petty_cash_voucher_sync_budget on public.petty_cash_voucher;
create trigger on_petty_cash_voucher_sync_budget
  before insert or update of budget_id, budget_allocations, total_amount on public.petty_cash_voucher
  for each row execute function public.sync_petty_cash_budget_allocations();

-- ============================================================
-- 2. Helper internal
-- ============================================================

create index if not exists idx_petty_cash_budget_history_ref_id
  on public.petty_cash_budget_history (ref_id) where ref_id is not null;

-- Jatah tiap budget sebuah Voucher, urut dari budget utama.
create or replace function public._pc_voucher_allocations(p_voucher_id bigint)
returns table (ord bigint, budget_id bigint, amount numeric)
language sql
stable
security definer
set search_path = public
as $$
  select t.ord, (t.e->>'budget_id')::bigint, (t.e->>'amount')::numeric
  from public.petty_cash_voucher v,
       jsonb_array_elements(v.budget_allocations) with ordinality t(e, ord)
  where v.id = p_voucher_id and v.budget_allocations is not null
  union all
  select 1, v.budget_id, v.total_amount
  from public.petty_cash_voucher v
  where v.id = p_voucher_id and v.budget_allocations is null and v.budget_id is not null;
$$;

-- Jatah yang sudah terpakai tarikan. Pengembalian dana sengaja tidak
-- membuka jatah lagi (sisa Voucher juga tidak bertambah).
create or replace function public._pc_voucher_budget_used(p_voucher_id bigint)
returns table (budget_id bigint, used numeric)
language sql
stable
security definer
set search_path = public
as $$
  select h.budget_id, -sum(h.change_amount)
  from public.petty_cash_sub_voucher sv
  join public.petty_cash_budget_history h on h.ref_id = sv.id
  where sv.voucher_id = p_voucher_id
    and sv.status <> 'Dibatalkan'
    and h.ref_type in ('deduction', 'adjustment', 'refund')
  group by h.budget_id;
$$;

-- Dana sebuah tarikan yang masih tertahan di tiap budget asalnya.
create or replace function public._pc_sub_voucher_budget_net(p_sub_voucher_id bigint)
returns table (budget_id bigint, net numeric, first_history_id bigint)
language sql
stable
security definer
set search_path = public
as $$
  select h.budget_id, -sum(h.change_amount), min(h.id)
  from public.petty_cash_budget_history h
  where h.ref_id = p_sub_voucher_id
    and h.ref_type in ('deduction', 'adjustment', 'refund', 'pengembalian')
  group by h.budget_id
  having -sum(h.change_amount) > 0;
$$;

-- Ubah saldo satu budget + catat riwayatnya. p_change negatif = potong.
create or replace function public._pc_post_budget(
  p_budget_id bigint,
  p_change numeric,
  p_ref_type text,
  p_ref_id bigint,
  p_description text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new numeric;
begin
  update public.petty_cash_budget
  set current_budget = current_budget + p_change
  where id = p_budget_id
    and (p_change >= 0 or current_budget + p_change >= 0)
  returning current_budget into v_new;

  if v_new is null then
    raise exception 'Sisa budget "%" tidak mencukupi.',
      coalesce((select name from public.petty_cash_budget where id = p_budget_id), p_budget_id::text);
  end if;

  insert into public.petty_cash_budget_history (
    budget_id, ref_type, ref_id, user_id, change_amount, previous_budget, new_budget, description
  ) values (
    p_budget_id, p_ref_type, p_ref_id, auth.uid(), p_change, v_new - p_change, v_new, p_description
  );
end;
$$;

-- Potong budget Voucher utk satu tarikan, urut dari budget utama, sebatas
-- jatah & saldo masing-masing. p_ignore_cap (edit paksa admin): kalau jatah
-- habis, kekurangannya boleh memakai saldo budget Voucher di luar jatah.
create or replace function public._pc_deduct_voucher_budget(
  p_voucher_id bigint,
  p_sub_voucher_id bigint,
  p_amount numeric,
  p_ref_type text,
  p_description text,
  p_ignore_cap boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_left numeric := p_amount;
  v_take numeric;
  v_split boolean;
  r record;
begin
  -- Kunci berurutan id supaya dua transaksi tidak saling mengunci.
  perform 1 from public.petty_cash_budget b
  where b.id in (select a.budget_id from public._pc_voucher_allocations(p_voucher_id) a)
  order by b.id for update;

  select count(*) > 1 into v_split from public._pc_voucher_allocations(p_voucher_id);

  for r in
    select a.budget_id, b.current_budget, a.amount - coalesce(u.used, 0) as cap
    from public._pc_voucher_allocations(p_voucher_id) a
    join public.petty_cash_budget b on b.id = a.budget_id
    left join public._pc_voucher_budget_used(p_voucher_id) u on u.budget_id = a.budget_id
    order by a.ord
  loop
    v_take := least(v_left, r.current_budget);
    if v_split then
      v_take := least(v_take, r.cap);
    end if;
    if v_take > 0 then
      perform public._pc_post_budget(r.budget_id, -v_take, p_ref_type, p_sub_voucher_id, p_description);
      v_left := v_left - v_take;
    end if;
  end loop;

  if v_left > 0 and p_ignore_cap and v_split then
    for r in
      select a.budget_id, b.current_budget
      from public._pc_voucher_allocations(p_voucher_id) a
      join public.petty_cash_budget b on b.id = a.budget_id
      order by a.ord
    loop
      v_take := least(v_left, r.current_budget);
      if v_take > 0 then
        perform public._pc_post_budget(r.budget_id, -v_take, p_ref_type, p_sub_voucher_id, p_description);
        v_left := v_left - v_take;
      end if;
    end loop;
  end if;

  if v_left > 0 then
    raise exception 'Sisa budget tidak mencukupi untuk tarikan ini.';
  end if;
end;
$$;

-- Kembalikan dana tarikan ke budget ASALNYA (budget tambahan dulu). False
-- kalau budget asalnya sudah tidak ada. Tarikan tanpa riwayat potongan
-- jatuh ke budget Voucher saat ini, sama seperti sebelum 0036.
create or replace function public._pc_refund_sub_voucher_budget(
  p_sub_voucher_id bigint,
  p_amount numeric,
  p_ref_type text,
  p_description text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_left numeric := p_amount;
  v_take numeric;
  v_budget_id bigint;
  v_has_source boolean := false;
  r record;
begin
  perform 1 from public.petty_cash_budget b
  where b.id in (select n.budget_id from public._pc_sub_voucher_budget_net(p_sub_voucher_id) n)
  order by b.id for update;

  for r in
    select * from public._pc_sub_voucher_budget_net(p_sub_voucher_id) n
    order by n.first_history_id desc
  loop
    v_has_source := true;
    v_take := least(v_left, r.net);
    if v_take > 0 then
      perform public._pc_post_budget(r.budget_id, v_take, p_ref_type, p_sub_voucher_id, p_description);
      v_left := v_left - v_take;
    end if;
  end loop;

  if not v_has_source then
    select v.budget_id into v_budget_id
    from public.petty_cash_sub_voucher sv
    join public.petty_cash_voucher v on v.id = sv.voucher_id
    where sv.id = p_sub_voucher_id;
    if v_budget_id is null then
      return false;
    end if;
    perform public._pc_post_budget(v_budget_id, p_amount, p_ref_type, p_sub_voucher_id, p_description);
  end if;
  return true;
end;
$$;

-- Finance approver & admin memproses semua pengembalian; GA hanya yang
-- tarikannya memakai >1 budget (perlu dipilih kembali ke budget mana).
create or replace function public._pc_can_process_pengembalian(p_sub_voucher_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (
        p.role = 'admin'
        or (p.department = 'Finance' and p.role = 'approver')
        or (
          p.department in ('General Affair', 'HRGA-HSE')
          and (select count(*) from public._pc_sub_voucher_budget_net(p_sub_voucher_id)) > 1
        )
      )
  );
$$;

-- Hanya dipanggil dari RPC lain. Supabase memberi EXECUTE ke anon &
-- authenticated secara default, jadi revoke dari public saja tidak cukup.
revoke execute on function public._pc_voucher_allocations(bigint) from public, anon, authenticated;
revoke execute on function public._pc_voucher_budget_used(bigint) from public, anon, authenticated;
revoke execute on function public._pc_sub_voucher_budget_net(bigint) from public, anon, authenticated;
revoke execute on function public._pc_post_budget(bigint, numeric, text, bigint, text) from public, anon, authenticated;
revoke execute on function public._pc_deduct_voucher_budget(bigint, bigint, numeric, text, text, boolean) from public, anon, authenticated;
revoke execute on function public._pc_refund_sub_voucher_budget(bigint, numeric, text, text) from public, anon, authenticated;
revoke execute on function public._pc_can_process_pengembalian(bigint) from public, anon, authenticated;

-- ============================================================
-- 3. Info utk tampilan
-- ============================================================

-- Jatah, pemakaian, & saldo tiap budget sebuah Voucher.
create or replace function public.pc_voucher_budget_status(p_voucher_id bigint)
returns table (budget_id bigint, name text, allocated numeric, used numeric, current_budget numeric)
language sql
stable
security definer
set search_path = public
as $$
  select a.budget_id, b.name, a.amount, coalesce(u.used, 0), b.current_budget
  from public._pc_voucher_allocations(p_voucher_id) a
  join public.petty_cash_budget b on b.id = a.budget_id
  left join public._pc_voucher_budget_used(p_voucher_id) u on u.budget_id = a.budget_id
  order by a.ord;
$$;

-- Budget asal beberapa tarikan & dana yang masih bisa dikembalikan ke sana.
create or replace function public.pc_sub_voucher_budget_sources(p_ids bigint[])
returns table (sub_voucher_id bigint, budget_id bigint, name text, company_code text, net numeric)
language sql
stable
security definer
set search_path = public
as $$
  select s.id, n.budget_id, b.name, b.company_code, n.net
  from unnest(p_ids) s(id)
  cross join lateral public._pc_sub_voucher_budget_net(s.id) n
  join public.petty_cash_budget b on b.id = n.budget_id
  order by s.id, n.first_history_id;
$$;

revoke execute on function public.pc_voucher_budget_status(bigint) from public, anon;
revoke execute on function public.pc_sub_voucher_budget_sources(bigint[]) from public, anon;
grant execute on function public.pc_voucher_budget_status(bigint) to authenticated;
grant execute on function public.pc_sub_voucher_budget_sources(bigint[]) to authenticated;

-- ============================================================
-- 4. RPC lama yang memotong / mengembalikan budget
--    (isi identik dgn versi terakhirnya selain blok "0036")
-- ============================================================

-- Tarik Dana - REPLACES versi di 0027_money_decimal_rounding.sql.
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
  if v_voucher.budget_id is null and v_voucher.budget_allocations is null then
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

  insert into public.petty_cash_sub_voucher (
    id, kode_sub_voucher, voucher_id, user_id, amount, items, notes, status
  )
  values (
    p_id, p_kode_sub_voucher, p_voucher_id, auth.uid(), v_amount, v_new_items, p_notes,
    'Menunggu Pembayaran'
  )
  returning * into v_row;

  -- 0036: potong budget sesuai pembagian Voucher (satu/lebih budget).
  perform public._pc_deduct_voucher_budget(
    p_voucher_id, v_row.id, v_amount, 'deduction',
    'Tarikan Sub-Voucher ' || p_kode_sub_voucher, false
  );

  return v_row;
end;
$$;

-- Edit paksa admin Sub-Voucher - REPLACES versi di 0027.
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

  -- 0036: kenaikan dipotong dari pembagian budget Voucher, penurunan
  -- dikembalikan ke budget asal tarikan ini.
  if v_delta > 0 and (v_voucher.budget_id is not null or v_voucher.budget_allocations is not null) then
    perform public._pc_deduct_voucher_budget(
      v_voucher.id, v_old.id, v_delta, 'adjustment',
      'Edit paksa admin Sub-Voucher ' || v_old.kode_sub_voucher || ' - alasan: ' || p_reason, true
    );
  elsif v_delta < 0 then
    perform public._pc_refund_sub_voucher_budget(
      v_old.id, -v_delta, 'adjustment',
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

-- Pembatalan - REPLACES versi di 0015_petty_cash_revisi.sql.
create or replace function public.approve_petty_cash_pembatalan(
  p_id bigint,
  p_note text default null
)
returns public.petty_cash_pembatalan
language plpgsql
security definer
set search_path = public
as $$
declare
  v_department text;
  v_role text;
  v_req public.petty_cash_pembatalan%rowtype;
  v_pj public.petty_cash_pengajuan%rowtype;
  v_voucher record;
  v_sv record;
  v_refunded numeric := 0;
  v_vouchers jsonb := '[]'::jsonb;
  v_sub_vouchers jsonb := '[]'::jsonb;
begin
  select department, role into v_department, v_role
  from public.profiles where id = auth.uid();

  if not (
    v_role = 'admin'
    or (v_department = 'Finance' and v_role = 'approver')
  ) then
    raise exception 'Anda tidak berwenang memproses pembatalan Petty Cash.';
  end if;

  select * into v_req from public.petty_cash_pembatalan where id = p_id for update;
  if not found or v_req.status <> 'Menunggu Persetujuan' then
    raise exception 'Permintaan pembatalan tidak ditemukan atau sudah diproses.';
  end if;

  select * into v_pj from public.petty_cash_pengajuan where id = v_req.pengajuan_id for update;
  if v_pj.status not in ('In Approval', 'Approved') then
    raise exception 'Pengajuan sudah berstatus "%" - tidak bisa dibatalkan lagi. Tolak permintaan ini.', v_pj.status;
  end if;
  if public._pc_pengajuan_paid_tarikan_count(v_pj.id) > 0 then
    raise exception 'Sudah ada tarikan yang dibayar Finance - Pengajuan tidak bisa dibatalkan. Tolak permintaan ini.';
  end if;

  for v_voucher in
    select * from public.petty_cash_voucher
    where pengajuan_id = v_pj.id
      and status not in ('Rejected', 'Dibatalkan')
    for update
  loop
    for v_sv in
      select * from public.petty_cash_sub_voucher
      where voucher_id = v_voucher.id
        and status = 'Menunggu Pembayaran'
      for update
    loop
      update public.petty_cash_sub_voucher
      set status = 'Dibatalkan', updated_at = now()
      where id = v_sv.id;

      -- 0036: kembali ke budget asal tarikan (bisa lebih dari satu).
      perform public._pc_refund_sub_voucher_budget(
        v_sv.id, v_sv.amount, 'refund',
        'Refund pembatalan tarikan ' || v_sv.kode_sub_voucher
          || ' (Pengajuan ' || v_pj.kode_pengajuan || ' dibatalkan)'
      );

      v_refunded := v_refunded + v_sv.amount;
      v_sub_vouchers := v_sub_vouchers || jsonb_build_array(jsonb_build_object(
        'id', v_sv.id, 'kode', v_sv.kode_sub_voucher, 'amount', v_sv.amount
      ));
    end loop;

    update public.petty_cash_voucher
    set status = 'Dibatalkan', updated_at = now()
    where id = v_voucher.id;

    v_vouchers := v_vouchers || jsonb_build_array(jsonb_build_object(
      'id', v_voucher.id, 'kode', v_voucher.kode_voucher, 'status_lama', v_voucher.status
    ));
  end loop;

  update public.petty_cash_pengajuan
  set status = 'Dibatalkan', updated_at = now()
  where id = v_pj.id;

  update public.petty_cash_pembatalan
  set status = 'Disetujui',
      finance_note = nullif(trim(coalesce(p_note, '')), ''),
      processed_at = now(),
      processed_by = auth.uid(),
      detail = jsonb_build_object(
        'pengajuan_status_lama', v_pj.status,
        'vouchers', v_vouchers,
        'sub_vouchers', v_sub_vouchers,
        'total_refunded', v_refunded
      )
  where id = p_id
  returning * into v_req;

  return v_req;
end;
$$;

-- Hapus Sub-Voucher oleh admin - REPLACES versi di 0015.
create or replace function public._pc_admin_refund_sub_voucher(
  p_sub_voucher_id bigint,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sv public.petty_cash_sub_voucher%rowtype;
  v_voucher public.petty_cash_voucher%rowtype;
  v_deklarasi_ids bigint[];
  v_deklarasi_kode text;
  v_returned numeric;
  v_refund numeric;
begin
  select * into v_sv from public.petty_cash_sub_voucher where id = p_sub_voucher_id for update;
  if not found then
    raise exception 'Sub-Voucher tidak ditemukan.';
  end if;

  select * into v_voucher from public.petty_cash_voucher where id = v_sv.voucher_id for update;

  select array_agg(id order by id), string_agg(kode_deklarasi, ', ' order by id)
  into v_deklarasi_ids, v_deklarasi_kode
  from public.petty_cash_deklarasi where sub_voucher_id = p_sub_voucher_id;

  delete from public.petty_cash_deklarasi where sub_voucher_id = p_sub_voucher_id;

  select coalesce(sum(amount), 0) into v_returned
  from public.petty_cash_pengembalian
  where sub_voucher_id = p_sub_voucher_id
    and status = 'Selesai';

  v_refund := case when v_sv.status = 'Dibatalkan' then 0 else v_sv.amount - v_returned end;

  -- 0036: kembali ke budget asal tarikan (bisa lebih dari satu).
  if v_refund > 0 then
    perform public._pc_refund_sub_voucher_budget(
      v_sv.id, v_refund, 'refund',
      'Refund penghapusan Sub-Voucher ' || v_sv.kode_sub_voucher || ' oleh admin - alasan: ' || p_reason
    );
  end if;

  delete from public.petty_cash_sub_voucher where id = p_sub_voucher_id;

  perform public._pc_admin_recheck_voucher_completion(v_sv.voucher_id);

  return jsonb_build_object(
    'sub_voucher_id', v_sv.id,
    'sub_voucher_kode', v_sv.kode_sub_voucher,
    'refunded_amount', greatest(v_refund, 0),
    'deklarasi_id', v_deklarasi_ids[array_upper(v_deklarasi_ids, 1)],
    'deklarasi_ids', to_jsonb(coalesce(v_deklarasi_ids, '{}')),
    'deklarasi_kode', v_deklarasi_kode
  );
end;
$$;

revoke execute on function public._pc_admin_refund_sub_voucher(bigint, text) from public, anon, authenticated;

-- Konfirmasi pengembalian - REPLACES versi di 0009. Versi satu argumen
-- dihapus supaya panggilan {p_id} saja tidak ambigu.
drop function if exists public.confirm_petty_cash_pengembalian(bigint);
create or replace function public.confirm_petty_cash_pengembalian(
  p_id bigint,
  p_allocations jsonb default null -- [{"budget_id": 1, "amount": 1000}, ...]
)
returns public.petty_cash_pengembalian
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.petty_cash_pengembalian%rowtype;
  v_sources int;
  v_desc text;
  v_total numeric;
  r record;
  v_kode_sub_voucher text;
begin
  select * into v_row from public.petty_cash_pengembalian where id = p_id;
  if v_row.id is null then
    raise exception 'Pengembalian tidak ditemukan atau sudah diproses.';
  end if;
  if not public._pc_can_process_pengembalian(v_row.sub_voucher_id) then
    raise exception 'Anda tidak berwenang mengkonfirmasi pengembalian dana Petty Cash.';
  end if;

  update public.petty_cash_pengembalian
  set status = 'Selesai',
      processed_at = now(),
      processed_by = auth.uid()
  where id = p_id
    and status = 'Menunggu Konfirmasi'
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Pengembalian tidak ditemukan atau sudah diproses.';
  end if;

  select kode_sub_voucher into v_kode_sub_voucher
  from public.petty_cash_sub_voucher
  where id = v_row.sub_voucher_id;

  v_desc := 'Pengembalian dana lebih ' || v_row.kode_pengembalian
    || ' (Sub-Voucher ' || v_kode_sub_voucher || ')';

  -- Kunci tarikannya supaya sumber budget tidak berubah di tengah jalan.
  perform 1 from public.petty_cash_sub_voucher where id = v_row.sub_voucher_id for update;

  select count(*) into v_sources
  from public._pc_sub_voucher_budget_net(v_row.sub_voucher_id);

  if v_sources <= 1 then
    -- Satu sumber: tidak ada yang perlu dipilih.
    if not public._pc_refund_sub_voucher_budget(
      v_row.sub_voucher_id, v_row.amount, 'pengembalian', v_desc
    ) then
      raise exception 'Budget asal tarikan ini tidak ditemukan - hubungi GA/Admin.';
    end if;
    return v_row;
  end if;

  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array'
    or jsonb_array_length(p_allocations) = 0 then
    raise exception 'Tarikan ini memakai lebih dari satu budget - pilih dulu dana dikembalikan ke budget mana.';
  end if;

  select coalesce(sum((e->>'amount')::numeric), 0) into v_total
  from jsonb_array_elements(p_allocations) e;
  if v_total <> v_row.amount then
    raise exception 'Total pembagian ke budget harus sama dengan nominal pengembalian.';
  end if;

  perform 1 from public.petty_cash_budget b
  where b.id in (select (e->>'budget_id')::bigint from jsonb_array_elements(p_allocations) e)
  order by b.id for update;

  for r in
    select x.budget_id, x.amount, x.min_amount, n.net
    from (
      select (e->>'budget_id')::bigint as budget_id,
             sum((e->>'amount')::numeric) as amount,
             min((e->>'amount')::numeric) as min_amount
      from jsonb_array_elements(p_allocations) e
      group by 1
    ) x
    left join public._pc_sub_voucher_budget_net(v_row.sub_voucher_id) n
      on n.budget_id = x.budget_id
    order by x.budget_id
  loop
    if r.min_amount is null or r.min_amount < 0 then
      raise exception 'Nominal pengembalian per budget tidak valid.';
    end if;
    continue when r.amount = 0;
    if r.net is null or r.amount > r.net then
      raise exception 'Nominal ke salah satu budget melebihi dana yang diambil dari budget itu.';
    end if;
    perform public._pc_post_budget(
      r.budget_id, r.amount, 'pengembalian', v_row.sub_voucher_id, v_desc
    );
  end loop;

  return v_row;
end;
$$;

grant execute on function public.confirm_petty_cash_pengembalian(bigint, jsonb) to authenticated;

-- Tolak pengembalian - REPLACES versi di 0009.
create or replace function public.reject_petty_cash_pengembalian(
  p_id bigint,
  p_reason text
)
returns public.petty_cash_pengembalian
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.petty_cash_pengembalian%rowtype;
begin
  select * into v_row from public.petty_cash_pengembalian where id = p_id;
  if v_row.id is null then
    raise exception 'Pengembalian tidak ditemukan atau sudah diproses.';
  end if;
  if not public._pc_can_process_pengembalian(v_row.sub_voucher_id) then
    raise exception 'Anda tidak berwenang menolak pengembalian dana Petty Cash.';
  end if;
  if p_reason is null or trim(p_reason) = '' then
    raise exception 'Alasan penolakan wajib diisi.';
  end if;

  update public.petty_cash_pengembalian
  set status = 'Ditolak',
      reject_reason = trim(p_reason),
      processed_at = now(),
      processed_by = auth.uid()
  where id = p_id
    and status = 'Menunggu Konfirmasi'
  returning * into v_row;

  if v_row.id is null then
    raise exception 'Pengembalian tidak ditemukan atau sudah diproses.';
  end if;

  return v_row;
end;
$$;

-- Hapus budget - REPLACES versi di 0035: budget yang cuma menanggung sebagian
-- dokumen juga menghalangi penghapusan.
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
    where (pj.budget_id = p_id or pj.budget_allocations @> jsonb_build_array(jsonb_build_object('budget_id', p_id)))
      and pj.status in ('In Approval', 'Approved')
    union all
    select v.kode_voucher || ' (Voucher ' || v.status || ')'
    from public.petty_cash_voucher v
    where (v.budget_id = p_id or v.budget_allocations @> jsonb_build_array(jsonb_build_object('budget_id', p_id)))
      and v.status in ('In Approval', 'Approved')
    union all
    select pg.kode_pengembalian || ' (Pengembalian menunggu konfirmasi)'
    from public.petty_cash_pengembalian pg
    join public.petty_cash_voucher v on v.id = pg.voucher_id
    where (
        v.budget_id = p_id
        or exists (
          select 1 from public._pc_sub_voucher_budget_net(pg.sub_voucher_id) n
          where n.budget_id = p_id
        )
      )
      and pg.status = 'Menunggu Konfirmasi'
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

-- ============================================================
-- 5. Admin ganti/bagi budget kapan saja
-- ============================================================

-- p_allocations: [{"budget_id": 1, "amount": 3000000}, ...], minimal 1.
-- Voucher yang sudah ditarik: potongan tarikannya dipindah supaya cocok
-- dgn pembagian baru (yang sudah cocok tidak disentuh).
create or replace function public.admin_set_petty_cash_budget(
  p_doc_type text,
  p_id bigint,
  p_allocations jsonb,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
  v_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_total numeric;
  v_kode text;
  v_pengajuan_id bigint;
  v_old_budget_id bigint;
  v_old_alloc jsonb;
  v_alloc jsonb;
  v_label text;
  v_message jsonb;
  v_blocker text;
  v_cap jsonb := '{}'::jsonb;
  v_keep jsonb := '{}'::jsonb;
  v_moves jsonb := '[]'::jsonb;
  v_left numeric;
  v_take numeric;
  v_first bigint;
  v_moved numeric := 0;
  r record;
  a record;
begin
  select role, coalesce(nama, email, 'Admin') into v_role, v_name
  from public.profiles where id = auth.uid();
  if v_role is distinct from 'admin' then
    raise exception 'Hanya admin yang boleh mengganti budget dokumen Petty Cash.';
  end if;
  if v_reason is null then
    raise exception 'Alasan penggantian budget wajib diisi.';
  end if;
  if p_allocations is null or jsonb_typeof(p_allocations) <> 'array'
    or jsonb_array_length(p_allocations) = 0 then
    raise exception 'Pilih minimal satu budget.';
  end if;

  if p_doc_type = 'pengajuan' then
    select total_amount, kode_pengajuan, id, budget_id, budget_allocations
    into v_total, v_kode, v_pengajuan_id, v_old_budget_id, v_old_alloc
    from public.petty_cash_pengajuan where id = p_id for update;
  elsif p_doc_type = 'voucher' then
    select total_amount, kode_voucher, pengajuan_id, budget_id, budget_allocations
    into v_total, v_kode, v_pengajuan_id, v_old_budget_id, v_old_alloc
    from public.petty_cash_voucher where id = p_id for update;
  else
    raise exception 'Tipe dokumen tidak valid: %', p_doc_type;
  end if;
  if v_kode is null then
    raise exception 'Dokumen tidak ditemukan.';
  end if;

  if p_doc_type = 'pengajuan' then
    select kode_voucher into v_blocker from public.petty_cash_voucher
    where pengajuan_id = p_id and status not in ('Rejected', 'Dibatalkan') limit 1;
    if v_blocker is not null then
      raise exception 'Pengajuan ini sudah punya Voucher % - ganti budget lewat Voucher tersebut.', v_blocker;
    end if;
  end if;

  -- Satu budget = menanggung seluruh dokumen; >1 divalidasi trigger.
  v_first := (p_allocations->0->>'budget_id')::bigint;
  if not exists (select 1 from public.petty_cash_budget where id = v_first) then
    raise exception 'Salah satu budget yang dipilih sudah tidak ada.';
  end if;
  v_alloc := case when jsonb_array_length(p_allocations) > 1 then p_allocations end;

  select string_agg(b.name || case when v_alloc is null then '' else
           ' Rp ' || replace(to_char((t.e->>'amount')::numeric, 'FM999,999,999,990'), ',', '.') end,
         ' + ' order by t.ord)
  into v_label
  from jsonb_array_elements(p_allocations) with ordinality t(e, ord)
  join public.petty_cash_budget b on b.id = (t.e->>'budget_id')::bigint;

  v_message := jsonb_build_array(jsonb_build_object(
    'user_id', auth.uid(), 'user_name', v_name,
    'message', '[UBAH BUDGET] Budget diganti menjadi ' || v_label || '. Alasan: ' || v_reason,
    'timestamp', now()
  ));

  if p_doc_type = 'pengajuan' then
    update public.petty_cash_pengajuan
    set budget_id = v_first, budget_allocations = v_alloc, budget_name_snapshot = null,
        discussions = coalesce(discussions, '[]'::jsonb) || v_message, updated_at = now()
    where id = p_id;
  else
    update public.petty_cash_voucher
    set budget_id = v_first, budget_allocations = v_alloc, budget_name_snapshot = null,
        discussions = coalesce(discussions, '[]'::jsonb) || v_message, updated_at = now()
    where id = p_id;
    -- Pengajuan asalnya ikut, selama totalnya masih sama.
    update public.petty_cash_pengajuan
    set budget_id = v_first, budget_allocations = v_alloc, budget_name_snapshot = null, updated_at = now()
    where id = v_pengajuan_id and total_amount = v_total;

    -- Pindahkan potongan yang sudah terjadi.
    perform 1 from public.petty_cash_sub_voucher where voucher_id = p_id order by id for update;
    perform 1 from public.petty_cash_budget b
    where b.id in (select x.budget_id from public._pc_voucher_allocations(p_id) x)
       or b.id in (
         select h.budget_id from public.petty_cash_budget_history h
         join public.petty_cash_sub_voucher sv on sv.id = h.ref_id
         where sv.voucher_id = p_id
       )
    order by b.id for update;

    select jsonb_object_agg(x.budget_id::text, x.amount) into v_cap
    from public._pc_voucher_allocations(p_id) x;

    -- a) Potongan yang masih muat di jatah baru dibiarkan.
    for r in
      select sv.id as sv_id, n.budget_id, n.net
      from public.petty_cash_sub_voucher sv
      cross join lateral public._pc_sub_voucher_budget_net(sv.id) n
      where sv.voucher_id = p_id and sv.status <> 'Dibatalkan'
      order by sv.created_at, sv.id, n.first_history_id
    loop
      v_take := greatest(least(r.net, coalesce((v_cap->>r.budget_id::text)::numeric, 0)), 0);
      if v_take > 0 then
        v_cap := jsonb_set(v_cap, array[r.budget_id::text],
          to_jsonb((v_cap->>r.budget_id::text)::numeric - v_take));
      end if;
      if r.net > v_take then
        v_moves := v_moves || jsonb_build_object(
          'sv_id', r.sv_id, 'budget_id', r.budget_id, 'change', r.net - v_take);
        v_keep := jsonb_set(v_keep, array[r.sv_id::text],
          to_jsonb(coalesce((v_keep->>r.sv_id::text)::numeric, 0) + r.net - v_take));
      end if;
    end loop;

    -- b) Sisanya dipotong dari budget yang jatahnya masih ada.
    for r in select key::bigint as sv_id, value::text::numeric as amount from jsonb_each(v_keep) order by 1
    loop
      v_left := r.amount;
      for a in select * from public._pc_voucher_allocations(p_id) x order by x.ord
      loop
        v_take := least(v_left, (v_cap->>a.budget_id::text)::numeric);
        if v_take > 0 then
          v_moves := v_moves || jsonb_build_object(
            'sv_id', r.sv_id, 'budget_id', a.budget_id, 'change', -v_take);
          v_cap := jsonb_set(v_cap, array[a.budget_id::text],
            to_jsonb((v_cap->>a.budget_id::text)::numeric - v_take));
          v_left := v_left - v_take;
        end if;
      end loop;
      if v_left > 0 then -- tarikan melebihi total Voucher (edit paksa lama)
        v_moves := v_moves || jsonb_build_object(
          'sv_id', r.sv_id, 'budget_id', v_first, 'change', -v_left);
      end if;
      v_moved := v_moved + r.amount;
    end loop;

    -- c) Pengembalian dulu, baru potongan baru.
    for r in
      select (m->>'sv_id')::bigint as sv_id, (m->>'budget_id')::bigint as budget_id,
             sum((m->>'change')::numeric) as change
      from jsonb_array_elements(v_moves) m
      group by 1, 2
      having sum((m->>'change')::numeric) <> 0
      order by 3 desc
    loop
      perform public._pc_post_budget(
        r.budget_id, r.change, 'adjustment', r.sv_id,
        'Pindah budget Voucher ' || v_kode || ' oleh admin - alasan: ' || v_reason
      );
    end loop;
  end if;

  insert into public.petty_cash_admin_audit_log (
    admin_id, action, doc_type, doc_id, kode, reason, detail
  ) values (
    auth.uid(), 'change_budget', p_doc_type, p_id, v_kode, v_reason,
    jsonb_build_object(
      'budget_id_lama', v_old_budget_id, 'pembagian_lama', v_old_alloc,
      'budget_baru', p_allocations, 'potongan_dipindah', v_moved
    )
  );
end;
$$;

revoke execute on function public.admin_set_petty_cash_budget(text, bigint, jsonb, text) from public, anon;
grant execute on function public.admin_set_petty_cash_budget(text, bigint, jsonb, text) to authenticated;
