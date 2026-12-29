-- Sales & billing, phase 4, part 2: line amounts take off the line discount.
alter table public.invoice_items drop column amount;
alter table public.invoice_items
  add column amount numeric(12,2) generated always as (round(quantity * rate * (1 - discount_percent / 100), 2)) stored;

