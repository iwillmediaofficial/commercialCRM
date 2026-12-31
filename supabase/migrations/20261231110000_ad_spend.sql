-- ---------------------------------------------------------------------------
-- Ad spend vs leads report, phase 2: ad spend per campaign.
--
-- * ad_spend: one record per campaign for one day or part of one month (never two
--   months). Amount before GST, GST separate. Two records of one campaign can't
--   overlap (database rule), so the same spend can't be counted twice.
-- * Meta Ads Manager file import: import_ad_spend() checks every row first
--   (dry run), then saves all or nothing. Re-importing a file updates the same
--   days instead of adding them again. Each import can be undone.
-- * ad_campaign_aliases: campaign names from Meta files, remembered per campaign.
-- ---------------------------------------------------------------------------

create table if not exists public.ad_spend_imports (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  file_name text not null check (length(file_name) between 1 and 200),
  rows_in_file int not null default 0,
  added int not null default 0,
  updated int not null default 0,
  unchanged int not null default 0,
  total_amount numeric(14,2) not null default 0,
  undone_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ad_spend_imports_ws_idx on public.ad_spend_imports(workspace_id, created_at desc);
create index if not exists ad_spend_imports_created_by_idx on public.ad_spend_imports(created_by);

create table if not exists public.ad_spend (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null,
  start_date date not null,
  end_date date not null,
  amount numeric(12,2) not null check (amount >= 0 and amount <= 100000000),
  gst numeric(12,2) not null default 0 check (gst >= 0 and gst <= 100000000),
  entry_source text not null default 'typed' check (entry_source in ('typed', 'meta_file', 'meta_sync')),
  import_id uuid references public.ad_spend_imports(id) on delete set null,
  notes text check (notes is null or length(notes) <= 500),
  recorded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, campaign_id) references public.ad_campaigns(workspace_id, id),
  check (end_date >= start_date),
  check (date_trunc('month', start_date) = date_trunc('month', end_date)),
  constraint ad_spend_no_overlap exclude using gist (
    campaign_id with =, daterange(start_date, end_date, '[]') with &&)
);
create index if not exists ad_spend_ws_idx on public.ad_spend(workspace_id, start_date);
create index if not exists ad_spend_import_idx on public.ad_spend(import_id);
create index if not exists ad_spend_recorded_by_idx on public.ad_spend(recorded_by);
create or replace trigger ad_spend_updated_at before update on public.ad_spend
  for each row execute function private.set_updated_at();

