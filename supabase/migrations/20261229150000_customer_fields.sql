-- Phase 7: WhatsApp number, location, industry and Malayalam name on leads and
-- clients; a salesperson on clients; renamed stages; duplicate check.
alter table public.leads
  add column if not exists whatsapp text check (whatsapp is null or length(whatsapp) <= 20),
  add column if not exists district text check (district is null or length(district) <= 60),
  add column if not exists locality text check (locality is null or length(locality) <= 100),
  add column if not exists pincode text check (pincode is null or pincode ~ '^[0-9]{6}$'),
  add column if not exists industry text check (industry is null or length(industry) <= 60),
  add column if not exists name_ml text check (name_ml is null or length(name_ml) <= 200);

alter table public.clients
  add column if not exists whatsapp text check (whatsapp is null or length(whatsapp) <= 20),
  add column if not exists district text check (district is null or length(district) <= 60),
  add column if not exists locality text check (locality is null or length(locality) <= 100),
  add column if not exists pincode text check (pincode is null or pincode ~ '^[0-9]{6}$'),
  add column if not exists industry text check (industry is null or length(industry) <= 60),
  add column if not exists name_ml text check (name_ml is null or length(name_ml) <= 200),
  add column if not exists assigned_to uuid references auth.users(id) on delete set null;
create index if not exists clients_assigned_idx on public.clients(assigned_to);
create index if not exists leads_ws_district_idx on public.leads(workspace_id, district);
create index if not exists clients_phone_key_idx on public.clients(workspace_id, private.phone_key(phone));

-- Own names for the six stages, e.g. {"qualified": "Interested", "proposal_sent": "Quotation sent"}.
alter table public.workspace_settings
  add column if not exists stage_labels jsonb not null default '{}' check (jsonb_typeof(stage_labels) = 'object');

-- Leads and clients with the same phone (last 10 digits) or email. Any member
-- may ask; only the name, stage/status and owner come back.
create or replace function public.find_duplicates(p_ws uuid, p_phone text, p_email text, p_exclude uuid default null)
returns table (kind text, id uuid, name text, status text, owner uuid)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_phone text := private.phone_key(p_phone);
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
begin
  if not (public.is_workspace_member(p_ws) or public.is_platform_admin()) then
    return;
  end if;
  if v_phone is null and v_email is null then
    return;
  end if;
  return query
    select 'lead'::text, l.id, l.name, l.stage, l.assigned_to
    from public.leads l
    where l.workspace_id = p_ws and l.id is distinct from p_exclude
      and ((v_phone is not null and (private.phone_key(l.phone) = v_phone or private.phone_key(l.whatsapp) = v_phone))
           or (v_email is not null and lower(l.email) = v_email))
    union all
    select 'client'::text, c.id, c.company_name, c.status, c.assigned_to
    from public.clients c
    where c.workspace_id = p_ws and c.id is distinct from p_exclude
      and ((v_phone is not null and (private.phone_key(c.phone) = v_phone or private.phone_key(c.whatsapp) = v_phone))
           or (v_email is not null and lower(c.email) = v_email))
    limit 5;
end;
$$;
revoke execute on function public.find_duplicates(uuid, text, text, uuid) from public, anon;
grant execute on function public.find_duplicates(uuid, text, text, uuid) to authenticated;
