-- Sales & billing, phase 1 (29 Dec 2026):
--   * Products & services list (with a picture, HSN/SAC, unit, price, GST rate)
--   * Branches (own address, GSTIN and number series), people and invoices belong to one
--   * GST registration status and state, UPI ID for the payment QR
--   * Document numbers that restart every financial year (1 April), optionally per branch

-- ---------------------------------------------------------------------------
-- Company settings
-- ---------------------------------------------------------------------------
alter table public.workspace_settings
  add column if not exists gst_status text not null default 'regular'
    check (gst_status in ('regular', 'composition', 'unregistered')),
  add column if not exists state_code text check (state_code ~ '^[0-9]{2}$'),
  add column if not exists upi_id text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$'),
  add column if not exists upi_name text check (upi_name is null or length(upi_name) <= 100),
  add column if not exists number_by_fy boolean not null default true,
  add column if not exists number_by_branch boolean not null default false,
  -- Prefixes for other document types, e.g. {"estimate": "EST", "proforma": "PI"}.
  add column if not exists doc_prefixes jsonb not null default '{}' check (jsonb_typeof(doc_prefixes) = 'object');

-- Companies that already numbered invoices keep their running series until an admin
-- switches to yearly numbers in Settings.
update public.workspace_settings s
set number_by_fy = false
where exists (select 1 from public.invoices i where i.workspace_id = s.workspace_id and i.invoice_number is not null);

-- Fill the state code from the state name where it matches.
update public.workspace_settings s
set state_code = g.code
from private.gst_states g
where s.state_code is null and lower(btrim(s.state)) = lower(g.name);

-- The GST state list, for pickers.
create or replace function public.gst_states()
returns table (code text, name text)
language sql stable security definer
set search_path = ''
as $$
  select code, name from private.gst_states order by name;
$$;
revoke execute on function public.gst_states() from public, anon;
grant execute on function public.gst_states() to authenticated;

-- ---------------------------------------------------------------------------
-- Branches
-- ---------------------------------------------------------------------------
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  -- Short code used inside document numbers when numbering per branch, e.g. KOC.
  code text not null check (code ~ '^[A-Z0-9]{1,6}$'),
  address text,
  city text,
  state_code text check (state_code ~ '^[0-9]{2}$'),
  postal_code text check (postal_code is null or postal_code ~ '^[0-9]{6}$'),
  phone text,
  gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  unique (workspace_id, code)
);
create unique index branches_one_default on public.branches(workspace_id) where is_default;
create trigger branches_updated_at before update on public.branches
  for each row execute function private.set_updated_at();

alter table public.branches enable row level security;
create policy branches_read on public.branches for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy branches_insert on public.branches for insert to authenticated
  with check (public.can_admin_write(workspace_id));
create policy branches_update on public.branches for update to authenticated
  using (public.can_admin_write(workspace_id)) with check (public.can_admin_write(workspace_id));
create policy branches_delete on public.branches for delete to authenticated
  using (public.can_admin_write(workspace_id));
grant select, insert, update, delete on public.branches to authenticated;

-- The first branch becomes the default; making one the default clears the old one.
create or replace function private.branch_default_rules()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  new.name := btrim(new.name);
  new.code := upper(btrim(new.code));
  new.gstin := nullif(upper(btrim(coalesce(new.gstin, ''))), '');
  if not new.is_active then
    new.is_default := false;
  end if;
  if tg_op = 'INSERT' and not exists (select 1 from public.branches where workspace_id = new.workspace_id and is_default) and new.is_active then
    new.is_default := true;
  end if;
  if new.is_default then
    update public.branches set is_default = false
    where workspace_id = new.workspace_id and is_default and id <> new.id;
  end if;
  return new;
end;
$$;
create trigger branches_default before insert or update on public.branches
  for each row execute function private.branch_default_rules();

alter table public.workspace_members add column if not exists branch_id uuid;
alter table public.workspace_members
  add constraint workspace_members_branch_fk foreign key (workspace_id, branch_id) references public.branches(workspace_id, id);
