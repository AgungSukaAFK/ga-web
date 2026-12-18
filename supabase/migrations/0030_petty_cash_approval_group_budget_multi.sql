-- 0030_petty_cash_approval_group_budget_multi.sql
--
-- Pengembangan Petty Cash:
--
--  1. Step approval GRUP: satu step di approval_path template / `approvals`
--     dokumen boleh punya `alternatives` = daftar kandidat ATAU (cukup satu
--     yang approve):
--       {"kind": "user", "userid": "...", "nama": "...", ...}
--       {"kind": "department", "department": "Finance", "company_code": "GMI"}
--     Kandidat departemen = user ber-role approver/admin yang aktif di
--     departemen itu DAN satu company dengan dokumen (company_code diisi app
--     saat dokumen dibuat, lihat stampPcApprovalPath, lib/pcApprovalFlow.ts).
--     Selama pending `userid` step grup kosong; begitu diproses diisi
--     pemrosesnya. Step lama (tanpa alternatives) tidak berubah perilakunya.
--
--     Yang diganti supaya step grup ikut terhitung (sebelumnya semua pakai
--     containment `approvals @> [{"userid": auth.uid(), ...}]`):
--       - RLS update approver Pengajuan/Voucher/Deklarasi
--       - antrian approval & badge (RPC baru pc_my_turn_doc_ids)
--       - _pc_can_manage_voucher_payment
--       - global_search & global_search_pending (bagian Petty Cash)
--
--  2. Budget Petty Cash multi departemen + multi site (company tetap satu):
--     kolom baru `departments` & `sites` (text[]) jadi sumber kebenaran,
--     `department`/`site` lama diisi trigger sebagai teks gabungan (dipakai
--     search/sort daftar budget). Aturan "satu kombinasi dept+site+company
--     maksimal satu budget aktif" dijaga trigger (cek irisan array) - unique
--     index lama dihapus. `sites` kosong = budget utk requester tanpa site.
--
-- Jalankan SEKALI lewat SQL Editor Supabase, setelah 0029. Idempotent.

-- ============================================================
-- 1. Helper step approval grup
-- ============================================================