-- No spend in the future (India date); a hand edit detaches the row from its import.
create or replace function private.ad_spend_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.end_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'Spend can''t be entered for a date in the future.' using errcode = 'P0001';
  end if;
  if coalesce(current_setting('app.ad_import', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      new.entry_source := 'typed';
      new.import_id := null;
    else
      new.import_id := null;
    end if;
    new.recorded_by := coalesce((select auth.uid()), new.recorded_by);
  end if;
  return new;
end;
$$;
create or replace trigger ad_spend_rules before insert or update on public.ad_spend
  for each row execute function private.ad_spend_rules();

alter table public.ad_spend enable row level security;
create policy ad_spend_read on public.ad_spend for select to authenticated
  using (public.can_view_ad_reports(workspace_id));
create policy ad_spend_insert on public.ad_spend for insert to authenticated
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_spend_update on public.ad_spend for update to authenticated
  using (public.can_admin_write(workspace_id, 'leads'))
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_spend_delete on public.ad_spend for delete to authenticated
  using (public.can_admin_write(workspace_id, 'leads'));
grant select, insert, update, delete on public.ad_spend to authenticated;

alter table public.ad_spend_imports enable row level security;
create policy ad_spend_imports_read on public.ad_spend_imports for select to authenticated
  using (public.can_view_ad_reports(workspace_id));
grant select on public.ad_spend_imports to authenticated;

-- What each import did, so it can be undone exactly.
create table if not exists public.ad_spend_import_changes (
  id bigint generated always as identity primary key,
  import_id uuid not null references public.ad_spend_imports(id) on delete cascade,
  spend_id uuid not null,
  action text not null check (action in ('added', 'updated')),
  old_amount numeric(12,2),
  old_gst numeric(12,2),
  old_import_id uuid,
  old_source text,
  old_recorded_by uuid
);
create index if not exists ad_spend_import_changes_idx on public.ad_spend_import_changes(import_id);
alter table public.ad_spend_import_changes enable row level security;
-- No direct access: used only inside the functions below.

create table if not exists public.ad_campaign_aliases (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  alias text not null check (length(alias) between 1 and 300),
  campaign_id uuid not null,
  primary key (workspace_id, alias),
  foreign key (workspace_id, campaign_id) references public.ad_campaigns(workspace_id, id) on delete cascade
);
create index if not exists ad_campaign_aliases_campaign_idx on public.ad_campaign_aliases(workspace_id, campaign_id);
alter table public.ad_campaign_aliases enable row level security;
create policy ad_campaign_aliases_read on public.ad_campaign_aliases for select to authenticated
  using (public.can_view_ad_reports(workspace_id));
grant select on public.ad_campaign_aliases to authenticated;

-- The guard from phase 1 also checks spend now.
create or replace function private.ad_campaign_delete_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.workspaces where id = old.workspace_id) then return old; end if;
  if exists (select 1 from public.leads where ad_campaign_id = old.id)
     or exists (select 1 from public.ad_lead_removed where campaign_id = old.id) then
    raise exception 'This campaign has leads. Turn it off instead of deleting it.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.ad_spend where campaign_id = old.id) then
    raise exception 'This campaign has ad spend. Turn it off instead of deleting it.' using errcode = 'P0001';
  end if;
  -- Its lead sources go back to "not set", so they show up in the Data checks.
  delete from public.ad_lead_routes where campaign_id = old.id;
  return old;
end;
$$;

-- ---------------------------------------------------------------------------
-- Import from a Meta Ads Manager file.
-- p_rows: [{ "row": 2, "campaign_id": "...", "alias": "Sofa sale - Leads", "start": "2026-11-01",
--            "end": "2026-11-01", "amount": 1234.5 }]
-- Rows for the same campaign and dates (ad sets, ads) are added together first.
-- p_gst_rate: GST % Meta charged on top (18), or 0.
-- Returns { ok, problems[], added, updated, unchanged, total, import_id }.
-- Nothing is saved when p_dry_run or when there is any problem.
-- ---------------------------------------------------------------------------
create or replace function public.import_ad_spend(
  p_workspace_id uuid, p_file_name text, p_rows jsonb, p_gst_rate numeric default 0, p_dry_run boolean default true)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  g record;
  ex public.ad_spend;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_problems jsonb := '[]'::jsonb;
  v_added int := 0;
  v_updated int := 0;
  v_unchanged int := 0;
  v_total numeric := 0;
  v_import uuid;
  v_gst numeric;
  v_id uuid;
  v_rate numeric := coalesce(p_gst_rate, 0);
begin
  if not public.can_admin_write(p_workspace_id, 'leads') then
    raise exception 'Only owners and admins can import ad spend.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no spend rows.' using errcode = 'P0001';
  end if;
  if jsonb_array_length(p_rows) > 20000 then
    raise exception 'Up to 20,000 rows per file. Export a shorter date range.' using errcode = 'P0001';
  end if;
  if v_rate < 0 or v_rate > 28 then
    raise exception 'GST rate looks wrong.' using errcode = 'P0001';
  end if;

  -- Row-level checks.
  select coalesce(jsonb_agg(p), '[]'::jsonb) into v_problems from (
    select jsonb_build_object('row', x.value -> 'row', 'reason', case
      when x.value ->> 'campaign_id' is null then 'No campaign picked for "' || coalesce(x.value ->> 'alias', '') || '"'
      when not exists (select 1 from public.ad_campaigns c where c.workspace_id = p_workspace_id
                       and c.id::text = x.value ->> 'campaign_id') then 'Campaign not found'
      when (x.value ->> 'start') is null or (x.value ->> 'end') is null then 'No date'
      when (x.value ->> 'end')::date < (x.value ->> 'start')::date then 'End date is before start date'
      when date_trunc('month', (x.value ->> 'start')::date) <> date_trunc('month', (x.value ->> 'end')::date)
        then 'Covers two months. Export by day or by month.'
      when (x.value ->> 'end')::date > v_today then 'Date is in the future'
      when (x.value ->> 'amount') is null or (x.value ->> 'amount')::numeric < 0 then 'Amount spent is missing'
    end) p
    from jsonb_array_elements(p_rows) x
  ) q where q.p ->> 'reason' is not null;

  if jsonb_array_length(v_problems) = 0 then
    for g in
      select (x.value ->> 'campaign_id')::uuid campaign_id, (x.value ->> 'start')::date s, (x.value ->> 'end')::date e,
             round(sum((x.value ->> 'amount')::numeric), 2) amount,
             jsonb_agg(x.value -> 'row') rows_in
      from jsonb_array_elements(p_rows) x
      group by 1, 2, 3
      order by 1, 2, 3
    loop
      v_gst := round(g.amount * v_rate / 100, 2);
      v_total := v_total + g.amount;
      select * into ex from public.ad_spend
      where campaign_id = g.campaign_id and start_date = g.s and end_date = g.e;
      if ex.id is not null then
        if ex.amount = g.amount and ex.gst = v_gst then
          v_unchanged := v_unchanged + 1;
        else
          v_updated := v_updated + 1;
        end if;
      elsif exists (select 1 from public.ad_spend where campaign_id = g.campaign_id
                    and daterange(start_date, end_date, '[]') && daterange(g.s, g.e, '[]')) then
        v_problems := v_problems || jsonb_build_object('row', g.rows_in -> 0, 'reason',
          'Spend is already entered for part of ' || to_char(g.s, 'DD Mon YYYY') ||
          case when g.e <> g.s then ' to ' || to_char(g.e, 'DD Mon YYYY') else '' end ||
          ' for this campaign in a different date range. Delete that entry or export the same way as before.');
      else
        v_added := v_added + 1;
      end if;
    end loop;
  end if;

  if p_dry_run or jsonb_array_length(v_problems) > 0 then
    return jsonb_build_object('ok', jsonb_array_length(v_problems) = 0, 'problems', v_problems,
      'added', v_added, 'updated', v_updated, 'unchanged', v_unchanged, 'total', v_total);
  end if;

  -- Save everything.
  insert into public.ad_spend_imports (workspace_id, file_name, rows_in_file, added, updated, unchanged, total_amount, created_by)
  values (p_workspace_id, left(coalesce(nullif(btrim(p_file_name), ''), 'Meta file'), 200), jsonb_array_length(p_rows),
          v_added, v_updated, v_unchanged, v_total, (select auth.uid()))
  returning id into v_import;

  perform set_config('app.ad_import', 'on', true);
  for g in
    select (x.value ->> 'campaign_id')::uuid campaign_id, (x.value ->> 'start')::date s, (x.value ->> 'end')::date e,
           round(sum((x.value ->> 'amount')::numeric), 2) amount
    from jsonb_array_elements(p_rows) x
    group by 1, 2, 3
  loop
    v_gst := round(g.amount * v_rate / 100, 2);
    select * into ex from public.ad_spend
    where campaign_id = g.campaign_id and start_date = g.s and end_date = g.e;
    if ex.id is not null then
      if not (ex.amount = g.amount and ex.gst = v_gst) then
        insert into public.ad_spend_import_changes (import_id, spend_id, action, old_amount, old_gst, old_import_id, old_source, old_recorded_by)
        values (v_import, ex.id, 'updated', ex.amount, ex.gst, ex.import_id, ex.entry_source, ex.recorded_by);
        update public.ad_spend
        set amount = g.amount, gst = v_gst, entry_source = 'meta_file', import_id = v_import, recorded_by = (select auth.uid())
        where id = ex.id;
      end if;
    else
      insert into public.ad_spend (workspace_id, campaign_id, start_date, end_date, amount, gst, entry_source, import_id, recorded_by)
      values (p_workspace_id, g.campaign_id, g.s, g.e, g.amount, v_gst, 'meta_file', v_import, (select auth.uid()))
      returning id into v_id;
      insert into public.ad_spend_import_changes (import_id, spend_id, action) values (v_import, v_id, 'added');
    end if;
  end loop;
  perform set_config('app.ad_import', 'off', true);

  -- Remember the file's campaign names.
  insert into public.ad_campaign_aliases (workspace_id, alias, campaign_id)
  select distinct on (lower(btrim(x.value ->> 'alias'))) p_workspace_id, lower(btrim(x.value ->> 'alias')), (x.value ->> 'campaign_id')::uuid
  from jsonb_array_elements(p_rows) x
  where coalesce(btrim(x.value ->> 'alias'), '') <> ''
  on conflict (workspace_id, alias) do update set campaign_id = excluded.campaign_id;

  return jsonb_build_object('ok', true, 'problems', '[]'::jsonb, 'added', v_added, 'updated', v_updated,
    'unchanged', v_unchanged, 'total', v_total, 'import_id', v_import);
end;
$$;
revoke execute on function public.import_ad_spend(uuid, text, jsonb, numeric, boolean) from public, anon;
grant execute on function public.import_ad_spend(uuid, text, jsonb, numeric, boolean) to authenticated;

-- Undo an import: remove the rows it added, put back the amounts it changed.
-- Refused when a row was changed again later (by hand or by a newer import).
create or replace function public.undo_ad_spend_import(p_import_id uuid)
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  imp public.ad_spend_imports;
  c record;
  v_count int := 0;
begin
  select * into imp from public.ad_spend_imports where id = p_import_id for update;
  if imp.id is null or not public.can_admin_write(imp.workspace_id, 'leads') then
    raise exception 'Import not found.' using errcode = 'P0001';
  end if;
  if imp.undone_at is not null then
    raise exception 'This import is already undone.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.ad_spend_import_changes ch
    left join public.ad_spend s on s.id = ch.spend_id
    where ch.import_id = imp.id and (s.id is null or s.import_id is distinct from imp.id)
  ) then
    raise exception 'Some of these rows were changed or deleted after the import. Undo the newer import first, or fix the rows by hand.' using errcode = 'P0001';
  end if;

  perform set_config('app.ad_import', 'on', true);
  for c in select * from public.ad_spend_import_changes where import_id = imp.id order by id desc loop
    if c.action = 'added' then
      delete from public.ad_spend where id = c.spend_id;
    else
      update public.ad_spend
      set amount = c.old_amount, gst = c.old_gst, import_id = c.old_import_id,
          entry_source = c.old_source, recorded_by = c.old_recorded_by
      where id = c.spend_id;
    end if;
    v_count := v_count + 1;
  end loop;
  perform set_config('app.ad_import', 'off', true);

  update public.ad_spend_imports set undone_at = now() where id = imp.id;
  return v_count;
end;
$$;
revoke execute on function public.undo_ad_spend_import(uuid) from public, anon;
grant execute on function public.undo_ad_spend_import(uuid) to authenticated;