create index if not exists workspace_members_branch_idx on public.workspace_members(workspace_id, branch_id);

alter table public.invoices add column if not exists branch_id uuid;
alter table public.invoices
  add constraint invoices_branch_fk foreign key (workspace_id, branch_id) references public.branches(workspace_id, id);
create index if not exists invoices_branch_idx on public.invoices(workspace_id, branch_id);

-- New invoices go to the creator's branch, else the default branch.
create or replace function private.invoice_branch_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.branch_id is null then
    select m.branch_id into new.branch_id
    from public.workspace_members m
    join public.branches b on b.workspace_id = m.workspace_id and b.id = m.branch_id and b.is_active
    where m.workspace_id = new.workspace_id and m.user_id = (select auth.uid());
  end if;
  if new.branch_id is null then
    select id into new.branch_id from public.branches where workspace_id = new.workspace_id and is_default;
  end if;
  return new;
end;
$$;
create trigger invoices_branch_default before insert on public.invoices
  for each row execute function private.invoice_branch_default();

-- The invoice list view gets the branch (new columns go at the end).
create or replace view public.invoices_with_status with (security_invoker = true) as
select id, workspace_id, invoice_number, client_id, work_item_id, recurring_bill_id, period_start, period_end,
       issue_date, due_date, status, currency, subtotal, discount_amount, tax_total, total, amount_paid,
       place_of_supply, notes, terms, assigned_to, created_by, created_at, updated_at,
       case when status = 'pending' and due_date < current_date then 'overdue' else status end as display_status,
       greatest(0::numeric, total - amount_paid) as balance_due,
       branch_id
from public.invoices i;

-- ---------------------------------------------------------------------------
-- Products & services
-- ---------------------------------------------------------------------------
create table public.catalog_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  kind text not null default 'product' check (kind in ('product', 'service')),
  name text not null check (length(btrim(name)) between 1 and 200),
  name_ml text check (name_ml is null or length(name_ml) <= 200),   -- Malayalam name
  description text check (description is null or length(description) <= 2000), -- one spec per line
  image_path text,
  sku text check (sku is null or length(sku) <= 60),
  hsn_sac text check (hsn_sac is null or hsn_sac ~ '^[0-9]{4,8}$'),
  unit text check (unit is null or length(unit) <= 20),
  rate numeric(12,2) not null default 0 check (rate >= 0),
  tax_rate numeric(5,2) not null default 18 check (tax_rate in (0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40)),
  price_includes_tax boolean not null default false,
  category text check (category is null or length(category) <= 60),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id)
);
create index catalog_items_ws_idx on public.catalog_items(workspace_id, is_active, name);
create unique index catalog_items_sku_uq on public.catalog_items(workspace_id, lower(sku)) where sku is not null;
create trigger catalog_items_updated_at before update on public.catalog_items
  for each row execute function private.set_updated_at();
create trigger catalog_items_require_name before insert or update of name on public.catalog_items
  for each row execute function private.require_name('name', 'Name');

alter table public.catalog_items enable row level security;
-- Everyone in the company can pick products (staff make estimates later); admins edit.
create policy catalog_items_read on public.catalog_items for select to authenticated
  using (public.is_workspace_member(workspace_id) or public.is_platform_admin());
create policy catalog_items_insert on public.catalog_items for insert to authenticated
  with check (public.can_admin_write(workspace_id, 'invoicing'));
create policy catalog_items_update on public.catalog_items for update to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing')) with check (public.can_admin_write(workspace_id, 'invoicing'));
create policy catalog_items_delete on public.catalog_items for delete to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing'));
grant select, insert, update, delete on public.catalog_items to authenticated;

-- Invoice lines remember which product they came from (for item-wise reports).
alter table public.invoice_items add column if not exists catalog_item_id uuid references public.catalog_items(id) on delete set null;
alter table public.invoice_items add column if not exists unit text check (unit is null or length(unit) <= 20);
create index if not exists invoice_items_catalog_idx on public.invoice_items(catalog_item_id) where catalog_item_id is not null;

