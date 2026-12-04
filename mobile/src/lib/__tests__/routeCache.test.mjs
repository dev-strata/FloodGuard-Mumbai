import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import {
  ROUTE_CACHE_KEY,
  buildRouteIdentityKey,
  createRouteCacheManager,
} from '../routeCacheCore.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

function makeRoute(maxRisk = 28) {
  return {
    coverageSupported: true,
    safeRouteFound: true,
    vehicleType: 'sedan',
    vehicleScreeningMaxRisk: 48,
    originSnapMeters: 20,
    destSnapMeters: 30,
    isSimulated: false,
    screeningAssumptions: [],
    telemetry: {
      provenance: { status: 'live', ageMinutes: 1 },
      updatedAt: '2026-07-26T10:00:00+05:30',
    },
    safeRoute: {
      found: true,
      strategy: 'lower_risk_candidate_route',
      distanceKm: 6.2,
      etaMinutes: 18,
      maxRiskScore: maxRisk,
      avgRiskScore: 14,
      maxExposureCost: 30,
      avgExposureCost: 16,
      highHazardSegments: 0,
      uncertainDrainageSegments: 2,
      staleDataSegments: 0,
      corroboratedSegments: 0,
      meetsScreeningCriteria: true,
      geometry: { type: 'LineString', coordinates: [[72.84, 19.01], [72.85, 19.05]] },
      warnings: [],
      turnHints: ['Via SV Road'],
    },
    standardRoute: {
      found: true,
      strategy: 'shortest_standard',
      safetyScreened: false,
      unscreenedWarning: 'Not safety-screened',
      distanceKm: 5.5,
      etaMinutes: 15,
      maxRiskScore: 55,
      avgRiskScore: 30,
      maxExposureCost: 60,
      avgExposureCost: 35,
      highHazardSegments: 1,
      uncertainDrainageSegments: 2,
      staleDataSegments: 0,
      corroboratedSegments: 0,
      meetsScreeningCriteria: false,
      geometry: { type: 'LineString', coordinates: [[72.84, 19.01], [72.85, 19.05]] },
      warnings: [],
      turnHints: ['Via Milan Subway'],
    },
    comparison: {
      detourExtraKm: 0.7,
      detourExtraMins: 3,
      avoidedHighHazardSegments: 1,
      riskScoreReduction: 27,
      exposureCostReduction: 30,
    },
  };
}

test('cached route is returned only when origin, destination, vehicle, mode, and freshness match', async () => {
  const storage = createMemoryStorage();
  let nowMs = 1_700_000_000_000;
  const cache = createRouteCacheManager(storage, { now: () => nowMs, maxAgeMinutes: 30 });

  const reqA = {
    originLat: 19.0076,
    originLng: 72.8424,
    destLat: 19.0434,
    destLng: 72.8617,
    vehicleType: 'sedan',
    offlineMode: false,
    allowSimulated: false,
  };

  await cache.save(reqA, makeRoute(28));
  assert.ok(await storage.getItem(ROUTE_CACHE_KEY));
  assert.notEqual(buildRouteIdentityKey(reqA), buildRouteIdentityKey({ ...reqA, vehicleType: 'suv' }));

  nowMs += 5 * 60_000;
  const hit = await cache.load(reqA);
  assert.ok(hit);
  assert.equal(hit.isCached, true);
  assert.equal(hit.freshlyScreened, false);
  assert.equal(hit.ageMinutes, 5);
  assert.equal(hit.safeRouteFound, true);

  // Different destination -> must NOT return cached route
  assert.equal(await cache.load({ ...reqA, destLat: 19.1197 }), null);
  // Different origin -> must NOT return cached route
  assert.equal(await cache.load({ ...reqA, originLng: 72.88 }), null);
  // Different vehicle -> must NOT return cached route
  assert.equal(await cache.load({ ...reqA, vehicleType: 'two_wheeler' }), null);
  // Different offlineMode -> must NOT return cached route
  assert.equal(await cache.load({ ...reqA, offlineMode: true }), null);

  // Beyond maxAgeMinutes -> invalidates cleanly
  nowMs += 40 * 60_000;
  assert.equal(await cache.load(reqA), null);
});

