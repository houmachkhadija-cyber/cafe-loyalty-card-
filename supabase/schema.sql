-- Café loyalty multi-tenant schema. Run in Supabase SQL editor.
create extension if not exists pgcrypto;
create table public.cafes(id uuid primary key default gen_random_uuid(),slug text unique not null,name text not null,stamps_needed int not null default 5 check(stamps_needed between 2 and 20),reward text not null,inactive_days int not null default 30,created_at timestamptz default now());
create table public.memberships(cafe_id uuid references public.cafes on delete cascade,user_id uuid references auth.users on delete cascade,role text check(role in('owner','staff')),primary key(cafe_id,user_id));
create table public.customers(id uuid primary key default gen_random_uuid(),cafe_id uuid not null references public.cafes on delete cascade,code text not null,name text not null,phone text not null,consent boolean not null default false,consent_at timestamptz,stamps int not null default 0 check(stamps>=0),total_stamps int not null default 0,rewards_used int not null default 0,created_at timestamptz default now(),last_visit timestamptz default now(),unique(cafe_id,phone),unique(cafe_id,code));
-- Ledger: balance is cache, transactions are truth/audit.
create table public.transactions(id uuid primary key default gen_random_uuid(),cafe_id uuid not null references public.cafes,customer_id uuid not null references public.customers,actor_id uuid references auth.users,kind text check(kind in('stamp','redeem','adjust')),delta int not null,idempotency_key text not null,stamp_date date,created_at timestamptz default now(),unique(cafe_id,idempotency_key));
-- One stamp per customer per café-local day, enforced by the database itself.
create unique index one_stamp_per_day on public.transactions(cafe_id,customer_id,stamp_date) where kind='stamp';
alter table public.cafes enable row level security;
alter table public.memberships enable row level security;
alter table public.customers enable row level security;
alter table public.transactions enable row level security;
create or replace function public.is_member(cid uuid) returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from memberships where cafe_id=cid and user_id=auth.uid()) $$;
create policy cafe_read on public.cafes for select using(true); -- public join page needs name/offer only; no phones here
create policy member_read_customers on public.customers for select using(public.is_member(cafe_id));
create policy member_read_tx on public.transactions for select using(public.is_member(cafe_id));
create policy own_membership on public.memberships for select using(user_id=auth.uid());
-- No direct insert/update policies: writes only via RPC below.
create or replace function public.join_cafe(p_slug text,p_name text,p_phone text,p_consent boolean) returns public.customers language plpgsql security definer set search_path=public as $$
declare c public.cafes; cust public.customers; begin
 select * into c from cafes where slug=p_slug; if not found then raise exception 'cafe not found'; end if;
 insert into customers(cafe_id,code,name,phone,consent,consent_at) values(c.id,'CL-'||upper(substr(md5(random()::text),1,6)),left(p_name,60),p_phone,p_consent,case when p_consent then now() end)
 on conflict(cafe_id,phone) do update set consent=excluded.consent,consent_at=case when excluded.consent then now() else null end returning * into cust; return cust; end $$;
create or replace function public.add_stamp(p_customer uuid,p_key text) returns public.customers language plpgsql security definer set search_path=public as $$
declare cust public.customers; cafe public.cafes; begin
 select * into cust from customers where id=p_customer for update; if not found or not public.is_member(cust.cafe_id) then raise exception 'forbidden'; end if;
 select * into cafe from cafes where id=cust.cafe_id;
 if cust.stamps>=cafe.stamps_needed then raise exception 'card full'; end if;
 insert into transactions(cafe_id,customer_id,actor_id,kind,delta,idempotency_key,stamp_date) values(cust.cafe_id,cust.id,auth.uid(),'stamp',1,p_key,(now() at time zone 'Africa/Casablanca')::date) on conflict(cafe_id,customer_id,stamp_date) where kind='stamp' do nothing;
 if not found then return cust; end if;
 update customers set stamps=stamps+1,total_stamps=total_stamps+1,last_visit=now() where id=cust.id returning * into cust; return cust; end $$;
