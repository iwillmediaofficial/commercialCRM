-- ---------------------------------------------------------------------------
-- Ad spend vs leads report, phase 1: campaigns, lead tagging, real lead dates.
--
-- * ad_campaigns: the company's own ad campaigns (name, platform, optional branch).
-- * ad_lead_routes: each lead link (optionally one Sheet tab of it), lead form
--   and import batch points to one campaign, or is marked "Not from ads"
--   (campaign_id null).
-- * leads.lead_date: when the lead really arrived (Meta date for imports).
-- * leads.ad_campaign_id: filled from the routes when a lead comes in; owners
--   and admins can change it (written to the lead's timeline). A route change
--   re-tags the leads of that origin that nobody changed by hand.
-- * ad_lead_removed: a counted record per deleted ad lead (no names/phones),
--   so lead totals never quietly drop.
-- * workspace_members.can_view_ad_reports: staff permission for the report.
-- ---------------------------------------------------------------------------

create extension if not exists btree_gist with schema extensions;

create table if not exists public.ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  platform text not null default 'meta' check (platform in ('meta', 'google', 'other')),
  branch_id uuid,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, branch_id) references public.branches(workspace_id, id)
);
create unique index if not exists ad_campaigns_name_uq on public.ad_campaigns(workspace_id, lower(btrim(name)));
create index if not exists ad_campaigns_branch_idx on public.ad_campaigns(workspace_id, branch_id);
create index if not exists ad_campaigns_created_by_idx on public.ad_campaigns(created_by);
create or replace trigger ad_campaigns_updated_at before update on public.ad_campaigns
  for each row execute function private.set_updated_at();

-- Staff permission.
alter table public.workspace_members
  add column if not exists can_view_ad_reports boolean not null default false;

create or replace function public.can_view_ad_reports(ws uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.workspace_has_module(ws, 'leads') and (
    public.is_workspace_admin(ws) or public.is_platform_admin()
    or coalesce((select m.can_view_ad_reports from public.workspace_members m
                 where m.workspace_id = ws and m.user_id = (select auth.uid()) and m.is_active), false)
  );
$$;
revoke execute on function public.can_view_ad_reports(uuid) from public, anon;
grant execute on function public.can_view_ad_reports(uuid) to authenticated;

alter table public.ad_campaigns enable row level security;
-- Every member may read campaign names (needed for the Campaign field on a lead).
create policy ad_campaigns_read on public.ad_campaigns for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy ad_campaigns_insert on public.ad_campaigns for insert to authenticated
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_campaigns_update on public.ad_campaigns for update to authenticated
  using (public.can_admin_write(workspace_id, 'leads'))
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_campaigns_delete on public.ad_campaigns for delete to authenticated
  using (public.can_admin_write(workspace_id, 'leads'));
grant select, insert, update, delete on public.ad_campaigns to authenticated;

-- ---------------------------------------------------------------------------
-- Routes: origin -> campaign (null campaign = "Not from ads").
-- ---------------------------------------------------------------------------
create table if not exists public.ad_lead_routes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  origin_kind text not null check (origin_kind in ('link', 'form', 'import')),
  origin_id uuid not null,
  tab text not null default '' check (length(tab) <= 200), -- lower-cased Sheet tab, '' = whole origin
  campaign_id uuid,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (origin_kind = 'link' or tab = ''),
  foreign key (workspace_id, campaign_id) references public.ad_campaigns(workspace_id, id)
);
create unique index if not exists ad_lead_routes_uq on public.ad_lead_routes(workspace_id, origin_kind, origin_id, tab);
create index if not exists ad_lead_routes_campaign_idx on public.ad_lead_routes(workspace_id, campaign_id);
create index if not exists ad_lead_routes_updated_by_idx on public.ad_lead_routes(updated_by);

