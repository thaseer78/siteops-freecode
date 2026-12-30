# Production Migration Execution Package

**Scope:** Four pending migrations on `feature/report-approval-workflow` (baseline commit `1f5b97c`) for production Supabase PostgreSQL `17.12`.  
**Execution status:** **NOT EXECUTED** (package prepared for controlled maintenance execution).

---

## 1. Execution Order & Dependencies

Apply the four migrations in exact filename order:

1. `supabase/migrations/20261208000001_audit_request_approval_workflow.sql`
   - Expands `audit_requests_status_check` and creates `idx_audit_requests_pending_admin_approval`.
2. `supabase/migrations/20261209000001_audit_requests_update_admin_only.sql`
   - Tightens `audit_requests_update` RLS policy to `public.is_admin()` only.
3. `supabase/migrations/20261209000002_unique_active_audit_request_per_website.sql`
   - **Depends on Step 1** (references `'pending_admin_approval'` and `'audit_in_progress'` in its partial unique index predicate) and requires zero duplicate active requests per `website_id`.
4. `supabase/migrations/20261209000003_audit_request_execution_claim.sql`
   - Adds `execution_claim_id UUID` to `public.audit_requests` (required at startup by `recoverStaleAuditRequests()` on `feature/report-approval-workflow`).

### Executing Role & Verified Permissions
- Read-only production inspection confirmed `current_user = 'postgres'` and `tableowner = 'postgres'` on `public.audit_requests`.
- Because `postgres` is the table owner, `postgres` can execute `ALTER TABLE`, `DROP POLICY` / `CREATE POLICY`, and `CREATE INDEX` on `public.audit_requests` without superuser privileges (`rolsuper = false`).
- `20261209000001` references `public.is_admin()` (verified present in production).

---

## 2. Pre-Migration Backup Verification & Recovery

1. **Verify Supabase Dashboard backups / PITR:** Confirm a recent Supabase snapshot or PITR recovery point is active in **Supabase Dashboard → Database → Backups**.
2. **Verify local December 30 backup (`C:\InspectraBackups\2026-12-30`):**
   - `backup.dump` (`488,495` bytes): SHA-256 `31F370CD52BF326BFDF3ABCE30507745FF2DA5703E23051406D4A862252ED917`
   - `schema.sql` (`375,404` bytes): SHA-256 `DC66192A70CA41E04C5F5C52FD57658AD0D6510D8DE4D43E58A989B341EC470F`
   - `data.sql` (`148,594` bytes): SHA-256 `60F530A356EAA551C32714F7D4809DC9E59673309FBFAD9F932039B30878C7D2`
   - `roles-metadata.txt` (`6,554` bytes): SHA-256 `4197F1D9231CAD3DA3DDEB635EB41DF99C00FD580CD3880968E9C6E87E28DA15`
   - **STOP** if any hash mismatches or if `C:\InspectraBackups\2026-12-30` is unreadable; capture a fresh `pg_dump` into a new dated directory before proceeding if production data changed since `2026-12-30`.
3. **Recovery procedure (if full database restore is required):**
   - Prefer Supabase Dashboard PITR/snapshot restore first.
   - If restoring from `backup.dump` via `pg_restore`, restore schema with `--schema-only --no-owner --single-transaction --exit-on-error`, restore data with `--data-only --disable-triggers --no-owner --single-transaction --exit-on-error`, and re-apply the three minimum `postgres` grants (`USAGE ON SCHEMA public`, `SELECT/INSERT/UPDATE/DELETE ON ALL TABLES IN SCHEMA public`, `EXECUTE ON public.check_and_consume_audit_rate_limit`).

---

## 3. Read-Only Preflight SQL (Run Before Any DDL)

Run inside `BEGIN READ ONLY; ... ROLLBACK;`:

```sql
BEGIN READ ONLY;

-- 1. Confirm executing role and table ownership
SELECT current_user, session_user,
       (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'audit_requests') AS audit_requests_owner;

-- 2. Confirm public.is_admin() exists
SELECT proname, prosecdef FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'is_admin';

-- 3. Inspect all current audit_requests.status values (must be valid under new CHECK constraint)
SELECT status, COUNT(*) AS row_count
FROM public.audit_requests
GROUP BY status
ORDER BY status;

-- 4. Detect duplicate active audit requests per website (must return 0 rows)
SELECT website_id, COUNT(*) AS active_count, array_agg(id ORDER BY requested_at) AS request_ids
FROM public.audit_requests
WHERE status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running')
GROUP BY website_id
HAVING COUNT(*) > 1;

-- 5. Confirm current baseline before migrations
SELECT column_name FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'audit_requests' AND column_name = 'execution_claim_id';

ROLLBACK;
```

### Preflight STOP Conditions
- **STOP** if `current_user <> 'postgres'` or `audit_requests_owner <> 'postgres'`.
- **STOP** if `public.is_admin()` is missing.
- **STOP** if Query 3 returns any `status` outside `('pending','pending_admin_approval','in_progress','audit_in_progress','running','completed','failed','audit_failed','rejected','cancelled')`.
- **STOP** if Query 4 returns **any row** (`active_count > 1`); resolve duplicate active requests manually before running `20261209000002`.