create or replace function public.redeem_reward(p_customer uuid,p_key text) returns public.customers language plpgsql security definer set search_path=public as $$
declare cust public.customers; cafe public.cafes; begin
 select * into cust from customers where id=p_customer for update; if not found or not public.is_member(cust.cafe_id) then raise exception 'forbidden'; end if;
 select * into cafe from cafes where id=cust.cafe_id;
 if cust.stamps<cafe.stamps_needed then raise exception 'not ready'; end if;
 insert into transactions(cafe_id,customer_id,actor_id,kind,delta,idempotency_key) values(cust.cafe_id,cust.id,auth.uid(),'redeem',-cafe.stamps_needed,p_key) on conflict do nothing;
 if not found then return cust; end if;
 update customers set stamps=stamps-cafe.stamps_needed,rewards_used=rewards_used+1,last_visit=now() where id=cust.id returning * into cust; return cust; end $$;
grant execute on function public.join_cafe(text,text,text,boolean) to anon,authenticated;
grant execute on function public.add_stamp(uuid,text),public.redeem_reward(uuid,text) to authenticated;

-- Daily rotating QR (production): owner display page requests today's token from the server;
-- token = HMAC(secret, cafe_id || server_date Africa/Casablanca), secret never in browser/repo.
-- Customer claim endpoint verifies token + server date, then inserts the stamp transaction;
-- one_stamp_per_day makes a second scan/photo replay the same day a no-op. Saved card identity
-- (account/session or signed card token) means name/phone are entered only on first join.

-- Wiring fixes (re-run whole file is NOT idempotent for create table; run only this block if schema already applied)
grant select on public.cafes to anon,authenticated;
grant select on public.customers,public.transactions,public.memberships to authenticated;
grant update(name,stamps_needed,reward,inactive_days) on public.cafes to authenticated;
drop policy if exists cafe_update_member on public.cafes;
create policy cafe_update_member on public.cafes for update using(public.is_member(id)) with check(public.is_member(id));
insert into public.cafes(slug,name,reward) values('default','مقهى النور','خصم 50% على مشروبك القادم') on conflict(slug) do nothing;
-- Customer self-scan claim: DB enforces one/day + card-full. Interim: customer UUID is the
-- unguessable saved-card credential; daily-token HMAC verification still needs an Edge Function.
create or replace function public.claim_daily_stamp(p_customer uuid,p_key text) returns public.customers language plpgsql security definer set search_path=public as $$
declare cust public.customers; cafe public.cafes; begin
 select * into cust from customers where id=p_customer for update; if not found then raise exception 'customer not found'; end if;
 select * into cafe from cafes where id=cust.cafe_id;
 if cust.stamps>=cafe.stamps_needed then raise exception 'card full'; end if;
 insert into transactions(cafe_id,customer_id,kind,delta,idempotency_key,stamp_date) values(cust.cafe_id,cust.id,'stamp',1,p_key,(now() at time zone 'Africa/Casablanca')::date) on conflict(cafe_id,customer_id,stamp_date) where kind='stamp' do nothing;
 if not found then return cust; end if;
 update customers set stamps=stamps+1,total_stamps=total_stamps+1,last_visit=now() where id=cust.id returning * into cust; return cust; end $$;
grant execute on function public.claim_daily_stamp(uuid,text) to anon,authenticated;
-- Generalize café loyalty -> any business. IDEMPOTENT: safe to re-run.
-- Run once in Supabase SQL Editor AFTER schema.sql + repair2.sql.
-- Table stays `cafes` for backward compatibility; it now means "business".

