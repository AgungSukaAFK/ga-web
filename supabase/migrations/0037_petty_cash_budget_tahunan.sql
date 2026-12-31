-- 0037_petty_cash_budget_tahunan.sql
--
-- Budget Petty Cash jadi budget PER TAHUN:
--   tahunan  = initial_budget
--   bulanan  = tahunan / 12
--   mingguan = bulanan / jumlah minggu bulan itu (4 atau 5)
-- Bulanan & mingguan DIHITUNG, tidak disimpan, jadi selalu ikut begitu
-- budget tahunan diedit. Dibulatkan ke bawah per Rupiah; sisa pembulatan masuk
-- bulan/minggu terakhir supaya jumlahnya tetap persis budget tahunan.
--
-- Minggu = Senin s.d. Minggu, milik bulan & tahun tempat hari SENIN-nya jatuh
-- (28 Des 2026 - 3 Jan 2027 = minggu terakhir Desember 2026). Rumus yang sama
-- ada di lib/pcBudgetPeriod.ts - ubah keduanya bersamaan.
--
-- Tarik Dana DITOLAK kalau melewati budget mingguan minggu berjalan (WIB).
-- Sisa minggu sebelumnya tidak terbawa. Edit paksa & ganti budget oleh admin
-- tidak dibatasi mingguan (tetap dibatasi saldo).
--
-- Jalankan SEKALI lewat SQL Editor Supabase (project utama), SETELAH
-- 0036_petty_cash_multi_budget.sql & SEBELUM kode yang memakainya dideploy.
-- Script IDEMPOTENT.

-- ============================================================
-- 1. Rumus periode
-- ============================================================

create or replace function public._pc_today()
returns date
language sql
stable
set search_path = public
as $$
  select (now() at time zone 'Asia/Jakarta')::date;
$$;

-- Hari Senin dari minggu tempat p_date berada.
create or replace function public._pc_week_start(p_date date)
returns date
language sql
immutable
set search_path = public
as $$
  select p_date - (extract(isodow from p_date)::int - 1);
$$;

-- Budget mingguan. p_week_start wajib hari Senin; 0 kalau di luar tahun budget.
create or replace function public._pc_week_limit(p_annual numeric, p_year int, p_week_start date)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  v_day int := extract(day from p_week_start)::int;
  v_last_day int := extract(day from date_trunc('month', p_week_start) + interval '1 month - 1 day')::int;
  v_no int;
  v_count int;
  v_month numeric := floor(p_annual / 12);
begin
  if extract(year from p_week_start)::int <> p_year then
    return 0;
  end if;
  if extract(month from p_week_start)::int = 12 then
    v_month := p_annual - 11 * v_month;
  end if;
  v_no := (v_day + 6) / 7;
  v_count := v_no + (v_last_day - v_day) / 7;
  if v_no = v_count then
    return v_month - (v_count - 1) * floor(v_month / v_count);
  end if;
  return floor(v_month / v_count);
end;
$$;

-- ============================================================
-- 2. Tahun budget
-- ============================================================

alter table public.petty_cash_budget add column if not exists year int;
alter table public.petty_cash_budget
  alter column year set default extract(year from public._pc_week_start(public._pc_today()))::int;
update public.petty_cash_budget
   set year = extract(year from public._pc_week_start(public._pc_today()))::int
 where year is null;
alter table public.petty_cash_budget alter column year set not null;
alter table public.petty_cash_budget drop constraint if exists petty_cash_budget_year_check;
alter table public.petty_cash_budget
  add constraint petty_cash_budget_year_check check (year between 2000 and 2100);

comment on column public.petty_cash_budget.year is
  'Tahun budget (0037). initial_budget = budget tahunan; bulanan & mingguan dihitung darinya.';

