-- One team analytics email per normalized recipient per UTC day, including
-- manual reports, concurrent schedulers and legacy alert callers.
CREATE TABLE public.report_daily_email_claims (
  recipient text NOT NULL,
  email_day date NOT NULL,
  delivery_id uuid NOT NULL REFERENCES public.report_deliveries(id),
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (recipient, email_day)
);
ALTER TABLE public.report_daily_email_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.report_daily_email_claims FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.report_daily_email_claims TO service_role;

-- Preserve today's allowance if a report was already accepted or is uncertain.
INSERT INTO public.report_daily_email_claims (recipient,email_day,delivery_id,claimed_at)
SELECT DISTINCT ON (lower(trim(recipient)),(updated_at AT TIME ZONE 'UTC')::date)
  lower(trim(recipient)),(updated_at AT TIME ZONE 'UTC')::date,id,updated_at
FROM public.report_deliveries
WHERE status IN ('sent','sending','uncertain')
  AND updated_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
ORDER BY lower(trim(recipient)),(updated_at AT TIME ZONE 'UTC')::date,updated_at;

CREATE FUNCTION public.enforce_report_daily_email_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_day date := (clock_timestamp() AT TIME ZONE 'UTC')::date;
  v_recipient text := lower(trim(NEW.recipient));
BEGIN
  IF NEW.status <> 'sending' THEN RETURN NEW; END IF;
  INSERT INTO public.report_daily_email_claims (recipient,email_day,delivery_id)
    VALUES (v_recipient,v_day,NEW.id) ON CONFLICT (recipient,email_day) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.report_daily_email_claims
      WHERE recipient=v_recipient AND email_day=v_day AND delivery_id=NEW.id) THEN
    RAISE EXCEPTION 'REPORT_DAILY_EMAIL_LIMIT';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.enforce_report_daily_email_limit() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.enforce_report_daily_email_limit() TO service_role;
CREATE TRIGGER enforce_report_daily_email_limit
AFTER INSERT OR UPDATE OF status,send_attempts ON public.report_deliveries
FOR EACH ROW EXECUTE FUNCTION public.enforce_report_daily_email_limit();
