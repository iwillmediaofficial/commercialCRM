-- Sales & billing, phase 4: GST billing.
-- Tax invoice / bill of supply / credit note / debit note on the invoices table, place of supply as a
-- state code (CGST + SGST inside the state, IGST outside), line discounts, round off, partly paid.
-- Old invoices keep their numbers and totals; their CGST/SGST/IGST split is filled in.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
create unique index if not exists invoices_ws_id_key on public.invoices(workspace_id, id);

alter table public.invoices
  add column if not exists doc_kind text not null default 'tax_invoice'
    check (doc_kind in ('tax_invoice', 'bill_of_supply', 'credit_note', 'debit_note')),
  add column if not exists supply_state text check (supply_state is null or supply_state ~ '^[0-9]{2}$'),
  add column if not exists original_invoice_id uuid,
  add column if not exists note_reason text check (note_reason is null or length(note_reason) <= 500),
  add column if not exists round_off boolean not null default false,
  add column if not exists round_off_amount numeric(12,2) not null default 0,
  add column if not exists taxable_total numeric(12,2) not null default 0,
  add column if not exists cgst_total numeric(12,2) not null default 0,
  add column if not exists sgst_total numeric(12,2) not null default 0,
  add column if not exists igst_total numeric(12,2) not null default 0,
  add column if not exists amount_credited numeric(12,2) not null default 0,
  add column if not exists reverse_charge boolean not null default false;

alter table public.invoices
  add constraint invoices_original_fk foreign key (workspace_id, original_invoice_id) references public.invoices(workspace_id, id),
  add constraint invoices_note_original check ((doc_kind in ('credit_note', 'debit_note')) = (original_invoice_id is not null));
create index if not exists invoices_original_idx on public.invoices(original_invoice_id) where original_invoice_id is not null;

-- Line discount %, taken off before GST.
alter table public.invoice_items
  add column if not exists discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100);

-- Fill in the state code from the old place-of-supply text.
update public.invoices i
set supply_state = g.code
from public.gst_states() g
where i.supply_state is null and i.place_of_supply is not null
  and lower(btrim(i.place_of_supply)) in (lower(g.name), g.code);

