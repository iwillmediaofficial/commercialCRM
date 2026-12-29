-- Sales & billing, phase 2 (29 Dec 2026): estimates / quotations and pro forma invoices.
--   * For a client or a lead; lines from the products list (with picture) or typed
--   * Line discount %, overall discount (₹ or %) shared over the lines before GST,
--     extra charges (delivery, installation...) with their own GST, round off
--   * Draft -> Sent (gets its number) -> Accepted / Declined / Expired (automatic after valid till)
--   * Convert to invoice (admins) or estimate -> pro forma; the lead moves to Proposal sent / Won

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  doc_type text not null default 'estimate' check (doc_type in ('estimate', 'proforma')),
  number text,
  status text not null default 'draft' check (status in ('draft', 'sent', 'accepted', 'declined', 'expired')),
  client_id uuid references public.clients(id) on delete restrict,
  lead_id uuid references public.leads(id) on delete set null,
  branch_id uuid,
  title text check (title is null or length(title) <= 200),
  reference text check (reference is null or length(reference) <= 100),
  issue_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  valid_until date,
  assigned_to uuid references auth.users(id) on delete set null,
  place_of_supply text check (place_of_supply is null or place_of_supply ~ '^[0-9]{2}$'),
  template text not null default 'standard' check (template in ('standard', 'pictures')),
  discount_type text not null default 'amount' check (discount_type in ('amount', 'percent')),
  discount_value numeric(12,2) not null default 0 check (discount_value >= 0),
  -- [{ "label": "Delivery", "amount": 500, "tax_rate": 18 }]
  charges jsonb not null default '[]' check (jsonb_typeof(charges) = 'array'),
  round_off boolean not null default true,
  -- Worked out by the database from the lines (see private.quote_totals).
  subtotal numeric(12,2) not null default 0,       -- lines after line discounts
  discount_amount numeric(12,2) not null default 0, -- overall discount in rupees
  charges_total numeric(12,2) not null default 0,
  taxable_total numeric(12,2) not null default 0,
  tax_total numeric(12,2) not null default 0,
  round_off_amount numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  notes text check (notes is null or length(notes) <= 5000),
  terms text check (terms is null or length(terms) <= 5000),
  internal_note text check (internal_note is null or length(internal_note) <= 5000),
  decline_reason text check (decline_reason is null or length(decline_reason) <= 500),
  copied_from uuid references public.quotes(id) on delete set null,
  converted_invoice_id uuid references public.invoices(id) on delete set null,
  proforma_id uuid references public.quotes(id) on delete set null,
  sent_at timestamptz,
  decided_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, number),
  check (client_id is not null or lead_id is not null),
  check (valid_until is null or valid_until >= issue_date),
  foreign key (workspace_id, branch_id) references public.branches(workspace_id, id)
);
create index quotes_ws_idx on public.quotes(workspace_id, doc_type, status, issue_date desc);
create index quotes_client_idx on public.quotes(client_id) where client_id is not null;
create index quotes_lead_idx on public.quotes(lead_id) where lead_id is not null;
create index quotes_assigned_idx on public.quotes(workspace_id, assigned_to);
create trigger quotes_updated_at before update on public.quotes
  for each row execute function private.set_updated_at();

create table public.quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.quotes(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  catalog_item_id uuid references public.catalog_items(id) on delete set null,
  name text not null check (length(btrim(name)) between 1 and 300),
  details text check (details is null or length(details) <= 2000),
  image_path text,
  show_image boolean not null default true,
  hsn_sac text check (hsn_sac is null or hsn_sac ~ '^[0-9]{4,8}$'),
  unit text check (unit is null or length(unit) <= 20),
  quantity numeric(12,3) not null default 1 check (quantity > 0),
  rate numeric(12,2) not null default 0 check (rate >= 0),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  tax_rate numeric(5,2) not null default 0 check (tax_rate between 0 and 100),
  -- After the line discount, before the overall discount and GST.
  amount numeric(12,2) generated always as (round(quantity * rate * (1 - discount_percent / 100), 2)) stored,
  position int not null default 0
);
create index quote_items_quote_idx on public.quote_items(quote_id, position);
create index quote_items_catalog_idx on public.quote_items(catalog_item_id) where catalog_item_id is not null;

