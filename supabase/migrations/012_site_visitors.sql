CREATE TABLE IF NOT EXISTS public.site_visitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visitor_id TEXT NOT NULL UNIQUE,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.site_visitors TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.site_visitors TO authenticated;
GRANT ALL ON public.site_visitors TO service_role;

ALTER TABLE public.site_visitors ENABLE ROW LEVEL SECURITY;
CREATE POLICY "site_visitors read" ON public.site_visitors FOR SELECT USING (true);
CREATE POLICY "site_visitors write" ON public.site_visitors FOR INSERT WITH CHECK (true);
CREATE POLICY "site_visitors update" ON public.site_visitors FOR UPDATE USING (true) WITH CHECK (true);
