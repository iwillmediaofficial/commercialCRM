-- Converting an estimate to an invoice: keep the paise exact when the discounted rate doesn't split evenly per unit.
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
