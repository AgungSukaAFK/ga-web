-- 0031_pc_approval_template_active.sql
--
-- Template Approval Petty Cash bisa dinonaktifkan/diaktifkan lagi tanpa
-- dihapus (pola sama dengan Budgeting Petty Cash):
--   - template nonaktif tidak dipasang ke dokumen BARU; dokumen yang sudah
--     berjalan tidak berubah (jalur approval-nya sudah disalin saat dibuat),
--   - kombinasi departemen + site + perusahaan milik template nonaktif boleh
--     dipakai template lain. Yang wajib unik hanya kombinasi antar template
--     AKTIF, jadi mengaktifkan lagi template yang bentrok ditolak.
--
-- Jalankan SEKALI lewat SQL Editor Supabase, setelah 0030. Idempotent.

begin;

alter table public.pc_approval_templates
  add column if not exists is_active boolean not null default true;

-- Salinan status template di tiap rule, supaya keunikannya bisa dijaga
-- partial unique index. Diisi trigger, bukan dari client.
alter table public.pc_approval_template_auto_rules
  add column if not exists is_active boolean not null default true;

update public.pc_approval_template_auto_rules r
   set is_active = t.is_active
  from public.pc_approval_templates t
 where t.id = r.template_id
   and r.is_active is distinct from t.is_active;

create unique index if not exists idx_pc_auto_rules_active_scope
  on public.pc_approval_template_auto_rules
  (department, site, company_code, approval_type)
  where is_active;

alter table public.pc_approval_template_auto_rules
  drop constraint if exists pc_approval_template_auto_rules_dept_site_company_type_key;

create or replace function public.set_pc_auto_rule_active()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select t.is_active into new.is_active
    from public.pc_approval_templates t
   where t.id = new.template_id;
  -- Template tidak ditemukan: biarkan foreign key yang menolak.
  new.is_active := coalesce(new.is_active, true);
  return new;
end;
$$;

drop trigger if exists on_pc_auto_rule_set_active on public.pc_approval_template_auto_rules;
create trigger on_pc_auto_rule_set_active
  before insert or update on public.pc_approval_template_auto_rules
  for each row execute function public.set_pc_auto_rule_active();

create or replace function public.sync_pc_auto_rules_active()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.pc_approval_template_auto_rules
     set is_active = new.is_active
   where template_id = new.id;
  return null;
end;
$$;

drop trigger if exists on_pc_approval_template_sync_active on public.pc_approval_templates;
create trigger on_pc_approval_template_sync_active
  after update of is_active on public.pc_approval_templates
  for each row
  when (old.is_active is distinct from new.is_active)
  execute function public.sync_pc_auto_rules_active();

create or replace function public.resolve_pc_auto_template(
  p_department text,
  p_site text,
  p_company_code text,
  p_approval_type text default 'Approval Pengajuan'
)
returns table (template_id bigint, template_name text, approval_path jsonb)
language sql
security definer
set search_path = public
as $$
  select t.id, t.template_name, t.approval_path
  from public.pc_approval_template_auto_rules r
  join public.pc_approval_templates t on t.id = r.template_id
  where t.is_active
    and r.department = p_department
    and r.site is not distinct from p_site
    and r.company_code is not distinct from p_company_code
    and r.approval_type = p_approval_type
  limit 1;
$$;

commit;
