# Production Readiness and Restore Status

## Isolated local backup validation

The December 12, 2026 Supabase backup was restored and validated in a separate local Docker environment:

| Item | Result |
| --- | --- |
| PostgreSQL image | `supabase/postgres:17.12.0.013` |
| Container | `inspectra-pg1712-backup-validation` |
| Target database | `inspectra_backup_validation_pg1712_20261230` |
| Schema restore | Successful (exit code 0) |
| Data restore | Successful (exit code 0) |
| COPY relations reconciled | 55/55 |
| Expected rows | 446 |
| Actual rows | 446 |
| Mismatches | 0 |
| Restore errors | 0 |
| Original backups | Unchanged and mounted read-only |

**Result: PASS for isolated backup restoration and data-count reconciliation.**

## Production database verification (read-only)

Read-only inspection was executed inside `BEGIN READ ONLY` ... `ROLLBACK` against the configured Supabase Transaction Pooler (`aws-1-ap-northeast-2.pooler.supabase.com:6543/postgres`) on PostgreSQL `17.12`.

### Database role & permissions
- **Configured pooler role (`.env`):** `postgres` (`rolsuper=false`, `rolbypassrls=true`, `rolcreaterole=true`, `rolcreatedb=true`, `rolcanlogin=true`).
- **Grants verified for `postgres`:** `SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE` on `public.users`, `public.websites`, `public.audit_requests`, `public.audit_reports`, and `public.audit_rate_limits`; `EXECUTE` on `public.check_and_consume_audit_rate_limit`.
- **Render live runtime role:** `UNKNOWN` directly from Render (`/api/health` timed out at 10s during cold start and does not expose `current_user`; if Render uses the same Supabase pooler `DATABASE_URL`, it runs as `postgres` with `BYPASSRLS`).
- **Migration tracking table:** `supabase_migrations.schema_migrations` does not exist in production (`relation "supabase_migrations.schema_migrations" does not exist`), indicating migrations were applied via SQL Editor rather than Supabase CLI.

### Evidence-based migration reconciliation (all 10 migrations)

| Migration | Status in Production | Evidence |
| --- | --- | --- |
| `20261122000001_initial_schema.sql` | **APPLIED** | Core tables (`users`, `websites`, `audit_requests`, `audit_reports`, etc.), FKs, and base indexes present |
| `20261122000002_roles_and_auth_triggers.sql` | **APPLIED** | `current_user_role`, `is_staff`, `is_admin`, `is_super_admin`, `handle_new_user`, `handle_user_email_update`, and `auth.users` triggers present |
| `20261122000003_row_level_security.sql` | **APPLIED** | RLS enabled (`relrowsecurity = true`) on all 17 `public` tables |
| `20261122000004_rate_limiting.sql` | **APPLIED** | `public.audit_rate_limits` and `public.check_and_consume_audit_rate_limit` present |
| `20261204000001_rls_security_and_indexes.sql` | **APPLIED** | `audit_requests_insert` website-ownership check, `activity_logs_insert` actor check, `settings` admin policies, `idx_audit_requests_enquiry_status`, `PUBLIC`/`anon`/`authenticated` table revokes, and `EXECUTE` restriction on `check_and_consume_audit_rate_limit` all verified |
| `20261206000001_report_approval_workflow.sql` | **APPLIED** | `approval_status`, `approved_at`, `rejected_at`, `reviewed_by`, `rejection_reason`, `approval_notified_at`, `idx_audit_reports_approval_status`, and `audit_reports_select` (`approval_status = 'approved'`) all verified |
| `20261208000001_audit_request_approval_workflow.sql` | **NOT APPLIED** | `audit_requests_status_check` only allows `pending`, `in_progress`, `completed`, `failed`, `cancelled`; `idx_audit_requests_pending_admin_approval` is missing |
| `20261209000001_audit_requests_update_admin_only.sql` | **NOT APPLIED** | `audit_requests_update` policy still allows `(is_admin() OR is_staff())` instead of `is_admin()` only |
| `20261209000002_unique_active_audit_request_per_website.sql` | **NOT APPLIED** | `idx_audit_requests_one_active_per_website` unique partial index is missing (`0` duplicate active requests currently exist) |
| `20261209000003_audit_request_execution_claim.sql` | **NOT APPLIED** | `public.audit_requests.execution_claim_id` column is missing |

