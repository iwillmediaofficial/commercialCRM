-- ---------------------------------------------------------------------------
-- Ad spend vs leads report, phases 3 and 4: the numbers and the forecast.
--
-- ad_report() is the only place the report's numbers are worked out. The page,
-- the Excel file and the PDF all show what it returns.
--
-- Counting rules:
-- * A lead counts in the month it arrived (lead_date, India time); its outcome
--   (won / lost / open) is counted in that same month.
-- * Leads = leads tagged to the chosen campaigns + deleted ad leads (kept in
--   ad_lead_removed). Junk = lost with reason "Junk / fake lead".
-- * Spend = ad_spend rows by the month they fall in (a row never spans months).
-- * Branch filter = campaigns of that branch. Platform filter = campaign platform.
-- * Forecast uses the last N full months before the current month.
-- ---------------------------------------------------------------------------

create table if not exists public.ad_forecast_targets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  campaign_id uuid, -- null = all ads
  target_wins int not null check (target_wins between 1 and 100000),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  foreign key (workspace_id, campaign_id) references public.ad_campaigns(workspace_id, id) on delete cascade,
  unique nulls not distinct (workspace_id, month, campaign_id)
);
create index if not exists ad_forecast_targets_campaign_idx on public.ad_forecast_targets(workspace_id, campaign_id);
create index if not exists ad_forecast_targets_updated_by_idx on public.ad_forecast_targets(updated_by);
alter table public.ad_forecast_targets enable row level security;
create policy ad_forecast_targets_read on public.ad_forecast_targets for select to authenticated
  using (public.can_view_ad_reports(workspace_id));
create policy ad_forecast_targets_insert on public.ad_forecast_targets for insert to authenticated
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_forecast_targets_update on public.ad_forecast_targets for update to authenticated
  using (public.can_admin_write(workspace_id, 'leads'))
  with check (public.can_admin_write(workspace_id, 'leads'));
create policy ad_forecast_targets_delete on public.ad_forecast_targets for delete to authenticated
  using (public.can_admin_write(workspace_id, 'leads'));
grant select, insert, update, delete on public.ad_forecast_targets to authenticated;

-- Per campaign and month: spend and lead outcomes. Internal; callers check access.
create or replace function private.ad_month_facts(
  p_ws uuid, p_from date, p_to_excl date, p_campaign uuid, p_platform text, p_branch uuid)
returns table (campaign_id uuid, month date, spend numeric, gst numeric, leads bigint, won bigint,
               lost bigint, junk bigint, open bigint, removed bigint, value numeric)
language sql stable security definer
set search_path = ''
as $$
  with camp as (
    select c.id from public.ad_campaigns c
    where c.workspace_id = p_ws
      and (p_campaign is null or c.id = p_campaign)
      and (p_platform is null or c.platform = p_platform)
      and (p_branch is null or c.branch_id = p_branch)
  ),
  s as (
    select a.campaign_id, date_trunc('month', a.start_date)::date m, sum(a.amount) spend, sum(a.gst) gst
    from public.ad_spend a join camp on camp.id = a.campaign_id
    where a.workspace_id = p_ws and a.start_date >= p_from and a.start_date < p_to_excl
    group by 1, 2
  ),
  l as (
    select x.campaign_id, x.m,
      count(*) leads,
      count(*) filter (where x.kind = 'won') won,
      count(*) filter (where x.kind = 'lost') lost,
      count(*) filter (where x.kind = 'lost' and x.lost_reason = 'Junk / fake lead') junk,
      count(*) filter (where x.kind = 'open') open,
      count(*) filter (where x.kind = 'removed') removed,
      coalesce(sum(x.value) filter (where x.kind = 'won'), 0) value
    from (
      select ld.ad_campaign_id campaign_id, date_trunc('month', ld.lead_date at time zone 'Asia/Kolkata')::date m,
             case ld.stage when 'won' then 'won' when 'lost' then 'lost' else 'open' end kind, ld.lost_reason, ld.value
      from public.leads ld join camp on camp.id = ld.ad_campaign_id
      where ld.workspace_id = p_ws
        and ld.lead_date >= (p_from::timestamp at time zone 'Asia/Kolkata')
        and ld.lead_date < (p_to_excl::timestamp at time zone 'Asia/Kolkata')
      union all
      select r.campaign_id, date_trunc('month', r.lead_date at time zone 'Asia/Kolkata')::date, 'removed', r.lost_reason, null
      from public.ad_lead_removed r join camp on camp.id = r.campaign_id
      where r.workspace_id = p_ws
        and r.lead_date >= (p_from::timestamp at time zone 'Asia/Kolkata')
        and r.lead_date < (p_to_excl::timestamp at time zone 'Asia/Kolkata')
    ) x
    group by 1, 2
  )
  select coalesce(s.campaign_id, l.campaign_id), coalesce(s.m, l.m),
         coalesce(s.spend, 0), coalesce(s.gst, 0), coalesce(l.leads, 0), coalesce(l.won, 0), coalesce(l.lost, 0),
         coalesce(l.junk, 0), coalesce(l.open, 0), coalesce(l.removed, 0), coalesce(l.value, 0)
  from s full join l on l.campaign_id = s.campaign_id and l.m = s.m;
