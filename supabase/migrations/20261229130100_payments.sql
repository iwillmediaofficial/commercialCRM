-- Phase 5: receipts across many invoices, advances, refunds, opening balances,
-- customer ledger, payment reminder settings and the daily cash / bank book.

-- ---------------------------------------------------------------------------
-- Customer account fields
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists opening_balance numeric(12,2) not null default 0 check (opening_balance >= 0),
  add column if not exists opening_balance_date date,
  add column if not exists credit_limit numeric(12,2) check (credit_limit is null or credit_limit >= 0),
  add column if not exists credit_days int check (credit_days is null or credit_days between 0 and 365);

-- Only people who can write invoicing may change money fields on a client.
create or replace function private.client_money_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and (new.opening_balance <> 0 or new.credit_limit is not null or new.credit_days is not null))
     or (tg_op = 'UPDATE' and (new.opening_balance, new.opening_balance_date, new.credit_limit, new.credit_days)
         is distinct from (old.opening_balance, old.opening_balance_date, old.credit_limit, old.credit_days)) then
    if (select auth.uid()) is not null and not public.can_admin_write(new.workspace_id, 'invoicing') then
      raise exception 'Only owners and admins can change opening balance and credit terms.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create or replace trigger clients_money_guard before insert or update on public.clients
  for each row execute function private.client_money_guard();

-- Reminder settings (staff send them on WhatsApp from the Payments page).
alter table public.workspace_settings
  add column if not exists reminder_before_days int default 3 check (reminder_before_days is null or reminder_before_days between 1 and 30),
  add column if not exists reminder_on_due boolean not null default true,
  add column if not exists reminder_after_days int[] not null default '{3,7,15}',
  add column if not exists reminder_message text check (reminder_message is null or length(reminder_message) <= 1000);

alter table public.invoices
  add column if not exists last_reminded_at timestamptz,
  add column if not exists reminder_count int not null default 0;

-- ---------------------------------------------------------------------------
-- Receipts and refunds
-- ---------------------------------------------------------------------------
create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  client_id uuid not null,
  kind text not null default 'receipt' check (kind in ('receipt', 'refund')),
  number text,
  received_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  amount numeric(12,2) not null check (amount > 0),
  method public.payment_mode not null,
  reference_no text check (reference_no is null or length(reference_no) <= 100),
  notes text check (notes is null or length(notes) <= 1000),
  branch_id uuid,
  recorded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id, id),
  foreign key (workspace_id, client_id) references public.clients(workspace_id, id) on delete restrict,
  foreign key (workspace_id, branch_id) references public.branches(workspace_id, id)
);
create index if not exists receipts_client_idx on public.receipts(workspace_id, client_id, received_on);
create index if not exists receipts_date_idx on public.receipts(workspace_id, received_on);
create index if not exists receipts_branch_idx on public.receipts(workspace_id, branch_id);
create index if not exists receipts_recorded_by_idx on public.receipts(recorded_by);

alter table public.receipts enable row level security;
create policy receipts_read on public.receipts for select to authenticated
  using (public.is_workspace_admin(workspace_id) or public.is_platform_admin());
create policy receipts_write on public.receipts for all to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing'))
  with check (public.can_admin_write(workspace_id, 'invoicing'));

create or replace trigger receipts_lock_ws before update on public.receipts
  for each row execute function private.lock_workspace_id();

-- Branch and number when a receipt is made.
create or replace function private.receipt_defaults()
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
  if nullif(btrim(coalesce(new.number, '')), '') is null then
    new.number := private.next_document_number(new.workspace_id, new.kind, new.branch_id, new.received_on);
  end if;
  return new;
end;
$$;
create or replace trigger receipts_defaults before insert on public.receipts
  for each row execute function private.receipt_defaults();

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
  if p_type in ('receipt', 'refund') then
    return exists (select 1 from public.receipts where workspace_id = p_ws and number = p_number);
  end if;
  return false;
end;
$$;

