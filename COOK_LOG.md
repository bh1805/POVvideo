# COOK_LOG

Chronological ledger of verified baselines and shipped autonomous dev factory tickets for `bh1805/POVvideo` (Supabase project `pov-robotics-mvp` / `pvfczbnkosujrbtixamv`).

## Baseline

### `f1e85bf` — Verified Supabase Storage Baseline (2026-12-28)
- **Migrations applied:** `001_init.sql`, `002_qa_send_back.sql`, `003_profile_trigger.sql`, `004_supabase_storage.sql`, `005_security_rls_fixes.sql`.
- **Seed & auth:** Active `"T-Shirt Folding POV"` protocol seeded; 4 auto-confirmed test users (`admin@pov.dev`, `collector@pov.dev`, `annotator@pov.dev`, `qa@pov.dev`) verified via live Auth login.
- **Storage cutover:** Removed Cloudflare R2, `@aws-sdk/*`, `boto3`, and `R2_*` env vars. Rewired `/api/uploads/presign`, `/api/media/sign`, `collector-portal.tsx`, `worker/qa_worker.py`, and `worker/export_dataset.py` to private Supabase Storage bucket `pov-clips` (`${user.id}/${protocol_id}/${uuid}.mp4`, `upsert: false`, 50 MB Free-plan upload guard).
- **Security audit:** Fixed mutable `search_path`, moved `current_user_role()` to `private` schema, explicitly revoked `EXECUTE` from `anon`/`authenticated` on trigger functions and `anon` on `claim_next_clip`, wrapped `auth.uid()` in `(select auth.uid())`, and indexed `clips.reviewed_by_id`. Only expected `claim_next_clip` (`authenticated`) and Dashboard `auth_leaked_password_protection` notices remain.
- **Verification:** `web` `npm install && npx tsc --noEmit && npm run build` (exit 0), `python worker/test_local_qa.py` (exit 0, 9 tests, 2 optional skips), live E2E Auth/RLS/RPC/Storage smoke test passed.

## Ticket Entries

### `COOK-001` — Public Robotics Lab Showcase (`/showcase`) (2026-12-28)
- **Branch:** `cook/COOK-001-showcase`
- **Migration applied:** `006_pilot_leads.sql` — added `public.pilot_leads` (insert-only RLS for `anon`/`authenticated` enforcing `status = 'new'` and validated fields; `admin`-only `SELECT`/`UPDATE`/`DELETE`; no overlapping permissive policies) and read-only `public.get_public_showcase_snapshot()` RPC returning non-PII live aggregate counts, QA averages, and active protocols.
- **Web changes:** Added `web/src/app/showcase/page.tsx`, `web/src/components/showcase/pilot-intake-form.tsx`, `web/src/lib/showcase.ts`, `GET /api/showcase/spec?format=json|md`, `POST /api/pilot-leads`, updated `web/src/lib/types.ts`, and linked `/showcase` from `/login`. Zero TODOs, zero hardcoded protocol/metric arrays, exact `worker/export_dataset.py` Parquet schema preview.
- **Security advisor:** Zero RLS gaps or new `multiple_permissive_policies` warnings. Only expected `0028`/`0029` notices on intentional public read-only `get_public_showcase_snapshot()` (plus pre-existing `claim_next_clip` and Dashboard `auth_leaked_password_protection`).
- **Verification:** Live PostgREST RLS smoke tests passed (`anon` RPC `200`, valid insert `201`, tampered `status='accepted'` insert `401`, `anon` select `401`, `collector` select `[]`, `admin` select+delete cleanup `200`/`204`), `python worker/test_local_qa.py` (exit `0`, 9 tests, 2 optional skips), and `cd web && npm install && npx tsc --noEmit && npm run build` (exit `0`, zero warnings).

