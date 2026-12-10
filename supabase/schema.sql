-- ============================================================================
-- SiteOps: Complete Production Database Schema & Security Architecture
-- Target: Supabase / PostgreSQL (Production Path)
-- Compatibility: 1-to-1 parity with SQLite server/db.mjs
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- 1. TABLES & CONSTRAINTS
-- ============================================================================

-- Users table (preserves all 4 roles: customer, support, admin, super_admin)
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  full_name TEXT NOT NULL,
  company TEXT,
  company_name TEXT,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'support', 'admin', 'super_admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  email_verified_at TIMESTAMPTZ,
  notification_prefs JSONB NOT NULL DEFAULT '{"email_reports":true,"email_audits":true,"push":true}'::jsonb,
  notification_preferences JSONB NOT NULL DEFAULT '{"email_updates":true,"in_app_alerts":true}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sessions table
CREATE TABLE IF NOT EXISTS public.sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One-time Tokens (auth_tokens)
CREATE TABLE IF NOT EXISTS public.auth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('email_verification', 'password_reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Legacy Email Tokens (email_tokens)
CREATE TABLE IF NOT EXISTS public.email_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('verify', 'reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Websites
CREATE TABLE IF NOT EXISTS public.websites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  display_name TEXT,
  url TEXT NOT NULL,
  normalized_domain TEXT,
  notes TEXT,
  archived BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audit Requests (Feature 10: separates execution status from CRM enquiry stages)
CREATE TABLE IF NOT EXISTS public.audit_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending',
    'pending_admin_approval',
    'in_progress',
    'audit_in_progress',
    'running',
    'completed',
    'failed',
    'audit_failed',
    'rejected',
    'cancelled'
  )),
  enquiry_status TEXT NOT NULL DEFAULT 'new' CHECK (enquiry_status IN ('new', 'contacted', 'qualified', 'quoted', 'closed', 'spam')),
  audit_scope TEXT NOT NULL DEFAULT 'full_site_health',
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  strategy TEXT NOT NULL DEFAULT 'both',
  customer_note TEXT,
  customer_notes TEXT,
  internal_admin_notes TEXT,
  assigned_admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  error TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  execution_claim_id UUID,
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Audit Reports (Feature 12: truthful Lighthouse measurements)
CREATE TABLE IF NOT EXISTS public.audit_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_request_id UUID NOT NULL UNIQUE REFERENCES public.audit_requests(id) ON DELETE CASCADE,
  website_id UUID NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('running', 'completed', 'failed')),
  url TEXT NOT NULL,
  strategy TEXT NOT NULL DEFAULT 'both',
  mobile_scores JSONB,
  desktop_scores JSONB,
  core_metrics JSONB,
  findings JSONB NOT NULL DEFAULT '[]'::jsonb,
  recommendations JSONB NOT NULL DEFAULT '[]'::jsonb,
  executive_summary TEXT,
  failure_reason TEXT,
  pdf_file_path TEXT,
  audited_at TIMESTAMPTZ,
  performance INTEGER CHECK (performance IS NULL OR (performance >= 0 AND performance <= 100)),
  seo INTEGER CHECK (seo IS NULL OR (seo >= 0 AND seo <= 100)),
  accessibility INTEGER CHECK (accessibility IS NULL OR (accessibility >= 0 AND accessibility <= 100)),
  best_practices INTEGER CHECK (best_practices IS NULL OR (best_practices >= 0 AND best_practices <= 100)),
  overall INTEGER CHECK (overall IS NULL OR (overall >= 0 AND overall <= 100)),
  metrics JSONB,
  lighthouse_version TEXT,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  approved_at TIMESTAMPTZ,
  rejected_at TIMESTAMPTZ,
  reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  rejection_reason TEXT,
  approval_notified_at TIMESTAMPTZ
);

