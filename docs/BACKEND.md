# Backend plan — free
## Choice: Supabase over Firebase
Postgres+Auth+RLS, SQL portable, free 500MB/50k MAU, pause after 1 week inactivity, no backups free. Firebase Firestore rules also viable but relational ledger/unique constraints easier in Postgres.
## Architecture
Static GitHub Pages -> Supabase Auth (owner/staff) + Postgres RLS. Customers no account: join_cafe RPC only. Stamp/redeem only authenticated member via RPC, transaction ledger + idempotency_key, row lock. Anon cannot read customers/phones. service_role never in browser/repo; anon key public with RLS.
## Mistakes avoided
Static QR self-stamp, trusting frontend balance, no idempotency double-click/retry, tenant leak (cafe_id+RLS), changing rules mid-card, no audit actor, consent spam, screenshot card (staff confirms), owner panel open, secrets in repo, no export/backup (weekly CSV), free pause risk.
## Khadija steps (account creation only she can do)
1. Create free Supabase account/project (no card). 2. SQL Editor paste supabase/schema.sql run. 3. Auth create owner user. 4. Insert cafe + membership (Hana gives exact SQL with her user id). 5. Copy Project URL + anon/publishable key into config.js (public, safe with RLS; never service_role). 6. Hana wires Supabase adapter + login UI, tests two cafés isolation, then pilot one café.
## Remaining before real café
Supabase adapter/login, rate limiting join, backup export routine, privacy notice, staff training poster.
## Daily rotating QR product rules (Khadija, 23 Dec 2026)
Owner phone/tablet display page shows today's QR fullscreen, auto-rotates daily; never print it (photo of yesterday must fail). Customer scans: first time name+phone once -> card + first stamp; afterwards saved card identity, scan adds stamp directly, no re-entry, no queue, staff does nothing. Hard rule one stamp/day/customer including staff path. Production enforcement server-side only: HMAC-signed daily token (secret server-side), server date Africa/Casablanca, DB unique partial index one_stamp_per_day(cafe_id,customer_id,stamp_date) where kind='stamp'. Local demo token is a public date hash = concept proof, not security.
## Wired 23 Dec 2026 (REST/fetch, no CDN)
config.js mode=supabase + public publishable key. data.js CafeRemote: cafe read, join_cafe, claim_daily_stamp, authenticated add_stamp/redeem_reward, Auth password sign-in, owner customers/transactions reads, cafe settings PATCH. Clear local-demo fallback banner if cafe read fails.
Live test: join_cafe exists (cafe not found), Auth health/login shape OK. BLOCKER: applied schema lacks table GRANTs, cafe row, claim_daily_stamp -> cafes read 401 permission denied, claim RPC 404. Khadija must run ONLY appended wiring block at end of schema.sql in SQL Editor.
Owner creation: Supabase Auth > Users > Add user (email+password, auto-confirm), then SQL: insert into memberships select id,(select id from auth.users where email='OWNER_EMAIL'),'owner' from cafes where slug='default'; Then login in owner panel. Staff same with role staff.
Interim security: claim_daily_stamp trusts unguessable customer UUID + DB one/day; daily HMAC Edge Function still required before real café.

## Any business (generalized 23 Dec 2026)
`cafes` table = business (kept for compatibility). Types: cafe, clothing, restaurant, salon, grocery, bakery, other; each with icon/default reward in UI. Slug `?cafe=slug` = business link/QR namespace.
Roles: platform admin (Khadija, `platform_admins`) creates business + owner invitation via `admin_create_business` RPC; owner/staff via `memberships`; customers no account.
Owner invitation flow: 1) Admin signs in, Owner tab -> create business (name, slug, type, owner email, stamps, reward). 2) Invite owner in Supabase Auth (Dashboard invite) OR owner signs up himself — he creates his own password, never sent in chat. 3) Owner opens `?cafe=slug`, signs in with invited email, clicks claim invitation (`claim_business_invitation`, confirmed-email match, 14-day expiry). 4) Owner panel lists ONLY his businesses (RLS own membership); customers/transactions RLS member-only, so no other business data.
One-time setup: run `supabase/generalize-business.sql` (idempotent) in SQL Editor, then bootstrap admin row with Khadija Auth email (comment at file end).

## Separate role pages
- `admin.html` — Khadija platform admin only: create business + invite owner. Server check: platform_admins.
- `owner.html?cafe=SLUG` — owner only own business (RLS membership owner), controls, daily QR, staff link `staff.html?cafe=SLUG`, customer link `index.html?cafe=SLUG`. Khadija cannot enter owner data unless member.
- `staff.html?cafe=SLUG` — staff only: PIN/login, stamp/redeem for that business.
- `index.html?cafe=SLUG` — customer only: card, daily scan.
Run `supabase/roles-pages.sql` once for staff invitations.
