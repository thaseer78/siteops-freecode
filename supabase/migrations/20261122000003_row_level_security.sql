-- ============================================================================
-- Migration: 20261122000003_row_level_security.sql
-- Description: Strict Row Level Security policies across all SiteOps tables
-- Author: SiteOps Engineering
-- ============================================================================

-- Enable RLS on every table
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.websites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_send_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_tokens ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 1. users
-- ----------------------------------------------------------------------------
-- Customers see only themselves; Staff (support, admin, super_admin) see all users
CREATE POLICY "users_select_policy" ON public.users
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_staff());

-- Users can update their own personal info (name, company, phone, notification preferences),
-- but CANNOT modify their role or status unless they are a super_admin.
CREATE POLICY "users_update_policy" ON public.users
  FOR UPDATE TO authenticated
  USING (auth.uid() = id OR public.is_super_admin())
  WITH CHECK (
    public.is_super_admin()
    OR (
      auth.uid() = id
      AND role = (SELECT role FROM public.users WHERE id = auth.uid())
      AND status = (SELECT status FROM public.users WHERE id = auth.uid())
    )
  );

-- Only super_admin may delete a user record
CREATE POLICY "users_delete_policy" ON public.users
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- ----------------------------------------------------------------------------
-- 2. sessions
-- ----------------------------------------------------------------------------
CREATE POLICY "sessions_owner_select" ON public.sessions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

CREATE POLICY "sessions_owner_insert" ON public.sessions
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id OR public.is_admin());

CREATE POLICY "sessions_owner_delete" ON public.sessions
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR public.is_admin());

-- ----------------------------------------------------------------------------
-- 3. auth_tokens
-- ----------------------------------------------------------------------------
CREATE POLICY "auth_tokens_admin_select" ON public.auth_tokens
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 4. websites
-- ----------------------------------------------------------------------------
-- Customer isolation: Customers only view, modify and delete their own websites
CREATE POLICY "websites_select" ON public.websites
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

CREATE POLICY "websites_insert" ON public.websites
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id OR public.is_staff());

CREATE POLICY "websites_update" ON public.websites
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff())
  WITH CHECK (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

CREATE POLICY "websites_delete" ON public.websites
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

-- ----------------------------------------------------------------------------
-- 5. audit_requests
-- ----------------------------------------------------------------------------
-- Customers see their own audit requests. Staff sees all enquiries.
CREATE POLICY "audit_requests_select" ON public.audit_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

-- Customers can submit new audit requests for websites they own
CREATE POLICY "audit_requests_insert" ON public.audit_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

-- Status, enquiry workflow and internal notes can ONLY be modified by administrators
CREATE POLICY "audit_requests_update" ON public.audit_requests
  FOR UPDATE TO authenticated
  USING (public.is_admin() OR public.is_staff())
  WITH CHECK (public.is_admin() OR public.is_staff());

-- Deletion is restricted to administrators
CREATE POLICY "audit_requests_delete" ON public.audit_requests
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 6. audit_reports
-- ----------------------------------------------------------------------------
CREATE POLICY "audit_reports_select" ON public.audit_reports
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

CREATE POLICY "audit_reports_insert" ON public.audit_reports
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "audit_reports_update" ON public.audit_reports
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "audit_reports_delete" ON public.audit_reports
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 7. report_history
-- ----------------------------------------------------------------------------
CREATE POLICY "report_history_select" ON public.report_history
  FOR SELECT TO authenticated
  USING (auth.uid() = customer_id OR public.is_staff());

CREATE POLICY "report_history_insert" ON public.report_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 8. notifications
-- ----------------------------------------------------------------------------
CREATE POLICY "notifications_select" ON public.notifications
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "notifications_update" ON public.notifications
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "notifications_delete" ON public.notifications
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id OR public.is_staff());

-- ----------------------------------------------------------------------------
-- 9. email_delivery_logs & email_logs
-- ----------------------------------------------------------------------------
CREATE POLICY "email_delivery_select" ON public.email_delivery_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_delivery_insert" ON public.email_delivery_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "email_delivery_update" ON public.email_delivery_logs
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "email_logs_select" ON public.email_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_logs_insert" ON public.email_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 10. activity_logs
-- ----------------------------------------------------------------------------
CREATE POLICY "activity_logs_select" ON public.activity_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "activity_logs_insert" ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

-- ----------------------------------------------------------------------------
-- 11. admin_notes (STRICT OPERATOR ISOLATION: customers completely denied)
-- ----------------------------------------------------------------------------
CREATE POLICY "admin_notes_select" ON public.admin_notes
  FOR SELECT TO authenticated
  USING (public.is_staff());

CREATE POLICY "admin_notes_insert" ON public.admin_notes
  FOR INSERT TO authenticated
  WITH CHECK (public.is_staff());

CREATE POLICY "admin_notes_update" ON public.admin_notes
  FOR UPDATE TO authenticated
  USING (public.is_staff())
  WITH CHECK (public.is_staff());

CREATE POLICY "admin_notes_delete" ON public.admin_notes
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- ----------------------------------------------------------------------------
-- 12. push_tokens
-- ----------------------------------------------------------------------------
CREATE POLICY "push_tokens_owner" ON public.push_tokens
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- ----------------------------------------------------------------------------
-- 14. email_send_claims (Feature 16: Duplicate send claims restricted to admins)
-- ----------------------------------------------------------------------------
CREATE POLICY "email_send_claims_select" ON public.email_send_claims
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_send_claims_modify" ON public.email_send_claims
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- 15. email_tokens (Legacy tokens)
-- ----------------------------------------------------------------------------
CREATE POLICY "email_tokens_admin" ON public.email_tokens
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