-- Report History
CREATE TABLE IF NOT EXISTS public.report_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  report_id UUID NOT NULL REFERENCES public.audit_reports(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  mobile_overall_avg INTEGER,
  desktop_overall_avg INTEGER,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Notifications
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  link TEXT,
  action_url TEXT,
  read_at TIMESTAMPTZ,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Email Delivery Logs
CREATE TABLE IF NOT EXISTS public.email_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID REFERENCES public.audit_reports(id) ON DELETE SET NULL,
  customer_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  recipient_email TEXT NOT NULL,
  sender_email TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'report',
  status TEXT NOT NULL CHECK (status IN ('queued', 'sent', 'failed')),
  provider_message_id TEXT,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  triggered_by_admin_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Email Send Claims (Feature 16: atomic duplicate send protection)
CREATE TABLE IF NOT EXISTS public.email_send_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES public.audit_reports(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'report',
  recipient_email TEXT NOT NULL,
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'completed', 'failed')),
  CONSTRAINT uq_email_send_claims UNIQUE (report_id, kind)
);

-- General Email Logs
CREATE TABLE IF NOT EXISTS public.email_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
  report_id UUID REFERENCES public.audit_reports(id) ON DELETE SET NULL,
  to_email TEXT NOT NULL,
  kind TEXT NOT NULL,
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent', 'failed', 'not_configured')),
  provider TEXT NOT NULL DEFAULT 'resend',
  provider_id TEXT,
  error TEXT,
  sent_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Activity Logs
CREATE TABLE IF NOT EXISTS public.activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT,
  actor_email TEXT,
  actor_user_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  entity TEXT,
  entity_id TEXT,
  entity_type TEXT,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Internal Admin Notes
