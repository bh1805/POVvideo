# AGENTS.md — Autonomous Dev Factory Engineering Rules

Repository: `bh1805/POVvideo`  
Supabase Project: `pov-robotics-mvp` (`pvfczbnkosujrbtixamv`)

Every human or AI engineer working in this repository MUST follow all six rules without exception:

1. **Always read `/supabase/migrations/` first.**  
   Inspect all SQL migrations in `supabase/migrations/` before editing database schemas, RLS policies, TypeScript types/queries, or Python worker code. Keep `web/src/lib/types.ts` and database migrations strictly in sync.

2. **Always branch and open a Pull Request.**  
   Work on a dedicated branch named `cook/<ticket-id>-<slug>` branched off `main` (for example, `cook/COOK-001-showcase`). Never push unverified feature code directly to `main`. Open a GitHub Pull Request summarizing changes, migrations, security advisor status, and verification results.

3. **Zero TODO stubs and zero fake hardcoded arrays.**  
   Do not leave `TODO` placeholders, mocked production handlers, or hardcoded arrays where live Supabase queries belong. Public pages that expose aggregate stats must query Postgres via narrow, RLS-safe views or `SECURITY DEFINER` RPCs—never bypass RLS with a service key in client code.

4. **Keep all video storage on Supabase Storage (`pov-clips`).**  
   - Private bucket ID: `pov-clips` (`public = false`).
   - Upload path prefix: `${user.id}/${protocol_id}/${uuid}.mp4` (`upsert: false`), matching `pov_clips_insert_own_prefix`.
   - Enforce the **50 MB** upload guard (`MAX_UPLOAD_BYTES`) client-side and server-side to match the Supabase Free plan global Storage cap.
   - Preserve existing `r2_raw_key` and `r2_proxy_key` column names in `public.clips` (storing Supabase Storage object paths).
   - **Never** reintroduce Cloudflare R2, `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `boto3`, or `R2_*` env vars.

5. **Mandatory verification gate before opening a PR.**  
   Both commands must exit `0` before pushing the final PR branch:
   ```bash
   cd web && npm install && npx tsc --noEmit && npm run build
   python worker/test_local_qa.py
   ```
   When applying schema changes via Supabase MCP, also re-run Supabase security advisors and resolve any new warnings or RLS gaps.

6. **Keep backlog and cook log current.**  
   Update the ticket status in `MEGA_COOK_BACKLOG.md` as work progresses (`[ ]` → `[~]` → `[x]`) and append a concise verification entry to `COOK_LOG.md` before opening the PR.