-- ---------------------------------------------------------------------------
-- Who sees what: admins see all; staff see quotes they made, are the salesperson
-- on, or that belong to a lead assigned to them.
-- ---------------------------------------------------------------------------
create or replace function private.can_see_quote(p_ws uuid, p_created_by uuid, p_assigned uuid, p_lead uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select public.is_platform_admin()
      or public.is_workspace_admin(p_ws)
      or (public.is_workspace_member(p_ws) and (
            p_created_by = (select auth.uid())
         or p_assigned = (select auth.uid())
         or exists (select 1 from public.leads l where l.id = p_lead and l.assigned_to = (select auth.uid()))));
$$;

alter table public.quotes enable row level security;
create policy quotes_read on public.quotes for select to authenticated
  using (private.can_see_quote(workspace_id, created_by, assigned_to, lead_id));
create policy quotes_insert on public.quotes for insert to authenticated
  with check (public.can_write(workspace_id, 'invoicing') and created_by = (select auth.uid())
              and private.can_see_quote(workspace_id, created_by, assigned_to, lead_id));
create policy quotes_update on public.quotes for update to authenticated
  using (public.can_write(workspace_id, 'invoicing') and private.can_see_quote(workspace_id, created_by, assigned_to, lead_id))
  with check (public.can_write(workspace_id, 'invoicing') and private.can_see_quote(workspace_id, created_by, assigned_to, lead_id));
create policy quotes_delete on public.quotes for delete to authenticated
  using (status = 'draft' and public.can_write(workspace_id, 'invoicing')
         and private.can_see_quote(workspace_id, created_by, assigned_to, lead_id));
grant select, insert, update, delete on public.quotes to authenticated;

alter table public.quote_items enable row level security;
create policy quote_items_read on public.quote_items for select to authenticated
  using (exists (select 1 from public.quotes q where q.id = quote_id));
create policy quote_items_write on public.quote_items for all to authenticated
  using (public.can_write(workspace_id, 'invoicing') and exists (select 1 from public.quotes q where q.id = quote_id and q.workspace_id = quote_items.workspace_id))
  with check (public.can_write(workspace_id, 'invoicing') and exists (select 1 from public.quotes q where q.id = quote_id and q.workspace_id = quote_items.workspace_id));
grant select, insert, update, delete on public.quote_items to authenticated;

-- Client, lead and salesperson must be from the same company.
create or replace function private.quote_refs()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.client_id is not null and not exists (select 1 from public.clients where id = new.client_id and workspace_id = new.workspace_id) then
    raise exception 'That client is not in this company.' using errcode = 'P0001';
  end if;
  if new.lead_id is not null and not exists (select 1 from public.leads where id = new.lead_id and workspace_id = new.workspace_id) then
    raise exception 'That lead is not in this company.' using errcode = 'P0001';
  end if;
  if new.assigned_to is not null and not exists (select 1 from public.workspace_members where user_id = new.assigned_to and workspace_id = new.workspace_id) then
    raise exception 'The salesperson is not in this company.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and new.workspace_id <> old.workspace_id then
    raise exception 'A quotation cannot move to another company.';
  end if;
  return new;
end;
$$;
create trigger quotes_refs before insert or update on public.quotes
  for each row execute function private.quote_refs();

-- New quotes go to the creator's branch, else the main branch.
create or replace function private.quote_branch_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.branch_id is null then
    select m.branch_id into new.branch_id
    from public.workspace_members m
    join public.branches b on b.workspace_id = m.workspace_id and b.id = m.branch_id and b.is_active
    where m.workspace_id = new.workspace_id and m.user_id = coalesce(new.assigned_to, (select auth.uid()));
  end if;
  if new.branch_id is null then
    select id into new.branch_id from public.branches where workspace_id = new.workspace_id and is_default;
  end if;
  return new;
end;
$$;
create trigger quotes_branch_default before insert on public.quotes
  for each row execute function private.quote_branch_default();

-- The number is given when a quote leaves draft, from its type's series.
create or replace function private.quote_number_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(new.number), '') = '' then
    new.number := null;
    if new.status <> 'draft' then
      new.number := private.next_document_number(new.workspace_id, new.doc_type, new.branch_id, new.issue_date);
    end if;
  end if;
  if new.status = 'sent' and (tg_op = 'INSERT' or old.status = 'draft') then
    new.sent_at := now();
  end if;
  if new.status in ('accepted', 'declined') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    new.decided_at := now();
  end if;
  if tg_op = 'UPDATE' and old.status <> 'draft' and new.status = 'draft' then
    raise exception 'A sent quotation cannot go back to draft. Make a copy instead.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger quotes_number before insert or update of status, number on public.quotes
  for each row execute function private.quote_number_default();

