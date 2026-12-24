-- Team board, phase 4: quick polls, "Seen by", "Show until" a date, and a
-- 9:30 AM daily digest. (The shout-out wall is worked out in the app from
-- this month's Shout-out notes.)

alter table public.team_notes drop constraint team_notes_kind_check;
alter table public.team_notes add constraint team_notes_kind_check
  check (kind in ('remark', 'idea', 'update', 'shoutout', 'announcement', 'poll'));

alter table public.team_notes
  add column poll_options text[],
  add column poll_counts integer[],
  add column poll_closes_at timestamptz,
  add column poll_closed_at timestamptz,
  add column show_until date,
  add column seen_count integer not null default 0;

create index team_notes_show_until_idx on public.team_notes(show_until) where show_until is not null and done_at is null;

-- Poll and "Seen by" rules. Vote counts and seen counts are only changed by
-- the database itself (see private.team_note_tally below).
create or replace function private.team_note_extra_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tally boolean := coalesce(current_setting('app.team_board_tally', true), '') = 'on';
  v_manage boolean;
  v_n int;
begin
  if new.kind = 'poll' then
    new.poll_options := array(select btrim(o) from unnest(new.poll_options) o where btrim(o) <> '');
    v_n := coalesce(array_length(new.poll_options, 1), 0);
    if v_n not between 2 and 4 then
      raise exception 'A poll needs 2 to 4 options.';
    end if;
    if exists (select 1 from unnest(new.poll_options) o where length(o) > 80) then
      raise exception 'Keep each poll option under 80 characters.';
    end if;
    if (select count(distinct lower(o)) from unnest(new.poll_options) o) <> v_n then
      raise exception 'Each poll option must be different.';
    end if;
  else
    new.poll_options := null;
    new.poll_counts := null;
    new.poll_closes_at := null;
    new.poll_closed_at := null;
  end if;

  if tg_op = 'INSERT' then
    if new.kind = 'poll' then
      new.poll_counts := array_fill(0, array[v_n]);
      if new.poll_closes_at is not null and new.poll_closes_at <= now() then
        raise exception 'Pick a closing time in the future.';
      end if;
    end if;
    new.poll_closed_at := null;
    new.seen_count := 0;
    if new.show_until is not null and new.show_until < (now() at time zone 'Asia/Kolkata')::date then
      raise exception 'Pick today or a later date for "Show until".';
    end if;
    return new;
  end if;

  if v_tally then
    return new;
  end if;
  new.seen_count := old.seen_count;
  new.poll_counts := old.poll_counts;

  v_manage := old.author_id is not distinct from v_uid or public.is_workspace_admin(new.workspace_id);
  if (new.kind = 'poll') <> (old.kind = 'poll') then
    raise exception 'A poll cannot be changed into another kind of note.';
  end if;
  if new.poll_options is distinct from old.poll_options then
    if old.author_id is distinct from v_uid then
      raise exception 'Only the person who made this poll can change its options.';
    end if;
    if exists (select 1 from public.team_note_votes v where v.note_id = new.id) then
      raise exception 'People have already voted, so the options can''t change.';
    end if;
    new.poll_counts := array_fill(0, array[v_n]);
  end if;
  if (new.poll_closes_at is distinct from old.poll_closes_at or new.show_until is distinct from old.show_until) and not v_manage then
    raise exception 'Only the writer or an admin can change that.';
  end if;
  if (new.poll_closed_at is null) <> (old.poll_closed_at is null) then
    if not v_manage then
      raise exception 'Only the person who made this poll or an admin can close it.';
    end if;
    new.poll_closed_at := case when new.poll_closed_at is not null then now() end;
  else
    new.poll_closed_at := old.poll_closed_at;
  end if;
  return new;
end;
$$;
create trigger team_notes_extra_rules before insert or update on public.team_notes
  for each row execute function private.team_note_extra_rules();

-- Votes: one per person, can be changed or taken back until the poll closes.
create table public.team_note_votes (
  note_id uuid not null references public.team_notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  choice smallint not null check (choice between 0 and 3),
  voted_at timestamptz not null default now(),
  primary key (note_id, user_id)
);
create index team_note_votes_ws_idx on public.team_note_votes(workspace_id);
create index team_note_votes_user_idx on public.team_note_votes(user_id);

alter table public.team_note_votes enable row level security;
-- Everyone sees the totals on the note; only the poll's writer and admins
-- see who picked what (plus your own vote).
create policy team_note_votes_read on public.team_note_votes for select to authenticated
  using (user_id = (select auth.uid())
         or public.is_workspace_admin(workspace_id)
         or public.is_platform_admin()
         or exists (select 1 from public.team_notes n where n.id = note_id and n.author_id = (select auth.uid())));
create policy team_note_votes_insert on public.team_note_votes for insert to authenticated
  with check (public.can_write(workspace_id) and user_id = (select auth.uid()));
create policy team_note_votes_update on public.team_note_votes for update to authenticated
  using (public.can_write(workspace_id) and user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy team_note_votes_remove on public.team_note_votes for delete to authenticated
  using (public.can_write(workspace_id) and user_id = (select auth.uid()));
grant select, insert, update, delete on public.team_note_votes to authenticated;

create or replace function private.team_note_vote_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_note public.team_notes;
begin
  if tg_op = 'UPDATE' and (new.note_id <> old.note_id or new.user_id <> old.user_id or new.workspace_id <> old.workspace_id) then
    raise exception 'Votes cannot be moved.';
  end if;
  select * into v_note from public.team_notes where id = new.note_id and workspace_id = new.workspace_id;
  if v_note.id is null or v_note.kind <> 'poll' then
    raise exception 'Poll not found.';
  end if;
  if v_note.poll_closed_at is not null or v_note.done_at is not null
     or (v_note.poll_closes_at is not null and v_note.poll_closes_at <= now()) then
    raise exception 'This poll is closed.';
  end if;
  if new.choice >= coalesce(array_length(v_note.poll_options, 1), 0) then
    raise exception 'Pick one of the poll options.';
  end if;
  new.voted_at := now();
  return new;
end;
$$;
create trigger team_note_votes_rules before insert or update on public.team_note_votes
  for each row execute function private.team_note_vote_rules();

-- Keep the totals on the note, so everyone sees them change live.
create or replace function private.team_note_tally_votes()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_note uuid := coalesce(new.note_id, old.note_id);
begin
  perform set_config('app.team_board_tally', 'on', true);
  update public.team_notes n
  set poll_counts = (
    select array_agg((select count(*) from public.team_note_votes v where v.note_id = n.id and v.choice = i - 1)::int order by i)
    from generate_subscripts(n.poll_options, 1) i
  )
  where n.id = v_note and n.kind = 'poll';
  perform set_config('app.team_board_tally', 'off', true);
  return null;
end;
$$;
create trigger team_note_votes_tally after insert or update or delete on public.team_note_votes
  for each row execute function private.team_note_tally_votes();
create trigger team_note_votes_support_log after insert or update or delete on public.team_note_votes
  for each row execute function private.log_support_action();

-- "Seen by": a note counts as seen once it has been on someone's screen.
-- Your own notes don't count.
create table public.team_note_views (
  note_id uuid not null references public.team_notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (note_id, user_id)
);
create index team_note_views_ws_idx on public.team_note_views(workspace_id);
create index team_note_views_user_idx on public.team_note_views(user_id, workspace_id);

alter table public.team_note_views enable row level security;
-- Your own rows; the note's writer and admins see who has seen it.
create policy team_note_views_read on public.team_note_views for select to authenticated
  using (user_id = (select auth.uid())
         or public.is_workspace_admin(workspace_id)
         or public.is_platform_admin()
         or exists (select 1 from public.team_notes n where n.id = note_id and n.author_id = (select auth.uid())));
grant select on public.team_note_views to authenticated;

-- Mark notes as seen, then bump the seen counts of the notes that changed.
create or replace function public.mark_notes_seen(p_ids uuid[])
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_new uuid[];
begin
  if v_uid is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    return;
  end if;
  with added as (
    insert into public.team_note_views (note_id, user_id, workspace_id)
    select n.id, v_uid, n.workspace_id
    from public.team_notes n
    join public.workspace_members m on m.workspace_id = n.workspace_id and m.user_id = v_uid and m.is_active
    where n.id = any(p_ids[1:200]) and n.author_id is distinct from v_uid
    on conflict do nothing
    returning note_id
  )
  select array_agg(note_id) into v_new from added;
  if v_new is null then
    return;
  end if;
  perform set_config('app.team_board_tally', 'on', true);
  update public.team_notes n
  set seen_count = (select count(*) from public.team_note_views v where v.note_id = n.id)
  where n.id = any(v_new);
  perform set_config('app.team_board_tally', 'off', true);
end;
$$;
revoke execute on function public.mark_notes_seen(uuid[]) from public, anon;
grant execute on function public.mark_notes_seen(uuid[]) to authenticated;

-- "Show until": the hour after that day ends (India time), the note moves to Done.
create or replace function private.expire_team_notes()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.team_notes
  set done_at = now()
  where show_until is not null and done_at is null
    and show_until < (now() at time zone 'Asia/Kolkata')::date;
end;
$$;
select cron.schedule('team-notes-show-until', '5 * * * *', $$select private.expire_team_notes()$$);

-- Daily digest at 9:30 AM India time: only what each person hasn't seen yet.
-- Owners can switch it off in Settings (rule "team_board_digest").
create or replace function private.send_team_board_digest()
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  with people as (
    select m.workspace_id, m.user_id,
           (select max(v.seen_at) from public.team_note_views v where v.user_id = m.user_id and v.workspace_id = m.workspace_id) as last_seen
    from public.workspace_members m
    where m.is_active and m.user_id is not null
      and public.workspace_is_active(m.workspace_id)
      and private.rule_on(m.workspace_id, 'team_board_digest')
  ),
  counts as (
    select p.workspace_id, p.user_id,
      (select count(*) from public.team_notes n
        where n.workspace_id = p.workspace_id and n.done_at is null
          and n.created_at > now() - interval '24 hours'
          and n.author_id is distinct from p.user_id
          and not exists (select 1 from public.team_note_views v where v.note_id = n.id and v.user_id = p.user_id)) as new_notes,
      (select count(*) from public.team_notes n
        where n.workspace_id = p.workspace_id and n.done_at is null
          and n.created_at > now() - interval '24 hours'
          and n.author_id is distinct from p.user_id
          and (n.mention_all or p.user_id = any(n.mentions))
          and not exists (select 1 from public.team_note_views v where v.note_id = n.id and v.user_id = p.user_id))
      + (select count(*) from public.team_note_replies r
        where r.workspace_id = p.workspace_id
          and r.created_at > greatest(now() - interval '24 hours', coalesce(p.last_seen, '-infinity'))
          and r.author_id is distinct from p.user_id
          and (r.mention_all or p.user_id = any(r.mentions))) as mentions,
      (select count(*) from public.team_notes n
        where n.workspace_id = p.workspace_id and n.kind = 'announcement' and n.done_at is null
          and n.author_id is distinct from p.user_id
          and not exists (select 1 from public.team_note_acks a where a.note_id = n.id and a.user_id = p.user_id)) as waiting
    from people p
  )
  insert into public.notifications (workspace_id, user_id, type, title, message, link)
  select workspace_id, user_id, 'digest', 'Team board: what you missed',
         array_to_string(array_remove(array[
           case when new_notes > 0 then new_notes || ' new note' || case when new_notes = 1 then '' else 's' end end,
           case when mentions > 0 then mentions || ' mention' || case when mentions = 1 then '' else 's' end || ' of you' end,
           case when waiting > 0 then waiting || ' announcement' || case when waiting = 1 then '' else 's' end || ' waiting for Got it' end
         ], null), ', '),
         '/board'
  from counts
  where new_notes + mentions + waiting > 0;
end;
$$;
select cron.schedule('team-board-digest', '0 4 * * *', $$select private.send_team_board_digest()$$);

alter publication supabase_realtime add table public.team_note_votes;