-- Allocations of a receipt are invoice_payments rows that point to it.
alter table public.invoice_payments add column if not exists receipt_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoice_payments_receipt_fk') then
    alter table public.invoice_payments add constraint invoice_payments_receipt_fk
      foreign key (workspace_id, receipt_id) references public.receipts(workspace_id, id) on delete cascade;
  end if;
end $$;
create index if not exists invoice_payments_receipt_idx on public.invoice_payments(receipt_id);

create or replace function private.check_receipt_allocation()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.receipts;
  v_client uuid;
  v_used numeric;
begin
  if new.receipt_id is null then
    return new;
  end if;
  select * into r from public.receipts where id = new.receipt_id;
  if r.kind <> 'receipt' then
    raise exception 'A refund can''t pay an invoice.' using errcode = 'P0001';
  end if;
  select client_id into v_client from public.invoices where id = new.invoice_id;
  if v_client is distinct from r.client_id then
    raise exception 'The receipt and the invoice belong to different clients.' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.invoice_payments
  where receipt_id = new.receipt_id and id <> new.id;
  if v_used + new.amount > r.amount then
    raise exception '%', format('Receipt %s has only ₹%s left to use.', coalesce(r.number, ''), r.amount - v_used)
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger invoice_payments_receipt_check before insert or update of amount, receipt_id, invoice_id on public.invoice_payments
  for each row execute function private.check_receipt_allocation();

-- A receipt can't shrink below what has already been used on invoices.
create or replace function private.check_receipt_amount()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_used numeric;
begin
  if new.client_id <> old.client_id or new.kind <> old.kind then
    raise exception 'The client and type of a receipt can''t be changed.' using errcode = 'P0001';
  end if;
  select coalesce(sum(amount), 0) into v_used from public.invoice_payments where receipt_id = new.id;
  if new.amount < v_used then
    raise exception '%', format('₹%s of this receipt is already used on invoices.', v_used) using errcode = 'P0001';
  end if;
  -- Keep the copied details on its invoice payments in step.
  update public.invoice_payments set paid_on = new.received_on, method = new.method, reference_no = new.reference_no
  where receipt_id = new.id
    and (paid_on, method, reference_no) is distinct from (new.received_on, new.method, new.reference_no);
  return new;
end;
$$;
create or replace trigger receipts_amount_check before update on public.receipts
  for each row execute function private.check_receipt_amount();

-- ---------------------------------------------------------------------------
-- Balances per client
-- ---------------------------------------------------------------------------
-- balance > 0: the client owes; balance < 0: we hold their money.
-- advance: receipt money not yet used on invoices, after the opening balance.
create or replace view public.client_balances with (security_invoker = true) as
with inv as (
  select client_id,
         sum(total) filter (where doc_kind <> 'credit_note') as billed,
         sum(total) filter (where doc_kind = 'credit_note') as credited
  from public.invoices where status not in ('draft', 'cancelled') group by client_id
), rc as (
  select client_id,
         sum(amount) filter (where kind = 'receipt') as received,
         sum(amount) filter (where kind = 'refund') as refunded
  from public.receipts group by client_id
), al as (
  select r.client_id, sum(p.amount) as allocated
  from public.invoice_payments p join public.receipts r on r.id = p.receipt_id group by r.client_id
), lp as (
  select i.client_id, sum(p.amount) as legacy
  from public.invoice_payments p join public.invoices i on i.id = p.invoice_id
  where p.receipt_id is null group by i.client_id
)
select c.workspace_id, c.id as client_id, c.company_name, c.opening_balance, c.opening_balance_date,
       c.credit_limit, c.credit_days,
       coalesce(inv.billed, 0) as billed,
       coalesce(inv.credited, 0) as credited,
       coalesce(rc.received, 0) + coalesce(lp.legacy, 0) as received,
       coalesce(rc.refunded, 0) as refunded,
       c.opening_balance + coalesce(inv.billed, 0) - coalesce(inv.credited, 0)
         - coalesce(rc.received, 0) - coalesce(lp.legacy, 0) + coalesce(rc.refunded, 0) as balance,
       greatest(0, coalesce(rc.received, 0) - coalesce(al.allocated, 0) - coalesce(rc.refunded, 0) - c.opening_balance) as advance