alter table public.ad_lead_routes enable row level security;
create policy ad_lead_routes_read on public.ad_lead_routes for select to authenticated
  using (public.is_workspace_admin(workspace_id) or public.can_view_ad_reports(workspace_id));
grant select on public.ad_lead_routes to authenticated;
-- Writes only through set_ad_lead_route().

-- ---------------------------------------------------------------------------
-- Lead columns.
-- ---------------------------------------------------------------------------
alter table public.leads
  add column if not exists lead_date timestamptz,
  add column if not exists ad_campaign_id uuid,
  add column if not exists ad_campaign_manual boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'leads_ad_campaign_fk') then
    alter table public.leads add constraint leads_ad_campaign_fk
      foreign key (workspace_id, ad_campaign_id) references public.ad_campaigns(workspace_id, id);
  end if;
end $$;

-- "9 Oct 2026, 5:27 pm" (the import's Lead date answer, India time) -> timestamptz
create or replace function private.parse_lead_date(p text)
returns timestamptz
language plpgsql stable
set search_path = ''
as $$
declare
  v text := btrim(replace(replace(coalesce(p, ''), chr(8239), ' '), chr(160), ' '));
begin
  if v = '' then return null; end if;
  begin
    if v ~ '^\d{4}-\d\d-\d\d' then
      return v::timestamptz;
    end if;
    return (to_timestamp(v, 'FMDD Mon YYYY, FMHH12:MI am')::timestamp) at time zone 'Asia/Kolkata';
  exception when others then
    begin
      return (to_timestamp(v, 'FMDD Mon YYYY')::timestamp) at time zone 'Asia/Kolkata';
    exception when others then
      return null;
    end;
  end;
end;
$$;
revoke execute on function private.parse_lead_date(text) from public, anon;

-- Back-fill: created time, or the Meta date for imported leads (never in the future,
-- never later than the import itself).
alter table public.leads disable trigger user;
update public.leads l
set lead_date = case when l.import_id is not null
  then coalesce(least(private.parse_lead_date(l.form_answers ->> 'Lead date'), l.created_at), l.created_at)
  else l.created_at end
where l.lead_date is null;
alter table public.leads enable trigger user;

alter table public.leads alter column lead_date set default now();
alter table public.leads alter column lead_date set not null;
create index if not exists leads_lead_date_idx on public.leads(workspace_id, lead_date);
create index if not exists leads_ad_campaign_idx on public.leads(workspace_id, ad_campaign_id, lead_date);

-- The campaign for a lead from its origin. has_route = a route exists (null campaign = "Not from ads").
create or replace function private.ad_route_for(
  p_ws uuid, p_link uuid, p_import uuid, p_form uuid, p_campaign_details text,
  out has_route boolean, out route_campaign uuid)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_tab text := lower(coalesce(private.sheet_tab_of(p_campaign_details), ''));
begin
  has_route := false;
  if p_link is not null then
    if v_tab <> '' then
      select true, r.campaign_id into has_route, route_campaign from public.ad_lead_routes r
      where r.workspace_id = p_ws and r.origin_kind = 'link' and r.origin_id = p_link and r.tab = v_tab;
      if has_route then return; end if;
    end if;
    select true, r.campaign_id into has_route, route_campaign from public.ad_lead_routes r
    where r.workspace_id = p_ws and r.origin_kind = 'link' and r.origin_id = p_link and r.tab = '';
    has_route := coalesce(has_route, false);
    return;
  end if;
  if p_import is not null then
    select true, r.campaign_id into has_route, route_campaign from public.ad_lead_routes r
    where r.workspace_id = p_ws and r.origin_kind = 'import' and r.origin_id = p_import;
    has_route := coalesce(has_route, false);
    return;
  end if;
  if p_form is not null then
    select true, r.campaign_id into has_route, route_campaign from public.ad_lead_routes r
    where r.workspace_id = p_ws and r.origin_kind = 'form' and r.origin_id = p_form;
    has_route := coalesce(has_route, false);
  end if;
end;
$$;
revoke execute on function private.ad_route_for(uuid, uuid, uuid, uuid, text) from public, anon;

-- Lead rules for the report.
create or replace function private.lead_ad_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
  v_retag boolean := coalesce(current_setting('app.ad_retag', true), '') = 'on';
  v_old text;
  v_new text;
begin
  if tg_op = 'INSERT' then
    -- Imported Meta leads: the date from the file (kept in the "Lead date" answer).
    if new.import_id is not null and new.form_answers ? 'Lead date' then
      new.lead_date := coalesce(private.parse_lead_date(new.form_answers ->> 'Lead date'), new.lead_date);
    end if;
    if new.lead_date is null or new.lead_date > now() then
      new.lead_date := now();
    end if;
    if new.ad_campaign_id is not null then
      new.ad_campaign_manual := true;
    else
      new.ad_campaign_manual := false;
      select * into r from private.ad_route_for(new.workspace_id, new.lead_link_id, new.import_id, new.form_id, new.campaign_details);
      if r.has_route then
        new.ad_campaign_id := r.route_campaign;
      end if;
    end if;
    return new;
  end if;

  -- UPDATE: the arrival date never changes.
  new.lead_date := old.lead_date;
  if new.ad_campaign_id is distinct from old.ad_campaign_id and not v_retag then
    if (select auth.uid()) is not null and not public.is_workspace_admin(new.workspace_id) then
      raise exception 'Only owners and admins can change a lead''s campaign.' using errcode = 'P0001';
    end if;
    new.ad_campaign_manual := true;
    select name into v_old from public.ad_campaigns where id = old.ad_campaign_id;
    select name into v_new from public.ad_campaigns where id = new.ad_campaign_id;
    insert into public.lead_activities (workspace_id, lead_id, kind, body, details, created_by)
    values (new.workspace_id, new.id, 'campaign',
            'Campaign changed from ' || coalesce(v_old, 'Not from ads') || ' to ' || coalesce(v_new, 'Not from ads'),
            jsonb_build_object('from', old.ad_campaign_id, 'to', new.ad_campaign_id), (select auth.uid()));
  elsif not v_retag then
    new.ad_campaign_manual := old.ad_campaign_manual;
  end if;
  return new;
end;
$$;
create or replace trigger leads_ad_rules before insert or update of lead_date, ad_campaign_id, ad_campaign_manual on public.leads
  for each row execute function private.lead_ad_rules();

alter table public.lead_activities drop constraint if exists lead_activities_kind_check;
alter table public.lead_activities add constraint lead_activities_kind_check
  check (kind in ('remark', 'call', 'whatsapp', 'meeting', 'created', 'stage', 'assigned',
                  'follow_up', 'converted', 'answers', 'campaign'));

-- ---------------------------------------------------------------------------
-- Deleted ad leads keep a counted record.
-- ---------------------------------------------------------------------------
create table if not exists public.ad_lead_removed (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  campaign_id uuid not null,
  lead_date timestamptz not null,
  stage text not null,
  lost_reason text,
  value numeric(12,2),
  removed_by uuid references auth.users(id) on delete set null,
  removed_at timestamptz not null default now(),
  foreign key (workspace_id, campaign_id) references public.ad_campaigns(workspace_id, id) on delete cascade
);
create index if not exists ad_lead_removed_idx on public.ad_lead_removed(workspace_id, campaign_id, lead_date);
create index if not exists ad_lead_removed_by_idx on public.ad_lead_removed(removed_by);
alter table public.ad_lead_removed enable row level security;
create policy ad_lead_removed_read on public.ad_lead_removed for select to authenticated
  using (public.can_view_ad_reports(workspace_id));
grant select on public.ad_lead_removed to authenticated;

create or replace function private.lead_ad_removed()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if old.ad_campaign_id is null then return old; end if;
  -- Undoing an import removes untouched imported leads: a mistake undone, not a lead lost.
  if old.import_id is not null and old.stage = 'new' and old.first_contacted_at is null then return old; end if;
  -- Company being deleted: nothing to keep.
  if not exists (select 1 from public.workspaces where id = old.workspace_id) then return old; end if;
  if not exists (select 1 from public.ad_campaigns where id = old.ad_campaign_id) then return old; end if;
  insert into public.ad_lead_removed (workspace_id, campaign_id, lead_date, stage, lost_reason, value, removed_by)
  values (old.workspace_id, old.ad_campaign_id, old.lead_date, old.stage, old.lost_reason, old.value, (select auth.uid()));
  return old;
end;
$$;
create or replace trigger leads_ad_removed after delete on public.leads
  for each row execute function private.lead_ad_removed();

-- A campaign that has leads, removed leads or spend can't be deleted (turn it off instead).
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
  -- Its lead sources go back to "not set", so they show up in the Data checks.
  delete from public.ad_lead_routes where campaign_id = old.id;
  return old;
end;
$$;
create or replace trigger ad_campaigns_delete_guard before delete on public.ad_campaigns
  for each row execute function private.ad_campaign_delete_guard();

-- ---------------------------------------------------------------------------
-- Set a route (owners/admins). Re-tags that origin's leads nobody changed by hand.
-- p_campaign null + p_clear false = "Not from ads"; p_clear true = remove the route.
-- ---------------------------------------------------------------------------
create or replace function public.set_ad_lead_route(
  p_workspace_id uuid, p_kind text, p_origin_id uuid, p_tab text, p_campaign_id uuid, p_clear boolean default false)
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tab text := lower(btrim(coalesce(p_tab, '')));
  v_ok boolean;
  v_count int := 0;
  l record;
  r record;
begin
  if not public.can_admin_write(p_workspace_id, 'leads') then
    raise exception 'Only owners and admins can set campaigns.' using errcode = 'P0001';
  end if;
  if p_kind not in ('link', 'form', 'import') then
    raise exception 'Unknown lead source.' using errcode = 'P0001';
  end if;
  if p_kind <> 'link' then v_tab := ''; end if;
  v_ok := case p_kind
    when 'link' then exists (select 1 from public.lead_links where id = p_origin_id and workspace_id = p_workspace_id)
    when 'form' then exists (select 1 from public.lead_forms where id = p_origin_id and workspace_id = p_workspace_id)
    else exists (select 1 from public.lead_imports where id = p_origin_id and workspace_id = p_workspace_id) end;
  if not v_ok then
    raise exception 'That lead source was not found.' using errcode = 'P0001';
  end if;
  if p_campaign_id is not null and not exists (
    select 1 from public.ad_campaigns where id = p_campaign_id and workspace_id = p_workspace_id) then
    raise exception 'That campaign was not found.' using errcode = 'P0001';
  end if;

  if p_clear then
    delete from public.ad_lead_routes
    where workspace_id = p_workspace_id and origin_kind = p_kind and origin_id = p_origin_id and tab = v_tab;
  else
    insert into public.ad_lead_routes (workspace_id, origin_kind, origin_id, tab, campaign_id, updated_by)
    values (p_workspace_id, p_kind, p_origin_id, v_tab, p_campaign_id, (select auth.uid()))
    on conflict (workspace_id, origin_kind, origin_id, tab)
    do update set campaign_id = excluded.campaign_id, updated_by = excluded.updated_by, updated_at = now();
  end if;

  -- Re-tag this origin's leads (not the ones changed by hand).
  perform set_config('app.ad_retag', 'on', true);
  for l in
    select id, lead_link_id, import_id, form_id, campaign_details, ad_campaign_id from public.leads
    where workspace_id = p_workspace_id and not ad_campaign_manual
      and case p_kind when 'link' then lead_link_id = p_origin_id
                      when 'import' then import_id = p_origin_id and lead_link_id is null
                      else form_id = p_origin_id and import_id is null and lead_link_id is null end
  loop
    select * into r from private.ad_route_for(p_workspace_id, l.lead_link_id, l.import_id, l.form_id, l.campaign_details);
    if (case when r.has_route then r.route_campaign else null end) is distinct from l.ad_campaign_id then
      update public.leads set ad_campaign_id = case when r.has_route then r.route_campaign else null end where id = l.id;
      v_count := v_count + 1;
    end if;
  end loop;
  perform set_config('app.ad_retag', 'off', true);
  return v_count;
end;
$$;
revoke execute on function public.set_ad_lead_route(uuid, text, uuid, text, uuid, boolean) from public, anon;
grant execute on function public.set_ad_lead_route(uuid, text, uuid, text, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Lead sources with their campaign, for the Campaigns page and the Data checks.
-- One row per link, per Sheet tab seen on a link's leads, per form, per import.
-- ---------------------------------------------------------------------------
create or replace function public.ad_lead_sources(p_workspace_id uuid)
returns table (kind text, origin_id uuid, tab text, name text, leads bigint,
               routed boolean, campaign_id uuid, untagged bigint, created_at timestamptz)
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not public.can_view_ad_reports(p_workspace_id) then
    return;
  end if;
  return query
  with src as (
    select 'link'::text k, k.id oid, ''::text t, k.name n, k.created_at c
    from public.lead_links k where k.workspace_id = p_workspace_id
    union all
    select 'link', x.lead_link_id, x.tab, min(x.tab_name), min(x.created_at)
    from (select l.lead_link_id, lower(private.sheet_tab_of(l.campaign_details)) tab,
                 private.sheet_tab_of(l.campaign_details) tab_name, l.created_at
          from public.leads l
          where l.workspace_id = p_workspace_id and l.lead_link_id is not null
            and l.campaign_details like '%Sheet tab:%') x
    where x.tab is not null and x.tab <> ''
    group by x.lead_link_id, x.tab
    union all
    select 'form', f.id, '', f.title, f.created_at from public.lead_forms f where f.workspace_id = p_workspace_id
    union all
    select 'import', i.id, '', i.file_name, i.created_at from public.lead_imports i
    where i.workspace_id = p_workspace_id and i.imported > 0 and i.undone_at is null
  )
  select s.k, s.oid, s.t, s.n,
    (select count(*) from public.leads l where l.workspace_id = p_workspace_id and case s.k
       when 'link' then l.lead_link_id = s.oid and (s.t = '' or lower(coalesce(private.sheet_tab_of(l.campaign_details), '')) = s.t)
       when 'import' then l.import_id = s.oid and l.lead_link_id is null
       else l.form_id = s.oid and l.import_id is null and l.lead_link_id is null end),
    r.id is not null, r.campaign_id,
    (select count(*) from public.leads l where l.workspace_id = p_workspace_id and l.ad_campaign_id is null
       and not l.ad_campaign_manual
       and not (private.ad_route_for(p_workspace_id, l.lead_link_id, l.import_id, l.form_id, l.campaign_details)).has_route
       and case s.k
       when 'link' then l.lead_link_id = s.oid and (s.t = '' or lower(coalesce(private.sheet_tab_of(l.campaign_details), '')) = s.t)
       when 'import' then l.import_id = s.oid and l.lead_link_id is null
       else l.form_id = s.oid and l.import_id is null and l.lead_link_id is null end),
    s.c
  from src s
  left join public.ad_lead_routes r
    on r.workspace_id = p_workspace_id and r.origin_kind = s.k and r.origin_id = s.oid and r.tab = s.t
  order by s.c desc;
end;
$$;
revoke execute on function public.ad_lead_sources(uuid) from public, anon;
grant execute on function public.ad_lead_sources(uuid) to authenticated;
