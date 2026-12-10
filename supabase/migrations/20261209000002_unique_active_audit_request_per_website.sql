-- Prevent concurrent active requests for the same website in both API and direct SQL paths.
-- Do not rewrite existing requests; resolve any pre-existing duplicates before applying this migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM public.audit_requests
     WHERE status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running')
     GROUP BY website_id
    HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION
      'Cannot create the active audit request index: resolve duplicate active requests per website first.';
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_requests_one_active_per_website
  ON public.audit_requests (website_id)
  WHERE status IN ('pending', 'pending_admin_approval', 'in_progress', 'audit_in_progress', 'running');