create or replace function public.pc_step_is_for_user(p_step jsonb, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_uid is not null and (
    coalesce(p_step ->> 'userid', '') = p_uid::text
    or exists (
      select 1
        from jsonb_array_elements(
               case when jsonb_typeof(p_step -> 'alternatives') = 'array'
                    then p_step -> 'alternatives' else '[]'::jsonb end
             ) c
       where (c ->> 'kind' = 'user' and c ->> 'userid' = p_uid::text)
          or (c ->> 'kind' = 'department' and exists (
                select 1 from public.profiles pr
                 where pr.id = p_uid
                   and pr.department = c ->> 'department'
                   and pr.role in ('approver', 'admin')
                   and coalesce(pr.is_active, true)
                   and (coalesce(c ->> 'company_code', '') = ''
                        or pr.company = c ->> 'company_code')
              ))
    )
  );
$$;

-- Giliran user: step pertama yang belum "approved" berstatus pending DAN
-- mencantumkan user ini. Sama dengan isMyApprovalTurn (lib/pcApprovalFlow.ts).
create or replace function public.pc_approval_is_my_turn(p_approvals jsonb, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with steps as (
    select e.ord, e.step
      from jsonb_array_elements(
             case when jsonb_typeof(p_approvals) = 'array'
                  then p_approvals else '[]'::jsonb end
           ) with ordinality as e(step, ord)
  ),
  cur as (
    select step from steps
     where steps.step ->> 'status' is distinct from 'approved'
     order by ord
     limit 1
  )
  select coalesce(
    (select cur.step ->> 'status' = 'pending'
            and public.pc_step_is_for_user(cur.step, p_uid)
       from cur),
    false
  );
$$;

-- User tercantum di step yang masih pending (urutan tidak dicek - sama
-- longgarnya dengan containment lama di RLS, urutan dijaga app).
create or replace function public.pc_approvals_has_pending_for(p_approvals jsonb, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(p_approvals) = 'array'
                  then p_approvals else '[]'::jsonb end
           ) s
     where s ->> 'status' = 'pending'
       and public.pc_step_is_for_user(s, p_uid)
  );
$$;

-- User tercantum di jalur approval (status apa pun).
create or replace function public.pc_approvals_include_user(p_approvals jsonb, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from jsonb_array_elements(
             case when jsonb_typeof(p_approvals) = 'array'
                  then p_approvals else '[]'::jsonb end
           ) s
     where public.pc_step_is_for_user(s, p_uid)
  );
$$;

revoke all on function public.pc_step_is_for_user(jsonb, uuid) from public;
revoke all on function public.pc_approval_is_my_turn(jsonb, uuid) from public;
revoke all on function public.pc_approvals_has_pending_for(jsonb, uuid) from public;
revoke all on function public.pc_approvals_include_user(jsonb, uuid) from public;
grant execute on function public.pc_step_is_for_user(jsonb, uuid) to authenticated;
grant execute on function public.pc_approval_is_my_turn(jsonb, uuid) to authenticated;
grant execute on function public.pc_approvals_has_pending_for(jsonb, uuid) to authenticated;
grant execute on function public.pc_approvals_include_user(jsonb, uuid) to authenticated;

-- ============================================================
-- 2. RLS update approver
-- ============================================================

drop policy if exists "petty_cash_pengajuan_update_approver" on public.petty_cash_pengajuan;
create policy "petty_cash_pengajuan_update_approver"
  on public.petty_cash_pengajuan
  for update
  to authenticated
  using (public.pc_approvals_has_pending_for(approvals, auth.uid()))
  with check (true);

drop policy if exists "petty_cash_voucher_update_approver" on public.petty_cash_voucher;
create policy "petty_cash_voucher_update_approver"
  on public.petty_cash_voucher
  for update
  to authenticated
  using (public.pc_approvals_has_pending_for(approvals, auth.uid()))
  with check (true);

drop policy if exists "petty_cash_deklarasi_update_approver" on public.petty_cash_deklarasi;
create policy "petty_cash_deklarasi_update_approver"
  on public.petty_cash_deklarasi
  for update
  to authenticated
  using (public.pc_approvals_has_pending_for(approvals, auth.uid()))
  with check (true);

-- ============================================================
-- 3. Antrian approval (halaman Approval Petty Cash & badge sidebar)
-- ============================================================

create or replace function public.pc_my_turn_doc_ids(p_doc_type text)
returns setof bigint
language sql
stable
security invoker
set search_path = public
as $$
  select x.id from public.petty_cash_pengajuan x
   where p_doc_type = 'pengajuan' and x.status = 'In Approval'
     and public.pc_approval_is_my_turn(x.approvals, auth.uid())
  union all
  select x.id from public.petty_cash_voucher x
   where p_doc_type = 'voucher' and x.status = 'In Approval'
     and public.pc_approval_is_my_turn(x.approvals, auth.uid())
  union all
  select x.id from public.petty_cash_deklarasi x
   where p_doc_type = 'deklarasi' and x.status = 'In Approval'
     and public.pc_approval_is_my_turn(x.approvals, auth.uid());
$$;

revoke all on function public.pc_my_turn_doc_ids(text) from public;
grant execute on function public.pc_my_turn_doc_ids(text) to authenticated;

-- ============================================================
-- 4. Hak ganti metode pencairan Voucher (lihat canManageVoucherPayment,
--    lib/pcPayment.ts)
-- ============================================================

create or replace function public._pc_can_manage_voucher_payment(
  p_voucher public.petty_cash_voucher
)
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
        or p.department in ('General Affair', 'HRGA-HSE', 'Finance')
      )
  )
  or public.pc_approvals_include_user(p_voucher.approvals, auth.uid());
$$;

revoke execute on function public._pc_can_manage_voucher_payment(public.petty_cash_voucher) from public;

-- ============================================================
-- 5. Global search (salinan 0008, bagian Petty Cash pakai helper di atas)
-- ============================================================

