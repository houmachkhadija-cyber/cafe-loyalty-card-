-- Separate role pages are UI only; security is Auth + RLS + membership role.
-- admin.html: platform_admins only (admin_create_business checks is_platform_admin)
-- owner.html?cafe=slug: membership role='owner' for that cafe only
-- staff.html?cafe=slug: membership role in ('owner','staff') for that cafe only
-- index.html?cafe=slug: customer card only, no owner/staff data (RLS blocks reads)
create table if not exists public.staff_invitations(
 id uuid primary key default gen_random_uuid(),
 cafe_id uuid not null references public.cafes on delete cascade,
 email text not null, role text not null default 'staff' check(role='staff'),
 expires_at timestamptz not null default now()+interval '14 days',
 claimed_at timestamptz, created_at timestamptz default now(),
 unique(cafe_id,email));
alter table public.staff_invitations enable row level security;
-- Owner creates staff invitation for own cafe only
create or replace function public.owner_invite_staff(p_slug text,p_email text)
returns public.staff_invitations language plpgsql security definer set search_path=public as $$
declare c public.cafes; inv public.staff_invitations; begin
 select * into c from cafes where slug=p_slug; if not found then raise exception 'cafe not found'; end if;
 if not exists(select 1 from memberships where cafe_id=c.id and user_id=auth.uid() and role='owner') then raise exception 'owner only'; end if;
 insert into staff_invitations(cafe_id,email) values(c.id,lower(p_email))
 on conflict(cafe_id,email) do update set expires_at=now()+interval '14 days',claimed_at=null returning * into inv; return inv; end $$;
create or replace function public.claim_staff_invitation(p_slug text)
returns boolean language plpgsql security definer set search_path=public as $$
declare c public.cafes; em text; begin
 select * into c from cafes where slug=p_slug; if not found then raise exception 'cafe not found'; end if;
 select email into em from auth.users where id=auth.uid();
 if not exists(select 1 from staff_invitations where cafe_id=c.id and lower(email)=lower(em) and claimed_at is null and expires_at>now()) then raise exception 'no invitation'; end if;
 insert into memberships(cafe_id,user_id,role) values(c.id,auth.uid(),'staff') on conflict do nothing;
 update staff_invitations set claimed_at=now() where cafe_id=c.id and lower(email)=lower(em); return true; end $$;
revoke execute on function public.owner_invite_staff(text,text),public.claim_staff_invitation(text) from anon;
grant execute on function public.owner_invite_staff(text,text),public.claim_staff_invitation(text) to authenticated;
