-- ============================================================================
-- Migration: 20261204000001_rls_security_and_indexes.sql
-- Description: Harden RLS policies (audit_requests ownership, activity_logs,
--              settings consistency) and add missing enquiry_status index.
-- ============================================================================

-- 1. Enforce website ownership on customer audit_requests INSERT
DROP POLICY IF EXISTS "audit_requests_insert" ON public.audit_requests;
CREATE POLICY "audit_requests_insert" ON public.audit_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_staff()
    OR (
      (auth.uid() = user_id OR auth.uid() = customer_id)
      AND EXISTS (
        SELECT 1 FROM public.websites w
        WHERE w.id = website_id
          AND (w.user_id = auth.uid() OR w.customer_id = auth.uid())
      )
    )
  );

-- 2. Restrict direct PostgREST activity_logs INSERTs to staff acting as themselves
--    (Backend service_role / direct PostgreSQL connections bypass RLS as expected.)
DROP POLICY IF EXISTS "activity_logs_insert" ON public.activity_logs;
CREATE POLICY "activity_logs_insert" ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_staff()
    AND (actor_id IS NULL OR actor_id = auth.uid()::text)
    AND (actor_user_id IS NULL OR actor_user_id = auth.uid()::text)
  );

-- 3. Resolve settings RLS inconsistency (keep settings restricted to admins)
DROP POLICY IF EXISTS "settings_select" ON public.settings;
CREATE POLICY "settings_select" ON public.settings
  FOR SELECT TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "settings_modify" ON public.settings;
CREATE POLICY "settings_modify" ON public.settings
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

-- 4. Add enquiry_status index (present in schema.sql, missing in initial migration)
CREATE INDEX IF NOT EXISTS idx_audit_requests_enquiry_status
  ON public.audit_requests(enquiry_status, requested_at DESC);

-- 5. Revoke all table privileges from PUBLIC, anon, and authenticated across all 17 tables
--    so PostgREST access is denied independently of RLS policies.
REVOKE ALL ON TABLE
  public.users,
  public.sessions,
  public.auth_tokens,
  public.email_tokens,
  public.websites,
  public.audit_requests,
  public.audit_reports,
  public.report_history,
  public.notifications,
  public.email_delivery_logs,
  public.email_logs,
  public.activity_logs,
  public.admin_notes,
  public.push_tokens,
  public.settings,
  public.email_send_claims,
  public.audit_rate_limits
FROM PUBLIC, anon, authenticated;

-- Preserve service_role permissions for rate-limit operations
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_rate_limits TO service_role;

-- 6. Restrict rate-limit RPC execution to service_role only (postgres owner retains access)
REVOKE EXECUTE ON FUNCTION public.check_and_consume_audit_rate_limit(UUID, INTEGER, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_consume_audit_rate_limit(UUID, INTEGER, INTEGER, INTEGER)
  TO service_role;