create or replace function public.global_search(
  p_query text,
  p_limit int default 5
)
returns table (
  kind text,         -- mr | po | pc_pengajuan | pc_voucher | pc_sub_voucher
                     -- | pc_deklarasi | barang | vendor | user
  id text,
  title text,        -- kode dokumen / nama barang / nama vendor / nama user
  subtitle text,
  status text,
  company text,
  amount numeric,
  created_at timestamptz,
  exact boolean,     -- kode/part number/email persis sama dengan query
  ref text           -- kode utk tautan (vendor: kode_vendor), selain itu null
)
language plpgsql
stable
set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_q text := left(btrim(regexp_replace(coalesce(p_query, ''), '\s+', ' ', 'g')), 100);
  v_limit int := least(greatest(coalesce(p_limit, 5), 1), 10);
  v_esc text;
  v_words text[];
  v_tokens text[];   -- '%kata%' per kata, terpanjang duluan
  v_main text;       -- kata terpanjang (dipakai index trigram)
  v_prefix text;     -- 'query%'
  v_suffix text;     -- '%/kataTerakhir' (nomor urut di akhir kode)
  v_me jsonb;        -- pola "user ini ada di approvals"
  v_role text;
  v_dept text;
  v_company text;
  v_scope text[];    -- null = semua company
  v_pc_all boolean;
  v_people uuid[];   -- user yang namanya cocok (cari dokumen by pemohon)
  v_mr_ids bigint[]; -- MR yang kodenya persis query (utk tampilkan PO-nya)