CREATE TABLE IF NOT EXISTS public.admin_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_request_id UUID NOT NULL REFERENCES public.audit_requests(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Push Tokens
CREATE TABLE IF NOT EXISTS public.push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Settings
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Rate Limits
CREATE TABLE IF NOT EXISTS public.audit_rate_limits (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('admin', 'global')),
  identifier TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 2. INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON public.users(role);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON public.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON public.sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON public.auth_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON public.auth_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON public.email_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_email_tokens_hash ON public.email_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_websites_user ON public.websites(user_id);
CREATE INDEX IF NOT EXISTS idx_websites_customer ON public.websites(customer_id);
CREATE INDEX IF NOT EXISTS idx_websites_domain ON public.websites(normalized_domain);
CREATE INDEX IF NOT EXISTS idx_audit_requests_status ON public.audit_requests(status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_requests_enquiry_status ON public.audit_requests(enquiry_status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_requests_user ON public.audit_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_requests_customer ON public.audit_requests(customer_id);
CREATE INDEX IF NOT EXISTS idx_audit_requests_website ON public.audit_requests(website_id);
CREATE INDEX IF NOT EXISTS idx_audit_requests_pending_admin_approval
  ON public.audit_requests(requested_at)
  WHERE status = 'pending_admin_approval';
CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_requests_one_active_per_website
  ON public.audit_requests(website_id)
  WHERE status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running');
CREATE INDEX IF NOT EXISTS idx_reports_user ON public.audit_reports(user_id, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_website ON public.audit_reports(website_id);
CREATE INDEX IF NOT EXISTS idx_reports_customer ON public.audit_reports(customer_id);
CREATE INDEX IF NOT EXISTS idx_audit_reports_approval_status
  ON public.audit_reports(approval_status, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_report_history_website ON public.report_history(website_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_email_delivery_status ON public.email_delivery_logs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_delivery_report ON public.email_delivery_logs(report_id);
CREATE INDEX IF NOT EXISTS idx_email_delivery_customer ON public.email_delivery_logs(customer_id);
CREATE INDEX IF NOT EXISTS idx_email_send_claims_report ON public.email_send_claims(report_id, kind);
CREATE INDEX IF NOT EXISTS idx_email_logs_created ON public.email_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_created ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notes_request ON public.admin_notes(audit_request_id);
CREATE INDEX IF NOT EXISTS idx_audit_rate_limits_window ON public.audit_rate_limits(window_start DESC);
CREATE INDEX IF NOT EXISTS idx_audit_rate_limits_cat ON public.audit_rate_limits(category, identifier, window_start DESC);

-- ============================================================================
-- 3. RBAC HELPER FUNCTIONS & TRIGGERS
-- ============================================================================

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT role FROM public.users
  WHERE id = auth.uid() AND status = 'active';
$$;

CREATE OR REPLACE FUNCTION public.is_staff()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND role IN ('support', 'admin', 'super_admin')
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND role IN ('admin', 'super_admin')
      AND status = 'active'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users
    WHERE id = auth.uid()
      AND role = 'super_admin'
      AND status = 'active'
  );
$$;

REVOKE EXECUTE ON FUNCTION public.current_user_role() FROM public;
REVOKE EXECUTE ON FUNCTION public.is_staff() FROM public;
REVOKE EXECUTE ON FUNCTION public.is_admin() FROM public;
REVOKE EXECUTE ON FUNCTION public.is_super_admin() FROM public;

GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_staff() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

-- Trigger: Auth signup -> public.users
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name TEXT;
  v_company TEXT;
BEGIN
  v_full_name := COALESCE(
    NEW.raw_user_meta_data->>'full_name',
    NEW.raw_user_meta_data->>'name',
    split_part(NEW.email, '@', 1)
  );

  v_company := NEW.raw_user_meta_data->>'company';

  INSERT INTO public.users (
    id, email, full_name, company, company_name, role, status, email_verified_at, created_at, updated_at
  )
  VALUES (
    NEW.id, NEW.email, v_full_name, v_company, v_company, 'customer', 'active', NEW.email_confirmed_at, NEW.created_at, NEW.created_at
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    email_verified_at = EXCLUDED.email_verified_at,
    updated_at = now();

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.handle_user_email_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.users
  SET email = NEW.email, email_verified_at = NEW.email_confirmed_at, updated_at = now()
  WHERE id = NEW.id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_updated ON auth.users;
CREATE TRIGGER on_auth_user_updated
  AFTER UPDATE OF email, email_confirmed_at ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_user_email_update();

-- ============================================================================
-- 4. ROW LEVEL SECURITY (RLS) POLICIES
-- ============================================================================

ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.websites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_delivery_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_send_claims ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_rate_limits ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.audit_rate_limits FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_rate_limits TO service_role;

-- users policies
CREATE POLICY "users_select_policy" ON public.users
  FOR SELECT TO authenticated
  USING (auth.uid() = id OR public.is_staff());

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

CREATE POLICY "users_delete_policy" ON public.users
  FOR DELETE TO authenticated
  USING (public.is_super_admin());

-- websites policies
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

-- audit_requests policies
CREATE POLICY "audit_requests_select" ON public.audit_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR auth.uid() = customer_id OR public.is_staff());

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

CREATE POLICY "audit_requests_update" ON public.audit_requests
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "audit_requests_delete" ON public.audit_requests
  FOR DELETE TO authenticated
  USING (public.is_admin());

-- audit_reports policies
CREATE POLICY "audit_reports_select" ON public.audit_reports
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR (
      (auth.uid() = user_id OR auth.uid() = customer_id)
      AND approval_status = 'approved'
    )
  );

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

-- report_history policies
CREATE POLICY "report_history_select" ON public.report_history
  FOR SELECT TO authenticated
  USING (auth.uid() = customer_id OR public.is_staff());

CREATE POLICY "report_history_insert" ON public.report_history
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

-- notifications policies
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

-- admin_notes policies (Strictly internal to staff)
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

-- email logs and claims policies
CREATE POLICY "email_delivery_select" ON public.email_delivery_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_delivery_modify" ON public.email_delivery_logs
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "email_send_claims_select" ON public.email_send_claims
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_send_claims_modify" ON public.email_send_claims
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "email_logs_select" ON public.email_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "email_logs_insert" ON public.email_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "email_tokens_admin" ON public.email_tokens
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- activity logs policies
CREATE POLICY "activity_logs_select" ON public.activity_logs
  FOR SELECT TO authenticated
  USING (public.is_admin());

CREATE POLICY "activity_logs_insert" ON public.activity_logs
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() IS NOT NULL);

-- push tokens policies
CREATE POLICY "push_tokens_owner" ON public.push_tokens
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- settings policies
CREATE POLICY "settings_select" ON public.settings
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "settings_modify" ON public.settings
  FOR ALL TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());
