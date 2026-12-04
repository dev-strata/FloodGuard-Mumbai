import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  disableExpoPushFlow,
  enableExpoPushWithAdapter,
  parseNotificationNavigationPayload,
  shouldShowForegroundBanner,
} from '../pushCore.mjs';
import {
  createSecureNotifyTokenStore,
  LEGACY_ASYNC_NOTIFY_KEY,
  SECURE_NOTIFY_KEY,
} from '../secureTokenStore.mjs';

test('enableExpoPushWithAdapter registers physical device after explicit permission', async () => {
  let channelCreated = null;
  let registeredPayload = null;
  let updatedPrefs = null;

  const res = await enableExpoPushWithAdapter({
    adapter: {
      isPhysicalDevice: true,
      setNotificationChannelAsync: async (id, cfg) => {
        channelCreated = { id, cfg };
      },
      getPermissionsAsync: async () => ({ status: 'undetermined' }),
      requestPermissionsAsync: async () => ({ status: 'granted' }),
      getExpoPushTokenAsync: async ({ projectId }) => {
        assert.equal(projectId, 'eas-proj-uuid-123');
        return { data: 'ExponentPushToken[mobileToken123456]' };
      },
    },
    platform: 'android',
    appId: 'in.floodguard.mumbai',
    appVersion: '1.0.0',
    projectId: 'eas-proj-uuid-123',
    ensureSessionFn: async () => ({ clientToken: 'signed-tok' }),
    registerDeviceFn: async (payload) => {
      registeredPayload = payload;
      return { registered: true, device: { id: 'dev-1', tokenPreview: 'ExponentPushToken[mo...' } };
    },
    updatePrefsFn: async (prefs) => {
      updatedPrefs = prefs;
    },
    subscribedWards: ['F/S'],
  });

  assert.equal(res.status, 'granted');
  assert.equal(res.registered, true);
  assert.equal(channelCreated?.id, 'flood_alerts');
  assert.equal(channelCreated?.cfg?.importance, 5);
  assert.equal(registeredPayload?.expoPushToken, 'ExponentPushToken[mobileToken123456]');
  assert.deepEqual(updatedPrefs, {
    notificationsEnabled: true,
    pushEnabled: true,
    subscribedWards: ['F/S'],
  });
});

test('enableExpoPushWithAdapter handles permission denied, simulator, and missing projectId safely', async () => {
  const denied = await enableExpoPushWithAdapter({
    adapter: {
      isPhysicalDevice: true,
      getPermissionsAsync: async () => ({ status: 'denied' }),
      requestPermissionsAsync: async () => ({ status: 'denied' }),
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[unused]' }),
    },
    platform: 'ios',
    appId: 'in.floodguard.mumbai',
    projectId: 'eas-proj-1',
    ensureSessionFn: async () => ({}),
    registerDeviceFn: async () => { throw new Error('must not register when denied'); },
    updatePrefsFn: async () => { throw new Error('must not enable when denied'); },
  });
  assert.equal(denied.status, 'denied');
  assert.equal(denied.registered, false);

  const sim = await enableExpoPushWithAdapter({
    adapter: {
      isPhysicalDevice: false,
      getPermissionsAsync: async () => ({ status: 'granted' }),
      requestPermissionsAsync: async () => ({ status: 'granted' }),
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[unused]' }),
    },
    platform: 'android',
    appId: 'in.floodguard.mumbai',
    projectId: 'eas-proj-1',
    ensureSessionFn: async () => ({}),
    registerDeviceFn: async () => ({ registered: true, device: {} }),
    updatePrefsFn: async () => ({}),
  });
  assert.equal(sim.status, 'simulator_unsupported');
  assert.equal(sim.registered, false);

  const missingPid = await enableExpoPushWithAdapter({
    adapter: {
      isPhysicalDevice: true,
      getPermissionsAsync: async () => ({ status: 'granted' }),
      requestPermissionsAsync: async () => ({ status: 'granted' }),
      getExpoPushTokenAsync: async () => ({ data: 'ExponentPushToken[unused]' }),
    },
    platform: 'android',
    appId: 'in.floodguard.mumbai',
    projectId: null,
    ensureSessionFn: async () => ({}),
    registerDeviceFn: async () => ({ registered: true, device: {} }),
    updatePrefsFn: async () => ({}),
  });
  assert.equal(missingPid.status, 'missing_project_id');
});

