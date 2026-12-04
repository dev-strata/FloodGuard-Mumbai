export interface SecureStoreLike {
  getItemAsync: (key: string) => Promise<string | null>;
  setItemAsync: (key: string, value: string) => Promise<void>;
  deleteItemAsync: (key: string) => Promise<void>;
}

export interface AsyncStorageLike {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export interface SecureNotifyTokenStore {
  getToken: () => Promise<string | null>;
  migrateLegacyToken: (
    validateTokenFn?: (legacyToken: string) => Promise<string | null>
  ) => Promise<{ migrated: boolean; token: string | null }>;
  setToken: (token: string | null) => Promise<void>;
  deleteToken: () => Promise<void>;
}

export const LEGACY_ASYNC_NOTIFY_KEY: string;
export const SECURE_NOTIFY_KEY: string;

export function createSecureNotifyTokenStore(opts: {
  secureStore: SecureStoreLike | null;
  asyncStorage: AsyncStorageLike | null;
}): SecureNotifyTokenStore;
