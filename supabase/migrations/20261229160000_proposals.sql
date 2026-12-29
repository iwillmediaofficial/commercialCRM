-- Sales & billing, phase 3 (29 Dec 2026): proposals and the customer link.
--   * Proposal = a quote (doc_type 'proposal') with text sections before the pricing.
--   * Saved proposal templates (sections with {placeholders}).
--   * Private link per quote (share_token): the customer views, accepts (name + tick,
--     optional drawn signature), declines with a reason, or leaves a comment.
--   * The salesperson is told on first view, decision and comment, and gets reminders
--     for quotes about to expire or sent but not opened (cron, 9 AM IST).

alter table public.quotes drop constraint quotes_doc_type_check;
alter table public.quotes add constraint quotes_doc_type_check check (doc_type in ('estimate', 'proforma', 'proposal'));

alter table public.quotes
  -- [{ "title": "About us", "body": "..." }]
  add column sections jsonb not null default '[]' check (jsonb_typeof(sections) = 'array' and pg_column_size(sections) <= 60000),
  add column share_token text unique check (share_token is null or share_token ~ '^[0-9a-f]{40,64}$'),
  add column first_viewed_at timestamptz,
  add column last_viewed_at timestamptz,
  add column view_count int not null default 0,
  add column accepted_name text check (accepted_name is null or length(accepted_name) <= 120),
  -- A small PNG data URL drawn by the customer.
  add column accepted_signature text check (accepted_signature is null or (accepted_signature like 'data:image/png;base64,%' and length(accepted_signature) <= 200000)),
  add column decided_by_customer boolean not null default false,
  add column reminded_expiry_at timestamptz,
  add column reminded_unopened_at timestamptz;

-- ---------------------------------------------------------------------------
-- Saved templates: everyone in the company can use them, admins edit.
-- ---------------------------------------------------------------------------
create table public.proposal_templates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  sections jsonb not null default '[]' check (jsonb_typeof(sections) = 'array' and pg_column_size(sections) <= 60000),
  terms text check (terms is null or length(terms) <= 5000),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index proposal_templates_ws_idx on public.proposal_templates(workspace_id, name);
create trigger proposal_templates_updated_at before update on public.proposal_templates
  for each row execute function private.set_updated_at();
alter table public.proposal_templates enable row level security;
create policy proposal_templates_read on public.proposal_templates for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy proposal_templates_write on public.proposal_templates for all to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing'))
  with check (public.can_admin_write(workspace_id, 'invoicing'));
grant select, insert, update, delete on public.proposal_templates to authenticated;

-- ---------------------------------------------------------------------------
-- Comments on a quote: from the customer (through the link) or from staff.
-- ---------------------------------------------------------------------------
create table public.quote_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  author_kind text not null check (author_kind in ('customer', 'staff')),
  author_name text check (author_name is null or length(author_name) <= 120),
  user_id uuid references auth.users(id) on delete set null,
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index quote_comments_quote_idx on public.quote_comments(quote_id, created_at);
alter table public.quote_comments enable row level security;
create policy quote_comments_read on public.quote_comments for select to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_id and q.workspace_id = quote_comments.workspace_id
                 and private.can_see_quote(q.workspace_id, q.created_by, q.assigned_to, q.lead_id)));
create policy quote_comments_insert on public.quote_comments for insert to authenticated
  with check (author_kind = 'staff' and user_id = (select auth.uid()) and public.can_write(workspace_id, 'invoicing')
              and exists (select 1 from public.quotes q where q.id = quote_id and q.workspace_id = quote_comments.workspace_id
                          and private.can_see_quote(q.workspace_id, q.created_by, q.assigned_to, q.lead_id)));
grant select, insert on public.quote_comments to authenticated;

-- Proposals have their own number series (PRO/...).
create or replace function private.document_number_used(p_ws uuid, p_type text, p_number text)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_type in ('invoice', 'bill_of_supply', 'credit_note', 'debit_note') then
    return exists (select 1 from public.invoices where workspace_id = p_ws and invoice_number = p_number);
  end if;
  if p_type in ('estimate', 'proforma', 'proposal') then
    return exists (select 1 from public.quotes where workspace_id = p_ws and number = p_number);
  end if;
  if p_type in ('receipt', 'refund') then
    return exists (select 1 from public.receipts where workspace_id = p_ws and number = p_number);
  end if;
  return false;
end;
$$;