-- ---------------------------------------------------------------------------
-- Document numbers
-- ---------------------------------------------------------------------------
create table if not exists private.document_counters (
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  doc_type text not null,
  scope text not null,          -- financial year like 26-27, or 'all'
  branch_key text not null default '',
  next_no int not null default 1 check (next_no > 0),
  primary key (workspace_id, doc_type, scope, branch_key)
);

-- 26-27 for any date from 1 Apr 2026 to 31 Mar 2027.
create or replace function private.fy_label(p_date date)
returns text
language sql immutable
set search_path = ''
as $$
  select lpad((y % 100)::text, 2, '0') || '-' || lpad(((y + 1) % 100)::text, 2, '0')
  from (select case when extract(month from p_date) >= 4 then extract(year from p_date)::int
                    else extract(year from p_date)::int - 1 end as y) t;
$$;

create or replace function private.ist_today()
returns date
language sql stable
set search_path = ''
as $$
  select (now() at time zone 'Asia/Kolkata')::date;
$$;

-- The fixed part of a number, e.g. INV/KOC/26-27/ (the counter is added after it).
-- Null means the company still uses its old running invoice series (INV-0001).
create or replace function private.document_number_base(p_ws uuid, p_type text, p_branch uuid, p_date date)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  s public.workspace_settings;
  v_prefix text;
  v_code text;
begin
  select * into s from public.workspace_settings where workspace_id = p_ws;
  if s.number_by_branch and p_branch is not null then
    select code into v_code from public.branches where workspace_id = p_ws and id = p_branch;
  end if;
  if p_type = 'invoice' and not s.number_by_fy and v_code is null then
    return null;
  end if;
  v_prefix := case p_type
    when 'invoice' then coalesce(nullif(rtrim(btrim(coalesce(s.invoice_prefix, '')), '-/ '), ''), 'INV')
    else coalesce(nullif(btrim(s.doc_prefixes ->> p_type), ''),
                  case p_type when 'estimate' then 'EST' when 'proforma' then 'PI' when 'credit_note' then 'CN'
                              when 'debit_note' then 'DN' when 'bill_of_supply' then 'BOS' when 'receipt' then 'RCT'
                              when 'proposal' then 'PRO' else upper(left(p_type, 3)) end)
  end;
  return v_prefix || coalesce('/' || v_code, '') || case when s.number_by_fy then '/' || private.fy_label(p_date) else '' end || '/';
end;
$$;

-- Is this number already used by a document of this type? (More types join in later phases.)
create or replace function private.document_number_used(p_ws uuid, p_type text, p_number text)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_type = 'invoice' then
    return exists (select 1 from public.invoices where workspace_id = p_ws and invoice_number = p_number);
  end if;
  return false;
end;
$$;

create or replace function private.next_document_number(p_ws uuid, p_type text, p_branch uuid, p_date date)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_base text := private.document_number_base(p_ws, p_type, p_branch, coalesce(p_date, private.ist_today()));
  v_scope text;
  v_bkey text;
  v_n int;
  v_number text;
  s public.workspace_settings;
begin
  if v_base is null then
    return private.next_invoice_number(p_ws);
  end if;
  select * into s from public.workspace_settings where workspace_id = p_ws;
  v_scope := case when s.number_by_fy then private.fy_label(coalesce(p_date, private.ist_today())) else 'all' end;
  v_bkey := case when s.number_by_branch and p_branch is not null then p_branch::text else '' end;
  loop
    insert into private.document_counters as c (workspace_id, doc_type, scope, branch_key, next_no)
    values (p_ws, p_type, v_scope, v_bkey, 2)
    on conflict (workspace_id, doc_type, scope, branch_key) do update set next_no = c.next_no + 1
    returning next_no - 1 into v_n;
    v_number := v_base || lpad(v_n::text, 4, '0');
    exit when not private.document_number_used(p_ws, p_type, v_number);
  end loop;
  return v_number;