alter table public.cafes add column if not exists business_type text not null default 'cafe';
alter table public.cafes add column if not exists status text not null default 'active';
alter table public.cafes add column if not exists owner_email text;
do $$ begin
  alter table public.cafes add constraint cafes_business_type_check
    check (business_type in ('cafe','clothing','restaurant','salon','grocery','bakery','other'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.cafes add constraint cafes_status_check check (status in ('active','paused'));
exception when duplicate_object then null; end $$;

-- Platform admin (Khadija): only she creates businesses / invites owners.
create table if not exists public.platform_admins(
  user_id uuid primary key references auth.users on delete cascade,
  created_at timestamptz default now());
alter table public.platform_admins enable row level security;
drop policy if exists own_admin_row on public.platform_admins;
create policy own_admin_row on public.platform_admins for select using(user_id=auth.uid());
grant select on public.platform_admins to authenticated;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path=public as
$$ select exists(select 1 from platform_admins where user_id=auth.uid()) $$;

-- Owner/staff invitations. No passwords ever: owner creates own password via
-- Supabase Auth invite/signup, signs in, then claim_business_invitation().
create table if not exists public.business_invitations(
  id uuid primary key default gen_random_uuid(),
  cafe_id uuid not null references public.cafes on delete cascade,
  email text not null,
  role text not null default 'owner' check(role in('owner','staff')),
  status text not null default 'pending' check(status in('pending','accepted','revoked')),
  invited_by uuid references auth.users,
  expires_at timestamptz not null default now()+interval '14 days',
  accepted_at timestamptz,
  created_at timestamptz default now());
create unique index if not exists one_pending_invite
  on public.business_invitations(cafe_id,lower(email),role) where status='pending';
alter table public.business_invitations enable row level security;
drop policy if exists admin_invites on public.business_invitations;
create policy admin_invites on public.business_invitations for all
  using(public.is_platform_admin()) with check(public.is_platform_admin());
drop policy if exists own_invites on public.business_invitations;
create policy own_invites on public.business_invitations for select
  using(lower(email)=lower(coalesce(auth.jwt()->>'email','')));
grant select,insert,update on public.business_invitations to authenticated;

-- Admin creates a business of any type + pending owner invitation, atomically.
create or replace function public.admin_create_business(
  p_slug text,p_name text,p_business_type text,p_owner_email text,
  p_stamps_needed int,p_reward text) returns public.cafes
language plpgsql security definer set search_path=public as $$
declare c public.cafes; begin
  if not public.is_platform_admin() then raise exception 'forbidden: platform admin only'; end if;
  if p_slug !~ '^[a-z0-9-]{2,40}$' then raise exception 'invalid slug'; end if;
  if p_business_type not in ('cafe','clothing','restaurant','salon','grocery','bakery','other')
    then raise exception 'invalid business_type'; end if;
  if p_owner_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'invalid owner email'; end if;
  insert into cafes(slug,name,business_type,owner_email,stamps_needed,reward)
    values(p_slug,left(p_name,80),p_business_type,lower(p_owner_email),
           least(20,greatest(2,p_stamps_needed)),left(p_reward,120))
    returning * into c;
  insert into business_invitations(cafe_id,email,role,invited_by)
    values(c.id,lower(p_owner_email),'owner',auth.uid())
    on conflict do nothing;
  return c; end $$;

-- Invited owner (email confirmed in Auth) claims membership. This is the ONLY
-- path from invitation to membership; owner then sees only own business (RLS).
create or replace function public.claim_business_invitation(p_slug text)
returns public.memberships language plpgsql security definer set search_path=public as $$
declare c public.cafes; inv public.business_invitations; m public.memberships; em text; begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select lower(email) into em from auth.users
    where id=auth.uid() and email_confirmed_at is not null;
  if em is null then raise exception 'confirmed email required'; end if;
  select * into c from cafes where slug=p_slug;
  if not found then raise exception 'business not found'; end if;
  select * into inv from business_invitations
    where cafe_id=c.id and lower(email)=em and status='pending' and expires_at>now()
    order by created_at desc limit 1 for update;
  if not found then raise exception 'no pending invitation for this email'; end if;
  insert into memberships(cafe_id,user_id,role) values(c.id,auth.uid(),inv.role)
    on conflict(cafe_id,user_id) do update set role=excluded.role returning * into m;
  update business_invitations set status='accepted',accepted_at=now() where id=inv.id;
  return m; end $$;

revoke execute on function public.admin_create_business(text,text,text,text,int,text) from public,anon;
revoke execute on function public.claim_business_invitation(text) from public,anon;
grant execute on function public.admin_create_business(text,text,text,text,int,text) to authenticated;
grant execute on function public.claim_business_invitation(text) to authenticated;
grant update(business_type) on public.cafes to authenticated;

-- BOOTSTRAP (run once, replace email with Khadija's Auth email):
-- insert into public.platform_admins(user_id)
--   select id from auth.users where lower(email)=lower('ADMIN_EMAIL')
--   on conflict do nothing;
