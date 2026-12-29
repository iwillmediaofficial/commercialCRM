-- save_quote and copy_quote run as the signed-in user, who can't reach the private schema.
-- They now recalculate totals through a public wrapper that checks the user can edit the quote.
create or replace function public.recalc_quote(p_quote uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  q public.quotes;
begin
  select * into q from public.quotes where id = p_quote;
  if q.id is null then return; end if;
  if not (public.can_write(q.workspace_id, 'invoicing')
          and private.can_see_quote(q.workspace_id, q.created_by, q.assigned_to, q.lead_id)) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  perform private.quote_totals(p_quote);
end;
$$;
revoke execute on function public.recalc_quote(uuid) from public, anon;
grant execute on function public.recalc_quote(uuid) to authenticated;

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

  perform public.recalc_quote(v_id);
  if p_mark_sent then
    update public.quotes set status = 'sent' where id = v_id and status = 'draft';
  end if;
  return v_id;
end;
$$;
revoke execute on function public.save_quote(uuid, uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.save_quote(uuid, uuid, jsonb, jsonb, boolean) to authenticated;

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
  perform public.recalc_quote(v_id);
  if p_doc_type = 'proforma' and q.doc_type = 'estimate' then
    update public.quotes set proforma_id = v_id where id = q.id;
  end if;
  return v_id;
end;
$$;
revoke execute on function public.copy_quote(uuid, text) from public, anon;
grant execute on function public.copy_quote(uuid, text) to authenticated;