end;
$$;

-- What the next number will look like (does not use it up).
create or replace function public.preview_document_number(p_ws uuid, p_type text, p_branch uuid default null, p_date date default null)
returns text
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_date date := coalesce(p_date, private.ist_today());
  v_base text;
  v_n int;
  s public.workspace_settings;
begin
  if not (public.is_workspace_member(p_ws) or public.is_platform_admin()) then
    return null;
  end if;
  select * into s from public.workspace_settings where workspace_id = p_ws;
  v_base := private.document_number_base(p_ws, p_type, p_branch, v_date);
  if v_base is null then
    return coalesce(s.invoice_prefix, '') || lpad(s.next_invoice_number::text, 4, '0');
  end if;
  select next_no into v_n from private.document_counters
  where workspace_id = p_ws and doc_type = p_type
    and scope = case when s.number_by_fy then private.fy_label(v_date) else 'all' end
    and branch_key = case when s.number_by_branch and p_branch is not null then p_branch::text else '' end;
  return v_base || lpad(coalesce(v_n, 1)::text, 4, '0');
end;
$$;
revoke execute on function public.preview_document_number(uuid, text, uuid, date) from public, anon;
grant execute on function public.preview_document_number(uuid, text, uuid, date) to authenticated;

-- Admins set the next number of the current financial year (or running series).
-- It can't go back to a number already used.
create or replace function public.set_next_document_number(p_ws uuid, p_type text, p_branch uuid, p_next int)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_date date := private.ist_today();
  v_base text;
  v_max int;
  s public.workspace_settings;
begin
  if not public.can_admin_write(p_ws) then
    raise exception 'Only owners and admins can change document numbers.' using errcode = '42501';
  end if;
  if p_next is null or p_next < 1 or p_next > 999999 then
    raise exception 'Enter a number from 1 to 999999.' using errcode = 'P0001';
  end if;
  select * into s from public.workspace_settings where workspace_id = p_ws;
  v_base := private.document_number_base(p_ws, p_type, p_branch, v_date);
  if v_base is null then
    update public.workspace_settings set next_invoice_number = p_next where workspace_id = p_ws;
    return public.preview_document_number(p_ws, p_type, p_branch, v_date);
  end if;
  if p_type = 'invoice' then
    select max(substr(invoice_number, length(v_base) + 1)::int) into v_max
    from public.invoices
    where workspace_id = p_ws and left(invoice_number, length(v_base)) = v_base
      and substr(invoice_number, length(v_base) + 1) ~ '^[0-9]{1,9}$';
  end if;
  if v_max is not null and p_next <= v_max then
    raise exception '%', format('%s is already used, so the next number must be %s or higher.', v_base || lpad(v_max::text, 4, '0'), v_max + 1)
      using errcode = 'P0001';
  end if;
  insert into private.document_counters as c (workspace_id, doc_type, scope, branch_key, next_no)
  values (p_ws, p_type, case when s.number_by_fy then private.fy_label(v_date) else 'all' end,
          case when s.number_by_branch and p_branch is not null then p_branch::text else '' end, p_next)
  on conflict (workspace_id, doc_type, scope, branch_key) do update set next_no = excluded.next_no;
  return public.preview_document_number(p_ws, p_type, p_branch, v_date);
end;
$$;
revoke execute on function public.set_next_document_number(uuid, text, uuid, int) from public, anon;
grant execute on function public.set_next_document_number(uuid, text, uuid, int) to authenticated;

-- Invoices now take their number from the series of their branch and issue date.
create or replace function private.invoice_number_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(new.invoice_number), '') = '' then
    new.invoice_number := null;
    if new.status <> 'draft' then
      new.invoice_number := private.next_document_number(new.workspace_id, 'invoice', new.branch_id, new.issue_date);
    end if;
  end if;
  return new;
end;
$$;

alter publication supabase_realtime add table public.catalog_items;