begin
  if v_uid is null or char_length(v_q) < 2 then
    return;
  end if;

  select p.role, p.department, p.company
    into v_role, v_dept, v_company
    from public.profiles p
   where p.id = v_uid;

  v_scope := case
    when v_company = 'LOURDES' then null
    when v_company in ('GMI', 'GIS') then array[v_company, 'LOURDES']
    when v_company is not null then array[v_company]
    else array[]::text[]
  end;
  v_pc_all := v_role = 'admin'
    or v_dept in ('General Affair', 'HRGA-HSE', 'Finance');
  v_me := jsonb_build_array(jsonb_build_object('userid', v_uid::text));

  -- Escape karakter wildcard LIKE supaya "%" / "_" di query dicari apa adanya.
  v_esc := replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_');
  v_words := string_to_array(v_esc, ' ');
  select coalesce(array_agg('%' || w || '%' order by char_length(w) desc), array[]::text[])
    into v_tokens
    from (select distinct w from unnest(v_words) as w where w <> '' limit 5) s;
  if cardinality(v_tokens) = 0 then
    return;
  end if;
  v_main := v_tokens[1];
  v_prefix := v_esc || '%';
  v_suffix := '%/' || v_words[array_upper(v_words, 1)];

  v_people := array(
    select pr.id from public.profiles pr
     where coalesce(pr.nama, '') ilike all (v_tokens)
     limit 30
  );
  v_mr_ids := array(
    select m.id from public.material_requests m
     where m.kode_mr = upper(v_q)
  );

  -- Material Request
  return query
  select 'mr'::text, m.id::text, m.kode_mr,
         concat_ws(' · ', p.nama, nullif(m.department, '')),
         m.status, m.company_code, null::numeric, m.created_at,
         lower(m.kode_mr) = lower(v_q), null::text
    from public.material_requests m
    left join public.profiles p on p.id = m.userid
   where ((m.kode_mr || ' ' || coalesce(m.remarks, '')) ilike v_main
          and (m.kode_mr || ' ' || coalesce(m.remarks, '')) ilike all (v_tokens)
          or m.userid = any (v_people))
     and (v_scope is null or m.company_code = any (v_scope)
          or m.userid = v_uid or m.approvals @> v_me)
   order by lower(m.kode_mr) = lower(v_q) desc,
            m.kode_mr ilike v_suffix desc,
            m.kode_mr ilike all (v_tokens) desc,
            m.created_at desc
   limit v_limit;

  -- Purchase Order (juga PO dari MR yang kodenya persis diketik)
  return query
  select 'po'::text, po.id::text, po.kode_po,
         coalesce(nullif(po.vendor_details ->> 'nama_vendor', ''), 'Vendor belum dipilih'),
         po.status, po.company_code, po.total_price, po.created_at,
         lower(po.kode_po) = lower(v_q), null::text
    from public.purchase_orders po
   where ((po.kode_po || ' ' || coalesce(po.vendor_details ->> 'nama_vendor', '')
            || ' ' || coalesce(po.vendor_details ->> 'kode_vendor', '')) ilike v_main
          and (po.kode_po || ' ' || coalesce(po.vendor_details ->> 'nama_vendor', '')
            || ' ' || coalesce(po.vendor_details ->> 'kode_vendor', '')) ilike all (v_tokens)
          or po.user_id = any (v_people)
          or po.mr_id = any (v_mr_ids))
     and (v_scope is null or po.company_code = any (v_scope)
          or po.user_id = v_uid or po.approvals @> v_me)
   order by lower(po.kode_po) = lower(v_q) desc,
            po.kode_po ilike v_suffix desc,
            po.kode_po ilike all (v_tokens) desc,
            po.created_at desc
   limit v_limit;

  -- Petty Cash (pengajuan, voucher, sub-voucher, deklarasi digabung 1 grup)
  return query
  with pc as (
    select 'pc_pengajuan'::text as kind, x.id, x.kode_pengajuan as kode,
           x.user_id, x.department, x.status, x.company_code,
           x.total_amount as amount, x.created_at
      from public.petty_cash_pengajuan x
     where (x.kode_pengajuan ilike all (v_tokens) or x.user_id = any (v_people))
       and (x.user_id = v_uid or public.pc_approvals_include_user(x.approvals, v_uid)
            or (v_pc_all and (v_scope is null or x.company_code = any (v_scope))))
    union all
    select 'pc_voucher', x.id, x.kode_voucher, x.user_id, x.department,
           x.status, x.company_code, x.total_amount, x.created_at
      from public.petty_cash_voucher x
     where (x.kode_voucher ilike all (v_tokens) or x.user_id = any (v_people))
       and (x.user_id = v_uid or public.pc_approvals_include_user(x.approvals, v_uid)
            or (v_pc_all and (v_scope is null or x.company_code = any (v_scope))))
    union all
    select 'pc_sub_voucher', s.id, s.kode_sub_voucher, s.user_id, v.department,
           s.status, v.company_code, s.amount, s.created_at
      from public.petty_cash_sub_voucher s
      join public.petty_cash_voucher v on v.id = s.voucher_id
     where (s.kode_sub_voucher ilike all (v_tokens) or s.user_id = any (v_people))
       and (s.user_id = v_uid
            or (v_pc_all and (v_scope is null or v.company_code = any (v_scope))))
    union all
    select 'pc_deklarasi', x.id, x.kode_deklarasi, x.user_id, x.department,
           x.status, x.company_code, x.total_amount, x.created_at
      from public.petty_cash_deklarasi x
     where (x.kode_deklarasi ilike all (v_tokens) or x.user_id = any (v_people))
       and (x.user_id = v_uid or public.pc_approvals_include_user(x.approvals, v_uid)
            or (v_pc_all and (v_scope is null or x.company_code = any (v_scope))))
  )
  select pc.kind, pc.id::text, pc.kode,
         concat_ws(' · ', p.nama, nullif(pc.department, '')),
         pc.status, pc.company_code, pc.amount, pc.created_at,
         lower(pc.kode) = lower(v_q), null::text
    from pc
    left join public.profiles p on p.id = pc.user_id
   order by lower(pc.kode) = lower(v_q) desc,
            pc.kode ilike v_suffix desc,
            pc.kode ilike all (v_tokens) desc,
            pc.created_at desc
   limit v_limit;

  -- Barang
  return query
  select 'barang'::text, b.id::text,
         coalesce(nullif(btrim(b.part_name), ''), b.part_number),
         concat_ws(' · ', b.part_number, nullif(b.category, ''), nullif(b.uom, '')),
         null::text, null::text, null::numeric, b.created_at,
         lower(b.part_number) = lower(v_q), null::text
    from public.barang b
   where (b.part_number || ' ' || coalesce(b.part_name, '')) ilike v_main
     and (b.part_number || ' ' || coalesce(b.part_name, '')) ilike all (v_tokens)
   order by lower(b.part_number) = lower(v_q) desc,
            b.part_number ilike v_prefix desc,
            b.part_name ilike v_prefix desc nulls last,
            char_length(b.part_name),
            b.part_name
   limit v_limit;

  -- Vendor
  return query
  select 'vendor'::text, v.id::text, v.nama_vendor,
         concat_ws(' · ', v.kode_vendor, nullif(v.pic_contact_person, '')),
         null::text, null::text, null::numeric, v.created_at,
         lower(v.kode_vendor) = lower(v_q), v.kode_vendor
    from public.vendors v
   where (v.kode_vendor || ' ' || v.nama_vendor || ' ' || coalesce(v.pic_contact_person, '')) ilike v_main
     and (v.kode_vendor || ' ' || v.nama_vendor || ' ' || coalesce(v.pic_contact_person, '')) ilike all (v_tokens)
   order by lower(v.kode_vendor) = lower(v_q) desc,
            v.nama_vendor ilike v_prefix desc,
            v.nama_vendor
   limit v_limit;

  -- User (khusus admin - sama dengan menu User Management)
  if v_role = 'admin' then
    return query
    select 'user'::text, pr.id::text,
           coalesce(nullif(btrim(pr.nama), ''), pr.email),
           -- NRP ikut ditampilkan: query angka bisa cocok ke NRP.
           concat_ws(' · ', pr.email, nullif(pr.nrp, ''), nullif(pr.department, ''), nullif(pr.company, '')),
           case when not pr.is_active then 'Nonaktif' end,
           pr.company, null::numeric, pr.created_at,
           coalesce(lower(pr.email) = lower(v_q) or lower(pr.nrp) = lower(v_q), false),
           null::text
      from public.profiles pr
     where (coalesce(pr.nama, '') || ' ' || coalesce(pr.email, '') || ' ' || coalesce(pr.nrp, ''))
           ilike all (v_tokens)
     order by coalesce(lower(pr.email) = lower(v_q) or lower(pr.nrp) = lower(v_q), false) desc,
              pr.nama ilike v_prefix desc nulls last,
              pr.is_active desc,
              pr.nama
     limit v_limit;
  end if;