-- Numbers already used by estimates / pro forma count as taken.
create or replace function private.document_number_used(p_ws uuid, p_type text, p_number text)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_type = 'invoice' then
    return exists (select 1 from public.invoices where workspace_id = p_ws and invoice_number = p_number);
  end if;
  if p_type in ('estimate', 'proforma') then
    return exists (select 1 from public.quotes where workspace_id = p_ws and number = p_number);
  end if;
  return false;
end;
$$;

-- ---------------------------------------------------------------------------
-- Totals. The overall discount is shared over the lines by value before GST,
-- so GST is charged on the discounted amount.
-- ---------------------------------------------------------------------------
create or replace function private.quote_totals(p_quote uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
  v_sub numeric := 0;
  v_disc numeric := 0;
  v_tax numeric := 0;
  v_ch numeric := 0;
  v_ch_tax numeric := 0;
  v_before numeric;
  v_round numeric := 0;
begin
  select * into q from public.quotes where id = p_quote;
  if q.id is null then return; end if;
  select coalesce(sum(amount), 0) into v_sub from public.quote_items where quote_id = p_quote;
  v_disc := case when q.discount_type = 'percent' then round(v_sub * least(q.discount_value, 100) / 100, 2)
                 else least(q.discount_value, v_sub) end;
  select coalesce(sum(round((amount - case when v_sub > 0 then amount * v_disc / v_sub else 0 end) * tax_rate / 100, 2)), 0)
    into v_tax from public.quote_items where quote_id = p_quote;
  select coalesce(sum(round(coalesce((c ->> 'amount')::numeric, 0), 2)), 0),
         coalesce(sum(round(coalesce((c ->> 'amount')::numeric, 0) * coalesce((c ->> 'tax_rate')::numeric, 0) / 100, 2)), 0)
    into v_ch, v_ch_tax from jsonb_array_elements(q.charges) c;
  v_before := v_sub - v_disc + v_ch + v_tax + v_ch_tax;
  if q.round_off then
    v_round := round(v_before) - v_before;
  end if;
  update public.quotes
  set subtotal = v_sub, discount_amount = v_disc, charges_total = v_ch,
      taxable_total = v_sub - v_disc + v_ch, tax_total = v_tax + v_ch_tax,
      round_off_amount = v_round, total = v_before + v_round
  where id = p_quote
    and (subtotal, discount_amount, charges_total, taxable_total, tax_total, round_off_amount, total)
        is distinct from (v_sub, v_disc, v_ch, v_sub - v_disc + v_ch, v_tax + v_ch_tax, v_round, v_before + v_round);
end;
$$;

-- ---------------------------------------------------------------------------
-- save_quote: header + lines in one go.
--   p_header: doc_type, client_id, lead_id, branch_id, title, reference, issue_date, valid_until,
--             assigned_to, place_of_supply, template, discount_type, discount_value, charges,
--             round_off, notes, terms, internal_note
--   p_items:  [{ id?, catalog_item_id, name, details, image_path, show_image, hsn_sac, unit,
--               quantity, rate, discount_percent, tax_rate }]
-- ---------------------------------------------------------------------------
create or replace function public.save_quote(p_workspace_id uuid, p_quote_id uuid, p_header jsonb, p_items jsonb, p_mark_sent boolean default false)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_id uuid := p_quote_id;
  v_status text;
  v_keep uuid[];
  v_charges jsonb := coalesce(p_header -> 'charges', '[]'::jsonb);
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one line.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
             where coalesce(btrim(e ->> 'name'), '') = ''
                or coalesce((e ->> 'quantity')::numeric, 0) <= 0
                or coalesce((e ->> 'rate')::numeric, 0) < 0) then
    raise exception 'Every line needs a name, a quantity above 0 and a rate of 0 or more.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(v_charges) <> 'array' then
    v_charges := '[]'::jsonb;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('label', left(btrim(c ->> 'label'), 80),
                                               'amount', round(greatest(coalesce((c ->> 'amount')::numeric, 0), 0), 2),
                                               'tax_rate', least(greatest(coalesce((c ->> 'tax_rate')::numeric, 0), 0), 100))), '[]'::jsonb)
    into v_charges
  from jsonb_array_elements(v_charges) c
  where coalesce(btrim(c ->> 'label'), '') <> '' and coalesce((c ->> 'amount')::numeric, 0) > 0;

  if v_id is null then
    insert into public.quotes (workspace_id, doc_type, client_id, lead_id, branch_id, title, reference, issue_date, valid_until,
                               assigned_to, place_of_supply, template, discount_type, discount_value, charges, round_off,
                               notes, terms, internal_note, copied_from, created_by)
    values (p_workspace_id, coalesce(p_header ->> 'doc_type', 'estimate'),
            nullif(p_header ->> 'client_id', '')::uuid, nullif(p_header ->> 'lead_id', '')::uuid, nullif(p_header ->> 'branch_id', '')::uuid,
            nullif(btrim(p_header ->> 'title'), ''), nullif(btrim(p_header ->> 'reference'), ''),
            coalesce(nullif(p_header ->> 'issue_date', '')::date, (now() at time zone 'Asia/Kolkata')::date), nullif(p_header ->> 'valid_until', '')::date,
            coalesce(nullif(p_header ->> 'assigned_to', '')::uuid, (select auth.uid())), nullif(p_header ->> 'place_of_supply', ''),
            coalesce(nullif(p_header ->> 'template', ''), 'standard'), coalesce(nullif(p_header ->> 'discount_type', ''), 'amount'),
            coalesce((p_header ->> 'discount_value')::numeric, 0), v_charges, coalesce((p_header ->> 'round_off')::boolean, true),
            nullif(btrim(p_header ->> 'notes'), ''), nullif(btrim(p_header ->> 'terms'), ''), nullif(btrim(p_header ->> 'internal_note'), ''),
            nullif(p_header ->> 'copied_from', '')::uuid, (select auth.uid()))
    returning id into v_id;
  else
    select status into v_status from public.quotes where id = v_id and workspace_id = p_workspace_id;
    if v_status is null then
      raise exception 'Quotation not found.' using errcode = 'P0001';
    end if;
    if v_status not in ('draft', 'sent') then
      raise exception 'Only draft or sent quotations can be edited. Make a copy to change an accepted, declined or expired one.' using errcode = 'P0001';
    end if;
    update public.quotes
    set doc_type = case when v_status = 'draft' then coalesce(p_header ->> 'doc_type', doc_type) else doc_type end,
        client_id = nullif(p_header ->> 'client_id', '')::uuid,
        lead_id = nullif(p_header ->> 'lead_id', '')::uuid,
        branch_id = case when v_status = 'draft' and p_header ? 'branch_id' then nullif(p_header ->> 'branch_id', '')::uuid else branch_id end,
        title = nullif(btrim(p_header ->> 'title'), ''),
        reference = nullif(btrim(p_header ->> 'reference'), ''),
        issue_date = coalesce(nullif(p_header ->> 'issue_date', '')::date, issue_date),
        valid_until = nullif(p_header ->> 'valid_until', '')::date,
        assigned_to = coalesce(nullif(p_header ->> 'assigned_to', '')::uuid, assigned_to),
        place_of_supply = nullif(p_header ->> 'place_of_supply', ''),
        template = coalesce(nullif(p_header ->> 'template', ''), template),
        discount_type = coalesce(nullif(p_header ->> 'discount_type', ''), discount_type),
        discount_value = coalesce((p_header ->> 'discount_value')::numeric, 0),
        charges = v_charges,
        round_off = coalesce((p_header ->> 'round_off')::boolean, round_off),
        notes = nullif(btrim(p_header ->> 'notes'), ''),
        terms = nullif(btrim(p_header ->> 'terms'), ''),
        internal_note = nullif(btrim(p_header ->> 'internal_note'), '')
    where id = v_id;
  end if;

  select coalesce(array_agg((e ->> 'id')::uuid) filter (where nullif(e ->> 'id', '') is not null), '{}')
    into v_keep from jsonb_array_elements(p_items) e;
  delete from public.quote_items where quote_id = v_id and not (id = any (v_keep));

  update public.quote_items it
  set catalog_item_id = nullif(x.e ->> 'catalog_item_id', '')::uuid,
      name = btrim(x.e ->> 'name'),
      details = nullif(btrim(x.e ->> 'details'), ''),
      image_path = nullif(x.e ->> 'image_path', ''),
      show_image = coalesce((x.e ->> 'show_image')::boolean, true),
      hsn_sac = nullif(btrim(x.e ->> 'hsn_sac'), ''),
      unit = nullif(btrim(x.e ->> 'unit'), ''),
      quantity = (x.e ->> 'quantity')::numeric,
      rate = (x.e ->> 'rate')::numeric,
      discount_percent = coalesce((x.e ->> 'discount_percent')::numeric, 0),
      tax_rate = coalesce((x.e ->> 'tax_rate')::numeric, 0),
      position = (x.o - 1)::int
  from jsonb_array_elements(p_items) with ordinality as x(e, o)
  where nullif(x.e ->> 'id', '') is not null and it.id = (x.e ->> 'id')::uuid and it.quote_id = v_id;

  insert into public.quote_items (quote_id, workspace_id, catalog_item_id, name, details, image_path, show_image, hsn_sac, unit,
                                  quantity, rate, discount_percent, tax_rate, position)
  select v_id, p_workspace_id, nullif(x.e ->> 'catalog_item_id', '')::uuid, btrim(x.e ->> 'name'), nullif(btrim(x.e ->> 'details'), ''),
         nullif(x.e ->> 'image_path', ''), coalesce((x.e ->> 'show_image')::boolean, true), nullif(btrim(x.e ->> 'hsn_sac'), ''),
         nullif(btrim(x.e ->> 'unit'), ''), (x.e ->> 'quantity')::numeric, (x.e ->> 'rate')::numeric,
         coalesce((x.e ->> 'discount_percent')::numeric, 0), coalesce((x.e ->> 'tax_rate')::numeric, 0), (x.o - 1)::int
  from jsonb_array_elements(p_items) with ordinality as x(e, o)
  where nullif(x.e ->> 'id', '') is null;

  perform private.quote_totals(v_id);
  if p_mark_sent then
    update public.quotes set status = 'sent' where id = v_id and status = 'draft';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.save_quote(uuid, uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.save_quote(uuid, uuid, jsonb, jsonb, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Status changes: sent / accepted / declined. The lead follows along.
-- ---------------------------------------------------------------------------
create or replace function public.set_quote_status(p_quote uuid, p_status text, p_reason text default null)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  q public.quotes;
begin
  select * into q from public.quotes where id = p_quote;
  if q.id is null then
    raise exception 'Quotation not found.' using errcode = 'P0001';
  end if;
  if p_status not in ('sent', 'accepted', 'declined') then
    raise exception 'Unknown status.' using errcode = 'P0001';
  end if;
  if q.total <= 0 then
    raise exception 'Add at least one line with a rate above ₹0 first.' using errcode = 'P0001';
  end if;
  update public.quotes
  set status = p_status,
      decline_reason = case when p_status = 'declined' then nullif(btrim(coalesce(p_reason, '')), '') else null end
  where id = p_quote;
end;
$$;
revoke execute on function public.set_quote_status(uuid, text, text) from public, anon;
grant execute on function public.set_quote_status(uuid, text, text) to authenticated;

create or replace function private.quote_lead_follow()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_label text := case new.doc_type when 'proforma' then 'Pro forma' else 'Estimate' end;
  v_amount text := '₹' || to_char(new.total, 'FM99,99,99,99,990.00');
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
    values (new.workspace_id, new.lead_id, 'remark', v_label || ' ' || new.number || ' accepted (' || v_amount || ').',
            jsonb_build_object('quote_id', new.id, 'auto', true), (select auth.uid()));
  elsif new.status = 'declined' then
    insert into public.lead_activities (workspace_id, lead_id, kind, body, details, created_by)
    values (new.workspace_id, new.lead_id, 'remark',
            v_label || ' ' || new.number || ' declined' || coalesce(': ' || new.decline_reason, '') || '.',
            jsonb_build_object('quote_id', new.id, 'auto', true), (select auth.uid()));
  end if;
  return new;
end;
$$;
create trigger quotes_lead_follow after update of status on public.quotes
  for each row execute function private.quote_lead_follow();

-- ---------------------------------------------------------------------------
-- Convert: estimate -> pro forma (anyone who can see it), estimate/pro forma -> invoice (admins).
-- The invoice gets the same taxable values per line, so its total matches.
-- ---------------------------------------------------------------------------
create or replace function public.convert_quote_to_invoice(p_quote uuid)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  q public.quotes;
  v_client uuid;
  v_inv uuid;
  v_terms int;
  v_items jsonb;
  s public.workspace_settings;
begin
  select * into q from public.quotes where id = p_quote;
  if q.id is null then
    raise exception 'Quotation not found.' using errcode = 'P0001';
  end if;
  if not public.can_admin_write(q.workspace_id, 'invoicing') then
    raise exception 'Only owners and admins can make invoices.' using errcode = '42501';
  end if;
  if q.converted_invoice_id is not null then
    raise exception 'This was already turned into an invoice.' using errcode = 'P0001';
  end if;
  if q.status = 'draft' then
    raise exception 'Mark it as sent or accepted first.' using errcode = 'P0001';
  end if;
  v_client := q.client_id;
  if v_client is null then
    select converted_client_id into v_client from public.leads where id = q.lead_id;
  end if;
  if v_client is null then
    raise exception 'This is for a lead. Turn the lead into a client first (lead panel > Convert to client).' using errcode = 'P0001';
  end if;
  select * into s from public.workspace_settings where workspace_id = q.workspace_id;
  v_terms := coalesce(s.default_payment_terms_days, 15);

  -- Each line's rate is its share after the line and overall discounts, so GST matches.
  select jsonb_agg(x order by pos) into v_items from (
    select jsonb_build_object(
             'description', i.name || coalesce(' – ' || replace(i.details, E'\n', ' | '), ''),
             'hsn_sac', coalesce(i.hsn_sac, ''),
             'quantity', i.quantity,
             'rate', round((i.amount - case when q.subtotal > 0 then i.amount * q.discount_amount / q.subtotal else 0 end) / i.quantity, 2),
             'tax_rate', i.tax_rate,
             'catalog_item_id', i.catalog_item_id,
             'unit', coalesce(i.unit, '')) as x, i.position as pos
    from public.quote_items i where i.quote_id = q.id
    union all
    select jsonb_build_object('description', c ->> 'label', 'hsn_sac', '', 'quantity', 1, 'rate', (c ->> 'amount')::numeric,
                              'tax_rate', coalesce((c ->> 'tax_rate')::numeric, 0)), 100000 + o
    from jsonb_array_elements(q.charges) with ordinality as t(c, o)
  ) z;

  v_inv := public.save_invoice(
    q.workspace_id, null,
    jsonb_build_object(
      'client_id', v_client,
      'issue_date', (now() at time zone 'Asia/Kolkata')::date,
      'due_date', (now() at time zone 'Asia/Kolkata')::date + v_terms,
      'place_of_supply', coalesce((select name from public.gst_states() g where g.code = q.place_of_supply), ''),
      'notes', coalesce(q.notes, ''),
      'terms', coalesce(q.terms, ''),
      'discount_amount', 0,
      'branch_id', q.branch_id),
    v_items, false);
  update public.quotes set converted_invoice_id = v_inv, client_id = v_client,
         status = case when status = 'sent' then 'accepted' else status end
  where id = q.id;
  return v_inv;
end;
$$;
revoke execute on function public.convert_quote_to_invoice(uuid) from public, anon;
grant execute on function public.convert_quote_to_invoice(uuid) to authenticated;

-- A copy as a new draft: for revisions, or estimate -> pro forma.
create or replace function public.copy_quote(p_quote uuid, p_doc_type text default null)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  q public.quotes;
  v_id uuid;
  v_days int;
begin
  select * into q from public.quotes where id = p_quote;
  if q.id is null then
    raise exception 'Quotation not found.' using errcode = 'P0001';
  end if;
  v_days := case when q.valid_until is null then null else q.valid_until - q.issue_date end;
  insert into public.quotes (workspace_id, doc_type, client_id, lead_id, branch_id, title, reference, issue_date, valid_until,
                             assigned_to, place_of_supply, template, discount_type, discount_value, charges, round_off,
                             notes, terms, internal_note, copied_from, created_by)
  values (q.workspace_id, coalesce(p_doc_type, q.doc_type), q.client_id, q.lead_id, q.branch_id, q.title, q.reference,
          (now() at time zone 'Asia/Kolkata')::date,
          case when v_days is null then null else (now() at time zone 'Asia/Kolkata')::date + v_days end,
          coalesce(q.assigned_to, (select auth.uid())), q.place_of_supply, q.template, q.discount_type, q.discount_value, q.charges, q.round_off,
          q.notes, q.terms, q.internal_note, q.id, (select auth.uid()))
  returning id into v_id;
  insert into public.quote_items (quote_id, workspace_id, catalog_item_id, name, details, image_path, show_image, hsn_sac, unit,
                                  quantity, rate, discount_percent, tax_rate, position)
  select v_id, workspace_id, catalog_item_id, name, details, image_path, show_image, hsn_sac, unit,
         quantity, rate, discount_percent, tax_rate, position
  from public.quote_items where quote_id = q.id;
  perform private.quote_totals(v_id);
  if p_doc_type = 'proforma' and q.doc_type = 'estimate' then
    update public.quotes set proforma_id = v_id where id = q.id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.copy_quote(uuid, text) from public, anon;
grant execute on function public.copy_quote(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Sent quotes past their valid-till date become Expired (daily, 00:30 IST).
-- ---------------------------------------------------------------------------
create or replace function private.expire_quotes()
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  n int;
begin
  update public.quotes set status = 'expired'
  where status = 'sent' and valid_until is not null and valid_until < (now() at time zone 'Asia/Kolkata')::date;
  get diagnostics n = row_count;
  return n;
end;
$$;
select cron.schedule('expire-quotes', '0 19 * * *', $$select private.expire_quotes()$$);

-- Default validity and terms per company.
alter table public.workspace_settings
  add column if not exists quote_valid_days int not null default 15 check (quote_valid_days between 0 and 365),
  add column if not exists quote_terms text check (quote_terms is null or length(quote_terms) <= 5000),
  add column if not exists quote_template text not null default 'standard' check (quote_template in ('standard', 'pictures'));

alter publication supabase_realtime add table public.quotes;
