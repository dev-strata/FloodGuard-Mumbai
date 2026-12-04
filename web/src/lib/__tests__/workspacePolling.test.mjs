import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const req = createRequire(import.meta.url);
const webRoot = path.resolve(process.cwd());
const ts = req(path.join(webRoot, 'node_modules', 'typescript'));
const React = req(path.join(webRoot, 'node_modules', 'react'));
const { createRoot } = req(path.join(webRoot, 'node_modules', 'react-dom/client'));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function createDomHarness() {
  let fakeNowMs = 1_700_000_000_000;
  let nextTimerId = 1;
  const intervals = new Map();
  const visListeners = new Set();
  const origDateNow = Date.now;

  let doc;
  let win;
  function makeNode(tag, textContent = '') {
    const props = {};
    return {
      tagName: String(tag).toUpperCase(),
      nodeType: tag === '#text' ? 3 : tag === '#comment' ? 8 : 1,
      textContent,
      style: {},
      children: [],
      childNodes: [],
      attributes: new Map(),
      get options() { return this.children.filter((c) => c.tagName === 'OPTION'); },
      get length() { return this.tagName === 'SELECT' ? this.options.length : 0; },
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
      insertBefore(c, ref) {
        const idx = this.childNodes.indexOf(ref);
        if (idx === -1) return this.appendChild(c);
        this.childNodes.splice(idx, 0, c);
        this.children.splice(idx, 0, c);
        c.parentNode = this;
        return c;
      },
      setAttribute(k, v) {
        this.attributes.set(k, String(v));
      },
      removeAttribute(k) {
        this.attributes.delete(k);
      },
      addEventListener() {},
      removeEventListener() {},
      contains() { return false; },
      focus() {},
      props,
    };
  }

  function findButtons(node, out = []) {
    if (!node) return out;
    if (node.tagName === 'BUTTON') out.push(node);
    for (const c of node.childNodes || []) findButtons(c, out);
    return out;
  }

  function collectText(node) {
    if (!node) return '';
    if (node.nodeType === 3) return node.textContent || '';
    const childText = (node.childNodes || []).map(collectText).join(' ');
    return childText || node.textContent || '';
  }

  function clickDomButton(btn) {
    const propKey = Object.keys(btn).find((k) => k.startsWith('__reactProps$'));
    if (propKey && typeof btn[propKey]?.onClick === 'function') {
      btn[propKey].onClick({ preventDefault() {}, stopPropagation() {} });
      return true;
    }
    return false;
  }

  doc = {
    nodeType: 9,
    activeElement: null,
    get defaultView() { return win; },
    visibilityState: 'visible',
    createElement: (t) => makeNode(t),
    createElementNS: (_ns, t) => makeNode(t),
    createTextNode: (t) => makeNode('#text', String(t)),
    createComment: (t) => makeNode('#comment', String(t)),
    addEventListener(type, fn) {
      if (type === 'visibilitychange') visListeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'visibilitychange') visListeners.delete(fn);
    },
    body: makeNode('body'),
  };

  win = {
    document: doc,
    HTMLIFrameElement: class HTMLIFrameElement {},
    setInterval(fn, ms) {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    addEventListener() {},
    removeEventListener() {},
    location: { origin: 'http://localhost:3000', pathname: '/' },
  };

  Date.now = () => fakeNowMs;
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevLocal = globalThis.localStorage;
  globalThis.window = win;
  globalThis.document = doc;
  const lsMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
  };

  return {
    rootEl: makeNode('div'),
    intervals,
    visListeners,
    findButtons,
    collectText,
    clickDomButton,
    advanceTimeAndTickIntervals(ms) {
      fakeNowMs += ms;
      for (const { fn } of [...intervals.values()]) fn();
    },
    triggerVisibility(state, advanceMs = 6000) {
      fakeNowMs += advanceMs;
      doc.visibilityState = state;
      for (const fn of [...visListeners]) fn();
    },
    restore() {
      Date.now = origDateNow;
      globalThis.window = prevWin;
      globalThis.document = prevDoc;
      globalThis.localStorage = prevLocal;
    },
  };
}

