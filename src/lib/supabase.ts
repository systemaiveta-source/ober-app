import { createClient } from "@supabase/supabase-js";

// OBER has its own Supabase project. This publishable key is designed for browser use;
// database access is restricted by RLS. Never expose service_role or secret keys here.
const supabaseUrl = (import.meta.env['VITE_SUPABASE_URL'] as string | undefined) || "https://xttnnyykvhbajfkqjuxx.supabase.co";
const supabaseAnonKey = (import.meta.env['VITE_SUPABASE_ANON_KEY'] as string | undefined) || "sb_publishable_K_0Kjg3vhkX5-i3CqG_bxw_RFSOEDC1";

export const SUPABASE_URL = supabaseUrl;
export const SUPABASE_ANON_KEY = supabaseAnonKey;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  realtime: { params: { eventsPerSecond: 10 } },
});
