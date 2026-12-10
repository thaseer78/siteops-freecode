-- Add explicit customer-request approval and audit execution states.
-- Existing rows are deliberately left unchanged; legacy pending requests are
-- not reclassified or automatically enqueued during migration.
ALTER TABLE public.audit_requests
  DROP CONSTRAINT IF EXISTS audit_requests_status_check;

ALTER TABLE public.audit_requests
  ADD CONSTRAINT audit_requests_status_check
    CHECK (status IN (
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
    ));

CREATE INDEX IF NOT EXISTS idx_audit_requests_pending_admin_approval
  ON public.audit_requests (requested_at)
  WHERE status = 'pending_admin_approval';
