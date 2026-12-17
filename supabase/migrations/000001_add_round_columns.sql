-- Add round tracking and snapshot columns to draw_logs for existing installations
ALTER TABLE draw_logs
  ADD COLUMN IF NOT EXISTS participant_name TEXT,
  ADD COLUMN IF NOT EXISTS participant_department TEXT,
  ADD COLUMN IF NOT EXISTS prize_name TEXT,
  ADD COLUMN IF NOT EXISTS round_number INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS round_type TEXT DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS draw_mode TEXT DEFAULT 'COUNT';