$$;
revoke execute on function private.ad_month_facts(uuid, date, date, uuid, text, uuid) from public, anon;

create or replace function public.ad_report(
  p_workspace_id uuid,
  p_from date,               -- first month (any day in it)
  p_to date,                 -- last month (any day in it)
  p_campaign uuid default null,
  p_platform text default null,
  p_branch uuid default null,
  p_basis_months int default 3,
  p_target int default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_from date := date_trunc('month', p_from)::date;
  v_to_excl date := (date_trunc('month', p_to) + interval '1 month')::date;
  v_months int;
  v_prev_from date;
  v_this_month date := date_trunc('month', (now() at time zone 'Asia/Kolkata'))::date;
  v_next_month date := (date_trunc('month', (now() at time zone 'Asia/Kolkata')) + interval '1 month')::date;
  v_basis int := case when p_basis_months in (3, 6) then p_basis_months else 3 end;
  v_out jsonb;
  fc record;
  v_target int;
  v_rate numeric;
  v_cpl numeric;
  v_need int;
begin
  if not public.can_view_ad_reports(p_workspace_id) then
    raise exception 'You don''t have access to the ad report.' using errcode = 'P0001';
  end if;
  if v_to_excl <= v_from then
    raise exception 'The end month is before the start month.' using errcode = 'P0001';
  end if;
  v_months := (extract(year from age(v_to_excl, v_from)) * 12 + extract(month from age(v_to_excl, v_from)))::int;
  if v_months > 36 then
    raise exception 'Pick up to 36 months at a time.' using errcode = 'P0001';
  end if;
  if p_platform is not null and p_platform not in ('meta', 'google', 'other') then
    raise exception 'Unknown platform.' using errcode = 'P0001';
  end if;
  v_prev_from := (v_from - make_interval(months => v_months))::date;

  -- Months (every month in the range, even empty ones).
  with facts as (select * from private.ad_month_facts(p_workspace_id, v_from, v_to_excl, p_campaign, p_platform, p_branch)),
  months as (select generate_series(v_from, (v_to_excl - interval '1 month')::date, interval '1 month')::date m),
  per_month as (
    select to_char(mo.m, 'YYYY-MM') m,
      coalesce(sum(f.spend), 0) spend, coalesce(sum(f.gst), 0) gst, coalesce(sum(f.leads), 0) leads,
      coalesce(sum(f.won), 0) won, coalesce(sum(f.lost), 0) lost, coalesce(sum(f.junk), 0) junk,
      coalesce(sum(f.open), 0) open, coalesce(sum(f.removed), 0) removed, coalesce(sum(f.value), 0) value
    from months mo left join facts f on f.month = mo.m
    group by mo.m order by mo.m
  ),
  per_campaign as (
    select c.id, c.name, c.platform, c.is_active, c.branch_id,
      coalesce(sum(f.spend), 0) spend, coalesce(sum(f.gst), 0) gst, coalesce(sum(f.leads), 0) leads,
      coalesce(sum(f.won), 0) won, coalesce(sum(f.lost), 0) lost, coalesce(sum(f.junk), 0) junk,
      coalesce(sum(f.open), 0) open, coalesce(sum(f.removed), 0) removed, coalesce(sum(f.value), 0) value
    from public.ad_campaigns c join facts f on f.campaign_id = c.id
    where c.workspace_id = p_workspace_id
    group by c.id
  ),
  prev as (
    select coalesce(sum(spend), 0) spend, coalesce(sum(gst), 0) gst, coalesce(sum(leads), 0) leads,
           coalesce(sum(won), 0) won, coalesce(sum(value), 0) value
    from private.ad_month_facts(p_workspace_id, v_prev_from, v_from, p_campaign, p_platform, p_branch)
  ),
  -- Lead months with spend but no leads, or leads but no spend (per campaign).
  gaps as (
    select f.campaign_id, to_char(f.month, 'YYYY-MM') m,
           case when f.spend > 0 and f.leads = 0 then 'spend_no_leads' else 'leads_no_spend' end kind,
           f.spend, f.leads
    from facts f
    where (f.spend > 0 and f.leads = 0) or (f.leads > 0 and f.spend = 0)
  ),
  crm as (
    select count(*) filter (where l.ad_campaign_id is not null) tagged,
           count(*) filter (where l.ad_campaign_id is null and (l.ad_campaign_manual or l.lead_link_id is null and l.import_id is null and l.form_id is null
                            or (private.ad_route_for(p_workspace_id, l.lead_link_id, l.import_id, l.form_id, l.campaign_details)).has_route)) not_ads,
           count(*) filter (where l.ad_campaign_id is null and not l.ad_campaign_manual
                            and (l.lead_link_id is not null or l.import_id is not null or l.form_id is not null)
                            and not (private.ad_route_for(p_workspace_id, l.lead_link_id, l.import_id, l.form_id, l.campaign_details)).has_route) untagged,
           count(*) total
    from public.leads l
    where l.workspace_id = p_workspace_id
      and l.lead_date >= (v_from::timestamp at time zone 'Asia/Kolkata')
      and l.lead_date < (v_to_excl::timestamp at time zone 'Asia/Kolkata')
  ),
  -- Repeat enquiries skipped as duplicates (lead links keep 30 days of these).
  repeats as (
    select coalesce(sum(n), 0) n from (
      select count(*) n
      from public.lead_link_events e
      join public.ad_lead_routes r on r.workspace_id = e.workspace_id and r.origin_kind = 'link' and r.origin_id = e.link_id and r.tab = ''
      join public.ad_campaigns c on c.id = r.campaign_id
      where e.workspace_id = p_workspace_id and e.status = 'duplicate'
        and e.received_at >= (v_from::timestamp at time zone 'Asia/Kolkata')
        and e.received_at < (v_to_excl::timestamp at time zone 'Asia/Kolkata')
        and (p_campaign is null or c.id = p_campaign) and (p_platform is null or c.platform = p_platform)
        and (p_branch is null or c.branch_id = p_branch)
      union all
      select sum(i.skipped)
      from public.lead_imports i
      join public.ad_lead_routes r on r.workspace_id = i.workspace_id and r.origin_kind = 'import' and r.origin_id = i.id
      join public.ad_campaigns c on c.id = r.campaign_id
      where i.workspace_id = p_workspace_id and i.undone_at is null
        and i.created_at >= (v_from::timestamp at time zone 'Asia/Kolkata')
        and i.created_at < (v_to_excl::timestamp at time zone 'Asia/Kolkata')
        and (p_campaign is null or c.id = p_campaign) and (p_platform is null or c.platform = p_platform)
        and (p_branch is null or c.branch_id = p_branch)
    ) z
  )
  select jsonb_build_object(
    'from', to_char(v_from, 'YYYY-MM'),
    'to', to_char(v_to_excl - interval '1 month', 'YYYY-MM'),
    'months', coalesce((select jsonb_agg(to_jsonb(p)) from per_month p), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(c) order by c.spend desc, c.leads desc) from per_campaign c), '[]'::jsonb),
    'previous', (select to_jsonb(pr) || jsonb_build_object('from', to_char(v_prev_from, 'YYYY-MM')) from prev pr),
    'crm', (select to_jsonb(cr) from crm cr),
    'repeats', (select n from repeats),
    'gaps', coalesce((select jsonb_agg(jsonb_build_object('campaign_id', g.campaign_id, 'name', c.name, 'month', g.m,
                        'kind', g.kind, 'spend', g.spend, 'leads', g.leads) order by g.m, c.name)
                      from gaps g join public.ad_campaigns c on c.id = g.campaign_id), '[]'::jsonb)
  ) into v_out;

  -- Forecast for next month from the last v_basis full months.
  select coalesce(sum(x.spend), 0) spend, coalesce(sum(x.leads), 0) leads, coalesce(sum(x.won), 0) won,
         coalesce(sum(x.open), 0) open
  into fc
  from private.ad_month_facts(p_workspace_id, (v_this_month - make_interval(months => v_basis))::date, v_this_month,
                              p_campaign, p_platform, p_branch) x;

  v_target := coalesce(p_target, (select t.target_wins from public.ad_forecast_targets t
              where t.workspace_id = p_workspace_id and t.month = v_next_month
                and t.campaign_id is not distinct from p_campaign));
  v_rate := case when fc.leads > 0 then fc.won::numeric / fc.leads end;
  v_cpl := case when fc.leads > 0 then fc.spend / fc.leads end;

  v_out := v_out || jsonb_build_object('forecast', jsonb_build_object(
    'month', to_char(v_next_month, 'YYYY-MM'),
    'days', extract(day from (v_next_month + interval '1 month' - interval '1 day'))::int,
    'basis_months', v_basis,
    'basis_from', to_char(v_this_month - make_interval(months => v_basis), 'YYYY-MM'),
    'basis_to', to_char(v_this_month - interval '1 month', 'YYYY-MM'),
    'spend', fc.spend, 'leads', fc.leads, 'won', fc.won, 'open', fc.open,
    'rate', v_rate, 'cpl', v_cpl, 'target', v_target,
    'enough', fc.leads >= 50 and fc.won >= 5 and fc.spend > 0,
    'open_share', case when fc.leads > 0 then round(fc.open::numeric / fc.leads, 4) end,
    'scenarios', case when v_target is null or not (fc.leads >= 50 and fc.won >= 5 and fc.spend > 0) then '[]'::jsonb else (
      select jsonb_agg(jsonb_build_object('name', s.name, 'rate', s.rate, 'cpl', s.cpl,
               'leads', s.need, 'budget', ceil(s.need * s.cpl),
               'daily', ceil(ceil(s.need * s.cpl) / extract(day from (v_next_month + interval '1 month' - interval '1 day'))))
             order by s.ord)
      from (
        select n.ord, n.name, v_rate * n.rk rate, v_cpl * n.ck cpl, ceil(v_target / (v_rate * n.rk))::int need
        from (values (1, 'Favourable', 1.2::numeric, 0.8::numeric), (2, 'Baseline', 1.0, 1.0), (3, 'Cautious', 0.8, 1.2)) n(ord, name, rk, ck)
      ) s) end
  ));
  return v_out;
end;
$$;
revoke execute on function public.ad_report(uuid, date, date, uuid, text, uuid, int, int) from public, anon;
grant execute on function public.ad_report(uuid, date, date, uuid, text, uuid, int, int) to authenticated;
