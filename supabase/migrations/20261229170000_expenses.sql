-- Sales & billing, phase 6 (29 Dec 2026): expenses with approval.
--   * Expense: date, category, vendor (+ GSTIN), branch, amount paid (GST inside), GST part,
--     payment mode, reference, bill photo/PDF (files entity 'expense').
--   * Staff submit (pending); owners/admins approve or reject with a note. Admins' own
--     entries are approved straight away. Only approved expenses count anywhere.
--   * Recurring expenses (rent, salaries...): a daily job adds them on their day.
--   * Approved expenses go out of the cash book.

create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  branch_id uuid,
  expense_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  category text not null check (length(btrim(category)) between 1 and 60),
  vendor text check (vendor is null or length(vendor) <= 120),
  vendor_gstin text check (vendor_gstin is null or vendor_gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  description text check (description is null or length(description) <= 1000),
  amount numeric(12,2) not null check (amount > 0),
  tax_amount numeric(12,2) not null default 0 check (tax_amount >= 0),
  method public.payment_mode not null default 'cash',
  reference_no text check (reference_no is null or length(reference_no) <= 100),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text check (review_note is null or length(review_note) <= 500),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  submitted_by uuid references auth.users(id) on delete set null default auth.uid(),
  recurring_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, id),
  check (tax_amount <= amount),
  foreign key (workspace_id, branch_id) references public.branches(workspace_id, id)
);
create index expenses_ws_date_idx on public.expenses(workspace_id, expense_date desc);
create index expenses_ws_status_idx on public.expenses(workspace_id, status);
create index expenses_submitter_idx on public.expenses(workspace_id, submitted_by);
create trigger expenses_updated_at before update on public.expenses
  for each row execute function private.set_updated_at();

create table public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  branch_id uuid,
  category text not null check (length(btrim(category)) between 1 and 60),
  vendor text check (vendor is null or length(vendor) <= 120),
  description text check (description is null or length(description) <= 1000),
  amount numeric(12,2) not null check (amount > 0),
  tax_amount numeric(12,2) not null default 0 check (tax_amount >= 0),
  method public.payment_mode not null default 'bank_transfer',
  day_of_month int not null check (day_of_month between 1 and 28),
  next_date date not null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (tax_amount <= amount),
  foreign key (workspace_id, branch_id) references public.branches(workspace_id, id)
);
create index recurring_expenses_due_idx on public.recurring_expenses(next_date) where is_active;
create trigger recurring_expenses_updated_at before update on public.recurring_expenses
  for each row execute function private.set_updated_at();
alter table public.expenses add constraint expenses_recurring_fk foreign key (recurring_id) references public.recurring_expenses(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Who sees what: admins see everything; staff see the ones they submitted.
-- ---------------------------------------------------------------------------
alter table public.expenses enable row level security;
create policy expenses_read on public.expenses for select to authenticated
  using (public.is_workspace_admin(workspace_id) or public.is_platform_admin()
         or (public.is_workspace_member(workspace_id) and submitted_by = (select auth.uid())));
create policy expenses_insert on public.expenses for insert to authenticated
  with check (public.can_write(workspace_id, 'invoicing') and submitted_by = (select auth.uid()));
create policy expenses_update on public.expenses for update to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing')
         or (public.can_write(workspace_id, 'invoicing') and submitted_by = (select auth.uid()) and status = 'pending'))
  with check (public.can_admin_write(workspace_id, 'invoicing')
              or (public.can_write(workspace_id, 'invoicing') and submitted_by = (select auth.uid()) and status = 'pending'));
create policy expenses_delete on public.expenses for delete to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing')
         or (public.can_write(workspace_id, 'invoicing') and submitted_by = (select auth.uid()) and status = 'pending'));
grant select, insert, update, delete on public.expenses to authenticated;

alter table public.recurring_expenses enable row level security;
create policy recurring_expenses_read on public.recurring_expenses for select to authenticated
  using (public.is_workspace_admin(workspace_id) or public.is_platform_admin());
create policy recurring_expenses_write on public.recurring_expenses for all to authenticated
  using (public.can_admin_write(workspace_id, 'invoicing'))
  with check (public.can_admin_write(workspace_id, 'invoicing'));
grant select, insert, update, delete on public.recurring_expenses to authenticated;

-- Staff entries always start pending and only admins decide; admins' own entries are approved.
create or replace function private.expense_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_admin boolean := (select auth.uid()) is null or public.is_workspace_admin(new.workspace_id);
begin
  if tg_op = 'INSERT' then
    if not v_admin then
      new.status := 'pending';
    elsif new.status = 'pending' then
      new.status := 'approved';
    end if;
  else
    if not v_admin and (new.status <> old.status or new.review_note is distinct from old.review_note) then
      raise exception 'Only owners and admins can approve or reject expenses.' using errcode = '42501';
    end if;
    new.submitted_by := old.submitted_by;
  end if;
  if new.status = 'pending' then
    new.reviewed_by := null;
    new.reviewed_at := null;
  elsif tg_op = 'INSERT' or new.status is distinct from old.status then
    new.reviewed_by := (select auth.uid());
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;
create trigger expenses_guard before insert or update on public.expenses
  for each row execute function private.expense_guard();

