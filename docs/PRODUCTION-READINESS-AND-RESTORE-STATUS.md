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

## December 30 fresh backup validation (isolated Docker)

The December 30, 2026 production backup (`C:\InspectraBackups\2026-12-30`) was transferred to `/restore-2026-12-30` inside `inspectra-pg1712-backup-validation` (`supabase/postgres:17.12.0.013`) and tested against a separate database `inspectra_backup_validation_fresh_20261230` (leaving `/restore` and `inspectra_backup_validation_pg1712_20261230` untouched).

| Item | Result |
| --- | --- |
| Target database | `inspectra_backup_validation_fresh_20261230` (created from `template0`) |
| SHA-256 preflight | Passed (all 4 files matched recorded hashes) |
| Role preflight | All referenced roles (`supabase_realtime_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `postgres`, `supabase_admin`, etc.) present in `pg_roles` |
| Schema restore (`schema.sql`) | **FAILED** (`SCHEMA_EXIT=3`, rolled back cleanly via `--single-transaction`) |
| Data restore (`data.sql`) | **NOT RUN** (stopped per `ON_ERROR_STOP` and fail-fast rule; `0` of `451` rows restored) |

### Exact failure & root cause
- **Failing statement:** `/restore-2026-12-30/schema.sql:10030-10032`:
  ```sql
  CREATE EVENT TRIGGER ensure_rls ON ddl_command_end
           WHEN TAG IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
     EXECUTE FUNCTION public.rls_auto_enable();
  ```
- **Exact PostgreSQL error:**
  ```text
  psql:/restore-2026-12-30/schema.sql:10032: ERROR:  Superuser owned event trigger must execute a superuser owned function
  DETAIL:  The current user "supabase_admin" is a superuser and the function "public.rls_auto_enable" is owned by a non-superuser
  ```
- **Comparison against December 12 backup:**
  - The December 12 `schema.sql` was dumped without ownership statements (`Owner: -`), so `public.rls_auto_enable()` remained owned by `supabase_admin` (`rolsuper = true`) and `CREATE EVENT TRIGGER ensure_rls` succeeded.
  - The December 30 `schema.sql` was dumped **with** `OWNER TO` statements (`pg_dump --schema-only --no-publications --no-subscriptions`): line `1104` sets `ALTER FUNCTION public.rls_auto_enable() OWNER TO postgres;` (`rolsuper = false` in Supabase Postgres), and line `10030-10032` then executes `CREATE EVENT TRIGGER ensure_rls` as `supabase_admin` (`rolsuper = true`) *before* line `10035` (`ALTER EVENT TRIGGER ensure_rls OWNER TO postgres;`).
- **Production impact:** None (`inspectra_backup_validation_fresh_20261230` rolled back cleanly; `public_tables = 0`, `ensure_rls = 0 rows`; production and December 12 backup/database untouched).

### Successful isolated custom-archive restore (`inspectra_backup_validation_custom_20261230`)
To resolve the event-trigger ownership conflict without modifying cluster roles or the original backup files, `backup.dump` was inspected (`pg_restore -l`: `416; FUNCTION public rls_auto_enable() postgres`, `3701; EVENT TRIGGER - ensure_rls postgres`) and restored into a new database `inspectra_backup_validation_custom_20261230` (created from `template0`) using `--no-owner`:

| Step | Command / Flags | Result |
| --- | --- | --- |
| Schema restore | `pg_restore -U supabase_admin -d inspectra_backup_validation_custom_20261230 --schema-only --no-owner --single-transaction --exit-on-error /restore-2026-12-30/backup.dump` | **Successful** (`SCHEMA_RESTORE_EXIT=0`) |
| Data restore (without `--disable-triggers`) | `pg_restore ... --data-only --no-owner --single-transaction --exit-on-error` | **Failed** (`DATA_RESTORE_EXIT=1`: `audit_reports` precedes `audit_requests` alphabetically, triggering `audit_reports_audit_request_id_fkey`) |
| Data restore (with `--disable-triggers`) | `pg_restore -U supabase_admin -d inspectra_backup_validation_custom_20261230 --data-only --disable-triggers --no-owner --single-transaction --exit-on-error /restore-2026-12-30/backup.dump` | **Successful** (`DATA_RESTORE_EXIT=0`) |
| Relation & row reconciliation | All `57` `COPY` relations checked via `SELECT COUNT(*)` | **57/57 reconciled, `451/451` rows, `0` mismatches** |
| RLS verification | `pg_class.relrowsecurity` on `public` tables | `17/17` `public` tables have RLS enabled |

- **Ownership before vs. after `--no-owner` restore:**
  - **In archive (`backup.dump`):** `rls_auto_enable()` and `ensure_rls` are listed with owner `postgres`, and `public.*` tables are owned by `postgres`.
  - **After `--no-owner` restore as `supabase_admin`:** Both `public.rls_auto_enable()` (`prosecdef = t`) and `ensure_rls` (`evtenabled = O`) are owned by `supabase_admin` (`rolsuper = t`), avoiding the event-trigger superuser conflict.
  - **Important privilege limitation discovered:** Because `--no-owner` leaves `public.*` tables owned by `supabase_admin` and `20261204000001` revokes `PUBLIC`/`anon`/`authenticated` privileges, `postgres` (`rolsuper = f`) retains `SELECT` only (via `pg_read_all_data`) and has `INSERT = f, UPDATE = f, DELETE = f` on `public.audit_reports`. For Express (`postgres` role) to write to a `--no-owner`-restored database, post-restore privilege/ownership reconciliation is required.

### Ownership & minimum-privilege reconciliation validation (`inspectra_backup_validation_reconcile_20261230`)
Tested in a **new** isolated database `inspectra_backup_validation_reconcile_20261230` (leaving `inspectra_backup_validation_custom_20261230` untouched):
- **Ownership state in `--no-owner` restore:** All `17` `public` tables, all `8` `public` functions (including `rls_auto_enable()`), and all `7` event triggers (including `ensure_rls`) are owned by `supabase_admin` (`0` `public` sequences/views).
- **Minimum required runtime privileges for Express (`postgres` role, `rolsuper = f`, `rolbypassrls = t`):**
  ```sql
  GRANT USAGE ON SCHEMA public TO postgres;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO postgres;
  GRANT EXECUTE ON FUNCTION public.check_and_consume_audit_rate_limit(UUID, INTEGER, INTEGER, INTEGER) TO postgres;
  ```
- **Verification results:**
  - `role_table_grants` in `public`: `postgres = 68` (`SELECT, INSERT, UPDATE, DELETE` × `17` tables), `service_role = 55`, `supabase_admin = 119`; `PUBLIC`, `anon`, and `authenticated` remain at **`0`** table grants.
  - RLS remains enabled on **`17/17`** `public` tables; `postgres` remains `rolsuper = f`.
  - **Representative API operations as `postgres` (rolled-back `BEGIN ... ROLLBACK`):** `INSERT ... ON CONFLICT DO UPDATE ... RETURNING` on `audit_rate_limits`, `check_and_consume_audit_rate_limit(...)` RPC, and `INSERT`/`UPDATE`/`DELETE` on `settings` all succeeded.
  - **Event trigger check:** `CREATE TABLE public._tmp_rls_trigger_check` (rolled back) automatically triggered `ensure_rls` -> `public.rls_auto_enable()` and set `relrowsecurity = true`.
- **Security impact:** Zero superuser escalation, zero RLS weakening, and zero privileges granted to `PUBLIC`, `anon`, or `authenticated`.

### Express API validation against reconciled restore (`inspectra_backup_validation_api_20261230`)
Tested the Express API (`server/index.mjs`, running as `postgres` with `rolsuper = f`) inside an ephemeral Node `v26.13.1` container attached to `inspectra-pg1712-backup-validation-net` against a **new** isolated database `inspectra_backup_validation_api_20261230` (leaving `inspectra_backup_validation_custom_20261230` and `inspectra_backup_validation_reconcile_20261230` untouched) with only the 3 minimum `GRANT` statements applied:
1. **Before applying the 4 pending migrations (exact Dec 30 production schema):**
   - `initDb()` and `bootstrapAdmin()` succeeded as `postgres`.
   - Server startup failed at `recoverStaleAuditRequests()` (`server/routes/customer.mjs:275`) with PostgreSQL `42703`: `error: column "execution_claim_id" does not exist` — confirming `feature/report-approval-workflow` cannot boot against the current unmigrated production schema.
2. **After applying the 4 pending migrations (`20261208000001`–`20261209000003`) inside `inspectra_backup_validation_api_20261230` only (`6/6` passed, `0` failed):**
   - `GET /api/health` (`200`, `ok: true`, `db: 'postgres'`)
   - `POST /api/auth/register` (`201`, immediate activation, `email_verified: false`)
   - `POST /api/auth/login` + `GET /api/auth/me` + `GET /api/dashboard` (`200`)
   - `POST`/`PATCH`/`DELETE /api/websites` + `pending_admin_approval` `audit_requests` insert with `execution_claim_id` + `idx_audit_requests_one_active_per_website` enforcement + `GET /api/audits` (`200`)
   - `POST /api/auth/admin/login` + `GET /api/admin/overview` + `GET /api/admin/reports` + `GET /api/admin/reports/:id/pdf` (`%PDF-`) + customer RBAC (`403` on `/api/admin/overview`, `404` on other customer's report)
   - `public.check_and_consume_audit_rate_limit(...)` RPC as `postgres`
   - `17/17` `public` tables retained `relrowsecurity = true`, and `ensure_rls` event trigger fired (`relrowsecurity = t`).
   - *Not tested in isolated Docker:* Live Google PageSpeed Insights / Resend outbound calls (blocked by `internal=true` isolated network, as intended).

## Production database verification (read-only)

Read-only inspection was executed inside `BEGIN READ ONLY` ... `ROLLBACK` against the configured Supabase Transaction Pooler (`aws-1-ap-northeast-2.pooler.supabase.com:6543/postgres`) on PostgreSQL `17.12`.

### Database role & permissions
- **Configured pooler role (local `.env`):** `postgres.<project-ref>` (`aws-1-ap-northeast-2.pooler.supabase.com:6543`), which resolved on PostgreSQL `17.12` to `current_user = postgres`, `session_user = postgres` (`rolsuper=false`, `rolbypassrls=true`, `rolcreaterole=true`, `rolcreatedb=true`, `rolcanlogin=true`).
- **Grants verified for `postgres` (read-only production inspection):** `SELECT, INSERT, UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE` on `public.users`, `public.websites`, `public.audit_requests`, `public.audit_reports`, and `public.audit_rate_limits`; `EXECUTE` on `public.check_and_consume_audit_rate_limit`.
- **Render live runtime identity & evidence:**
  - `GET https://inspectra-technologies.onrender.com/api/health` returned `200 OK` (`{"ok":true,"service":"inspectra-api","version":"2.0.0","db_driver":"postgres","db":"postgres","sandbox_email":true,"time":"2026-12-30T16:20:21.536Z"}`), confirming Render's live API connects to PostgreSQL.
  - **Configured Render `DATABASE_URL` (confirmed via Render Dashboard → Environment):** username `postgres.vlexscigakmhdgnlznzt`, project ref `vlexscigakmhdgnlznzt`, pooler `aws-1-ap-northeast-2.pooler.supabase.com:6543` — matching the exact pooler host, port, project ref, and username tested in local read-only verification.
  - **Important distinction:** A matching `DATABASE_URL` username in Render Dashboard does **not** by itself prove Render's live `current_user`, `session_user`, or effective privileges through Supavisor without executing a query from the Render process (e.g. via Render Shell). However, local read-only queries over the identical pooler endpoint (`aws-1-ap-northeast-2.pooler.supabase.com:6543`) and user (`postgres.vlexscigakmhdgnlznzt`) safely established `postgres`'s effective privileges (`rolbypassrls=true` + full DML + RPC `EXECUTE`) without modifying data or schema.
  - **Render-originated SQL identity (`current_user`, `session_user`, `current_database()`, `server_version`):** `UNKNOWN` directly from Render (`/api/health` does not expose SQL fields and Render Shell has not been run).
  - **Exact read-only check for Render Shell (run in Render Dashboard → Service → Shell without printing `DATABASE_URL`):**
    ```bash
    node -e "import('pg').then(async ({default:pg})=>{const p=new pg.Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});const r=await p.query(\"SELECT current_user, session_user, current_database(), current_setting('server_version') AS server_version\");console.log(r.rows[0]);await p.end();})"
    ```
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
1. **Render runtime-role verification procedure (no code changes or secret exposure):**
   - **Limitation of `pg_stat_activity`:** `server/db.mjs` creates `pg.Pool` without a custom `application_name`, and Supabase's Supavisor pooler multiplexes client sessions (`application_name = 'Supavisor'`, `usename = 'postgres'`). Therefore, `pg_stat_activity` alone cannot isolate which specific `Supavisor` backend slot belongs to Render vs. another pooler client.
   - **Safest verification steps:**
     1. In **Render Dashboard → Service → Environment**, inspect `DATABASE_URL` (masked) and verify the username prefix is `postgres.<project-ref>` and the host is the Supabase Pooler (`*.pooler.supabase.com:6543` or `:5432`).
     2. Wake Render (`GET https://inspectra-technologies.onrender.com/api/health`) and run a read-only check in Supabase SQL Editor:
        ```sql
        SELECT usename, application_name, state, COUNT(*) AS connections
        FROM pg_stat_activity
        WHERE datname = current_database()
        GROUP BY usename, application_name, state
        ORDER BY connections DESC;
        ```
     3. Confirm no unexpected application role (other than `postgres`, `authenticator`, `pgbouncer`, `supabase_admin`) is active, and verify `postgres` attributes (`rolbypassrls = true`):
        ```sql
        SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin
        FROM pg_roles
        WHERE rolname = 'postgres';
        ```
   - **Current status:** `UNKNOWN` directly from Render (`/api/health` timed out at 10s on cold start and does not expose `current_user`).

2. **Fresh production backup procedure (never overwrite `C:\InspectraBackups\2026-12-12`):**
   - **Supabase native backups / PITR:** Check **Supabase Dashboard → Database → Backups** (and **Point in Time Recovery** if enabled on the plan) to confirm a recent snapshot/PITR window exists before any DDL.
   - **Tooling note:** Host `PATH` does not have `pg_dump`, `psql`, or `supabase` CLI installed; the existing validation container (`inspectra-pg1712-backup-validation`) has `pg_dump (PostgreSQL) 17.12` but is on an internal-only Docker network (`inspectra-pg1712-backup-validation-net`) with no external network access.
   - **Logical backup steps (into a new dated directory `C:\InspectraBackups\2026-12-30`):**
     1. Create `C:\InspectraBackups\2026-12-30` (never write to `C:\InspectraBackups\2026-12-12`).
     2. Run an ephemeral `supabase/postgres:17.12.0.013` container with external network access (without modifying `inspectra-pg1712-backup-validation`) mounting `C:\InspectraBackups\2026-12-30:/backup` and passing `DATABASE_URL` (Session Pooler port `5432` recommended for `pg_dump` consistency):
        - Schema dump: `pg_dump "$DATABASE_URL" --schema-only --no-publications --no-subscriptions -f /backup/schema.sql`
        - Data dump: `pg_dump "$DATABASE_URL" --data-only --column-inserts=false -f /backup/data.sql` (or default `COPY` format matching `2026-12-12`).
     3. **Roles & ownership considerations:** `pg_dump` does not include cluster-wide roles (`CREATE ROLE`). As verified in the `2026-12-12` restore, `schema.sql` references `supabase_realtime_admin` (`GRANT ALL ON SCHEMA realtime TO supabase_realtime_admin;`), which is absent by default in `supabase/postgres:17.12.0.013`. Keep role preflight (`CREATE ROLE supabase_realtime_admin NOINHERIT NOLOGIN;` as `supabase_admin`) in the isolated restore procedure.
     4. **Backup integrity checks:** Verify non-zero file sizes, `grep -c '^COPY ' data.sql`, record SHA-256 checksums, and mark `C:\InspectraBackups\2026-12-30` read-only.

3. **Recovery and restore-validation checklist (using `inspectra-pg1712-backup-validation`):**
   - [ ] Mount `C:\InspectraBackups\2026-12-30` read-only (or copy into a new read-only mount) without modifying `C:\InspectraBackups\2026-12-12` or existing databases.
   - [ ] Confirm `supabase_realtime_admin` exists (`NOINHERIT NOLOGIN`).
   - [ ] Create a new dated validation database from `template0` (`ENCODING 'UTF8'`).
   - [ ] Restore `schema.sql` with `-U supabase_admin -v ON_ERROR_STOP=1 --single-transaction`.
   - [ ] Restore `data.sql` with `-U supabase_admin -v ON_ERROR_STOP=1 --single-transaction`.
   - [ ] Reconcile every `COPY` relation count against `SELECT COUNT(*)` (`mismatches = 0`).

4. **Remaining blockers before production migration:**
   - Render's configured `DATABASE_URL` username (`postgres.vlexscigakmhdgnlznzt`) and pooler (`aws-1-ap-northeast-2.pooler.supabase.com:6543`) are now confirmed, though Render-originated `current_user`/`session_user` remains unexecuted in Render Shell.
   - Fresh pre-migration production backup (`2026-12-30`) has been captured, and custom-archive restore + minimum-privilege reconciliation + isolated Express API verification passed after applying the 4 pending migrations in the isolated DB.
   - Four pending migrations (`20261208000001` through `20261209000003`) are not yet applied to production (hard **NO-GO** blocker).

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

