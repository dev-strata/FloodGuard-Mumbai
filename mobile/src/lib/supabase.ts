import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

type SecureStoreModule = {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
};

const memoryFallback = new Map<string, string>();

function loadSecureStore(): SecureStoreModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as SecureStoreModule;
  } catch {
    return null;
  }
}

export function createSupabaseSecureStorage(secureStore: SecureStoreModule | null = loadSecureStore()) {
  return {
    async getItem(key: string): Promise<string | null> {
      if (secureStore) {
        try {
          return await secureStore.getItemAsync(key);
        } catch {
          return memoryFallback.get(key) ?? null;
        }
      }
      return memoryFallback.get(key) ?? null;
    },
    async setItem(key: string, value: string): Promise<void> {
      if (secureStore) {
        try {
          await secureStore.setItemAsync(key, value);
          return;
        } catch {
          // fallback
        }
      }
      memoryFallback.set(key, value);
    },
    async removeItem(key: string): Promise<void> {
      if (secureStore) {
        try {
          await secureStore.deleteItemAsync(key);
        } catch {
          // ignore
        }
      }
      memoryFallback.delete(key);
    },
  };
}

export const supabase: SupabaseClient | null =
  supabaseUrl && supabaseAnonKey
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          storage: createSupabaseSecureStorage(),
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: false,
        },
      })
    : null;
