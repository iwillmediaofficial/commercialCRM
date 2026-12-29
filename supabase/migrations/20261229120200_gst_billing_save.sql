-- Sales & billing, phase 4, part 3: save_invoice takes the kind (tax invoice / bill of supply /
-- credit or debit note), place of supply code, round off and line discounts.
-- Run in Supabase > SQL Editor (the deploy tool asks a question nobody can answer).
create or replace function public.save_invoice(
  p_workspace_id uuid,
  p_invoice_id uuid,
  p_header jsonb,
  p_items jsonb,
  p_mark_sent boolean default false
)
returns uuid
language plpgsql security invoker
set search_path = ''
as $$
declare
  v_id uuid := p_invoice_id;
  v_status text;
  v_keep uuid[];
  v_branch uuid := nullif(p_header ->> 'branch_id', '')::uuid;
  v_state text := nullif(btrim(p_header ->> 'supply_state'), '');
  v_place text := nullif(btrim(p_header ->> 'place_of_supply'), '');
begin
  if v_state is not null then
    v_place := coalesce((select g.name from public.gst_states() g where g.code = v_state), v_place);
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one line item with a description.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e
             where coalesce(btrim(e ->> 'description'), '') = ''
                or coalesce((e ->> 'quantity')::numeric, 0) <= 0
                or coalesce((e ->> 'rate')::numeric, 0) < 0) then
    raise exception 'Every line needs a description, a quantity above 0 and a rate of 0 or more.' using errcode = 'P0001';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) e where coalesce((e ->> 'discount_percent')::numeric, 0) not between 0 and 100) then
    raise exception 'A line discount must be from 0 to 100%%.' using errcode = 'P0001';
  end if;
  if p_mark_sent and (select sum((e ->> 'quantity')::numeric * (e ->> 'rate')::numeric * (1 - coalesce((e ->> 'discount_percent')::numeric, 0) / 100))
                      from jsonb_array_elements(p_items) e) <= 0 then
    raise exception 'Add at least one line with a rate above ₹0 before sending the invoice.' using errcode = 'P0001';
  end if;

  if v_id is null then
    insert into public.invoices
      (workspace_id, client_id, issue_date, due_date, place_of_supply, notes, terms, discount_amount, invoice_number, status, created_by, branch_id,
       doc_kind, supply_state, original_invoice_id, note_reason, round_off, reverse_charge)
    values
      (p_workspace_id, (p_header ->> 'client_id')::uuid, (p_header ->> 'issue_date')::date, (p_header ->> 'due_date')::date,
       v_place, nullif(btrim(p_header ->> 'notes'), ''), nullif(btrim(p_header ->> 'terms'), ''),
       coalesce((p_header ->> 'discount_amount')::numeric, 0), nullif(btrim(p_header ->> 'invoice_number'), ''), 'draft', (select auth.uid()),
       v_branch, coalesce(nullif(p_header ->> 'doc_kind', ''), 'tax_invoice'), v_state, nullif(p_header ->> 'original_invoice_id', '')::uuid,
       nullif(btrim(p_header ->> 'note_reason'), ''), coalesce((p_header ->> 'round_off')::boolean, false),
       coalesce((p_header ->> 'reverse_charge')::boolean, false))
    returning id into v_id;
  else
    select status into v_status from public.invoices where id = v_id and workspace_id = p_workspace_id;
    if v_status is null then
      raise exception 'Invoice not found.' using errcode = 'P0001';
    end if;
    if v_status not in ('draft', 'pending') then
      raise exception 'Only draft or unpaid invoices can be edited.' using errcode = 'P0001';
    end if;
    update public.invoices
    set client_id = (p_header ->> 'client_id')::uuid,
        issue_date = (p_header ->> 'issue_date')::date,
        due_date = (p_header ->> 'due_date')::date,
        place_of_supply = v_place,
        supply_state = case when p_header ? 'supply_state' then v_state else supply_state end,
        doc_kind = case when v_status = 'draft' and doc_kind in ('tax_invoice', 'bill_of_supply')
                             and p_header ->> 'doc_kind' in ('tax_invoice', 'bill_of_supply') then p_header ->> 'doc_kind' else doc_kind end,
        note_reason = case when p_header ? 'note_reason' then nullif(btrim(p_header ->> 'note_reason'), '') else note_reason end,
        round_off = coalesce((p_header ->> 'round_off')::boolean, round_off),
        reverse_charge = coalesce((p_header ->> 'reverse_charge')::boolean, reverse_charge),
        notes = nullif(btrim(p_header ->> 'notes'), ''),
        terms = nullif(btrim(p_header ->> 'terms'), ''),
        discount_amount = coalesce((p_header ->> 'discount_amount')::numeric, 0),
        invoice_number = coalesce(nullif(btrim(p_header ->> 'invoice_number'), ''), invoice_number),
        branch_id = case when v_status = 'draft' and p_header ? 'branch_id' then v_branch else branch_id end
    where id = v_id;
  end if;

  select coalesce(array_agg((e ->> 'id')::uuid) filter (where nullif(e ->> 'id', '') is not null), '{}')
    into v_keep from jsonb_array_elements(p_items) e;
  delete from public.invoice_items where invoice_id = v_id and not (id = any (v_keep));

  update public.invoice_items it
  set description = btrim(x.e ->> 'description'),
      hsn_sac = nullif(btrim(x.e ->> 'hsn_sac'), ''),
      quantity = (x.e ->> 'quantity')::numeric,
      rate = (x.e ->> 'rate')::numeric,
      tax_rate = coalesce((x.e ->> 'tax_rate')::numeric, 0),
      catalog_item_id = nullif(x.e ->> 'catalog_item_id', '')::uuid,
      unit = nullif(btrim(x.e ->> 'unit'), ''),
      discount_percent = coalesce((x.e ->> 'discount_percent')::numeric, 0),
      position = (x.o - 1)::int
  from jsonb_array_elements(p_items) with ordinality as x(e, o)
  where nullif(x.e ->> 'id', '') is not null and it.id = (x.e ->> 'id')::uuid and it.invoice_id = v_id;

  insert into public.invoice_items (invoice_id, workspace_id, description, hsn_sac, quantity, rate, tax_rate, catalog_item_id, unit, discount_percent, position)
  select v_id, p_workspace_id, btrim(x.e ->> 'description'), nullif(btrim(x.e ->> 'hsn_sac'), ''),
         (x.e ->> 'quantity')::numeric, (x.e ->> 'rate')::numeric, coalesce((x.e ->> 'tax_rate')::numeric, 0),
         nullif(x.e ->> 'catalog_item_id', '')::uuid, nullif(btrim(x.e ->> 'unit'), ''),
         coalesce((x.e ->> 'discount_percent')::numeric, 0), (x.o - 1)::int
  from jsonb_array_elements(p_items) with ordinality as x(e, o)
  where nullif(x.e ->> 'id', '') is null;

  if p_mark_sent then
    update public.invoices set status = 'pending' where id = v_id and status = 'draft';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.save_invoice(uuid, uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.save_invoice(uuid, uuid, jsonb, jsonb, boolean) to authenticated;


-- Estimates carry their place of supply and round off into the invoice.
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

  select jsonb_agg(x order by pos) into v_items from (
    -- Each line's share of the overall discount comes off its rate, so GST is worked out on the same value.
    -- When that rate can't be split evenly per unit, the line goes as 1 lot so the paise still match.
    select jsonb_build_object(
             'description', left(case when round(round(t.taxable / i.quantity, 2) * i.quantity, 2) = t.taxable then '' else trim_scale(i.quantity)::text || coalesce(' ' || i.unit, '') || ' × ' end
                            || i.name || coalesce(' – ' || replace(i.details, E'\n', ' | '), ''), 500),
             'hsn_sac', coalesce(i.hsn_sac, ''),
             'quantity', case when round(round(t.taxable / i.quantity, 2) * i.quantity, 2) = t.taxable then i.quantity else 1 end,
             'rate', case when round(round(t.taxable / i.quantity, 2) * i.quantity, 2) = t.taxable then round(t.taxable / i.quantity, 2) else t.taxable end,
             'tax_rate', i.tax_rate,
             'catalog_item_id', i.catalog_item_id,
             'unit', case when round(round(t.taxable / i.quantity, 2) * i.quantity, 2) = t.taxable then coalesce(i.unit, '') else '' end) as x, i.position as pos
    from public.quote_items i
    cross join lateral (select round(i.amount - case when q.subtotal > 0 then i.amount * q.discount_amount / q.subtotal else 0 end, 2) as taxable) t
    where i.quote_id = q.id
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
      'branch_id', q.branch_id,
      'supply_state', coalesce(q.place_of_supply, ''),
      'round_off', q.round_off),
    v_items, false);
  update public.quotes set converted_invoice_id = v_inv, client_id = v_client,
         status = case when status = 'sent' then 'accepted' else status end
  where id = q.id;
  return v_inv;
end;
$$;
revoke execute on function public.convert_quote_to_invoice(uuid) from public, anon;
grant execute on function public.convert_quote_to_invoice(uuid) to authenticated;

-- Fill in the new split (CGST/SGST/IGST) on every invoice. Totals of old invoices don't change.
select private.recalc_invoice(id) from public.invoices;