function loadTsxModule(relPath, customStubs) {
  const fullPath = path.resolve(webRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;

  const mod = new Module(fullPath);
  const customRequire = (id) => {
    if (id in customStubs) return customStubs[id];
    if (id === 'react') return React;
    if (id === 'next/link') return ({ children }) => React.createElement('a', null, children);
    if (id === 'lucide-react') return new Proxy({}, { get: () => () => null });
    if (id === '@shared/constants') {
      return {
        MUMBAI_NEIGHBOURHOODS: [
          { id: 'colaba', name: 'Colaba', lat: 18.9067, lng: 72.8147 },
          { id: 'hindmata', name: 'Hindmata / Parel', lat: 19.0076, lng: 72.8424 },
          ...Array.from({ length: 8 }, (_, idx) => ({ id: `n-${idx}`, name: `Area ${idx}`, lat: 19.05, lng: 72.85 })),
        ],
        MUMBAI_HOSPITALS_META: [
          { id: 'kem', name: 'KEM Hospital', ward: 'F/S', lat: 19.0022, lng: 72.8414 },
        ],
        VEHICLE_PROFILES: [
          { id: 'ambulance', label: 'Ambulance' },
          { id: 'sedan', label: 'Sedan' },
        ],
        WATERLOGGING_DEPTH_GUIDE: [],
      };
    }
    return req(id);
  };
  mod.exports = {};
  const fn = new Function('exports', 'require', 'module', transpiled);
  fn(mod.exports, customRequire, mod);
  return mod.exports;
}

function makeFreshApiStubs(opts = {}) {
  const counts = {
    riskGrid: 0,
    hotspots: 0,
    reports: 0,
    adminReports: 0,
    incidents: 0,
    session: 0,
  };

  const makeTelemetry = () => ({
    rainfallMmHr: 12.0,
    rainfall1hMm: 12.0,
    rainfall6hMm: 20.0,
    rainfall24hMm: 45.0,
    forecastNext1hMm: 4.0,
    forecastNext6hMm: 18.0,
    tideHeightM: 3.1,
    tideTrend: 'low',
    nextHighTideTime: '14:00 IST',
    nextHighTideHeightM: 3.4,
    tidalLockActive: false,
    drainageEfficiencyPct: 85,
    rainfallAvailable: true,
    marineAvailable: true,
    source: 'open-meteo-live',
    provenance: { status: 'live', source: 'open-meteo-live', licence: 'CC BY 4.0', fetchedAt: new Date().toISOString(), dataTimestamp: new Date().toISOString(), ageMinutes: 0, isFallback: false, isSimulated: false },
    updatedAt: new Date().toISOString(),
    windSpeedKmh: 14,
    humidityPct: 82,
  });

  const makeReports = () => [
    {
      id: 'rep-1',
      lat: 19.0076,
      lng: 72.8424,
      locationName: 'Hindmata Junction',
      ward: 'F/S',
      hazardType: 'waterlogging',
      reportedDepthCm: 25,
      depthUnknown: false,
      severity: 'deep',
      description: 'Knee deep water',
      vehicleStuck: false,
      upvotes: 1,
      evidenceStatus: 'reported',
      operationalStatus: 'active',
      verified: false,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    },
    {
      id: 'rep-2',
      lat: 19.0837,
      lng: 72.8407,
      locationName: 'SV Road Santacruz',
      ward: 'H/W',
      hazardType: 'road_closure',
      reportedDepthCm: null,
      depthUnknown: true,
      severity: 'caution',
      description: 'Road closed by traffic police',
      vehicleStuck: false,
      upvotes: 2,
      evidenceStatus: 'corroborated',
      operationalStatus: 'active',
      verified: false,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
    },
  ];

  const makeIncidents = () => [
    {
      id: 'inc-1',
      title: 'Subway Pump Deployment',
      locationName: 'Andheri Subway',
      ward: 'K/W',
      lat: 19.1197,
      lng: 72.8464,
      severity: 'high',
      triggerReason: 'Deep waterlogging',
      evidenceClassification: 'corroborated',
      dataFreshness: 'live',
      linkedReportIds: ['rep-1'],
      linkedSensorIds: [],
      assignedTask: 'Pump dispatch',
      assignedTeam: 'Unit A',
      operatorNotes: '',
      status: 'reviewing',
      statusHistory: [{ status: 'new', timestamp: new Date().toISOString(), actor: 'civic_operator' }],
      isSimulated: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'inc-2',
      title: 'Road Barricade',
      locationName: 'SV Road',
      ward: 'H/W',
      lat: 19.0837,
      lng: 72.8407,
      severity: 'severe',
      triggerReason: 'Verified barricade',
      evidenceClassification: 'verified',
      dataFreshness: 'live',
      linkedReportIds: ['rep-2'],
      linkedSensorIds: [],
      assignedTask: 'Divert traffic',
      assignedTeam: 'Unit B',
      operatorNotes: '',
      status: 'assigned',
      statusHistory: [{ status: 'new', timestamp: new Date().toISOString(), actor: 'civic_operator' }],
      isSimulated: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ];

  class ApiError extends Error {
    constructor(msg, status) {
      super(msg);
      this.status = status;
    }
  }

  const api = {
    ApiError,
    fetchOperatorSession: async () => {
      counts.session += 1;
      return { authenticated: true, configured: true, expiresAt: '2099-01-01T00:00:00Z' };
    },
    fetchSystemHealth: async () => ({
      status: 'ok',
      degraded: false,
      service: 'floodguard-mumbai-backend',
      appEnv: 'development',
      operatorAuthConfigured: true,
      expectedWorkers: 1,
      nodes: 1183,
      edges: 1968,
      graphLoaded: true,
      dbReadFailures: 0,
      dbWriteFailures: 0,
      hotspots: 12,
      hospitals: 10,
      persistence: { mode: 'local', supabaseConfigured: false, degraded: false, dbReadFailures: 0, dbWriteFailures: 0 },
    }),
    fetchRiskGrid: async () => {
      counts.riskGrid += 1;
      if (opts.failRiskGrid) throw new ApiError('Service Unavailable', 503);
      return {
        type: 'FeatureCollection',
        modelVersion: 'v2.1-heuristic',
        telemetry: makeTelemetry(),
        summary: { totalSegments: 0, safeCount: 0, cautionCount: 0, deepCount: 0, criticalCount: 0, tidalLockCorridors: 0, avgRiskScore: 0, uncertainDrainageSegments: 0, predictedOnlySegments: 0, observedOrCorroboratedSegments: 0 },
        features: [],
      };
    },
    fetchHotspots: async () => {
      counts.hotspots += 1;
      return { telemetry: makeTelemetry(), hotspots: [] };
    },
    fetchReports: async () => {
      counts.reports += 1;
      return makeReports();
    },
    fetchAdminReports: async () => {
      counts.adminReports += 1;
      return { reports: makeReports(), simulatedCorrelations: [] };
    },
    fetchIncidents: async () => {
      counts.incidents += 1;
      return makeIncidents();
    },
    fetchPublicIncidents: async () => [],
    fetchMedicalIsolation: async () => ({
      telemetry: makeTelemetry(),
      screeningThresholdRisk: 64,
      populationSource: 'WorldPop',
      populationMethodology: 'Heuristic',
      disclaimer: 'Software screening only',
      summary: {
        totalHospitals: 1,
        accessibleHospitals: 1,
        restrictedHospitals: 0,
        isolatedHospitals: 0,
        isolatedZonesCount: 0,
        estimatedCitizensInDelayedZones: 0,
        recommendedStandbyAmbulances: 0,
      },
      hospitals: [],
      isolationZones: [],
      standbyPins: [],
    }),
    fetchSimulatedSensors: async () => ({ sensors: [], simulatedCorrelations: [] }),
    fetchCivicPlaybook: async () => ({ actions: [], readinessScore: 80 }),
    fetchFloodArchive: async () => ({ events: [] }),
    fetchEvaluationMetrics: async () => ({ outcomesCount: 0, brierScore: null }),
    fetchAuditLog: async () => ({ entries: [] }),
    fetchExplain: async () => ({}),
    trackCitizenReports: async () => [],
    submitCitizenReportWithMeta: async () => ({}),
    upvoteCitizenReport: async () => ({}),
    calculateSafeRoute: async () => ({}),
    loginOperator: async () => ({ authenticated: true }),
    logoutOperator: async () => ({}),
    formatOperatorAuthError: () => 'Invalid operator passcode.',
    transitionCitizenReport: async (id) => ({ ...makeReports()[0], id, evidenceStatus: 'verified' }),
    transitionIncident: async (id) => ({ ...makeIncidents()[0], id, status: 'acknowledged' }),
    createIncident: async () => makeIncidents()[0],
    compareWhatIfScenario: async () => ({}),
    ingestSimulatedSensor: async () => ({}),
    clearSimulatedSensors: async () => ({}),
    recordPlaybookAssessment: async () => ({}),
    initNotificationSession: async () => ({
      registered: false,
      activeDeviceCount: 0,
      devices: [],
      preferences: {
        notificationsEnabled: false,
        pushEnabled: false,
        subscribedWards: [],
        enabledCategories: [],
      },
    }),
    fetchCitizenInbox: async () => ({ items: [], unreadCount: 0, total: 0, hasMore: false }),
    fetchOperatorNotifications: async () => ({ items: [], unreadCount: 0, total: 0, hasMore: false }),
    fetchNotificationDeliveriesAudit: async () => ({ notifications: [], deliveries: [], deliverySummary: {} }),
  };

  return { counts, api };
}

function buildWorkspaceStubs(pollingMod, api) {
  const primStub = {
    ConfirmDialog: () => null,
    EmptyState: () => null,
    ErrorBanner: ({ message }) => React.createElement('div', null, message),
    FreshnessIndicator: () => null,
    LoadingSkeleton: () => null,
    MapLegendPanel: () => null,
    MetricCard: ({ label, value }) => React.createElement('div', null, `${label}:${value}`),
    OfflineBanner: () => null,
    SectionHeader: ({ title }) => React.createElement('h2', null, title),
    StatusBadge: () => null,
    ToastNotice: () => null,
    evidenceToBadgeTone: () => 'reported',
    severityToBadgeTone: () => 'caution',
    telemetryToBadgeTone: () => 'live',
  };
  return {
    '@/lib/api': api,
    '@/lib/useWorkspacePolling': pollingMod,
    '@/lib/useTabHistory': { useTabHistory: (def) => React.useState(def) },
    '@/lib/supabase': {
      subscribeToLiveReports: () => () => {},
      supabase: {
        auth: {
          getSession: async () => ({
            data: { session: { user: { email: 'citizen@example.com' }, access_token: 'mock-jwt' } },
          }),
          onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
          signOut: async () => ({}),
        },
      },
    },
    '@/lib/citizenStorage': {
      formatRelativeIstTime: () => 'just now',
      loadCitizenPrefs: () => ({ neighbourhoodId: 'hindmata', savedPlaces: [] }),
      loadConfirmedReportIds: () => [],
      loadSubmittedReports: () => [],
      loadWebOfflineQueue: () => [],
      markReportConfirmedLocally: () => [],
      recordSubmittedReport: () => {},
      saveCitizenPrefs: () => {},
      saveWebOfflineQueue: () => [],
    },
    '@/components/weather/WeatherSummaryCard': () => null,
    '@/components/MapCanvas': Object.assign(() => null, { DEFAULT_LAYER_VISIBILITY: {} }),
    '@/components/ExplainPopup': () => null,
    '@/components/ReportFloodModal': () => null,
    '@/components/StormSimulator': () => null,
    '@/components/CivicPlaybookPanel': () => null,
    '@/components/EvaluationPanel': () => null,
    '@/components/operator/OperatorShell': ({ children, navItems, onSelectTab }) =>
      React.createElement(
        'div',
        null,
        (navItems || []).map((n) =>
          React.createElement('button', { key: n.id, type: 'button', onClick: () => onSelectTab(n.id) }, n.label)
        ),
        children
      ),
    '@/components/ui/Primitives': primStub,
    '@/components/citizen/CitizenHomeTab': () => null,
    '@/components/citizen/CitizenTravelTab': () => null,
    '@/components/citizen/CitizenCommunityTab': () => null,
    '@/components/citizen/CitizenAlertsTab': () => null,
    '@/components/citizen/CitizenHelpTab': () => null,
    '@/components/notifications/NotificationCentre': { NotificationBell: () => null },
  };
}

test('CitizenWorkspace polling stays strictly bounded over intervals, tab visibility, failures, and unmount', async () => {
  const dom = createDomHarness();
  try {
    const pollingMod = loadTsxModule('src/lib/useWorkspacePolling.ts', {});
    const { counts, api } = makeFreshApiStubs();
    const { default: CitizenWorkspace } = loadTsxModule(
      'src/components/citizen/CitizenWorkspace.tsx',
      buildWorkspaceStubs(pollingMod, api)
    );

    const root = createRoot(dom.rootEl);
    await React.act(async () => {
      root.render(React.createElement(CitizenWorkspace));
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(counts.riskGrid, 1, 'Expected 1 initial fetch on Citizen mount');

    // Hidden tab does NOT fetch on interval ticks
    dom.triggerVisibility('hidden', 1000);
    await React.act(async () => {
      dom.advanceTimeAndTickIntervals(45000);
      await new Promise((r) => setTimeout(r, 10));
    });
    assert.equal(counts.riskGrid, 1, 'Hidden tab must pause polling');

    // Returning to visible resumes with 1 refresh
    await React.act(async () => {
      dom.triggerVisibility('visible', 6000);
      await new Promise((r) => setTimeout(r, 20));
    });
    assert.equal(counts.riskGrid, 2);

    // 2 visible 45s polling intervals -> exactly +2 fetches
    await React.act(async () => {
      dom.advanceTimeAndTickIntervals(45000);
      await new Promise((r) => setTimeout(r, 15));
      dom.advanceTimeAndTickIntervals(45000);
      await new Promise((r) => setTimeout(r, 15));
    });
    assert.equal(counts.riskGrid, 4);

    // Unmount cleans up all intervals and visibility listeners
    await React.act(async () => {
      root.unmount();
    });
    assert.equal(dom.intervals.size, 0);
    assert.equal(dom.visListeners.size, 0);
  } finally {
    dom.restore();
  }
});

test('CivicWorkspace and EmergencyWorkspace do NOT loop on fresh response objects, selection changes, or API errors', async () => {
  const dom = createDomHarness();
  try {
    const pollingMod = loadTsxModule('src/lib/useWorkspacePolling.ts', {});

    // 1. CivicWorkspace (/admin) with 2 reports & 2 incidents + sim=false
    const civicState = makeFreshApiStubs();
    const { default: CivicWorkspace } = loadTsxModule(
      'src/components/civic/CivicWorkspace.tsx',
      buildWorkspaceStubs(pollingMod, civicState.api)
    );
    const root1 = createRoot(dom.rootEl);
    await React.act(async () => {
      root1.render(React.createElement(CivicWorkspace));
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(civicState.counts.riskGrid, 1, 'CivicWorkspace must NOT enter infinite refresh loop on fresh objects');
    assert.equal(civicState.counts.adminReports, 1);

    // Switch to Triage & Verification tabs and change selected incident/report manually -> 0 extra fetches
    const triageBtn = dom.findButtons(dom.rootEl).find((b) => dom.collectText(b).includes('Triage'));
    assert.ok(triageBtn);
    await React.act(async () => {
      dom.clickDomButton(triageBtn);
      await new Promise((r) => setTimeout(r, 15));
    });
    const incButtons = dom.findButtons(dom.rootEl).filter((b) => dom.collectText(b).includes('inc-'));
    assert.ok(incButtons.length >= 2);
    await React.act(async () => {
      dom.clickDomButton(incButtons[1]);
      await new Promise((r) => setTimeout(r, 25));
    });
    const verBtn = dom.findButtons(dom.rootEl).find((b) => dom.collectText(b).includes('Verification'));
    assert.ok(verBtn);
    await React.act(async () => {
      dom.clickDomButton(verBtn);
      await new Promise((r) => setTimeout(r, 15));
    });
    const repButtons = dom.findButtons(dom.rootEl).filter((b) => dom.collectText(b).includes('SV Road Santacruz'));
    assert.ok(repButtons.length >= 1);
    await React.act(async () => {
      dom.clickDomButton(repButtons[0]);
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(civicState.counts.riskGrid, 1, 'Selecting an incident or report in CivicWorkspace must NOT trigger re-fetches');

    // One 45s polling interval -> exactly +1 refresh
    await React.act(async () => {
      dom.advanceTimeAndTickIntervals(45000);
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(civicState.counts.riskGrid, 2);

    await React.act(async () => {
      root1.unmount();
    });
    assert.equal(dom.intervals.size, 0);
    assert.equal(dom.visListeners.size, 0);

    // 2. EmergencyWorkspace (/dispatch) with incident selected -> bounded fetching + cleanup
    const emerState = makeFreshApiStubs();
    const { default: EmergencyWorkspace } = loadTsxModule(
      'src/components/emergency/EmergencyWorkspace.tsx',
      buildWorkspaceStubs(pollingMod, emerState.api)
    );
    const root2 = createRoot(dom.rootEl);
    await React.act(async () => {
      root2.render(React.createElement(EmergencyWorkspace));
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(emerState.counts.riskGrid, 1);

    const dispIncTab = dom.findButtons(dom.rootEl).find((b) => dom.collectText(b).includes('Incidents'));
    assert.ok(dispIncTab);
    await React.act(async () => {
      dom.clickDomButton(dispIncTab);
      await new Promise((r) => setTimeout(r, 15));
    });
    const dispIncBtns = dom.findButtons(dom.rootEl).filter((b) => dom.collectText(b).includes('inc-'));
    assert.ok(dispIncBtns.length >= 2);
    await React.act(async () => {
      dom.clickDomButton(dispIncBtns[0]);
      await new Promise((r) => setTimeout(r, 25));
      dom.clickDomButton(dispIncBtns[1]);
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(emerState.counts.riskGrid, 1, 'Selecting incidents in EmergencyWorkspace must NOT trigger infinite refresh loop');

    await React.act(async () => {
      dom.advanceTimeAndTickIntervals(30000);
      await new Promise((r) => setTimeout(r, 25));
    });
    assert.equal(emerState.counts.riskGrid, 2);

    await React.act(async () => {
      root2.unmount();
    });
    assert.equal(dom.intervals.size, 0);

    // 3. Failing API request does NOT cause uncontrolled retry loop
    const failState = makeFreshApiStubs({ failRiskGrid: true });
    const { default: FailCitizen } = loadTsxModule(
      'src/components/citizen/CitizenWorkspace.tsx',
      buildWorkspaceStubs(pollingMod, failState.api)
    );
    const root3 = createRoot(dom.rootEl);
    await React.act(async () => {
      root3.render(React.createElement(FailCitizen));
      await new Promise((r) => setTimeout(r, 40));
    });
    assert.equal(failState.counts.riskGrid, 1, 'Failed request must NOT trigger immediate retry storm');
    await React.act(async () => {
      root3.unmount();
    });
    assert.equal(dom.intervals.size, 0);
  } finally {
    dom.restore();
  }
});
