-- Plan gating for the sales features: one plan module "sales_pro" switches on
-- proposals, the customer link, staff expense claims (approval), more than one
-- branch and the full report list. Pro Agency and Enterprise get it.
alter table public.plans drop constraint if exists plans_modules_check;
alter table public.plans add constraint plans_modules_check
  check (modules <@ array['leads', 'work', 'invoicing', 'ad_funds', 'sales_pro']::text[]);

update public.plans set modules = array_append(modules, 'sales_pro')
where name in ('Pro Agency', 'Enterprise') and not ('sales_pro' = any (modules));

-- Proposals and customer links.
create or replace function private.quote_plan_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or public.workspace_has_module(new.workspace_id, 'sales_pro') then
    return new;
  end if;
  if new.doc_type = 'proposal' and (tg_op = 'INSERT' or old.doc_type is distinct from 'proposal') then
    raise exception 'Proposals are part of the Pro Agency and Enterprise plans.' using errcode = 'P0001';
  end if;
  if new.share_token is not null and (tg_op = 'INSERT' or old.share_token is null) then
    raise exception 'The customer link is part of the Pro Agency and Enterprise plans.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger quotes_plan_guard before insert or update of doc_type, share_token on public.quotes
  for each row execute function private.quote_plan_guard();

-- Branches: one on plans without the module.
create or replace function private.branch_plan_guard()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and not public.workspace_has_module(new.workspace_id, 'sales_pro')
     and exists (select 1 from public.branches b where b.workspace_id = new.workspace_id) then
    raise exception 'More than one branch is part of the Pro Agency and Enterprise plans.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create or replace trigger branches_plan_guard before insert on public.branches
  for each row execute function private.branch_plan_guard();

-- Expenses: staff claims (which need approval) only with the module.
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
      if not public.workspace_has_module(new.workspace_id, 'sales_pro') then
        raise exception 'Staff expense claims are part of the Pro Agency and Enterprise plans. Ask an owner or admin to add it.' using errcode = 'P0001';
      end if;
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
