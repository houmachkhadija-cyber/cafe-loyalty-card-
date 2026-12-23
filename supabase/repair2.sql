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
