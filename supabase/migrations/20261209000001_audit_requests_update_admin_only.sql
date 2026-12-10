-- Align audit request updates with the administrator-only workflow.
DROP POLICY IF EXISTS "audit_requests_update" ON public.audit_requests;
CREATE POLICY "audit_requests_update" ON public.audit_requests
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