from public.clients c
left join inv on inv.client_id = c.id
left join rc on rc.client_id = c.id
left join al on al.client_id = c.id
left join lp on lp.client_id = c.id;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------
-- p_receipt: client_id, received_on, amount, method, reference_no, notes, branch_id
-- p_allocations: [{invoice_id, amount}]; anything left stays as advance.
create or replace function public.record_receipt(p_workspace_id uuid, p_receipt jsonb, p_allocations jsonb default '[]')
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  r public.receipts;
begin
  if not public.can_admin_write(p_workspace_id, 'invoicing') then
    raise exception 'Only owners and admins can record payments.' using errcode = '42501';
  end if;
  insert into public.receipts (workspace_id, client_id, kind, received_on, amount, method, reference_no, notes, branch_id)
  values (p_workspace_id, (p_receipt ->> 'client_id')::uuid, 'receipt',
          coalesce(nullif(p_receipt ->> 'received_on', '')::date, (now() at time zone 'Asia/Kolkata')::date),
          (p_receipt ->> 'amount')::numeric, (p_receipt ->> 'method')::public.payment_mode,
          nullif(btrim(p_receipt ->> 'reference_no'), ''), nullif(btrim(p_receipt ->> 'notes'), ''),
          nullif(p_receipt ->> 'branch_id', '')::uuid)
  returning * into r;
  v_id := r.id;
  insert into public.invoice_payments (invoice_id, workspace_id, amount, paid_on, method, reference_no, recorded_by, receipt_id)
  select (e ->> 'invoice_id')::uuid, p_workspace_id, round((e ->> 'amount')::numeric, 2), r.received_on, r.method,
         r.reference_no, (select auth.uid()), v_id
  from jsonb_array_elements(coalesce(p_allocations, '[]')) e
  where coalesce((e ->> 'amount')::numeric, 0) > 0;
  return v_id;
