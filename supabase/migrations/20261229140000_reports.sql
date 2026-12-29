-- Phase 8: lost date on leads for the lost-lead report.
alter table public.leads add column if not exists lost_at timestamptz;

create or replace function private.lead_lost_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.stage = 'lost' then
    if tg_op = 'INSERT' or old.stage <> 'lost' then
      new.lost_at := now();
    else
      new.lost_at := coalesce(old.lost_at, now());
    end if;
  else
    new.lost_at := null;
  end if;
  return new;
end;
$$;
create or replace trigger leads_lost_at before insert or update of stage on public.leads
  for each row execute function private.lead_lost_at();

-- Backfill from the timeline (last move to lost), else the last update.
-- Triggers stay off so updated_at, timelines and alerts are untouched.
set local session_replication_role = replica;
update public.leads l
set lost_at = coalesce(
  (select max(a.created_at) from public.lead_activities a
   where a.lead_id = l.id and a.kind = 'stage' and a.details ->> 'to' = 'lost'),
  l.updated_at)
where l.stage = 'lost' and l.lost_at is null;
set local session_replication_role = origin;

create index if not exists leads_ws_created_idx on public.leads(workspace_id, created_at);
