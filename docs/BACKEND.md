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
Supabase adapter/login, rate limiting join, daily stamp cap option, backup export routine, privacy notice, staff training poster.
