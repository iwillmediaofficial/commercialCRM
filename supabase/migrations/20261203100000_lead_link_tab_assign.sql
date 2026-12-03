-- ---------------------------------------------------------------------------
-- Lead links: who gets the leads can be chosen per Google Sheet tab.
--
-- One sheet script sends many tabs (one per ad or campaign) to one link, and
-- each lead carries "Sheet tab: <name>" in its campaign details. The link's
-- own choice (rotation / one person / unassigned) stays the default; a tab
-- can override it with:
--   rotation  the main lead rotation (with pass-on)
--   team      by turns among people picked for this tab (pass-on stays in the team)
--   person    one person
--   none      unassigned
-- tab_assign: [{ "tab": "InsNov23", "mode": "team", "people": ["<user id>", ...] }]
-- Tab names match without caring about capitals or spaces at the ends.
--
-- Also: lead_origins() lists the Sheet tabs seen on each link's leads, so the
-- "Came from" filter can show them straight away.
-- ---------------------------------------------------------------------------

alter table public.lead_links
  add column if not exists tab_assign jsonb not null default '[]'::jsonb
    check (jsonb_typeof(tab_assign) = 'array' and pg_column_size(tab_assign) < 32000);

grant insert (tab_assign) on public.lead_links to authenticated;
grant update (tab_assign) on public.lead_links to authenticated;

-- "Sheet tab: Diwali 2026 · Campaign: X" -> "Diwali 2026"
create or replace function private.sheet_tab_of(p_campaign text)
returns text
language sql immutable
set search_path = ''
as $$
  select nullif(btrim(substring(coalesce(p_campaign, '') from '(?:^|·\s*)Sheet tab:\s*([^·]+)')), '');
$$;
revoke execute on function private.sheet_tab_of(text) from public, anon;
grant execute on function private.sheet_tab_of(text) to authenticated;

-- The rule a link lead follows: its tab's own choice, else the link's.
-- Returns { mode, people: [uuid] }.
create or replace function private.lead_link_rule(p_link_id uuid, p_campaign text)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  k public.lead_links;
  v_tab text := lower(private.sheet_tab_of(p_campaign));
  r jsonb;
begin
  select * into k from public.lead_links where id = p_link_id;
  if k.id is null then
    return jsonb_build_object('mode', 'none', 'people', '[]'::jsonb);
  end if;
  if v_tab is not null then
    select x into r from jsonb_array_elements(k.tab_assign) x
    where lower(btrim(x ->> 'tab')) = v_tab
    limit 1;
    if r is not null then
      return jsonb_build_object('mode', r ->> 'mode', 'people', coalesce(r -> 'people', '[]'::jsonb), 'tab', r ->> 'tab');
    end if;
  end if;
  return jsonb_build_object('mode', k.assign_mode,
                            'people', case when k.assignee is not null then jsonb_build_array(k.assignee) else '[]'::jsonb end);
end;
$$;
revoke execute on function private.lead_link_rule(uuid, text) from public, anon, authenticated;

