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
