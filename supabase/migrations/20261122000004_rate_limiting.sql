-- ============================================================================
-- Migration: 20261122000004_rate_limiting.sql
-- Description: Server-side atomic rate limiting table and stored procedure
-- Author: SiteOps Engineering
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.audit_rate_limits (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL CHECK (category IN ('admin', 'global')),
  identifier TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_rate_limits_window
  ON public.audit_rate_limits (window_start DESC);

CREATE INDEX IF NOT EXISTS idx_audit_rate_limits_cat
  ON public.audit_rate_limits (category, identifier, window_start DESC);

-- Enable RLS and deny access to public and regular authenticated users
ALTER TABLE public.audit_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.audit_rate_limits FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.audit_rate_limits TO service_role;

-- Stored procedure: atomic check and consume
CREATE OR REPLACE FUNCTION public.check_and_consume_audit_rate_limit(
  p_admin_id UUID,
  p_admin_limit INTEGER DEFAULT 5,
  p_global_limit INTEGER DEFAULT 30,
  p_window_hours INTEGER DEFAULT 1
)
RETURNS TABLE (
  allowed BOOLEAN,
  reason TEXT,
  admin_count INTEGER,
  global_count INTEGER,
  retry_after_seconds INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_window_start TIMESTAMPTZ;
  v_next_window TIMESTAMPTZ;
  v_retry_after INTEGER;
  v_admin_bucket_id TEXT;
  v_global_bucket_id TEXT;
  v_current_admin_count INTEGER := 0;
  v_current_global_count INTEGER := 0;
BEGIN
  IF p_admin_id IS NULL THEN
    RETURN QUERY SELECT false, 'Administrator ID is required for rate limiting.', 0, 0, 0;
    RETURN;
  END IF;

  v_window_start := date_trunc('hour', now());
  v_next_window := v_window_start + (greatest(1, p_window_hours) || ' hours')::interval;
  v_retry_after := greatest(1, ceil(extract(epoch FROM (v_next_window - now())))::integer);

  v_admin_bucket_id := 'admin:' || p_admin_id::text || ':' || to_char(v_window_start, 'YYYYMMDDHH24');
  v_global_bucket_id := 'global:' || to_char(v_window_start, 'YYYYMMDDHH24');

  INSERT INTO public.audit_rate_limits (id, category, identifier, window_start, request_count, updated_at)
  VALUES (v_admin_bucket_id, 'admin', p_admin_id::text, v_window_start, 0, now())
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.audit_rate_limits (id, category, identifier, window_start, request_count, updated_at)
  VALUES (v_global_bucket_id, 'global', 'system', v_window_start, 0, now())
  ON CONFLICT (id) DO NOTHING;

  SELECT request_count INTO v_current_admin_count
  FROM public.audit_rate_limits
  WHERE id = v_admin_bucket_id
  FOR UPDATE;

  SELECT request_count INTO v_current_global_count
  FROM public.audit_rate_limits
  WHERE id = v_global_bucket_id
  FOR UPDATE;

  IF v_current_admin_count >= p_admin_limit THEN
    RETURN QUERY SELECT
      false,
      'Hourly administrative audit quota reached. Limit: ' || p_admin_limit || ' per hour.',
      v_current_admin_count,
      v_current_global_count,
      v_retry_after;
    RETURN;
  END IF;

  IF v_current_global_count >= p_global_limit THEN
    RETURN QUERY SELECT
      false,
      'Global system audit quota reached. Limit: ' || p_global_limit || ' per hour.',
      v_current_admin_count,
      v_current_global_count,
      v_retry_after;
    RETURN;
  END IF;

  UPDATE public.audit_rate_limits
  SET request_count = request_count + 1, updated_at = now()
  WHERE id IN (v_admin_bucket_id, v_global_bucket_id);

  RETURN QUERY SELECT
    true,
    'Rate limit check passed.',
    v_current_admin_count + 1,
    v_current_global_count + 1,
    0;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.check_and_consume_audit_rate_limit FROM public, anon;
GRANT EXECUTE ON FUNCTION public.check_and_consume_audit_rate_limit TO authenticated, service_role;