end;
$$;

-- ============================================================
-- 4. global_search_pending
-- ============================================================
-- Status antrian sama dengan halaman approval: MR "Pending Approval", PO
-- "Pending Approval"/"Pending Payment" (fetchMyPendingPoApprovals), Petty
-- Cash "In Approval". `total_mr_po` / `total_pc` = jumlah SEMUA dokumen yang
-- menunggu (bukan cuma yang dikirim), utk tautan "Lihat semua" ke
-- /approval-validation & /petty-cash/approval.

create or replace function public.global_search_pending(p_limit int default 5)
returns table (
  kind text,
  id text,
  title text,
  subtitle text,
  status text,
  company text,
  amount numeric,
  created_at timestamptz,
  total_mr_po bigint,
  total_pc bigint
)
language sql
stable
set search_path = public
as $$
  with me as (
    select auth.uid() as uid,
           jsonb_build_array(jsonb_build_object(
             'userid', auth.uid()::text, 'status', 'pending'
           )) as pat
  ),
  docs as (
    select 'mr'::text as kind, m.id::text as id, m.kode_mr as title,
           m.userid as user_id, m.department, m.status, m.company_code,
           null::numeric as amount, m.created_at, m.approvals
      from public.material_requests m, me
     where m.status = 'Pending Approval' and m.approvals @> me.pat
    union all
    select 'po', po.id::text, po.kode_po, po.user_id,
           po.vendor_details ->> 'nama_vendor', po.status, po.company_code,
           po.total_price, po.created_at, po.approvals
      from public.purchase_orders po, me
     where po.status in ('Pending Approval', 'Pending Payment')
       and po.approvals @> me.pat
    union all
    select 'pc_pengajuan', x.id::text, x.kode_pengajuan, x.user_id,
           x.department, x.status, x.company_code, x.total_amount,
           x.created_at, x.approvals
      from public.petty_cash_pengajuan x, me
     where x.status = 'In Approval' and public.pc_approval_is_my_turn(x.approvals, me.uid)
    union all
    select 'pc_voucher', x.id::text, x.kode_voucher, x.user_id,
           x.department, x.status, x.company_code, x.total_amount,
           x.created_at, x.approvals
      from public.petty_cash_voucher x, me
     where x.status = 'In Approval' and public.pc_approval_is_my_turn(x.approvals, me.uid)
    union all
    select 'pc_deklarasi', x.id::text, x.kode_deklarasi, x.user_id,
           x.department, x.status, x.company_code, x.total_amount,
           x.created_at, x.approvals
      from public.petty_cash_deklarasi x, me
     where x.status = 'In Approval' and public.pc_approval_is_my_turn(x.approvals, me.uid)
  ),
  mine as (
    select d.*,
           count(*) filter (where d.kind in ('mr', 'po')) over () as total_mr_po,
           count(*) filter (where d.kind like 'pc\_%') over () as total_pc
      from docs d, me
     where case when d.kind like 'pc\_%'
                then public.pc_approval_is_my_turn(d.approvals, me.uid)
                else public.approval_is_my_turn(d.approvals, me.uid)
           end
  )
  -- Terbaru di atas - antrian lama yang terbengkalai tidak menutupi yang
  -- baru masuk; daftar lengkap tetap di halaman approval.
  select mine.kind, mine.id, mine.title,
         -- PO: nama vendor; lainnya: pemohon · departemen
         case when mine.kind = 'po'
              then concat_ws(' · ', nullif(mine.department, ''), p.nama)
              else concat_ws(' · ', p.nama, nullif(mine.department, ''))
         end,
         mine.status, mine.company_code, mine.amount, mine.created_at,
         mine.total_mr_po, mine.total_pc
    from mine
    left join public.profiles p on p.id = mine.user_id
   order by mine.created_at desc
   limit least(greatest(coalesce(p_limit, 5), 1), 20);