-- ---------------------------------------------------------------------------
-- Totals
-- ---------------------------------------------------------------------------
create or replace function private.recalc_invoice(p_invoice uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  i public.invoices;
  v_sub numeric(12,2);
  v_tax numeric(12,2);
  v_paid numeric(12,2);
  v_cred numeric(12,2) := 0;
  v_home text;
  v_inter boolean;
  v_before numeric(12,2);
  v_round numeric(12,2) := 0;
  v_total numeric(12,2);
  v_half numeric(12,2);
begin
  select * into i from public.invoices where id = p_invoice;
  if i.id is null then
    return;
  end if;
  -- Line amounts already have the line discount taken off (see invoice_items.amount).
  select coalesce(sum(amount), 0), coalesce(sum(round(amount * tax_rate / 100, 2)), 0)
    into v_sub, v_tax
  from public.invoice_items where invoice_id = p_invoice;
  if i.doc_kind = 'bill_of_supply' then
    v_tax := 0;
  end if;
  select coalesce(sum(amount), 0) into v_paid from public.invoice_payments where invoice_id = p_invoice;
  if i.doc_kind in ('tax_invoice', 'bill_of_supply', 'debit_note') then
    select coalesce(sum(total), 0) into v_cred from public.invoices
    where original_invoice_id = p_invoice and doc_kind = 'credit_note' and status in ('pending', 'paid');
  end if;
  select b.state_code into v_home from public.branches b where b.workspace_id = i.workspace_id and b.id = i.branch_id;
  if v_home is null then
    select s.state_code into v_home from public.workspace_settings s where s.workspace_id = i.workspace_id;
  end if;
  v_inter := i.supply_state is not null and v_home is not null and i.supply_state <> v_home;
  v_half := floor(v_tax * 100 / 2) / 100;
  v_before := v_sub + v_tax - coalesce(i.discount_amount, 0);
  if i.round_off then
    v_round := round(v_before) - v_before;
  end if;
  v_total := greatest(0, v_before + v_round);
  update public.invoices
  set subtotal = v_sub,
      taxable_total = v_sub,
      tax_total = v_tax,
      igst_total = case when v_inter then v_tax else 0 end,
      cgst_total = case when v_inter then 0 else v_half end,
      sgst_total = case when v_inter then 0 else v_tax - v_half end,
      round_off_amount = v_round,
      total = v_total,
      amount_paid = v_paid,
      amount_credited = v_cred,
      status = case
        when status = 'cancelled' then status
        when doc_kind = 'credit_note' then status
        when v_paid + v_cred > 0 and v_paid + v_cred >= v_total then 'paid'
        when status = 'paid' then 'pending'
        else status
      end
  where id = p_invoice;
  -- A credit note changes what is left to pay on its invoice.
  if i.doc_kind = 'credit_note' and i.original_invoice_id is not null then
    perform private.recalc_invoice(i.original_invoice_id);
  end if;
end;
$$;

-- Recalculate when anything that changes the totals changes on the invoice itself.
create or replace function private.invoice_discount_changed()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (new.discount_amount, new.round_off, new.doc_kind, new.supply_state, new.branch_id, new.status)
     is distinct from (old.discount_amount, old.round_off, old.doc_kind, old.supply_state, old.branch_id, old.status) then
    perform private.recalc_invoice(new.id);
    if old.original_invoice_id is distinct from new.original_invoice_id and old.original_invoice_id is not null then
      perform private.recalc_invoice(old.original_invoice_id);
    end if;
  end if;
  return null;
end;
$$;
create or replace trigger invoices_discount_recalc
  after update of discount_amount, round_off, doc_kind, supply_state, branch_id, status on public.invoices
  for each row execute function private.invoice_discount_changed();

-- Payments plus credit notes can't be more than the total; notes stay with their invoice's client.
create or replace function private.check_invoice_totals()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  i public.invoices;
  o public.invoices;
begin
  select * into i from public.invoices where id = new.id;
  if i.id is null then
    return null;
  end if;
  if i.status in ('pending', 'paid') and i.subtotal <= 0 and i.recurring_bill_id is null then
    raise exception 'Add at least one line with a rate above ₹0 before issuing it.' using errcode = 'P0001';
  end if;
  if i.amount_paid + i.amount_credited > i.total then
    raise exception '%', format('Payments (₹%s) and credit notes (₹%s) are more than the invoice total (₹%s).', i.amount_paid, i.amount_credited, i.total)
      using errcode = 'P0001';
  end if;
  if i.doc_kind = 'credit_note' and i.amount_paid > 0 then
    raise exception 'A credit note can''t take payments.' using errcode = 'P0001';
  end if;
  if i.original_invoice_id is not null then
    select * into o from public.invoices where id = i.original_invoice_id;
    if o.client_id <> i.client_id then
      raise exception 'A credit or debit note must be for the same client as its invoice.' using errcode = 'P0001';
    end if;
    if o.doc_kind not in ('tax_invoice', 'bill_of_supply') then
      raise exception 'Credit and debit notes can only be made against an invoice.' using errcode = 'P0001';
    end if;
  end if;
  return null;
end;
$$;

create or replace function private.check_invoice_payment()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  i public.invoices;
  v_other numeric;
begin
  select * into i from public.invoices where id = new.invoice_id;
  if i.status = 'cancelled' then
    raise exception 'This invoice is cancelled, so it can''t take payments.' using errcode = 'P0001';
  end if;
  if i.doc_kind = 'credit_note' then
    raise exception 'A credit note can''t take payments.' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_other from public.invoice_payments
  where invoice_id = new.invoice_id and id <> new.id;
  if v_other + new.amount > i.total - i.amount_credited then
    raise exception '%', format('This is more than the balance due (₹%s).', greatest(0, i.total - i.amount_credited - v_other))
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Numbers: each kind has its own series (INV, BOS, CN, DN).
-- ---------------------------------------------------------------------------
create or replace function private.invoice_doc_type(p_kind text)
returns text
language sql immutable
set search_path = ''
as $$
  select case p_kind when 'tax_invoice' then 'invoice' else p_kind end;
$$;

create or replace function private.invoice_number_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if coalesce(btrim(new.invoice_number), '') = '' then
    new.invoice_number := null;
    if new.status <> 'draft' then
      new.invoice_number := private.next_document_number(new.workspace_id, private.invoice_doc_type(new.doc_kind), new.branch_id, new.issue_date);
    end if;
  end if;
  return new;
end;
$$;

create or replace function private.document_number_used(p_ws uuid, p_type text, p_number text)
returns boolean
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if p_type in ('invoice', 'bill_of_supply', 'credit_note', 'debit_note') then
    return exists (select 1 from public.invoices where workspace_id = p_ws and invoice_number = p_number);
  end if;
  if p_type in ('estimate', 'proforma') then
    return exists (select 1 from public.quotes where workspace_id = p_ws and number = p_number);
  end if;
  return false;
end;
$$;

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
  if p_type in ('invoice', 'bill_of_supply', 'credit_note', 'debit_note') then
    select max(substr(invoice_number, length(v_base) + 1)::int) into v_max
    from public.invoices
    where workspace_id = p_ws and left(invoice_number, length(v_base)) = v_base
      and substr(invoice_number, length(v_base) + 1) ~ '^[0-9]{1,9}$';
  elsif p_type in ('estimate', 'proforma') then
    select max(substr(number, length(v_base) + 1)::int) into v_max
    from public.quotes
    where workspace_id = p_ws and left(number, length(v_base)) = v_base
      and substr(number, length(v_base) + 1) ~ '^[0-9]{1,9}$';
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

-- Companies not registered for GST (or on composition) issue bills of supply, also for recurring bills.
create or replace function private.invoice_kind_default()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.doc_kind = 'tax_invoice'
     and coalesce((select gst_status from public.workspace_settings where workspace_id = new.workspace_id), 'regular') <> 'regular' then
    new.doc_kind := 'bill_of_supply';
  end if;
  if new.supply_state is not null and coalesce(btrim(new.place_of_supply), '') = '' then
    new.place_of_supply := (select g.name from public.gst_states() g where g.code = new.supply_state);
  end if;
  return new;
end;
$$;
create or replace trigger invoices_kind_default before insert on public.invoices
  for each row execute function private.invoice_kind_default();

-- ---------------------------------------------------------------------------
-- The list view: partly paid, issued credit notes, balance after credit notes.
-- ---------------------------------------------------------------------------
create or replace view public.invoices_with_status with (security_invoker = true) as
select id, workspace_id, invoice_number, client_id, work_item_id, recurring_bill_id, period_start, period_end,
       issue_date, due_date, status, currency, subtotal, discount_amount, tax_total, total, amount_paid,
       place_of_supply, notes, terms, assigned_to, created_by, created_at, updated_at,
       case
         when doc_kind = 'credit_note' then case when status = 'pending' then 'issued' else status end
         when status = 'pending' and due_date < current_date then 'overdue'
         when status = 'pending' and amount_paid + amount_credited > 0 then 'partial'
         else status
       end as display_status,
       case when doc_kind = 'credit_note' then 0::numeric else greatest(0::numeric, total - amount_paid - amount_credited) end as balance_due,
       branch_id,
       doc_kind, supply_state, original_invoice_id, note_reason, round_off, round_off_amount, taxable_total,
       cgst_total, sgst_total, igst_total, amount_credited, reverse_charge
from public.invoices i;
