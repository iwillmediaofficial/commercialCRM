-- Team board: sticky notes every member of a company can see and write.
-- Anyone in the company can post; writers edit or delete their own notes;
-- owner and admins can pin, mark any note done and delete any note.
-- Available on every plan.

create table public.team_notes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null default auth.uid(),
  body text not null check (length(btrim(body)) between 1 and 500),
  color text not null default 'yellow' check (color in ('yellow', 'green', 'blue', 'pink', 'orange')),
  kind text not null default 'remark' check (kind in ('remark', 'idea', 'update', 'shoutout', 'announcement')),
  pinned boolean not null default false,
  pinned_at timestamptz,
  done_at timestamptz,
  done_by uuid references auth.users(id) on delete set null,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index team_notes_ws_idx on public.team_notes(workspace_id, created_at desc);
create index team_notes_author_idx on public.team_notes(author_id);
create index team_notes_done_by_idx on public.team_notes(done_by);
create trigger team_notes_updated_at before update on public.team_notes
  for each row execute function private.set_updated_at();

alter table public.team_notes enable row level security;

create policy team_notes_read on public.team_notes for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy team_notes_insert on public.team_notes for insert to authenticated
  with check (public.can_write(workspace_id) and author_id = (select auth.uid()));
create policy team_notes_update on public.team_notes for update to authenticated
  using (public.can_write(workspace_id)
         and (author_id = (select auth.uid()) or public.is_workspace_admin(workspace_id)))
  with check (public.can_write(workspace_id));
create policy team_notes_delete on public.team_notes for delete to authenticated
  using (public.can_write(workspace_id)
         and (author_id = (select auth.uid()) or public.is_workspace_admin(workspace_id)));

grant select, insert, update, delete on public.team_notes to authenticated;

-- Who may change what: only the writer edits the words; only owner/admins pin
-- or post announcements; done is stamped with who and when.
create or replace function private.team_note_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_admin boolean := public.is_workspace_admin(new.workspace_id);
begin
  if tg_op = 'INSERT' then
    if (new.pinned or new.kind = 'announcement') and not v_admin then
      raise exception 'Only the owner or an admin can do that.';
    end if;
    new.pinned_at := case when new.pinned then now() end;
    new.done_at := null;
    new.done_by := null;
    new.edited_at := null;
    return new;
  end if;

  if new.workspace_id <> old.workspace_id or new.author_id is distinct from old.author_id
     or new.created_at <> old.created_at then
    raise exception 'Notes cannot be moved.';
  end if;
  if (new.body <> old.body or new.color <> old.color or new.kind <> old.kind)
     and old.author_id is distinct from v_uid then
    raise exception 'Only the person who wrote this note can edit it.';
  end if;
  if new.kind = 'announcement' and old.kind <> 'announcement' and not v_admin then
    raise exception 'Only the owner or an admin can post announcements.';
  end if;
  if new.pinned <> old.pinned then
    if not v_admin then
      raise exception 'Only the owner or an admin can pin notes.';
    end if;
    new.pinned_at := case when new.pinned then now() end;
  end if;
  if new.body <> old.body then
    new.edited_at := now();
  end if;
  if (new.done_at is null) <> (old.done_at is null) then
    new.done_at := case when new.done_at is not null then now() end;
    new.done_by := case when new.done_at is not null then v_uid end;
  else
    new.done_at := old.done_at;
    new.done_by := old.done_by;
  end if;
  return new;
end;
$$;
create trigger team_notes_rules before insert or update on public.team_notes
  for each row execute function private.team_note_rules();

-- Changes the Super Admin makes while acting as owner go in the audit log.
create trigger team_notes_support_log after insert or update or delete on public.team_notes
  for each row execute function private.log_support_action();

alter publication supabase_realtime add table public.team_notes;
