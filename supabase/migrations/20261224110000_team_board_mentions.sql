-- Team board, phase 2: @mentions, replies and reactions.
-- A mention rings the bell (and the phone, through the existing
-- notifications_push trigger). @everyone is for owner and admins only.

alter table public.team_notes
  add column mentions uuid[] not null default '{}',
  add column mention_all boolean not null default false;

create table public.team_note_replies (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  note_id uuid not null references public.team_notes(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null default auth.uid(),
  body text not null check (length(btrim(body)) between 1 and 500),
  mentions uuid[] not null default '{}',
  mention_all boolean not null default false,
  created_at timestamptz not null default now()
);
create index team_note_replies_note_idx on public.team_note_replies(note_id, created_at);
create index team_note_replies_ws_idx on public.team_note_replies(workspace_id);
create index team_note_replies_author_idx on public.team_note_replies(author_id);

create table public.team_note_reactions (
  note_id uuid not null references public.team_notes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  emoji text not null check (emoji in ('like', 'tick', 'clap', 'heart')),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (note_id, user_id, emoji)
);
create index team_note_reactions_ws_idx on public.team_note_reactions(workspace_id);
create index team_note_reactions_user_idx on public.team_note_reactions(user_id);

alter table public.team_note_replies enable row level security;
alter table public.team_note_reactions enable row level security;

create policy team_note_replies_read on public.team_note_replies for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy team_note_replies_insert on public.team_note_replies for insert to authenticated
  with check (public.can_write(workspace_id) and author_id = (select auth.uid()));
create policy team_note_replies_delete on public.team_note_replies for delete to authenticated
  using (public.can_write(workspace_id)
         and (author_id = (select auth.uid()) or public.is_workspace_admin(workspace_id)));

create policy team_note_reactions_read on public.team_note_reactions for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy team_note_reactions_insert on public.team_note_reactions for insert to authenticated
  with check (public.can_write(workspace_id) and user_id = (select auth.uid()));
create policy team_note_reactions_delete on public.team_note_reactions for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on public.team_note_replies to authenticated;
grant select, insert, delete on public.team_note_reactions to authenticated;

-- Replies and reactions must sit in the note's own company.
create or replace function private.team_note_child_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.team_notes n where n.id = new.note_id and n.workspace_id = new.workspace_id) then
    raise exception 'Note not found.';
  end if;
  return new;
end;
$$;
create trigger team_note_replies_rules before insert on public.team_note_replies
  for each row execute function private.team_note_child_rules();
create trigger team_note_reactions_rules before insert on public.team_note_reactions
  for each row execute function private.team_note_child_rules();

-- Mentions: keep only people in this company, allow @everyone for owner/admins,
-- and ring the bell for each newly mentioned person (never the writer).
-- Replies also tell the note's writer.
create or replace function private.team_note_mentions()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_old uuid[] := '{}';
  v_old_all boolean := false;
  v_note uuid;
  v_note_author uuid;
  v_who text;
  v_text text;
  v_is_reply boolean := tg_table_name = 'team_note_replies';
begin
  new.mentions := coalesce((
    select array_agg(distinct m.user_id)
    from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.is_active and m.user_id = any(new.mentions)
  ), '{}');
  if new.mention_all and not public.is_workspace_admin(new.workspace_id) then
    raise exception 'Only the owner or an admin can mention everyone.';
  end if;

  if tg_op = 'UPDATE' then
    v_old := old.mentions;
    v_old_all := old.mention_all;
  end if;

  if v_is_reply then
    v_note := new.note_id;
  else
    v_note := new.id;
  end if;
  select author_id into v_note_author from public.team_notes where id = v_note;
  select coalesce(nullif(btrim(full_name), ''), email, 'Someone') into v_who from public.profiles where id = v_uid;
  v_who := coalesce(v_who, 'Someone');
  v_text := left(regexp_replace(new.body, '\s+', ' ', 'g'), 140);

  insert into public.notifications (workspace_id, user_id, type, title, message, link)
  select new.workspace_id, p.user_id, 'mention',
         case when v_is_reply then v_who || ' mentioned you in a reply' else v_who || ' mentioned you on the Team board' end,
         v_text, '/board?note=' || v_note
  from (
    select m.user_id
    from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.is_active
      and m.user_id is distinct from v_uid
      and (
        (new.mention_all and not v_old_all)
        or (m.user_id = any(new.mentions) and not (m.user_id = any(v_old)) and not v_old_all)
      )
  ) p;

  -- A reply tells the note's writer, unless they wrote it or were just mentioned.
  if v_is_reply and tg_op = 'INSERT' and v_note_author is not null and v_note_author is distinct from v_uid
     and not new.mention_all and not (v_note_author = any(new.mentions))
     and exists (select 1 from public.workspace_members m
                 where m.workspace_id = new.workspace_id and m.user_id = v_note_author and m.is_active) then
    insert into public.notifications (workspace_id, user_id, type, title, message, link)
    values (new.workspace_id, v_note_author, 'mention', v_who || ' replied to your note', v_text, '/board?note=' || v_note);
  end if;
  return new;
end;
$$;
create trigger team_notes_mentions before insert or update of body, mentions, mention_all on public.team_notes
  for each row execute function private.team_note_mentions();
create trigger team_note_replies_mentions before insert on public.team_note_replies
  for each row execute function private.team_note_mentions();

create trigger team_note_replies_support_log after insert or update or delete on public.team_note_replies
  for each row execute function private.log_support_action();
create trigger team_note_reactions_support_log after insert or update or delete on public.team_note_reactions
  for each row execute function private.log_support_action();

alter publication supabase_realtime add table public.team_note_replies, public.team_note_reactions;
