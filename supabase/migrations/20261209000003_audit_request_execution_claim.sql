-- Tie each in-flight audit worker to the exact approval or retry attempt.
ALTER TABLE public.audit_requests
  ADD COLUMN IF NOT EXISTS execution_claim_id UUID;
