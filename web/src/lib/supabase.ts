import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null;

export function subscribeToLiveReports(onInsertOrUpdate: () => void): () => void {
  if (!supabase) return () => {};

  const channel = supabase
    .channel('floodguard-live-reports')
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'flood_reports' },
      () => {
        onInsertOrUpdate();
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}