---

## 4. Exact Migration Changes

| Order | Migration | Expected Schema / RLS Changes |
| ---: | --- | --- |
| 1 | `20261208000001_audit_request_approval_workflow.sql` | Replaces `audit_requests_status_check` to allow `pending`, `pending_admin_approval`, `in_progress`, `audit_in_progress`, `running`, `completed`, `failed`, `audit_failed`, `rejected`, `cancelled`; creates partial index `idx_audit_requests_pending_admin_approval (requested_at) WHERE status = 'pending_admin_approval'`. |
| 2 | `20261209000001_audit_requests_update_admin_only.sql` | Drops `audit_requests_update` policy and recreates it `FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin())`. |
| 3 | `20261209000002_unique_active_audit_request_per_website.sql` | Re-validates zero duplicate active rows per `website_id`; creates unique partial index `idx_audit_requests_one_active_per_website ON public.audit_requests (website_id) WHERE status IN ('pending','pending_admin_approval','in_progress','audit_in_progress','running')`. |
| 4 | `20261209000003_audit_request_execution_claim.sql` | Adds nullable `execution_claim_id UUID` column to `public.audit_requests`. |

---

## 5. Post-Migration Verification SQL

Run inside `BEGIN READ ONLY; ... ROLLBACK;` immediately after executing all four migrations:

```sql
BEGIN READ ONLY;

-- 1. Verify expanded status CHECK constraint
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.audit_requests'::regclass
  AND conname = 'audit_requests_status_check';

-- 2. Verify both new indexes exist and are valid
SELECT i.relname AS index_name, ix.indisunique, ix.indisvalid, pg_get_indexdef(i.oid) AS index_def
FROM pg_index ix
JOIN pg_class i ON i.oid = ix.indexrelid
WHERE ix.indrelid = 'public.audit_requests'::regclass
  AND i.relname IN ('idx_audit_requests_pending_admin_approval', 'idx_audit_requests_one_active_per_website')
ORDER BY i.relname;

-- 3. Verify admin-only UPDATE RLS policy
SELECT policyname, cmd, roles, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'audit_requests' AND policyname = 'audit_requests_update';

-- 4. Verify execution_claim_id column
SELECT column_name, data_type, is_nullable
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'audit_requests' AND column_name = 'execution_claim_id';

-- 5. Confirm existing row counts unchanged
SELECT COUNT(*) AS audit_requests_count FROM public.audit_requests;

ROLLBACK;
```

### Post-Migration STOP Conditions (Do Not Deploy Application If Any Fail)
- **STOP** if `audit_requests_status_check` does not include `pending_admin_approval`, `audit_in_progress`, `audit_failed`, `rejected`, and `running`.
- **STOP** if either index is missing or `indisvalid = false`.
- **STOP** if `audit_requests_update` still contains `is_staff()`.
- **STOP** if `execution_claim_id` is missing or not `uuid`.

---

## 6. Rollback & Non-Reversible Operations

- **Before deploying `feature/report-approval-workflow` (while `origin/main` is still running):**
  - `20261209000003`: `ALTER TABLE public.audit_requests DROP COLUMN IF EXISTS execution_claim_id;` (safe only while `feature/report-approval-workflow` is not deployed).
  - `20261209000002`: `DROP INDEX IF EXISTS public.idx_audit_requests_one_active_per_website;` (removes DB-level concurrency protection; re-creation fails if concurrent duplicates occur afterward).
  - `20261209000001`: Recreate `audit_requests_update` with `is_admin() OR is_staff()`.
  - `20261208000001`: `DROP INDEX IF EXISTS public.idx_audit_requests_pending_admin_approval;` and restore original 5-status `CHECK` constraint **only if zero rows** hold any new status.
- **After `feature/report-approval-workflow` has written rows:**
  - Narrowing `audit_requests_status_check` or dropping `execution_claim_id` **cannot be safely rolled back** without data loss/rewrites once rows use `pending_admin_approval`, `audit_in_progress`, `audit_failed`, or `rejected`. Use Supabase PITR / pre-migration backup recovery if a full rollback is required after deployment.

---

## 7. Unresolved Risks
1. **Live Render Shell SQL proof:** Configured Render `DATABASE_URL` username (`postgres.vlexscigakmhdgnlznzt`) and pooler (`aws-1-ap-northeast-2.pooler.supabase.com:6543`) match local read-only verification, but Render-originated `current_user`/`session_user` has not yet been executed directly from Render Shell.
2. **Data drift between Dec 30 backup and migration window:** Verify whether any new production rows were written after `2026-12-30 21:31` before executing DDL; take a fresh snapshot if needed.
3. **Migration tracking table absent:** `supabase_migrations.schema_migrations` does not exist in production, so manual SQL Editor execution must be tracked carefully against this package.