-- Lead timeline lines name the right document and say when the customer decided.
create or replace function private.quote_lead_follow()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_label text := case new.doc_type when 'proforma' then 'Pro forma' when 'proposal' then 'Proposal' else 'Estimate' end;
  v_amount text := '₹' || to_char(new.total, 'FM99,99,99,99,990.00');
  v_by text := case when new.decided_by_customer then ' by the customer' || coalesce(' (' || new.accepted_name || ')', '') else '' end;
begin
  if new.lead_id is null or new.status = old.status then
    return new;
  end if;
  if new.status = 'sent' then
    update public.leads set stage = 'proposal_sent'
    where id = new.lead_id and stage in ('new', 'contacted', 'qualified');
    insert into public.lead_activities (workspace_id, lead_id, kind, body, details, created_by)
    values (new.workspace_id, new.lead_id, 'remark', v_label || ' ' || new.number || ' sent for ' || v_amount || '.',
            jsonb_build_object('quote_id', new.id, 'auto', true), (select auth.uid()));
  elsif new.status = 'accepted' then
    update public.leads set stage = 'won', value = new.total
    where id = new.lead_id and stage <> 'won';
    insert into public.lead_activities (workspace_id, lead_id, kind, body, details, created_by)
    values (new.workspace_id, new.lead_id, 'remark', v_label || ' ' || new.number || ' accepted' || v_by || ' (' || v_amount || ').',
            jsonb_build_object('quote_id', new.id, 'auto', true), (select auth.uid()));
  elsif new.status = 'declined' then
    insert into public.lead_activities (workspace_id, lead_id, kind, body, details, created_by)
    values (new.workspace_id, new.lead_id, 'remark',
            v_label || ' ' || new.number || ' declined' || v_by || coalesce(': ' || new.decline_reason, '') || '.',
            jsonb_build_object('quote_id', new.id, 'auto', true), (select auth.uid()));
  end if;
  return new;
end;
$$;