$$;

revoke all on function public.global_search(text, int) from public;
revoke all on function public.global_search_pending(int) from public;
grant execute on function public.global_search(text, int) to authenticated;
grant execute on function public.global_search_pending(int) to authenticated;

-- ============================================================
-- 6. Budget multi departemen + multi site
-- ============================================================

alter table public.petty_cash_budget
  add column if not exists departments text[] not null default '{}',
  add column if not exists sites text[] not null default '{}';

update public.petty_cash_budget
   set departments = array[department]
 where cardinality(departments) = 0 and coalesce(department, '') <> '';

update public.petty_cash_budget
   set sites = array[site]
 where cardinality(sites) = 0 and coalesce(site, '') <> '';

-- Digantikan cek irisan di trigger bawah.
drop index if exists idx_petty_cash_budget_department_site_company_active;

create index if not exists idx_petty_cash_budget_departments
  on public.petty_cash_budget using gin (departments);
create index if not exists idx_petty_cash_budget_sites
  on public.petty_cash_budget using gin (sites);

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
       and b.company_code is not distinct from new.company_code
       and b.departments && new.departments
       and (b.sites && new.sites
            or (cardinality(b.sites) = 0 and cardinality(new.sites) = 0))
     limit 1;

    if found then
      raise exception 'Kombinasi departemen (%) dan site (%) di perusahaan % sudah dipakai budget aktif "%". Satu kombinasi hanya boleh punya satu budget aktif.',
        v_conflict.depts, coalesce(v_conflict.sites, 'tanpa site'),
        coalesce(new.company_code, '-'), v_conflict.name;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists on_petty_cash_budget_check_scope on public.petty_cash_budget;
create trigger on_petty_cash_budget_check_scope
  before insert or update on public.petty_cash_budget
  for each row execute function public.check_petty_cash_budget_scope();
