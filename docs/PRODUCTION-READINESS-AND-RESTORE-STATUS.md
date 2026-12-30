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
