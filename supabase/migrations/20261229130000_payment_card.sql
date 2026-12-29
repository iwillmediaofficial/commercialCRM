-- Phase 5: card payments.
alter type public.payment_mode add value if not exists 'card' before 'other';