-- REPLACES versi di 0030: kombinasi departemen + site unik PER TAHUN.
create or replace function public.check_petty_cash_budget_scope()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conflict record;
begin
  -- Penulis lama yang cuma mengisi department/site tetap jalan.
  if cardinality(new.departments) = 0 and coalesce(new.department, '') <> '' then
    new.departments := array[new.department];
  end if;
  if cardinality(new.sites) = 0 and coalesce(new.site, '') <> ''
     and (tg_op = 'INSERT' or new.site is distinct from old.site) then
    new.sites := array[new.site];
  end if;

  -- Rapikan: buang kosong/duplikat, urutkan.
  new.departments := array(
    select distinct btrim(d) from unnest(new.departments) d
     where coalesce(btrim(d), '') <> '' order by 1
  );
  new.sites := array(
    select distinct btrim(s) from unnest(new.sites) s
     where coalesce(btrim(s), '') <> '' order by 1
  );

  if cardinality(new.departments) = 0 then
    raise exception 'Budget wajib memiliki minimal 1 departemen.';
  end if;

  new.department := array_to_string(new.departments, ', ');
  new.site := nullif(array_to_string(new.sites, ', '), '');

  if new.is_active then
    -- Serialkan cek antar transaksi supaya dua budget yang beririsan tidak
    -- lolos bersamaan.
    perform pg_advisory_xact_lock(hashtext('petty_cash_budget_scope'));

    select b.name,
           (select string_agg(d, ', ') from unnest(b.departments) d
             where d = any (new.departments)) as depts,
           (select string_agg(s, ', ') from unnest(b.sites) s
             where s = any (new.sites)) as sites
      into v_conflict
      from public.petty_cash_budget b
     where b.is_active
       and b.id is distinct from new.id
       and b.year = new.year -- 0037
       and b.company_code is not distinct from new.company_code
       and b.departments && new.departments
       and (b.sites && new.sites
            or (cardinality(b.sites) = 0 and cardinality(new.sites) = 0))
     limit 1;

    if found then
      raise exception 'Kombinasi departemen (%) dan site (%) di perusahaan % tahun % sudah dipakai budget aktif "%". Satu kombinasi hanya boleh punya satu budget aktif per tahun.',
        v_conflict.depts, coalesce(v_conflict.sites, 'tanpa site'),
        coalesce(new.company_code, '-'), new.year, v_conflict.name;
    end if;
  end if;

  return new;
end;
$$;

-- ============================================================
-- 3. Pemakaian per minggu
-- ============================================================

-- Pemakaian bersih tiap minggu. Pengembalian/refund/koreksi mengikuti minggu
-- TARIKANNYA dibuat, bukan minggu koreksinya diproses.
create or replace function public.pc_budget_week_usage(p_budget_ids bigint[])
returns table (budget_id bigint, week_start date, used numeric)
language sql
stable
security definer
set search_path = public
as $$
  select t.budget_id, t.week_start, -sum(t.change_amount)
  from (
    select h.budget_id, h.change_amount,
      public._pc_week_start((coalesce(
        (select sv.created_at from public.petty_cash_sub_voucher sv where sv.id = h.ref_id),
        -- Tarikan sudah dihapus admin: pakai mutasi pertamanya.
        (select min(f.created_at) from public.petty_cash_budget_history f where f.ref_id = h.ref_id)
      ) at time zone 'Asia/Jakarta')::date) as week_start
    from public.petty_cash_budget_history h
    where h.budget_id = any (p_budget_ids)
      and h.ref_id is not null
      and h.ref_type in ('deduction', 'adjustment', 'refund', 'pengembalian')
  ) t
  group by t.budget_id, t.week_start
  having sum(t.change_amount) <> 0;
$$;

-- REPLACES versi di 0036: + batas & pemakaian minggu berjalan.
drop function if exists public.pc_voucher_budget_status(bigint);
create function public.pc_voucher_budget_status(p_voucher_id bigint)
returns table (
  budget_id bigint, name text, allocated numeric, used numeric, current_budget numeric,
  year int, week_limit numeric, week_used numeric
)
language sql
stable
security definer
set search_path = public
as $$
  select a.budget_id, b.name, a.amount, coalesce(u.used, 0), b.current_budget,
         b.year, public._pc_week_limit(b.initial_budget, b.year, w.start), coalesce(wu.used, 0)
  from public._pc_voucher_allocations(p_voucher_id) a
  join public.petty_cash_budget b on b.id = a.budget_id
  cross join (select public._pc_week_start(public._pc_today()) as start) w
  left join public._pc_voucher_budget_used(p_voucher_id) u on u.budget_id = a.budget_id
  left join lateral (
    select x.used from public.pc_budget_week_usage(array[a.budget_id]) x
    where x.week_start = w.start
  ) wu on true
  order by a.ord;
$$;

-- REPLACES versi di 0036: + batas budget mingguan (kecuali p_ignore_cap).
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
  v_week_left numeric;
  v_week date := public._pc_week_start(public._pc_today());
  v_week_blocked boolean := false;
  v_wrong_year text;
  v_split boolean;
  r record;