-- Tell admins about a new claim, and the person when it is decided.
create or replace function private.expense_notify()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_who text;
  v_amt text := '₹' || to_char(new.amount, 'FM99,99,99,99,990.00');
begin
  if tg_op = 'INSERT' and new.status = 'pending' then
    select full_name into v_who from public.profiles where id = new.submitted_by;
    insert into public.notifications (workspace_id, user_id, type, title, message, link)
    select new.workspace_id, m.user_id, 'expense', coalesce(v_who, 'Someone') || ' sent an expense for approval',
           new.category || ' · ' || v_amt || coalesce(' · ' || new.vendor, ''), '/expenses?open=' || new.id
    from public.workspace_members m
    where m.workspace_id = new.workspace_id and m.is_active and m.role in ('owner', 'admin') and m.user_id is distinct from new.submitted_by;
  elsif tg_op = 'UPDATE' and new.status <> old.status and new.status in ('approved', 'rejected')
        and new.submitted_by is not null and new.submitted_by is distinct from (select auth.uid()) then
    insert into public.notifications (workspace_id, user_id, type, title, message, link)
    values (new.workspace_id, new.submitted_by, 'expense',
            'Your expense was ' || new.status,
            new.category || ' · ' || v_amt || coalesce(' · ' || new.review_note, ''), '/expenses?open=' || new.id);
  end if;
  return new;
end;
$$;
create trigger expenses_notify after insert or update of status on public.expenses
  for each row execute function private.expense_notify();

-- ---------------------------------------------------------------------------
-- Bills: files with entity_type 'expense'. Seen by admins and the person who claimed it.
-- ---------------------------------------------------------------------------
alter table public.files drop constraint files_entity_type_check;
alter table public.files add constraint files_entity_type_check
  check (entity_type in ('work_item', 'client', 'lead', 'invoice', 'workspace', 'profile', 'renewal', 'lead_form', 'company_record', 'expense'));

create policy files_expense_read on public.files as restrictive for select to authenticated
  using (entity_type <> 'expense' or public.is_workspace_admin(workspace_id) or public.is_platform_admin()
         or uploaded_by = (select auth.uid())
         or exists (select 1 from public.expenses e where e.id = entity_id and e.submitted_by = (select auth.uid())));
create policy files_expense_insert on public.files as restrictive for insert to authenticated
  with check (entity_type <> 'expense'
              or exists (select 1 from public.expenses e where e.id = entity_id and e.workspace_id = files.workspace_id
                         and (public.is_workspace_admin(e.workspace_id) or (e.submitted_by = (select auth.uid()) and e.status = 'pending'))));

-- ---------------------------------------------------------------------------
-- Cash book: approved expenses are money out.
-- ---------------------------------------------------------------------------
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
    union all
    select e.expense_date, e.method, -e.amount
    from public.expenses e
    where e.workspace_id = p_workspace_id and e.status = 'approved' and (p_branch is null or e.branch_id = p_branch)
  )
  select m.method,
         coalesce(sum(amt) filter (where d < p_from), 0),
         coalesce(sum(amt) filter (where d between p_from and p_to and amt > 0), 0),
         coalesce(-sum(amt) filter (where d between p_from and p_to and amt < 0), 0),
         coalesce(sum(amt) filter (where d <= p_to), 0)
  from m group by m.method order by m.method;
$$;

-- ---------------------------------------------------------------------------
-- Recurring expenses: add the ones due (catching up missed months), then move to next month.
-- ---------------------------------------------------------------------------
create or replace function private.run_recurring_expenses()
returns int
language plpgsql security definer
set search_path = ''
as $$
declare
  r public.recurring_expenses;
  n int := 0;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  for r in select * from public.recurring_expenses where is_active and next_date <= v_today for update skip locked loop
    if not public.workspace_is_active(r.workspace_id) then
      continue;
    end if;
    while r.next_date <= v_today loop
      insert into public.expenses (workspace_id, branch_id, expense_date, category, vendor, description, amount, tax_amount, method,
                                   status, submitted_by, recurring_id)
      values (r.workspace_id, r.branch_id, r.next_date, r.category, r.vendor, r.description, r.amount, r.tax_amount, r.method,
              'approved', r.created_by, r.id);
      n := n + 1;
      r.next_date := (date_trunc('month', r.next_date) + interval '1 month')::date + (r.day_of_month - 1);
    end loop;
    update public.recurring_expenses set next_date = r.next_date where id = r.id;
  end loop;
  return n;
end;
$$;

-- Applied separately (cron.schedule can hang inside a migration run through the MCP tool):
-- select cron.schedule('recurring-expenses', '15 0 * * *', $$select private.run_recurring_expenses()$$);  -- 5:45 AM IST

-- select cron.schedule('recurring-expenses', '15 0 * * *', ...) -> job 15
