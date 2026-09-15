import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_URL || 'https://mock.supabase.co';
const supabaseKey = process.env.NEXT_PUBLIC_LUCKYDRAW_SUPABASE_KEY || 'mock-key';

export const supabase = createClient(supabaseUrl, supabaseKey);