### Comparison: production vs. repository migrations vs. validated backup
- **Row counts match backup:** Production currently holds `6` `users`, `4` `websites`, `4` `audit_requests` (`3` `completed`, `1` `failed`), and `4` `audit_reports` — matching the validated December 12 backup counts.
- **Report approval state:** All `4` existing production `audit_reports` rows have `approval_status = 'approved'`.
- **Missing / mismatched objects in production:**
  1. `audit_requests_status_check` constraint lacks `pending_admin_approval`, `audit_in_progress`, `running`, `audit_failed`, and `rejected`.
  2. `idx_audit_requests_pending_admin_approval` partial index is missing.
  3. `audit_requests_update` RLS policy still permits `is_staff()` (`support`).
  4. `idx_audit_requests_one_active_per_website` unique partial index is missing.
  5. `audit_requests.execution_claim_id` (`UUID`) column is missing.

### Security findings & remaining blockers
- **Runtime schema mismatch (Blocker):** Deploying code that writes `status = 'pending_admin_approval'` or references `execution_claim_id` against current production will fail with PostgreSQL constraint/column errors.
- **RLS policy drift:** `audit_requests_update` allows `is_staff()` in production instead of `is_admin()` only (partially mitigated because `authenticated` table privileges are revoked, but must be aligned).
- **Concurrency protection gap:** Without `idx_audit_requests_one_active_per_website`, concurrent active audit requests per website are not enforced at the database level (pre-check confirmed `0` existing duplicates, so the index can be added safely).

### Recommended migration order (not executed)
Apply the four missing migrations in filename order against production Supabase before deploying the updated backend:
1. `supabase/migrations/20261208000001_audit_request_approval_workflow.sql`
2. `supabase/migrations/20261209000001_audit_requests_update_admin_only.sql`
3. `supabase/migrations/20261209000002_unique_active_audit_request_per_website.sql`
4. `supabase/migrations/20261209000003_audit_request_execution_claim.sql`

### Final recommendation
**NO-GO** — Do not deploy `feature/report-approval-workflow` to production until migrations `20261208000001` through `20261209000003` are applied and verified in production Supabase.

---

## Production Migration Execution & Compatibility Plan (Not Executed)

### 1. Pre-migration checks: Render role & fresh backup
1. **Verify Render's actual PostgreSQL runtime role safely (without exposing secrets):**
   - In Render Dashboard → Service → **Environment**, confirm `DATABASE_URL` uses the Supabase Transaction/Session Pooler (`postgres.<project-ref>`), matching `postgres` (`rolbypassrls = true`).
   - Optionally inspect `pg_stat_activity` in Supabase SQL Editor (`SELECT usename, application_name, state FROM pg_stat_activity WHERE datname = current_database();`) while Render is warm (`GET /api/health`) to confirm the live Render pooler connection uses `usename = 'postgres'`.
   - Note: `https://inspectra-technologies.onrender.com/api/health` does not expose `current_user` (and timed out at 10s on cold start), so Render's live runtime role remains **UNKNOWN** until confirmed via Render env vars or warm `pg_stat_activity`.
2. **Obtain a fresh production backup & validate rollback/recovery before any DDL:**
   - Capture a fresh logical backup (`pg_dump` schema + data) or Supabase Dashboard PITR/snapshot **immediately prior** to applying migrations, storing the dump outside the repository in a read-only backup folder.
   - Verify the existing `inspectra-pg1712-backup-validation` Docker container can restore the fresh dump cleanly if needed, or prepare targeted reverse-DDL rollback statements (see each migration below).

### 2. Application compatibility summary
- **Currently deployed Render version (`origin/main` at `4bae6bc`):** **Compatible** with all four migrations. `origin/main` does not reference `pending_admin_approval` or `execution_claim_id`, writes only `pending`/`in_progress`/`completed`/`failed`/`cancelled`, and uses explicit column lists on `INSERT`.
- **Target branch (`feature/report-approval-workflow`):** **Incompatible** with current production until all four migrations are applied. `server/audit.mjs`, `server/routes/admin.mjs`, and `server/routes/customer.mjs` require `pending_admin_approval`, `audit_in_progress`, `audit_failed`, `rejected`, and `execution_claim_id`.
- **Deployment sequence:** Take fresh backup → Apply migrations 1–4 in order → Run verification queries → Deploy `feature/report-approval-workflow`.

### 3. Detailed per-migration plan (strict execution order)

