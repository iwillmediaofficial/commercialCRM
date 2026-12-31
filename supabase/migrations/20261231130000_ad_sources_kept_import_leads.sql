-- Lead sources: also list an undone import whose leads were kept (undo skips leads
-- someone already worked on). Otherwise those leads show as "not set" in the report
-- with no source to set.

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
    where i.workspace_id = p_workspace_id and i.imported > 0
      and (i.undone_at is null or exists (select 1 from public.leads l where l.import_id = i.id))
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
