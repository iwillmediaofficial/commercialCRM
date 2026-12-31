-- Postgres regex repetition counts stop at 255, so {2,256} made every save with
-- a UPI ID fail ("invalid repetition count"). Length is checked separately.
alter table public.workspace_settings drop constraint if exists workspace_settings_upi_id_check;
alter table public.workspace_settings add constraint workspace_settings_upi_id_check
  check (upi_id is null or (length(upi_id) <= 256 and upi_id ~ '^[A-Za-z0-9._-]{2,200}@[A-Za-z0-9.-]{2,64}$'));
