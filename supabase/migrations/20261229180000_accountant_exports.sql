-- Phase 9: accountant exports. The files are built in the browser from data the
-- owner can already read; only the Tally ledger names need storing.
alter table public.workspace_settings
  add column if not exists tally_ledgers jsonb not null default '{}'::jsonb
    check (jsonb_typeof(tally_ledgers) = 'object' and length(tally_ledgers::text) <= 4000);