-- Who hears about the customer's actions: the salesperson, else whoever made it.
create or replace function private.quote_notify(q public.quotes, p_title text, p_message text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := coalesce(q.assigned_to, q.created_by);
begin
  if v_user is null or not exists (select 1 from public.workspace_members m where m.workspace_id = q.workspace_id and m.user_id = v_user and m.is_active) then
    return;
  end if;
  insert into public.notifications (workspace_id, user_id, type, title, message, link)
  values (q.workspace_id, v_user, 'quote', left(p_title, 200), left(p_message, 300), '/estimates?open=' || q.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Make (or reuse) the private link. Anyone who can see and edit the quote.
-- ---------------------------------------------------------------------------
create or replace function public.share_quote(p_quote uuid)
returns text
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_token text;
  v_status text;
begin
  select status, share_token into v_status, v_token from public.quotes where id = p_quote;
  if v_status is null then
    raise exception 'Quotation not found.' using errcode = 'P0001';
  end if;
  if v_status = 'draft' then
    raise exception 'Mark it as sent first. A draft has no number yet.' using errcode = 'P0001';
  end if;
  if v_token is null then
    update public.quotes
    set share_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
    where id = p_quote
    returning share_token into v_token;
    if v_token is null then
      raise exception 'You can''t share this one.' using errcode = 'P0001';
    end if;
  end if;
  return v_token;
end;
$$;
revoke execute on function public.share_quote(uuid) from public, anon;
grant execute on function public.share_quote(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- The customer's page (no sign-in). Returns null for an unknown or draft link.
-- Opening it as a member of the company doesn't count as a customer view.
-- ---------------------------------------------------------------------------
create or replace function public.public_quote(p_token text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
  s public.workspace_settings;
  b public.branches;
  v_party jsonb;
  v_staff boolean;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{40,64}$' then
    return null;
  end if;
  select * into q from public.quotes where share_token = p_token;
  if q.id is null or q.status = 'draft' then
    return null;
  end if;
  select * into s from public.workspace_settings where workspace_id = q.workspace_id;
  if q.branch_id is not null then
    select * into b from public.branches where workspace_id = q.workspace_id and id = q.branch_id;
  end if;

  v_staff := (select auth.uid()) is not null and (public.is_workspace_member(q.workspace_id) or public.is_platform_admin());
  if not v_staff then
    update public.quotes
    set view_count = view_count + 1, last_viewed_at = now(), first_viewed_at = coalesce(first_viewed_at, now())
    where id = q.id;
    if q.first_viewed_at is null then
      perform private.quote_notify(q, 'Customer opened ' || coalesce(q.number, 'a quotation'),
                                   coalesce(q.title, 'Your ' || case q.doc_type when 'proposal' then 'proposal' when 'proforma' then 'pro forma' else 'estimate' end || ' was viewed for the first time.'));
    end if;
  end if;

  if q.client_id is not null then
    select jsonb_build_object('name', c.company_name, 'nameMl', c.name_ml, 'person', c.contact_person, 'address', c.address,
                              'phone', c.phone, 'email', c.email, 'gstin', c.gstin)
      into v_party from public.clients c where c.id = q.client_id;
  elsif q.lead_id is not null then
    select jsonb_build_object('name', coalesce(l.company, l.name), 'nameMl', null, 'person', case when l.company is not null then l.name end,
                              'address', null, 'phone', l.phone, 'email', l.email, 'gstin', null)
      into v_party from public.leads l where l.id = q.lead_id;
  end if;

  return jsonb_build_object(
    'quote', (to_jsonb(q) - 'internal_note' - 'share_token' - 'created_by' - 'reminded_expiry_at' - 'reminded_unopened_at'
              - 'view_count' - 'first_viewed_at' - 'last_viewed_at' - 'copied_from' - 'converted_invoice_id' - 'proforma_id'),
    'items', coalesce((select jsonb_agg(to_jsonb(i) - 'catalog_item_id' order by i.position) from public.quote_items i where i.quote_id = q.id), '[]'::jsonb),
    'settings', jsonb_build_object('company_name', s.company_name, 'legal_name', s.legal_name, 'address', s.address, 'city', s.city,
                                   'state', s.state, 'state_code', s.state_code, 'postal_code', s.postal_code, 'phone', s.phone,
                                   'email', s.email, 'website', s.website, 'gstin', s.gstin,
                                   'bank_details', case when q.doc_type = 'proforma' then s.bank_details end),
    'branch', case when b.id is null then null else jsonb_build_object('address', b.address, 'city', b.city, 'state_code', b.state_code,
                                   'postal_code', b.postal_code, 'gstin', b.gstin, 'phone', b.phone) end,
    'states', coalesce((select jsonb_agg(jsonb_build_object('code', g.code, 'name', g.name)) from public.gst_states() g
                        where g.code in (q.place_of_supply, b.state_code, s.state_code)), '[]'::jsonb),
    'party', v_party,
    'prepared_by', (select p.full_name from public.profiles p where p.id = coalesce(q.assigned_to, q.created_by)),
    'expired', q.status = 'expired' or (q.valid_until is not null and q.valid_until < (now() at time zone 'Asia/Kolkata')::date),
    'comments', coalesce((select jsonb_agg(jsonb_build_object('kind', c.author_kind, 'name', c.author_name, 'body', c.body, 'at', c.created_at)
                                           order by c.created_at)
                          from public.quote_comments c where c.quote_id = q.id), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.public_quote(text) from public;
grant execute on function public.public_quote(text) to anon, authenticated;

-- Accept or decline from the link. Only while the quote is sent and still valid.
create or replace function public.public_quote_decide(p_token text, p_decision text, p_name text, p_signature text default null, p_reason text default null)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v_name text := left(btrim(coalesce(p_name, '')), 120);
begin
  if p_token is null or p_token !~ '^[0-9a-f]{40,64}$' then
    raise exception 'This link is not valid.' using errcode = 'P0001';
  end if;
  select * into q from public.quotes where share_token = p_token for update;
  if q.id is null or q.status = 'draft' then
    raise exception 'This link is not valid.' using errcode = 'P0001';
  end if;
  if q.status in ('accepted', 'declined') then
    raise exception 'This was already %.', q.status using errcode = 'P0001';
  end if;
  if q.status = 'expired' or (q.valid_until is not null and q.valid_until < (now() at time zone 'Asia/Kolkata')::date) then
    raise exception 'This has expired. Ask for a fresh one.' using errcode = 'P0001';
  end if;
  if p_decision not in ('accepted', 'declined') then
    raise exception 'Choose accept or decline.' using errcode = 'P0001';
  end if;
  if p_decision = 'accepted' and length(v_name) < 2 then
    raise exception 'Type your name to accept.' using errcode = 'P0001';
  end if;
  if p_signature is not null and (p_signature not like 'data:image/png;base64,%' or length(p_signature) > 200000) then
    raise exception 'The signature could not be saved. Clear it and sign again.' using errcode = 'P0001';
  end if;

  update public.quotes
  set status = p_decision,
      decided_by_customer = true,
      accepted_name = nullif(v_name, ''),
      accepted_signature = case when p_decision = 'accepted' then p_signature end,
      decline_reason = case when p_decision = 'declined' then nullif(left(btrim(coalesce(p_reason, '')), 500), '') end
  where id = q.id
  returning * into q;

  perform private.quote_notify(q,
    case when p_decision = 'accepted' then '🎉 ' || coalesce(q.number, 'Quotation') || ' accepted' else coalesce(q.number, 'Quotation') || ' declined' end,
    coalesce(nullif(v_name, ''), 'The customer') || case when p_decision = 'accepted' then ' accepted it online.' else ' declined it' || coalesce(': ' || q.decline_reason, '.') end);
  return p_decision;
end;
$$;
revoke execute on function public.public_quote_decide(text, text, text, text, text) from public;
grant execute on function public.public_quote_decide(text, text, text, text, text) to anon, authenticated;

-- A comment or question from the customer (at most 20 a day per quote).
create or replace function public.public_quote_comment(p_token text, p_name text, p_body text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v_body text := left(btrim(coalesce(p_body, '')), 2000);
begin
  if p_token is null or p_token !~ '^[0-9a-f]{40,64}$' then
    raise exception 'This link is not valid.' using errcode = 'P0001';
  end if;
  select * into q from public.quotes where share_token = p_token;
  if q.id is null or q.status = 'draft' then
    raise exception 'This link is not valid.' using errcode = 'P0001';
  end if;
  if v_body = '' then
    raise exception 'Write your message first.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.quote_comments where quote_id = q.id and author_kind = 'customer' and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many messages today. Please call us instead.' using errcode = 'P0001';
  end if;
  insert into public.quote_comments (workspace_id, quote_id, author_kind, author_name, body)
  values (q.workspace_id, q.id, 'customer', nullif(left(btrim(coalesce(p_name, '')), 120), ''), v_body);
  perform private.quote_notify(q, 'New comment on ' || coalesce(q.number, 'a quotation'),
                               coalesce(nullif(btrim(p_name), '') || ': ', '') || left(v_body, 200));
end;
$$;
revoke execute on function public.public_quote_comment(text, text, text) from public;
grant execute on function public.public_quote_comment(text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Daily reminders for the salesperson (run at 9 AM IST).
-- ---------------------------------------------------------------------------
create or replace function private.quote_reminders()
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
  n int := 0;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for q in
    select * from public.quotes
    where status = 'sent' and reminded_expiry_at is null and valid_until between v_today and v_today + 3
  loop
    perform private.quote_notify(q, coalesce(q.number, 'Quotation') || ' expires ' ||
                                    case when q.valid_until = v_today then 'today' else 'on ' || to_char(q.valid_until, 'DD Mon') end,
                                 'Follow up with the customer before it runs out.');
    update public.quotes set reminded_expiry_at = now() where id = q.id;
    n := n + 1;
  end loop;
  for q in
    select * from public.quotes
    where status = 'sent' and share_token is not null and first_viewed_at is null and reminded_unopened_at is null
      and sent_at < now() - interval '2 days'
  loop
    perform private.quote_notify(q, coalesce(q.number, 'Quotation') || ' not opened yet',
                                 'Sent over 2 days ago and the customer hasn''t opened the link. Give them a call.');
    update public.quotes set reminded_unopened_at = now() where id = q.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Copying a quote starts a fresh link and fresh customer details.
create or replace function private.quote_copy_reset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.share_token := null;
    new.first_viewed_at := null;
    new.last_viewed_at := null;
    new.view_count := 0;
    new.accepted_name := null;
    new.accepted_signature := null;
    new.decided_by_customer := false;
    new.reminded_expiry_at := null;
    new.reminded_unopened_at := null;
    if new.copied_from is not null and new.sections = '[]'::jsonb then
      new.sections := coalesce((select sections from public.quotes where id = new.copied_from), '[]'::jsonb);
    end if;
  end if;
  return new;
end;
$$;
create trigger quotes_copy_reset before insert on public.quotes
  for each row execute function private.quote_copy_reset();

-- Applied separately (cron.schedule hangs inside a migration run through the MCP tool):
-- select cron.schedule('quote-reminders', '30 3 * * *', $$select private.quote_reminders()$$);  -- job 14
