import { createClient } from '@supabase/supabase-js';

const rawUrl =
    process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL ||
    process.env.NEXT_PUBLIC_SUPABASE_URL ||
    '';

const rawKey =
    process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';

export const isSupabaseConfigured = Boolean(
    rawUrl &&
    rawKey &&
    rawUrl !== 'https://mock.supabase.co' &&
    rawKey !== 'mock-key'
);

const supabaseUrl = isSupabaseConfigured ? rawUrl : 'https://mock.supabase.co';
const supabaseKey = isSupabaseConfigured ? rawKey : 'mock-key';

export const supabase = createClient(supabaseUrl, supabaseKey);
