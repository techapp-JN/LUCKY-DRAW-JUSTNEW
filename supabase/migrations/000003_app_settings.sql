-- Create shared app_settings table for cross-device SLA & active background video sync
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL,
  version BIGINT NOT NULL DEFAULT 1,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable Realtime replication if desired (safe no-op if already added or unsupported)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE app_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

-- Ensure public Supabase Storage bucket 'backgrounds' exists with full anon upload/read/delete policies
INSERT INTO storage.buckets (id, name, public)
VALUES ('backgrounds', 'backgrounds', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "Public read backgrounds" ON storage.objects;
CREATE POLICY "Public read backgrounds"
ON storage.objects FOR SELECT
USING (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow upload backgrounds" ON storage.objects;
CREATE POLICY "Allow upload backgrounds"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow update backgrounds" ON storage.objects;
CREATE POLICY "Allow update backgrounds"
ON storage.objects FOR UPDATE
USING (bucket_id = 'backgrounds')
WITH CHECK (bucket_id = 'backgrounds');

DROP POLICY IF EXISTS "Allow delete backgrounds" ON storage.objects;
CREATE POLICY "Allow delete backgrounds"
ON storage.objects FOR DELETE
USING (bucket_id = 'backgrounds');
