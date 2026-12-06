-- ============================================================================
-- Migration: 20261206000001_report_approval_workflow.sql
-- Description: Enforce admin approval workflow for customer audit reports
-- ============================================================================

-- 1. Add approval workflow columns to public.audit_reports.
--    Default is 'pending' so neither new nor unreviewed existing reports
--    are exposed to customers without an explicit admin decision.
ALTER TABLE public.audit_reports
  ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS approval_notified_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_audit_reports_approval_status
  ON public.audit_reports (approval_status, fetched_at DESC);

-- 2. Defense-in-depth RLS policy update: customers may only select approved reports
DROP POLICY IF EXISTS "audit_reports_select" ON public.audit_reports;
CREATE POLICY "audit_reports_select" ON public.audit_reports
  FOR SELECT TO authenticated
  USING (
    public.is_staff()
    OR (
      (auth.uid() = user_id OR auth.uid() = customer_id)
      AND approval_status = 'approved'
    )
  );