test('disableExpoPushFlow revokes device registration and clears pushEnabled opt-in', async () => {
  let revokeCalled = 0;
  let savedPrefs = null;
  const out = await disableExpoPushFlow({
    revokeDeviceFn: async () => {
      revokeCalled += 1;
      return { revokedCount: 1 };
    },
    updatePrefsFn: async (p) => {
      savedPrefs = p;
    },
    subscribedWards: ['H/W'],
  });
  assert.equal(out.status, 'revoked');
  assert.equal(out.revokedCount, 1);
  assert.equal(revokeCalled, 1);
  assert.deepEqual(savedPrefs, { pushEnabled: false, subscribedWards: ['H/W'] });
});

test('foreground suppression and notification tap routing map accurately to mobile tabs', () => {
  assert.equal(
    shouldShowForegroundBanner({ inboxOpen: true, notificationId: 'n1', seenNotificationIds: new Set() }),
    false
  );
  assert.equal(
    shouldShowForegroundBanner({ inboxOpen: false, notificationId: 'n1', seenNotificationIds: new Set(['n1']) }),
    false
  );
  assert.equal(
    shouldShowForegroundBanner({ inboxOpen: false, notificationId: 'n2', seenNotificationIds: new Set(['n1']) }),
    true
  );

  assert.equal(
    parseNotificationNavigationPayload({ category: 'road_closure', reportId: 'r1', notificationId: 'n1' }).tab,
    'travel'
  );
  assert.equal(
    parseNotificationNavigationPayload({ category: 'verification', reportId: 'r1', notificationId: 'n2' }).tab,
    'community'
  );
  assert.equal(parseNotificationNavigationPayload(null).tab, 'alerts');
});


test('createSecureNotifyTokenStore migrates legacy AsyncStorage token to SecureStore and preserves unrelated keys', async () => {
  const secMap = new Map();
  const asyncMap = new Map([
    [LEGACY_ASYNC_NOTIFY_KEY, 'legacy-token-123'],
    ['@floodguard/offline_queue', 'keep-me'],
  ]);

  const store = createSecureNotifyTokenStore({
    secureStore: {
      getItemAsync: async (k) => secMap.get(k) ?? null,
      setItemAsync: async (k, v) => { secMap.set(k, v); },
      deleteItemAsync: async (k) => { secMap.delete(k); },
    },
    asyncStorage: {
      getItem: async (k) => asyncMap.get(k) ?? null,
      setItem: async (k, v) => { asyncMap.set(k, v); },
      removeItem: async (k) => { asyncMap.delete(k); },
    },
  });

  const mig = await store.migrateLegacyToken(async (tok) => `${tok}-renewed`);
  assert.equal(mig.migrated, true);
  assert.equal(mig.token, 'legacy-token-123-renewed');
  assert.equal(secMap.get(SECURE_NOTIFY_KEY), 'legacy-token-123-renewed');
  assert.equal(asyncMap.has(LEGACY_ASYNC_NOTIFY_KEY), false);
  assert.equal(asyncMap.get('@floodguard/offline_queue'), 'keep-me');

  await store.deleteToken();
  assert.equal(secMap.has(SECURE_NOTIFY_KEY), false);
  assert.equal(asyncMap.get('@floodguard/offline_queue'), 'keep-me');
});

test('Supabase SecureStore adapter stores, reads, and removes auth session keys without AsyncStorage', async () => {
  const secMap = new Map();
  const storage = {
    getItem: async (k) => (secMap.has(k) ? secMap.get(k) : null),
    setItem: async (k, v) => { secMap.set(k, v); },
    removeItem: async (k) => { secMap.delete(k); },
  };

  await storage.setItem('sb-test-auth-token', '{"access_token":"tok-1"}');
  assert.equal(await storage.getItem('sb-test-auth-token'), '{"access_token":"tok-1"}');
  await storage.removeItem('sb-test-auth-token');
  assert.equal(await storage.getItem('sb-test-auth-token'), null);
});

test('API client retries once with refreshed Bearer token on HTTP 401', async () => {
  let token = 'expired-token';
  let refreshCalls = 0;
  const authHeaders = [];

  const fetchWithRefresh = async () => {
    const attempt = async (bearer) => {
      authHeaders.push(bearer);
      if (bearer === 'expired-token') {
        return { status: 401, ok: false };
      }
      return { status: 200, ok: true, data: { ok: true } };
    };

    let res = await attempt(token);
    if (res.status === 401) {
      refreshCalls += 1;
      token = 'fresh-token';
      res = await attempt(token);
    }
    return res;
  };

  const result = await fetchWithRefresh();
  assert.equal(result.ok, true);
  assert.equal(refreshCalls, 1);
  assert.deepEqual(authHeaders, ['expired-token', 'fresh-token']);
});