#### Step 1: `20261208000001_audit_request_approval_workflow.sql`
- **Exact SQL changes:**
  - `ALTER TABLE public.audit_requests DROP CONSTRAINT IF EXISTS audit_requests_status_check;`
  - `ALTER TABLE public.audit_requests ADD CONSTRAINT audit_requests_status_check CHECK (status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running', 'completed', 'failed', 'audit_failed', 'rejected', 'cancelled'));`
  - `CREATE INDEX IF NOT EXISTS idx_audit_requests_pending_admin_approval ON public.audit_requests (requested_at) WHERE status = 'pending_admin_approval';`
- **Preconditions:** Existing `audit_requests.status` values must be a subset of the new list (verified in production: `3 completed`, `1 failed`).
- **Potential failure scenarios:** Lock timeout if long-running queries hold `ACCESS SHARE` on `audit_requests` during `ALTER TABLE`.
- **Data impact:** Zero row modifications; existing rows keep their current statuses.
- **Application compatibility:** Backward-compatible with `origin/main` and required by `feature/report-approval-workflow`.
- **Verification query:**
  ```sql
  SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.audit_requests'::regclass AND conname = 'audit_requests_status_check';
  SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'audit_requests' AND indexname = 'idx_audit_requests_pending_admin_approval';
  ```
- **Rollback / recovery:** `DROP INDEX IF EXISTS public.idx_audit_requests_pending_admin_approval;` and restore original `CHECK (status IN ('pending','in_progress','completed','failed','cancelled'))` (only if no rows use the new statuses).

#### Step 2: `20261209000001_audit_requests_update_admin_only.sql`
- **Exact SQL changes:**
  - `DROP POLICY IF EXISTS "audit_requests_update" ON public.audit_requests;`
  - `CREATE POLICY "audit_requests_update" ON public.audit_requests FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());`
- **Preconditions:** `public.is_admin()` exists (verified `true`).
- **Potential failure scenarios:** None expected; brief metadata lock on `audit_requests`.
- **Data impact:** None (RLS policy change only).
- **Application compatibility:** Compatible with `origin/main` and `feature/report-approval-workflow`; Express connects as `postgres` (`BYPASSRLS`), and `authenticated` table privileges remain revoked.
- **Verification query:**
  ```sql
  SELECT policyname, cmd, roles, qual, with_check FROM pg_policies WHERE tablename = 'audit_requests' AND policyname = 'audit_requests_update';
  ```
- **Rollback / recovery:** Recreate `audit_requests_update` with `USING (public.is_admin() OR public.is_staff()) WITH CHECK (public.is_admin() OR public.is_staff())`.

#### Step 3: `20261209000002_unique_active_audit_request_per_website.sql`
- **Exact SQL changes:**
  - Pre-check `DO $$ ... RAISE EXCEPTION` if any `website_id` has `COUNT(*) > 1` for `status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running')`.
  - `CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_requests_one_active_per_website ON public.audit_requests (website_id) WHERE status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running');`
- **Preconditions:** `0` duplicate active requests per website (verified in production: `dup_sites = 0`). Must run **after** `20261208000001` (or with valid statuses).
- **Potential failure scenarios:** Fails cleanly with an explicit exception if a new duplicate active request is inserted between preflight and execution.
- **Data impact:** None; enforces uniqueness at the index level.
- **Application compatibility:** Compatible with `origin/main` and required by `feature/report-approval-workflow`.
- **Verification query:**
  ```sql
  SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'audit_requests' AND indexname = 'idx_audit_requests_one_active_per_website';
  ```
- **Rollback / recovery:** `DROP INDEX IF EXISTS public.idx_audit_requests_one_active_per_website;`.

#### Step 4: `20261209000003_audit_request_execution_claim.sql`
- **Exact SQL changes:**
  - `ALTER TABLE public.audit_requests ADD COLUMN IF NOT EXISTS execution_claim_id UUID;`
- **Preconditions:** `public.audit_requests` exists.
- **Potential failure scenarios:** Brief `ACCESS EXCLUSIVE` lock during `ALTER TABLE`.
- **Data impact:** Adds nullable `UUID` column (`NULL` for all 4 existing rows; instant metadata-only operation in PostgreSQL 17).
- **Application compatibility:** Backward-compatible with `origin/main` (ignored by existing queries) and required by `feature/report-approval-workflow` worker claim/recovery logic.
- **Verification query:**
  ```sql
  SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_requests' AND column_name = 'execution_claim_id';
  ```
- **Rollback / recovery:** `ALTER TABLE public.audit_requests DROP COLUMN IF EXISTS execution_claim_id;` (only if `feature/report-approval-workflow` is not active).

