export const LEGACY_ASYNC_NOTIFY_KEY = '@floodguard/notify_client_token_v1';
export const SECURE_NOTIFY_KEY = 'floodguard.notify_client_token_v1';

export function createSecureNotifyTokenStore({ secureStore, asyncStorage }) {
  const hasSecure =
    secureStore &&
    typeof secureStore.getItemAsync === 'function' &&
    typeof secureStore.setItemAsync === 'function' &&
    typeof secureStore.deleteItemAsync === 'function';

  return {
    async getToken() {
      if (hasSecure) {
        try {
          const val = await secureStore.getItemAsync(SECURE_NOTIFY_KEY);
          if (val) return val;
        } catch {
          // fall through to legacy migration check
        }
      }
      if (asyncStorage && typeof asyncStorage.getItem === 'function') {
        try {
          return await asyncStorage.getItem(LEGACY_ASYNC_NOTIFY_KEY);
        } catch {
          return null;
        }
      }
      return null;
    },

    async migrateLegacyToken(validateTokenFn) {
      if (!hasSecure || !asyncStorage || typeof asyncStorage.getItem !== 'function') {
        return { migrated: false, token: await this.getToken() };
      }
      try {
        const existingSecure = await secureStore.getItemAsync(SECURE_NOTIFY_KEY);
        if (existingSecure) {
          // Clean up any leftover legacy value safely
          if (typeof asyncStorage.removeItem === 'function') {
            await asyncStorage.removeItem(LEGACY_ASYNC_NOTIFY_KEY).catch(() => {});
          }
          return { migrated: false, token: existingSecure };
        }
        const legacy = await asyncStorage.getItem(LEGACY_ASYNC_NOTIFY_KEY);
        if (!legacy) {
          return { migrated: false, token: null };
        }
        const validated = validateTokenFn ? await validateTokenFn(legacy) : legacy;
        if (!validated) {
          if (typeof asyncStorage.removeItem === 'function') {
            await asyncStorage.removeItem(LEGACY_ASYNC_NOTIFY_KEY).catch(() => {});
          }
          return { migrated: false, token: null };
        }
        await secureStore.setItemAsync(SECURE_NOTIFY_KEY, validated);
        if (typeof asyncStorage.removeItem === 'function') {
          await asyncStorage.removeItem(LEGACY_ASYNC_NOTIFY_KEY).catch(() => {});
        }
        return { migrated: true, token: validated };
      } catch {
        return { migrated: false, token: await this.getToken() };
      }
    },

    async setToken(token) {
      if (!token) {
        await this.deleteToken();
        return;
      }
      if (hasSecure) {
        try {
          await secureStore.setItemAsync(SECURE_NOTIFY_KEY, token);
          if (asyncStorage && typeof asyncStorage.removeItem === 'function') {
            await asyncStorage.removeItem(LEGACY_ASYNC_NOTIFY_KEY).catch(() => {});
          }
          return;
        } catch {
          // fallback if SecureStore unavailable in runtime
        }
      }
      if (asyncStorage && typeof asyncStorage.setItem === 'function') {
        await asyncStorage.setItem(LEGACY_ASYNC_NOTIFY_KEY, token).catch(() => {});
      }
    },

    async deleteToken() {
      if (hasSecure) {
        await secureStore.deleteItemAsync(SECURE_NOTIFY_KEY).catch(() => {});
      }
      if (asyncStorage && typeof asyncStorage.removeItem === 'function') {
        await asyncStorage.removeItem(LEGACY_ASYNC_NOTIFY_KEY).catch(() => {});
      }
    },
  };
}