begin
  -- Kunci berurutan id supaya dua transaksi tidak saling mengunci.
  perform 1 from public.petty_cash_budget b
  where b.id in (select a.budget_id from public._pc_voucher_allocations(p_voucher_id) a)
  order by b.id for update;

  select count(*) > 1 into v_split from public._pc_voucher_allocations(p_voucher_id);

  for r in
    select a.budget_id, b.name, b.year, b.initial_budget, b.current_budget,
           a.amount - coalesce(u.used, 0) as cap
    from public._pc_voucher_allocations(p_voucher_id) a
    join public.petty_cash_budget b on b.id = a.budget_id
    left join public._pc_voucher_budget_used(p_voucher_id) u on u.budget_id = a.budget_id
    order by a.ord
  loop
    v_take := least(v_left, r.current_budget);
    if v_split then
      v_take := least(v_take, r.cap);
    end if;
    if not p_ignore_cap and v_take > 0 then
      v_week_left := greatest(
        public._pc_week_limit(r.initial_budget, r.year, v_week)
          - coalesce((select x.used from public.pc_budget_week_usage(array[r.budget_id]) x
                      where x.week_start = v_week), 0),
        0);
      if v_week_left < v_take then
        v_take := v_week_left;
        v_week_blocked := true;
        if r.year <> extract(year from v_week)::int then
          v_wrong_year := format('%s (%s)', r.name, r.year);
        end if;
      end if;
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

  if v_left > 0 and v_wrong_year is not null then
    raise exception 'Budget % tidak berlaku untuk minggu ini (tahun budget %). Minta Admin mengganti budget Voucher ini.',
      v_wrong_year, extract(year from v_week)::int;
  end if;
  if v_left > 0 and v_week_blocked then
    raise exception 'Tarikan melebihi budget mingguan. Untuk minggu % s.d. %, maksimal yang masih bisa ditarik Rp %.',
      to_char(v_week, 'DD/MM/YYYY'), to_char(v_week + 6, 'DD/MM/YYYY'),
      replace(to_char(floor(p_amount - v_left), 'FM999,999,999,990'), ',', '.');
  end if;
  if v_left > 0 then
    raise exception 'Sisa budget tidak mencukupi untuk tarikan ini.';
  end if;
end;
$$;

-- ============================================================
-- 4. Edit budget tahunan
-- ============================================================

-- Sisa budget ikut berubah sebesar SELISIH budget tahunan, dalam satu
-- transaksi dgn riwayatnya - tarikan yang terjadi saat form edit terbuka
-- tidak tertimpa.
create or replace function public.update_petty_cash_budget_annual(
  p_id bigint,
  p_annual numeric,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_budget public.petty_cash_budget%rowtype;
  v_annual numeric := round(p_annual, 3);
  v_delta numeric;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and (p.role = 'admin' or p.department in ('General Affair', 'HRGA-HSE'))
  ) then
    raise exception 'Hanya GA/Admin yang boleh mengubah Budget Petty Cash.';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'Alasan penyesuaian budget wajib diisi.';
  end if;
  if v_annual is null or v_annual <= 0 then
    raise exception 'Budget tahunan harus lebih dari 0.';
  end if;

  select * into v_budget from public.petty_cash_budget where id = p_id for update;
  if not found then
    raise exception 'Budget tidak ditemukan.';
  end if;

  v_delta := v_annual - v_budget.initial_budget;
  if v_delta = 0 then
    return;
  end if;
  if v_budget.current_budget + v_delta < 0 then
    raise exception 'Budget tahunan tidak boleh lebih kecil dari yang sudah terpakai (Rp %).',
      replace(to_char(v_budget.initial_budget - v_budget.current_budget, 'FM999,999,999,990'), ',', '.');
  end if;

  update public.petty_cash_budget
  set initial_budget = v_annual, current_budget = current_budget + v_delta
  where id = p_id;

  insert into public.petty_cash_budget_history (
    budget_id, ref_type, user_id, change_amount, previous_budget, new_budget, description
  ) values (
    p_id, 'adjustment', auth.uid(), v_delta, v_budget.current_budget, v_budget.current_budget + v_delta,
    'Budget tahunan diubah dari Rp '
      || replace(to_char(v_budget.initial_budget, 'FM999,999,999,990'), ',', '.')
      || ' menjadi Rp ' || replace(to_char(v_annual, 'FM999,999,999,990'), ',', '.')
      || ': ' || btrim(p_reason)
  );
end;
$$;

revoke execute on function public._pc_deduct_voucher_budget(bigint, bigint, numeric, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.pc_budget_week_usage(bigint[]) from public, anon;
revoke execute on function public.pc_voucher_budget_status(bigint) from public, anon;
revoke execute on function public.update_petty_cash_budget_annual(bigint, numeric, text) from public, anon;
grant execute on function public.pc_budget_week_usage(bigint[]) to authenticated;
grant execute on function public.pc_voucher_budget_status(bigint) to authenticated;
grant execute on function public.update_petty_cash_budget_annual(bigint, numeric, text) to authenticated;