-- People in a tab's team who can take a lead now: active members not marked
-- away in the main rotation.
create or replace function private.lead_team_ready(p_ws uuid, p_people jsonb)
returns uuid[]
language sql stable security definer
set search_path = ''
as $$
  select coalesce(array_agg(u order by o), '{}')
  from (select (value #>> '{}')::uuid as u, ordinality as o
        from jsonb_array_elements(coalesce(p_people, '[]'::jsonb)) with ordinality) p
  where exists (select 1 from public.workspace_members m where m.workspace_id = p_ws and m.user_id = p.u and m.is_active)
    and not exists (select 1 from public.lead_assignment_members a
                    where a.workspace_id = p_ws and a.form_id is null and a.user_id = p.u and a.is_away);
$$;
revoke execute on function private.lead_team_ready(uuid, jsonb) from public, anon, authenticated;

-- Next person in a tab's team: whoever got a lead from this link longest ago.
create or replace function private.pick_lead_team(p_ws uuid, p_link_id uuid, p_people jsonb, p_exclude uuid default null)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_ready uuid[] := private.lead_team_ready(p_ws, p_people);
  v_user uuid;
begin
  perform pg_advisory_xact_lock(hashtext('lead-team:' || p_link_id::text));
  select u into v_user
  from unnest(v_ready) with ordinality as t(u, o)
  where u is distinct from p_exclude
  order by (select max(l.assigned_at) from public.leads l
            where l.lead_link_id = p_link_id and l.assigned_to = t.u) nulls first, o
  limit 1;
  return v_user;
end;
$$;
revoke execute on function private.pick_lead_team(uuid, uuid, jsonb, uuid) from public, anon, authenticated;

-- Check the tab rules when a link is saved.
create or replace function private.lead_link_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r jsonb;
  v_tab text;
  v_mode text;
  v_people jsonb;
  v_seen text[] := '{}';
  v_clean jsonb := '[]'::jsonb;
  p jsonb;
begin
  new.name := btrim(new.name);
  new.source := btrim(new.source);
  if tg_op = 'INSERT' then
    if (select count(*) from public.lead_links where workspace_id = new.workspace_id) >= 10 then
      raise exception 'A company can have up to 10 lead links.';
    end if;
    new.created_by := (select auth.uid());
    new.token := private.new_lead_link_token();
  else
    new.workspace_id := old.workspace_id;
    new.created_by := old.created_by;
    new.updated_at := now();
  end if;
  if new.assign_mode = 'person' then
    if not exists (select 1 from public.workspace_members m
                   where m.workspace_id = new.workspace_id and m.user_id = new.assignee and m.is_active) then
      raise exception 'Pick an active member to get this link''s leads.';
    end if;
  else
    new.assignee := null;
  end if;

  if jsonb_array_length(coalesce(new.tab_assign, '[]'::jsonb)) > 50 then
    raise exception 'A link can have its own choice for up to 50 tabs.';
  end if;
  for r in select value from jsonb_array_elements(coalesce(new.tab_assign, '[]'::jsonb)) loop
    v_tab := left(btrim(coalesce(r ->> 'tab', '')), 100);
    v_mode := r ->> 'mode';
    if v_tab = '' then
      raise exception 'Every tab rule needs the tab name.';
    end if;
    if lower(v_tab) = any(v_seen) then
      raise exception 'The tab "%" is listed twice.', v_tab;
    end if;
    v_seen := v_seen || lower(v_tab);
    if v_mode is null or v_mode not in ('rotation', 'team', 'person', 'none') then
      raise exception 'Pick who gets the leads from the tab "%".', v_tab;
    end if;
    v_people := '[]'::jsonb;
    if v_mode in ('team', 'person') then
      for p in select value from jsonb_array_elements(case when jsonb_typeof(r -> 'people') = 'array' then r -> 'people' else '[]'::jsonb end) loop
        if jsonb_typeof(p) <> 'string' or (p #>> '{}') !~ '^[0-9a-fA-F-]{36}$' then
          raise exception 'Someone picked for the tab "%" isn''t a team member.', v_tab;
        end if;
        if not exists (select 1 from public.workspace_members m
                       where m.workspace_id = new.workspace_id and m.user_id = (p #>> '{}')::uuid) then
          raise exception 'Someone picked for the tab "%" isn''t a team member.', v_tab;
        end if;
        if not v_people @> jsonb_build_array(p) then
          v_people := v_people || jsonb_build_array(p);
        end if;
      end loop;
      if v_mode = 'person' and jsonb_array_length(v_people) <> 1 then
        raise exception 'Pick the person who gets the leads from the tab "%".', v_tab;
      end if;
      if v_mode = 'team' and jsonb_array_length(v_people) < 1 then
        raise exception 'Pick the people who share the leads from the tab "%".', v_tab;
      end if;
      if jsonb_array_length(v_people) > 50 then
        raise exception 'Up to 50 people per tab.';
      end if;
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('tab', v_tab, 'mode', v_mode, 'people', v_people));
  end loop;
  new.tab_assign := v_clean;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Auto-assign: link leads follow their tab's rule (else the link's).
-- ---------------------------------------------------------------------------
create or replace function private.lead_auto_assign()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  s public.workspace_settings;
  v_rule jsonb;
begin
  if tg_op = 'INSERT' then
    new.auto_assigned := false;
    new.pass_on_count := 0;
    if new.assigned_to is null and new.import_id is null and new.lead_link_id is not null then
      v_rule := private.lead_link_rule(new.lead_link_id, new.campaign_details);
      if v_rule ->> 'mode' in ('rotation', 'team') then
        new.assigned_to := case when v_rule ->> 'mode' = 'team'
                                then private.pick_lead_team(new.workspace_id, new.lead_link_id, v_rule -> 'people')
                                else private.pick_lead_assignee(new.workspace_id, null) end;
        if new.assigned_to is not null then
          new.auto_assigned := true;
        else
          insert into public.notifications (workspace_id, user_id, type, title, message, link)
          select new.workspace_id, m.user_id, 'lead', 'Lead not assigned: ' || new.name,
                 case when v_rule ->> 'mode' = 'team'
                      then 'Everyone picked for the Sheet tab "' || coalesce(v_rule ->> 'tab', '') || '" is away, so nobody got it.'
                      else 'Everyone in the rotation is away, so nobody got it.' end,
                 '/leads?open=' || new.id
          from public.workspace_members m
          where m.workspace_id = new.workspace_id and m.role in ('owner', 'admin') and m.is_active;
        end if;
      end if;
    -- Imports choose who gets each lead themselves.
    elsif new.assigned_to is null and new.import_id is null and new.lead_link_id is null then
      select * into s from public.workspace_settings where workspace_id = new.workspace_id;
      if coalesce(s.auto_assign_enabled, false)
         and (new.form_id is not null
              or (s.auto_assign_manual and ((select auth.uid()) is null or public.is_workspace_admin(new.workspace_id)))) then
        new.assigned_to := private.pick_lead_assignee(new.workspace_id, new.form_id);
        if new.assigned_to is not null then
          new.auto_assigned := true;
        else
          insert into public.notifications (workspace_id, user_id, type, title, message, link)
          select new.workspace_id, m.user_id, 'lead', 'Lead not assigned: ' || new.name,
                 'Everyone in the rotation is away, so nobody got it.', '/leads?open=' || new.id
          from public.workspace_members m
          where m.workspace_id = new.workspace_id and m.role in ('owner', 'admin') and m.is_active
            and exists (select 1 from public.lead_assignment_members x where x.workspace_id = new.workspace_id and x.in_rotation);
        end if;
      end if;
    end if;
    new.assigned_at := case when new.assigned_to is not null then now() end;
  elsif new.assigned_to is distinct from old.assigned_to then
    new.assigned_at := case when new.assigned_to is not null then now() end;
    if (select auth.uid()) is not null then
      new.auto_assigned := false;
      new.pass_on_count := 0;
    end if;
  else
    new.assigned_at := old.assigned_at;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pass-on: a lead from a tab with its own team moves only within that team.
-- ---------------------------------------------------------------------------
create or replace function private.pass_on_uncontacted_leads()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
  v_next uuid;
  v_pool_size int;
  v_rule jsonb;
  v_hour int := extract(hour from now() at time zone 'Asia/Kolkata');
begin
  if v_hour < 9 or v_hour >= 20 then
    return;
  end if;
  for r in
    select l.id, l.workspace_id, l.form_id, l.lead_link_id, l.campaign_details, l.name, l.assigned_to, l.pass_on_count, s.pass_on_minutes
    from public.leads l
    join public.workspace_settings s on s.workspace_id = l.workspace_id
    where s.auto_assign_enabled and s.pass_on_minutes is not null
      and l.auto_assigned and l.assigned_to is not null
      and l.stage = 'new' and l.first_contacted_at is null
      and (l.last_remark_at is null or l.last_remark_at < l.assigned_at)
      and private.pass_on_deadline(l.assigned_at, s.pass_on_minutes) <= now()
      and public.workspace_status(l.workspace_id) in ('trial', 'active', 'grace')
    order by l.assigned_at
    limit 200
  loop
    v_rule := case when r.lead_link_id is not null then private.lead_link_rule(r.lead_link_id, r.campaign_details) end;
    v_next := null;

    if v_rule ->> 'mode' = 'team' then
      v_pool_size := jsonb_array_length(coalesce(v_rule -> 'people', '[]'::jsonb));
      if r.pass_on_count + 1 < v_pool_size then
        v_next := private.pick_lead_team(r.workspace_id, r.lead_link_id, v_rule -> 'people', r.assigned_to);
      end if;
    else
      select count(*) into v_pool_size
      from public.lead_assignment_members m
      where m.workspace_id = r.workspace_id and m.in_rotation
        and m.form_id is not distinct from (
          case when r.form_id is not null and exists (
            select 1 from public.lead_forms f join public.lead_assignment_members x on x.form_id = f.id and x.in_rotation
            where f.id = r.form_id and f.own_rotation) then r.form_id end);
      if r.pass_on_count + 1 < v_pool_size then
        v_next := private.pick_lead_assignee(r.workspace_id, r.form_id, r.assigned_to);
      end if;
    end if;

    if v_next is null then
      -- Everyone has had it (or nobody else is free): stop and tell the admins.
      update public.leads set auto_assigned = false where id = r.id;
      insert into public.notifications (workspace_id, user_id, type, title, message, link)
      select r.workspace_id, m.user_id, 'lead', 'Lead still not contacted: ' || r.name,
             'It went round the rotation and nobody contacted it. Please assign it by hand.', '/leads?open=' || r.id
      from public.workspace_members m
      where m.workspace_id = r.workspace_id and m.role in ('owner', 'admin') and m.is_active;
      continue;
    end if;

    perform set_config('app.assign_reason', 'not_contacted', true);
    perform set_config('app.pass_on_minutes', r.pass_on_minutes::text, true);
    update public.leads
    set assigned_to = v_next, auto_assigned = true, pass_on_count = r.pass_on_count + 1
    where id = r.id;
    perform set_config('app.assign_reason', '', true);
    perform set_config('app.pass_on_minutes', '', true);

    insert into public.notifications (workspace_id, user_id, type, title, message, link)
    values (r.workspace_id, r.assigned_to, 'lead', 'Lead passed on: ' || r.name,
            'It wasn''t contacted within ' || r.pass_on_minutes || ' minutes, so it went to the next person.', '/leads?open=' || r.id);
  end loop;
end;
$$;
revoke execute on function private.pass_on_uncontacted_leads() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The intake: "one person" now comes from the tab's rule too.
-- ---------------------------------------------------------------------------
create or replace function public.receive_lead_link(p_link_id uuid, p_items jsonb, p_via text default null)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  k public.lead_links;
  r jsonb;
  v_via text := nullif(left(btrim(coalesce(p_via, '')), 40), '');
  v_name text;
  v_phone text;
  v_email text;
  v_key text;
  v_answers jsonb;
  v_fields jsonb;
  v_campaign text;
  v_rule jsonb;
  v_assignee uuid;
  v_lead uuid;
  v_existing uuid;
  v_reason text;
  v_added int := 0;
  v_dups int := 0;
  v_rejected int := 0;
  v_tests int := 0;
  v_results jsonb := '[]'::jsonb;
begin
  select * into k from public.lead_links where id = p_link_id for update;
  if k.id is null or not k.is_active
     or public.workspace_status(k.workspace_id) = 'suspended'
     or not public.workspace_has_module(k.workspace_id, 'leads') then
    raise exception 'not_available';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 50 then
    raise exception 'Send 1 to 50 leads at a time.';
  end if;
  if (select count(*) from public.lead_link_events e
      where e.link_id = k.id and e.received_at > now() - interval '10 minutes') + jsonb_array_length(p_items) > 300 then
    raise exception 'too_many';
  end if;

  for r in select value from jsonb_array_elements(p_items) loop
    v_fields := case when jsonb_typeof(r -> 'fields') = 'object' and pg_column_size(r -> 'fields') < 8000
                     then r -> 'fields' end;
    v_phone := nullif(left(btrim(regexp_replace(coalesce(r ->> 'phone', ''), '^p:', '', 'i')), 40), '');
    v_email := nullif(lower(left(btrim(coalesce(r ->> 'email', '')), 200)), '');
    v_name := coalesce(nullif(left(btrim(coalesce(r ->> 'name', '')), 200), ''), v_phone, v_email);
    v_key := private.phone_key(v_phone);
    v_lead := null;
    v_reason := null;

    if (r ->> 'test')::boolean is true then
      insert into public.lead_link_events (link_id, workspace_id, status, reason, via, fields)
      values (k.id, k.workspace_id, 'test', 'Connection test', v_via, v_fields);
      v_tests := v_tests + 1;
      v_results := v_results || jsonb_build_object('status', 'test');
      continue;
    end if;

    if v_phone is not null and (v_key is null or length(v_key) < 7) then
      v_phone := null;
      if v_email is null then
        v_reason := 'Phone number looks wrong';
      end if;
    end if;
    if v_reason is null and v_phone is null and v_email is null then
      v_reason := 'No phone or email';
    end if;
    if v_reason is not null then
      insert into public.lead_link_events (link_id, workspace_id, status, name, phone, email, reason, via, fields)
      values (k.id, k.workspace_id, 'rejected', v_name, left(r ->> 'phone', 40), v_email, v_reason, v_via, v_fields);
      v_rejected := v_rejected + 1;
      v_results := v_results || jsonb_build_object('status', 'rejected', 'reason', v_reason);
      continue;
    end if;

    select l.id into v_existing from public.leads l
    where l.workspace_id = k.workspace_id
      and ((v_key is not null and private.phone_key(l.phone) = v_key)
           or (v_key is null and lower(l.email) = v_email))
    order by l.created_at desc
    limit 1;
    if found then
      insert into public.lead_link_events (link_id, workspace_id, status, lead_id, name, phone, email, reason, via, fields)
      values (k.id, k.workspace_id, 'duplicate', v_existing, v_name, v_phone, v_email, 'Already in the CRM', v_via, v_fields);
      v_dups := v_dups + 1;
      v_results := v_results || jsonb_build_object('status', 'duplicate', 'lead_id', v_existing);
      continue;
    end if;

    v_answers := case when jsonb_typeof(r -> 'answers') = 'object' and r -> 'answers' <> '{}'::jsonb
                           and pg_column_size(r -> 'answers') < 8000
                      then r -> 'answers' end;
    v_campaign := nullif(left(btrim(coalesce(r ->> 'campaign', '')), 1000), '');
    v_rule := private.lead_link_rule(k.id, v_campaign);
    v_assignee := null;
    if v_rule ->> 'mode' = 'person' then
      select m.user_id into v_assignee from public.workspace_members m
      where m.workspace_id = k.workspace_id and m.is_active
        and m.user_id = (v_rule -> 'people' ->> 0)::uuid;
    end if;

    insert into public.leads (workspace_id, name, phone, email, company, source, campaign_details,
                              form_answers, assigned_to, lead_link_id)
    values (k.workspace_id, v_name, v_phone, v_email,
            nullif(left(btrim(coalesce(r ->> 'company', '')), 200), ''), k.source,
            v_campaign, v_answers, v_assignee, k.id)
    returning id into v_lead;

    update public.lead_activities
    set details = coalesce(details, '{}'::jsonb) || jsonb_build_object('link', k.name)
    where lead_id = v_lead and kind = 'created';

    insert into public.notifications (workspace_id, user_id, type, title, message, link)
    select k.workspace_id, m.user_id, 'lead', 'New lead: ' || v_name, 'From lead link "' || k.name || '"', '/leads?open=' || v_lead
    from public.workspace_members m
    where m.workspace_id = k.workspace_id and m.role in ('owner', 'admin') and m.is_active;

    insert into public.lead_link_events (link_id, workspace_id, status, lead_id, name, phone, email, via, fields)
    values (k.id, k.workspace_id, 'added', v_lead, v_name, v_phone, v_email, v_via, v_fields);
    v_added := v_added + 1;
    v_results := v_results || jsonb_build_object('status', 'added', 'lead_id', v_lead);
  end loop;

  update public.lead_links
  set received_count = received_count + jsonb_array_length(p_items) - v_tests,
      added_count = added_count + v_added,
      last_received_at = now()
  where id = k.id;

  return jsonb_build_object('added', v_added, 'duplicates', v_dups, 'rejected', v_rejected, 'tests', v_tests,
                            'results', v_results);
end;
$$;
revoke execute on function public.receive_lead_link(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.receive_lead_link(uuid, jsonb, text) to service_role;

-- ---------------------------------------------------------------------------
-- "Came from" names, now with the Sheet tabs seen on each link's leads.
-- ---------------------------------------------------------------------------
create or replace function public.lead_origins(p_workspace_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not (public.is_workspace_member(p_workspace_id) or public.is_platform_admin()) then
    return jsonb_build_object('links', '[]'::jsonb, 'forms', '[]'::jsonb, 'imports', '[]'::jsonb);
  end if;
  return jsonb_build_object(
    'links', coalesce((select jsonb_agg(jsonb_build_object(
                         'id', k.id, 'name', k.name,
                         'tabs', coalesce((select jsonb_agg(t.tab order by lower(t.tab))
                                           from (select distinct private.sheet_tab_of(l.campaign_details) as tab
                                                 from public.leads l
                                                 where l.workspace_id = p_workspace_id and l.lead_link_id = k.id
                                                   and l.campaign_details like '%Sheet tab:%') t
                                           where t.tab is not null), '[]'::jsonb)
                       ) order by k.created_at)
                       from public.lead_links k where k.workspace_id = p_workspace_id), '[]'::jsonb),
    'forms', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.title) order by f.created_at)
                       from public.lead_forms f where f.workspace_id = p_workspace_id), '[]'::jsonb),
    'imports', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.file_name, 'at', i.created_at) order by i.created_at desc)
                         from (select * from public.lead_imports
                               where workspace_id = p_workspace_id and imported > 0
                               order by created_at desc limit 50) i), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.lead_origins(uuid) from public, anon;
grant execute on function public.lead_origins(uuid) to authenticated;
