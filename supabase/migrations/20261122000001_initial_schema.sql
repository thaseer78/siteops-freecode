-- ============================================================================
-- Migration: 20261122000001_initial_schema.sql
-- Description: Core SiteOps relational schema matching the server/db.mjs SQLite layout
-- Author: SiteOps Engineering
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Users table (preserves all 4 roles: customer, support, admin, super_admin)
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

-- 2. Sessions table (for server session verification and bearer tokens)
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

-- 3. One-time Authentication Tokens (verification & password resets)
CREATE TABLE IF NOT EXISTS public.auth_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('email_verification', 'password_reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Websites table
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

-- 5. Audit Requests table (Enquiry stages and admin notes)
CREATE TABLE IF NOT EXISTS public.audit_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'failed', 'cancelled')),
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
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Audit Reports table (Accurate report states, findings and metrics)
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
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. Report History table
CREATE TABLE IF NOT EXISTS public.report_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  website_id UUID NOT NULL REFERENCES public.websites(id) ON DELETE CASCADE,
  report_id UUID NOT NULL REFERENCES public.audit_reports(id) ON DELETE CASCADE,
  customer_id UUID REFERENCES public.users(id) ON DELETE CASCADE,
  mobile_overall_avg INTEGER,
  desktop_overall_avg INTEGER,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. Notifications table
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

-- 9. Email Delivery Logs table (Duplicate email protection and retry tracking)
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

-- 10. General Email Logs table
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

-- 11. Activity Logs table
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

-- 12. Internal Admin Notes table (Internal operator isolation)
CREATE TABLE IF NOT EXISTS public.admin_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  audit_request_id UUID NOT NULL REFERENCES public.audit_requests(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 13. Push Tokens table
CREATE TABLE IF NOT EXISTS public.push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 14. Platform Settings table
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 15. Email Send Claims table (Feature 16: atomic duplicate send protection)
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

-- 16. Legacy Email Tokens table (Backward compatibility and token lifecycle history)
CREATE TABLE IF NOT EXISTS public.email_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('verify', 'reset')),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- PERFORMANCE & INTEGRITY INDEXES
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_users_email ON public.users(email);
CREATE INDEX IF NOT EXISTS idx_users_role ON public.users(role);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON public.sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON public.sessions(token_hash);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON public.auth_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON public.auth_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON public.email_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_email_tokens_hash ON public.email_tokens(token_hash);
CREATE INDEX IF NOT EXISTS idx_email_send_claims_report ON public.email_send_claims(report_id, kind);
CREATE INDEX IF NOT EXISTS idx_websites_user ON public.websites(user_id);
CREATE INDEX IF NOT EXISTS idx_websites_customer ON public.websites(customer_id);
CREATE INDEX IF NOT EXISTS idx_websites_domain ON public.websites(normalized_domain);
CREATE INDEX IF NOT EXISTS idx_audit_requests_status ON public.audit_requests(status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_requests_user ON public.audit_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_audit_requests_customer ON public.audit_requests(customer_id);
CREATE INDEX IF NOT EXISTS idx_audit_requests_website ON public.audit_requests(website_id);
CREATE INDEX IF NOT EXISTS idx_reports_user ON public.audit_reports(user_id, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_website ON public.audit_reports(website_id);
CREATE INDEX IF NOT EXISTS idx_reports_customer ON public.audit_reports(customer_id);
CREATE INDEX IF NOT EXISTS idx_report_history_website ON public.report_history(website_id, recorded_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON public.notifications(user_id, read_at);
CREATE INDEX IF NOT EXISTS idx_email_delivery_status ON public.email_delivery_logs(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_email_delivery_report ON public.email_delivery_logs(report_id);
CREATE INDEX IF NOT EXISTS idx_email_delivery_customer ON public.email_delivery_logs(customer_id);
CREATE INDEX IF NOT EXISTS idx_email_logs_created ON public.email_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_created ON public.activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_notes_request ON public.admin_notes(audit_request_id);
