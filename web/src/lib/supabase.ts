import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey ? createClient(supabaseUrl, supabaseAnonKey) : null;

/**
 * Hardened RLS revokes anon SELECT on raw `flood_reports`, so unauthenticated browser
 * Realtime postgres_changes subscriptions cannot receive row events safely.
 * Workspaces rely on authenticated/backend-sanitised polling via `useWorkspacePolling` instead.
 */
export function subscribeToLiveReports(_onInsertOrUpdate: () => void): () => void {
  return () => {};
}