test('mobile App.tsx loadData lifecycle stays bounded when telemetry updates with fresh objects', async () => {
  const webRoot = path.resolve(process.cwd(), '..', 'web');
  const req = createRequire(import.meta.url);
  const ts = req(path.join(webRoot, 'node_modules', 'typescript'));
  const React = req(path.join(webRoot, 'node_modules', 'react'));
  const { renderToStaticMarkup } = req(path.join(webRoot, 'node_modules', 'react-dom/server'));
  // Ensure React hooks inside App.tsx run without needing native renderer by loading App via TypeScript + minimal hook driver
  // Wait: React 19 createRoot needs DOM; verify using lightweight DOM shim + createRoot
  const { createRoot } = req(path.join(webRoot, 'node_modules', 'react-dom/client'));

  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const listeners = new Map();
  let win;
  let doc;
  function makeNode(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      style: {},
      children: [],
      childNodes: [],
      get ownerDocument() { return doc; },
      appendChild(c) {
        this.children.push(c);
        this.childNodes.push(c);
        c.parentNode = this;
        return c;
      },
      removeChild(c) {
        this.children = this.children.filter((x) => x !== c);
        this.childNodes = this.childNodes.filter((x) => x !== c);
        return c;
      },
      insertBefore(c) { return this.appendChild(c); },
      setAttribute() {},
      removeAttribute() {},
      addEventListener(t, fn) { listeners.set(t, fn); },
      removeEventListener(t) { listeners.delete(t); },
    };
  }
  doc = {
    nodeType: 9,
    activeElement: null,
    get defaultView() { return win; },
    createElement: makeNode,
    createElementNS: (_ns, t) => makeNode(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t), ownerDocument: doc }),
    createComment: (t) => ({ nodeType: 8, textContent: String(t), ownerDocument: doc }),
    visibilityState: 'visible',
    addEventListener(t, fn) { listeners.set(`doc:${t}`, fn); },
    removeEventListener(t) { listeners.delete(`doc:${t}`); },
  };
  win = {
    document: doc,
    HTMLIFrameElement: class HTMLIFrameElement {},
    addEventListener() {},
    removeEventListener() {},
    setInterval,
    clearInterval,
  };
  const rootEl = makeNode('div');
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = win;
  globalThis.document = doc;

  let hotspotsCalls = 0;
  let reportsCalls = 0;
  let intervalClears = 0;
  let appStateSubRemoved = false;

  const stubs = {
    react: React,
    'react-native': {
      Alert: { alert() {} },
      AppState: {
        addEventListener: () => ({
          remove: () => {
            appStateSubRemoved = true;
          },
        }),
      },
      Modal: ({ children }) => React.createElement('div', null, children),
      SafeAreaView: ({ children }) => React.createElement('div', null, children),
      StyleSheet: { create: (s) => s },
      Text: ({ children }) => React.createElement('span', null, children),
      TouchableOpacity: ({ children }) => React.createElement('button', null, children),
      View: ({ children }) => React.createElement('div', null, children),
    },
    'expo-status-bar': { StatusBar: () => null },
    'lucide-react-native': new Proxy({}, { get: () => () => null }),
    './src/screens/HomeScreen': () => null,
    './src/screens/MapNavigateScreen': () => null,
    './src/screens/CommunityScreen': () => null,
    './src/screens/AlertsScreen': () => null,
    './src/screens/HelpScreen': () => null,
    './src/screens/ReportHazardScreen': () => null,
    './src/lib/constants': { URBAN_PALETTE: { teal: '#176B70', textSecondary: '#627586', navy: '#102A43', mist: '#F8FAFB', border: '#DCE4E9' } },
    './src/lib/supabase': {
      supabase: {
        auth: {
          getSession: async () => ({ data: { session: { user: { email: 'citizen@example.com' }, access_token: 'mock-jwt' } } }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          signOut: async () => ({}),
        },
      },
    },
    './src/lib/api': {
      fetchMobileHotspots: async () => {
        hotspotsCalls += 1;
        // Return a brand-new telemetry object identity on every fetch
        return {
          telemetry: { provenance: { status: 'live' }, updatedAt: new Date().toISOString() },
          hotspots: [],
        };
      },
      fetchMobileReports: async () => {
        reportsCalls += 1;
        return [];
      },
      fetchMobilePublicIncidents: async () => [],
      fetchMobileIsolation: async () => null,
      submitMobileFloodReport: async () => ({}),
      upvoteMobileReport: async () => ({}),
      ensureMobileNotifySession: async () => ({ registered: false, activeDeviceCount: 0, devices: [], preferences: { notificationsEnabled: false, pushEnabled: false, subscribedWards: [], enabledCategories: [] } }),
      fetchMobileInbox: async () => ({ items: [], unreadCount: 0, total: 0, hasMore: false }),
      markMobileNotificationRead: async () => {},
      markAllMobileNotificationsRead: async () => ({ markedRead: 0 }),
      archiveMobileNotification: async () => {},
      updateMobileNotificationPreferences: async () => ({}),
    },
    './src/lib/pushNotifications': {
      configureForegroundPushHandler: () => {},
      attachMobileNotificationListeners: () => () => {},
      enableMobilePushNotifications: async () => ({ status: 'unavailable', registered: false }),
      disableMobilePushNotifications: async () => ({ status: 'revoked', revokedCount: 0 }),
    },
    './src/lib/offlineCache': {
      loadCachedHotspots: async () => ({ data: { telemetry: { provenance: { status: 'unavailable' } }, hotspots: [] }, cachedAt: null }),
      loadOfflineReportQueue: async () => [],
      loadReconciledReports: async () => [],
      saveCachedHotspots: async () => new Date().toISOString(),
      syncOfflineReportQueue: async () => ({ syncedCount: 0, remainingCount: 0, reconciled: [] }),
    },
  };

  const appPath = path.resolve(process.cwd(), 'App.tsx');
  const src = fs.readFileSync(appPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;

  const mod = new Module(appPath);
  const customRequire = (id) => {
    if (id in stubs) return stubs[id];
    return req(id);
  };
  mod.exports = {};
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, customRequire, mod);
  const AppComp = mod.exports.default;

  const origClear = globalThis.clearInterval;
  globalThis.clearInterval = (id) => {
    intervalClears += 1;
    return origClear(id);
  };

  let root;
  try {
    await React.act(async () => {
      root = createRoot(rootEl);
      root.render(React.createElement(AppComp));
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(hotspotsCalls, 1, 'Expected exactly 1 initial hotspots/telemetry fetch without infinite loop');
    assert.equal(reportsCalls, 1, 'Expected exactly 1 initial reports fetch without infinite loop');

    await React.act(async () => {
      root.unmount();
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(appStateSubRemoved, true);
    assert.ok(intervalClears >= 1);
  } finally {
    globalThis.clearInterval = origClear;
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
  }
});
