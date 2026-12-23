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