end;
$$;
revoke execute on function public.record_receipt(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.record_receipt(uuid, jsonb, jsonb) to authenticated;

-- Use a client's advance on an invoice (oldest receipts first).
create or replace function public.apply_advance(p_invoice uuid, p_amount numeric)
returns numeric
language plpgsql security invoker
set search_path = ''
as $$
declare
  i public.invoices;
  v_adv numeric;
  v_left numeric := round(p_amount, 2);
  v_take numeric;
  r record;
begin
  select * into i from public.invoices where id = p_invoice;
  if i.id is null or not public.can_admin_write(i.workspace_id, 'invoicing') then
    raise exception 'Only owners and admins can use advances.' using errcode = '42501';
  end if;
  if v_left is null or v_left <= 0 then
    raise exception 'Enter an amount.' using errcode = 'P0001';
  end if;
  select advance into v_adv from public.client_balances where client_id = i.client_id;
  if v_left > coalesce(v_adv, 0) then
    raise exception '%', format('The client has only ₹%s advance.', coalesce(v_adv, 0)) using errcode = 'P0001';
  end if;
  for r in
    select x.id, x.amount - coalesce((select sum(p.amount) from public.invoice_payments p where p.receipt_id = x.id), 0) as free
    from public.receipts x
    where x.client_id = i.client_id and x.kind = 'receipt'
    order by x.received_on, x.created_at
  loop
    exit when v_left <= 0;
    continue when r.free <= 0;
    v_take := least(r.free, v_left);
    insert into public.invoice_payments (invoice_id, workspace_id, amount, paid_on, method, reference_no, recorded_by, receipt_id)
    select p_invoice, i.workspace_id, v_take, x.received_on, x.method, x.reference_no, (select auth.uid()), x.id
    from public.receipts x where x.id = r.id;
    v_left := v_left - v_take;
  end loop;
  return round(p_amount, 2) - v_left;
end;
$$;
revoke execute on function public.apply_advance(uuid, numeric) from public, anon;
grant execute on function public.apply_advance(uuid, numeric) to authenticated;

-- Pay money back to a client (only what we hold for them).
create or replace function public.record_refund(p_workspace_id uuid, p_refund jsonb)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_client uuid := (p_refund ->> 'client_id')::uuid;
  v_amount numeric := round((p_refund ->> 'amount')::numeric, 2);
  v_bal numeric;
  v_adv numeric;
  v_id uuid;
begin
  if not public.can_admin_write(p_workspace_id, 'invoicing') then
    raise exception 'Only owners and admins can record refunds.' using errcode = '42501';
  end if;
  select balance, advance into v_bal, v_adv from public.client_balances where client_id = v_client and workspace_id = p_workspace_id;
  if v_amount > greatest(0, -coalesce(v_bal, 0), coalesce(v_adv, 0)) then
    raise exception '%', format('You can refund at most ₹%s to this client.', greatest(0, -coalesce(v_bal, 0), coalesce(v_adv, 0)))
      using errcode = 'P0001';
  end if;
  insert into public.receipts (workspace_id, client_id, kind, received_on, amount, method, reference_no, notes, branch_id)
  values (p_workspace_id, v_client, 'refund',
          coalesce(nullif(p_refund ->> 'received_on', '')::date, (now() at time zone 'Asia/Kolkata')::date),
          v_amount, (p_refund ->> 'method')::public.payment_mode,
          nullif(btrim(p_refund ->> 'reference_no'), ''), nullif(btrim(p_refund ->> 'notes'), ''),
          nullif(p_refund ->> 'branch_id', '')::uuid)
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.record_refund(uuid, jsonb) from public, anon;
grant execute on function public.record_refund(uuid, jsonb) to authenticated;

-- Every entry on a client's account, oldest first. Debit = they owe more.
create or replace function public.client_ledger(p_client uuid)
returns table (entry_date date, entry_type text, doc_id uuid, number text, details text, debit numeric, credit numeric)
language sql stable security invoker
set search_path = ''
as $$
  select * from (
    select c.opening_balance_date, 'opening'::text, null::uuid, null::text, 'Opening balance'::text,
           c.opening_balance, 0::numeric
    from public.clients c where c.id = p_client and c.opening_balance > 0
    union all
    select i.issue_date, i.doc_kind, i.id, i.invoice_number, coalesce(i.note_reason, ''),
           case when i.doc_kind = 'credit_note' then 0 else i.total end,
           case when i.doc_kind = 'credit_note' then i.total else 0 end
    from public.invoices i where i.client_id = p_client and i.status not in ('draft', 'cancelled')
    union all
    select r.received_on, r.kind, r.id, r.number,
           concat_ws(' · ', initcap(replace(r.method::text, '_', ' ')), r.reference_no),
           case when r.kind = 'refund' then r.amount else 0 end,
           case when r.kind = 'receipt' then r.amount else 0 end
    from public.receipts r where r.client_id = p_client
    union all
    select p.paid_on, 'payment', p.invoice_id, i.invoice_number,
           concat_ws(' · ', initcap(replace(p.method::text, '_', ' ')), p.reference_no),
           0, p.amount
    from public.invoice_payments p join public.invoices i on i.id = p.invoice_id
    where i.client_id = p_client and p.receipt_id is null
  ) e(entry_date, entry_type, doc_id, number, details, debit, credit)
  order by e.entry_date nulls first,
           case e.entry_type when 'opening' then 0 when 'credit_note' then 2 when 'receipt' then 3 when 'payment' then 3 when 'refund' then 4 else 1 end,
           e.number;
$$;
revoke execute on function public.client_ledger(uuid) from public, anon;
grant execute on function public.client_ledger(uuid) to authenticated;

-- Money in and out per mode between two dates.
create or replace function public.cash_book(p_workspace_id uuid, p_from date, p_to date, p_branch uuid default null)
returns table (method public.payment_mode, opening numeric, money_in numeric, money_out numeric, closing numeric)
language sql stable security invoker
set search_path = ''
as $$
  with m as (
    select r.received_on as d, r.method, case when r.kind = 'refund' then -r.amount else r.amount end as amt
    from public.receipts r
    where r.workspace_id = p_workspace_id and (p_branch is null or r.branch_id = p_branch)
    union all
    select p.paid_on, p.method, p.amount
    from public.invoice_payments p join public.invoices i on i.id = p.invoice_id
    where p.workspace_id = p_workspace_id and p.receipt_id is null and (p_branch is null or i.branch_id = p_branch)
  )
  select m.method,
         coalesce(sum(amt) filter (where d < p_from), 0),
         coalesce(sum(amt) filter (where d between p_from and p_to and amt > 0), 0),
         coalesce(-sum(amt) filter (where d between p_from and p_to and amt < 0), 0),
         coalesce(sum(amt) filter (where d <= p_to), 0)
  from m group by m.method order by m.method;
$$;
revoke execute on function public.cash_book(uuid, date, date, uuid) from public, anon;
grant execute on function public.cash_book(uuid, date, date, uuid) to authenticated;

-- Note that a payment reminder was sent.
create or replace function public.mark_invoice_reminded(p_invoice uuid)
returns void
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_ws uuid;
begin
  select workspace_id into v_ws from public.invoices where id = p_invoice;
  if v_ws is null or not public.can_admin_write(v_ws, 'invoicing') then
    raise exception 'Only owners and admins can send payment reminders.' using errcode = '42501';
  end if;
  update public.invoices set last_reminded_at = now(), reminder_count = reminder_count + 1 where id = p_invoice;
end;
$$;
revoke execute on function public.mark_invoice_reminded(uuid) from public, anon;
grant execute on function public.mark_invoice_reminded(uuid) to authenticated;

-- Opening balance still unpaid (receipt money settles it before it counts as advance).
create or replace view public.client_balances with (security_invoker = true) as
with inv as (
  select client_id,
         sum(total) filter (where doc_kind <> 'credit_note') as billed,
         sum(total) filter (where doc_kind = 'credit_note') as credited
  from public.invoices where status not in ('draft', 'cancelled') group by client_id
), rc as (
  select client_id,
         sum(amount) filter (where kind = 'receipt') as received,
         sum(amount) filter (where kind = 'refund') as refunded
  from public.receipts group by client_id
), al as (
  select r.client_id, sum(p.amount) as allocated
  from public.invoice_payments p join public.receipts r on r.id = p.receipt_id group by r.client_id
), lp as (
  select i.client_id, sum(p.amount) as legacy
  from public.invoice_payments p join public.invoices i on i.id = p.invoice_id
  where p.receipt_id is null group by i.client_id
)
select c.workspace_id, c.id as client_id, c.company_name, c.opening_balance, c.opening_balance_date,
       c.credit_limit, c.credit_days,
       coalesce(inv.billed, 0) as billed,
       coalesce(inv.credited, 0) as credited,
       coalesce(rc.received, 0) + coalesce(lp.legacy, 0) as received,
       coalesce(rc.refunded, 0) as refunded,
       c.opening_balance + coalesce(inv.billed, 0) - coalesce(inv.credited, 0)
         - coalesce(rc.received, 0) - coalesce(lp.legacy, 0) + coalesce(rc.refunded, 0) as balance,
       greatest(0, coalesce(rc.received, 0) - coalesce(al.allocated, 0) - coalesce(rc.refunded, 0) - c.opening_balance) as advance,
       least(c.opening_balance, greatest(0, c.opening_balance - greatest(0, coalesce(rc.received, 0) - coalesce(al.allocated, 0) - coalesce(rc.refunded, 0)))) as opening_due
from public.clients c
left join inv on inv.client_id = c.id
left join rc on rc.client_id = c.id
left join al on al.client_id = c.id
left join lp on lp.client_id = c.id;
