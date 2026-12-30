-- ---------------------------------------------------------------------------
-- "Connect WhatsApp": a company's owner or admin links their own WhatsApp
-- Business number through Meta's Embedded Signup, instead of the Super Admin
-- typing in a Phone number ID.
--
-- The `whatsapp-connect` Edge Function does the Meta side (code exchange,
-- subscribe our app to their WhatsApp account, register the number, give our
-- system user access) and then saves the number here with the service key.
-- The token Meta gives for their account is kept in the private schema, which
-- the browser and the API can never read.
-- ---------------------------------------------------------------------------

alter table public.whatsapp_numbers
  add column if not exists connected_via text not null default 'admin'
    check (connected_via in ('admin', 'signup')),
  add column if not exists connected_by uuid references auth.users(id) on delete set null,
  add column if not exists connected_at timestamptz,
  add column if not exists verified_name text check (verified_name is null or length(verified_name) <= 200),
  -- true when our own system user (the shared WHATSAPP_ACCESS_TOKEN) can send
  -- for this number; otherwise the number's own token below is used.
  add column if not exists shared_token_ok boolean not null default true;

create index if not exists whatsapp_numbers_connected_by_idx on public.whatsapp_numbers(connected_by);

-- One token per number connected through Embedded Signup. Service key only.
create table if not exists private.wa_number_tokens (
  number_id uuid primary key references public.whatsapp_numbers(id) on delete cascade,
  access_token text not null,
  expires_at timestamptz,
  pin text check (pin is null or pin ~ '^[0-9]{6}$'), -- two-step verification PIN we set when registering
  updated_at timestamptz not null default now()
);
revoke all on private.wa_number_tokens from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Can the signed-in person connect a number for this company?
-- Owners and admins only, and only once the Super Admin has switched the
-- WhatsApp Inbox on for the company (it is a paid, managed feature).
-- Called by the Edge Function as the person, so the usual checks apply.
-- ---------------------------------------------------------------------------
create or replace function public.wa_can_connect(p_ws uuid)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
declare
  w public.workspaces;
begin
  select * into w from public.workspaces where id = p_ws;
  if w.id is null then raise exception 'Company not found.'; end if;
  if not (public.is_workspace_admin(p_ws) or public.is_platform_admin()) then
    raise exception 'Only the owner or an admin can connect WhatsApp.';
  end if;
  if not w.whatsapp_enabled then
    raise exception 'WhatsApp is not switched on for this company yet. Ask IWILLCRM support to turn it on.';
  end if;
  if public.workspace_status(p_ws) in ('suspended', 'expired') then
    raise exception 'This company''s subscription is not active.';
  end if;
  return true;
end;
$$;
revoke execute on function public.wa_can_connect(uuid) from public, anon;
grant execute on function public.wa_can_connect(uuid) to authenticated;

-- Token to send from a number: the number's own token when our system user
-- can't send for it and the token hasn't expired; null means "use the shared
-- WHATSAPP_ACCESS_TOKEN". Service key only (used by Edge Functions).
create or replace function public.wa_number_token(p_phone_number_id text)
returns text
language sql stable security definer
set search_path = ''
as $$
  select t.access_token
  from public.whatsapp_numbers n
  join private.wa_number_tokens t on t.number_id = n.id
  where n.phone_number_id = p_phone_number_id
    and not n.shared_token_ok
    and (t.expires_at is null or t.expires_at > now());
$$;
revoke execute on function public.wa_number_token(text) from public, anon, authenticated;
grant execute on function public.wa_number_token(text) to service_role;

-- Save a number connected through Embedded Signup (service key only).
-- A number already linked to another company is refused; the same company
-- reconnecting it just refreshes the details and token.
create or replace function public.wa_save_connected_number(
  p_ws uuid, p_user uuid, p_phone_number_id text, p_waba_id text, p_display_phone text,
  p_verified_name text, p_token text, p_expires_at timestamptz, p_pin text, p_shared_token_ok boolean
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_existing public.whatsapp_numbers;
  v_id uuid;
begin
  select * into v_existing from public.whatsapp_numbers where phone_number_id = p_phone_number_id;
  if v_existing.id is not null and v_existing.workspace_id <> p_ws then
    raise exception 'This WhatsApp number is already linked to another company.';
  end if;

  if v_existing.id is null then
    insert into public.whatsapp_numbers
      (workspace_id, phone_number_id, waba_id, display_phone, label, verified_name,
       connected_via, connected_by, connected_at, shared_token_ok)
    values
      (p_ws, p_phone_number_id, p_waba_id, left(p_display_phone, 40), left(p_verified_name, 80), left(p_verified_name, 200),
       'signup', p_user, now(), p_shared_token_ok)
    returning id into v_id;
  else
    update public.whatsapp_numbers
       set waba_id = p_waba_id,
           display_phone = coalesce(left(p_display_phone, 40), display_phone),
           verified_name = coalesce(left(p_verified_name, 200), verified_name),
           connected_via = 'signup', connected_by = p_user, connected_at = now(),
           shared_token_ok = p_shared_token_ok, is_active = true
     where id = v_existing.id
    returning id into v_id;
  end if;

  insert into private.wa_number_tokens (number_id, access_token, expires_at, pin, updated_at)
  values (v_id, p_token, p_expires_at, p_pin, now())
  on conflict (number_id) do update
    set access_token = excluded.access_token, expires_at = excluded.expires_at,
        pin = coalesce(excluded.pin, private.wa_number_tokens.pin), updated_at = now();

  insert into public.admin_audit_log (actor_id, workspace_id, action, details)
  values (p_user, p_ws, 'whatsapp.connect',
          jsonb_build_object('number_id', v_id, 'phone_number_id', p_phone_number_id, 'display_phone', p_display_phone));
  return v_id;
end;
$$;
revoke execute on function public.wa_save_connected_number(uuid, uuid, text, text, text, text, text, timestamptz, text, boolean)
  from public, anon, authenticated;
grant execute on function public.wa_save_connected_number(uuid, uuid, text, text, text, text, text, timestamptz, text, boolean)
  to service_role;
