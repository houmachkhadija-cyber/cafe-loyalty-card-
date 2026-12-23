-- Card recovery: never return existing card by phone alone.
-- Add secret hash (customer chooses 4-digit PIN at join, stored bcrypt via pgcrypto crypt).
alter table public.customers add column if not exists recovery_pin_hash text;
-- join_cafe must be updated to require PIN for existing phone and verify crypt(p_pin,recovery_pin_hash).
-- OTP alternative: Supabase Auth phone OTP (paid SMS) — PIN is free default, rate-limit attempts in Edge Function.
create table if not exists public.recovery_attempts(id bigint generated always as identity primary key,cafe_id uuid,phone text,created_at timestamptz default now());
alter table public.recovery_attempts enable row level security;
