-- Team board, phase 3: link a lead, client or task to a note, and
-- announcements that each member confirms with "Got it".

alter table public.team_notes
  add column link_type text check (link_type in ('lead', 'client', 'work_item')),
  add column link_id uuid,
  add column link_label text check (length(link_label) <= 200),
  add constraint team_notes_link_pair check ((link_type is null) = (link_id is null));

-- A linked record must belong to the note's company. The label is a snapshot,
-- so staff who can't open that lead still see what it was about.
create or replace function private.team_note_link_check()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.link_id is null then
    new.link_label := null;
    return new;
  end if;
  if new.link_type = 'lead' then
    select coalesce(nullif(btrim(name), ''), company, 'Lead') into new.link_label
    from public.leads where id = new.link_id and workspace_id = new.workspace_id;
  elsif new.link_type = 'client' then
    select company_name into new.link_label
    from public.clients where id = new.link_id and workspace_id = new.workspace_id;
  else
    select title into new.link_label
    from public.work_items where id = new.link_id and workspace_id = new.workspace_id;
  end if;
  if new.link_label is null then
    raise exception 'That record was not found in your company.';
  end if;
  new.link_label := left(new.link_label, 200);
  return new;
end;
$$;
create trigger team_notes_link before insert or update of link_type, link_id on public.team_notes
  for each row execute function private.team_note_link_check();

-- "Got it" on announcements.
create table public.team_note_acks (
  note_id uuid not null references public.team_notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  acked_at timestamptz not null default now(),
  primary key (note_id, user_id)
);
create index team_note_acks_ws_idx on public.team_note_acks(workspace_id);
create index team_note_acks_user_idx on public.team_note_acks(user_id);

alter table public.team_note_acks enable row level security;
create policy team_note_acks_read on public.team_note_acks for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy team_note_acks_insert on public.team_note_acks for insert to authenticated
  with check (public.can_write(workspace_id) and user_id = (select auth.uid()));
grant select, insert on public.team_note_acks to authenticated;

create trigger team_note_acks_rules before insert on public.team_note_acks
  for each row execute function private.team_note_child_rules();
create trigger team_note_acks_support_log after insert or update or delete on public.team_note_acks
  for each row execute function private.log_support_action();

-- A new announcement rings everyone's bell (once, even if they were also mentioned).
create or replace function private.team_note_announce()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_who text;
begin
  if new.kind <> 'announcement' or new.mention_all then
    return null;
  end if;
  select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_who from public.profiles where id = new.author_id;
  insert into public.notifications (workspace_id, user_id, type, title, message, link)
  select new.workspace_id, m.user_id, 'announcement',
         coalesce(v_who, 'Someone') || ' posted an announcement',
         left(regexp_replace(new.body, '\s+', ' ', 'g'), 140), '/board?note=' || new.id
  from public.workspace_members m
  where m.workspace_id = new.workspace_id and m.is_active
    and m.user_id is distinct from new.author_id
    and not (m.user_id = any(new.mentions));
  return null;
end;
$$;
create trigger team_notes_announce after insert on public.team_notes
  for each row execute function private.team_note_announce();

alter publication supabase_realtime add table public.team_note_acks;
