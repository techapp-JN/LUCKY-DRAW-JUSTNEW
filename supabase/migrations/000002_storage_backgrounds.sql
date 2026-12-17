-- Optional: Create a public Supabase Storage bucket for cross-device background videos
INSERT INTO storage.buckets (id, name, public)
VALUES ('backgrounds', 'backgrounds', true)
ON CONFLICT (id) DO NOTHING;

-- Allow public read access to background videos
CREATE POLICY "Public read backgrounds"
ON storage.objects FOR SELECT
USING (bucket_id = 'backgrounds');

-- Allow uploading and deleting background videos via anon key
CREATE POLICY "Allow upload backgrounds"
ON storage.objects FOR INSERT
WITH CHECK (bucket_id = 'backgrounds');

CREATE POLICY "Allow delete backgrounds"
ON storage.objects FOR DELETE
USING (bucket_id = 'backgrounds');
