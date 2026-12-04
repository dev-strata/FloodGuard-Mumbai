import type {
  CitizenFloodReport,
  CrossingComparisonItem,
  HotspotStatus,
  RiskGridResponse,
  TelemetryCondition,
} from '@shared/types';

const DEMO_STORAGE_KEY = 'fg_dev_demo_preview';

/**
 * Strictly true ONLY in local Next.js development (`next dev`).
 * In production builds (`next build` / `next start`), Next.js inlines
 * `process.env.NODE_ENV` as `'production'`, making this unconditionally `false`.
 */
export function isDevDemoAvailable(): boolean {
  return process.env.NODE_ENV === 'development';
}

export function isSupabaseConfiguredClient(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function shouldShowLocalPreviewGateway(): boolean {
  return isDevDemoAvailable() && !isSupabaseConfiguredClient();
}

export function isDevDemoActive(): boolean {
  if (!isDevDemoAvailable() || typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get('demo') === '1') return true;
  return window.sessionStorage.getItem(DEMO_STORAGE_KEY) === '1';
}

export function enableDevDemoMode(): void {
  if (!isDevDemoAvailable() || typeof window === 'undefined') return;
  window.sessionStorage.setItem(DEMO_STORAGE_KEY, '1');
}

export function disableDevDemoMode(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(DEMO_STORAGE_KEY);
  const url = new URL(window.location.href);
  if (url.searchParams.has('demo')) {
    url.searchParams.delete('demo');
    window.history.replaceState({}, '', url.toString());
  }
}

const NOW_ISO = new Date().toISOString();

export const DEMO_TELEMETRY: TelemetryCondition = {
  rainfallMmHr: 18.4,
  rainfall1hMm: 18.4,
  rainfall6hMm: 46.2,
  rainfall24hMm: 92.0,
  forecastNext1hMm: 14.0,
  forecastNext6hMm: 52.5,
  tideHeightM: 4.15,
  seaLevelMslM: 1.6,
  tideTrend: 'rising',
  nextHighTideTime: '14:30 IST',
  nextHighTideHeightM: 4.35,
  tidalLockActive: true,
  drainageEfficiencyPct: 85,
  windSpeedKmh: 24.0,
  humidityPct: 89,
  rainfallAvailable: true,
  marineAvailable: true,
  partialAvailability: false,
  locationScope: 'Mumbai Demo Preview (Simulated)',
  dataQualityLevel: 'low',
  missingInputs: [
    'SIMULATED_SCENARIO_CORRELATION',
    'bmc_swd_pipe_capacity',
    'live_tide_gauge',
    'imperviousness_10m_lulc_raster',
  ],
  hourlyForecast6h: [
    { offsetHours: 0, label: 'NOW', timeIso: NOW_ISO, rainMm: 18.4, tideHeightM: 4.15, rainAvailable: true, tideAvailable: true },
    { offsetHours: 1, label: '+1H', timeIso: NOW_ISO, rainMm: 14.0, tideHeightM: 4.35, rainAvailable: true, tideAvailable: true },
    { offsetHours: 2, label: '+2H', timeIso: NOW_ISO, rainMm: 11.2, tideHeightM: 4.25, rainAvailable: true, tideAvailable: true },
    { offsetHours: 3, label: '+3H', timeIso: NOW_ISO, rainMm: 6.5, tideHeightM: 3.9, rainAvailable: true, tideAvailable: true },
    { offsetHours: 4, label: '+4H', timeIso: NOW_ISO, rainMm: 2.1, tideHeightM: 3.4, rainAvailable: true, tideAvailable: true },
    { offsetHours: 5, label: '+5H', timeIso: NOW_ISO, rainMm: 1.4, tideHeightM: 2.9, rainAvailable: true, tideAvailable: true },
  ],
  source: 'local-dev-demo-simulated',
  provenance: {
    status: 'simulated',
    source: 'local-dev-demo-simulated',
    licence: 'Local Dev Preview',
    fetchedAt: NOW_ISO,
    dataTimestamp: NOW_ISO,
    ageMinutes: 0,
    isFallback: true,
    isSimulated: true,
    note: 'Local development UI preview data: not live telemetry.',
  },
  updatedAt: NOW_ISO,
};

export const DEMO_HOTSPOTS: HotspotStatus[] = [
  {
    id: 'andheri_subway',
    name: 'Andheri Subway',
    ward: 'K/W',
    lat: 19.1197,
    lng: 72.8464,
    elevationM: 2.1,
    handProxyM: 1.1,
    imperviousnessProxyPct: 82,
    drainageCapacityKnown: false,
    nearMappedPumpingStation: true,
    pumpingStation: 'Andheri West Sump (Demo)',
    riskScore: 78,
    riskCategory: 'high',
    dataQualityLevel: 'low',
    confidence: 'low',
    missingInputs: ['bmc_swd_pipe_capacity'],
    modelVersion: 'v2.1-heuristic',
    evidenceStatus: 'corroborated',
    isSimulatedCorrelation: true,
    citizenReportedDepthCm: 35,
    severity: 'critical',
    tidalLockActive: true,
    citizenReportsCount: 2,
    recommendedAction: 'Demo Preview: Monitor Gokhale Bridge elevated connector',
  },
  {
    id: 'hindmata',
    name: 'Hindmata Junction',
    ward: 'F/S',
    lat: 19.0076,
    lng: 72.8424,
    elevationM: 2.4,
    handProxyM: 1.4,
    imperviousnessProxyPct: 84,
    drainageCapacityKnown: false,
    nearMappedPumpingStation: true,
    pumpingStation: 'Hindmata Pumping Station (Demo)',
    riskScore: 64,
    riskCategory: 'moderate',
    dataQualityLevel: 'low',
    confidence: 'low',
    missingInputs: ['bmc_swd_pipe_capacity'],
    modelVersion: 'v2.1-heuristic',
    evidenceStatus: 'reported',
    isSimulatedCorrelation: true,
    citizenReportedDepthCm: 20,
    severity: 'caution',
    tidalLockActive: false,
    citizenReportsCount: 1,
    recommendedAction: 'Demo Preview: Elevated Hindmata Flyover available in graph',
  },
];

export const DEMO_CROSSINGS: CrossingComparisonItem[] = [
  {
    id: 'andheri_subway',
    name: 'Andheri Subway',
    ward: 'K/W',
    lat: 19.1197,
    lng: 72.8464,
    riskScore: 78,
    riskCategory: 'high',
    evidenceStatus: 'corroborated',
    dataFreshness: 'simulated',
    alternativeAvailableInGraph: true,
    alternativeConnector: {
      edgeId: 'demo-gokhale-bridge',
      name: 'G K Gokhale Bridge',
      structureClass: 'bridge_deck',
      distanceM: 420,
      lat: 19.1185,
      lng: 72.8475,
      riskScore: 22,
      riskCategory: 'low',
    },
    alternativeNote: 'Lower Estimated Exposure Candidate (Alternative Elevated Connector)',
  },
  {
    id: 'milan_subway',
    name: 'Milan Subway',
    ward: 'H/W',
    lat: 19.0837,
    lng: 72.8407,
    riskScore: 72,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'simulated',
    alternativeAvailableInGraph: false,
    alternativeConnector: null,
    alternativeNote: 'Alternative connection unavailable in mapped graph.',
  },
];

export const DEMO_REPORTS: CitizenFloodReport[] = [
  {
    id: 'demo-rep-1',
    lat: 19.1197,
    lng: 72.8464,
    locationName: 'Andheri Subway Westbound Approach (Demo)',
    ward: 'K/W',
    hazardType: 'subway_flood',
    reportedDepthCm: 30,
    depthUnknown: false,
    severity: 'deep',
    description: 'Demo preview observation: ankle-to-tyre waterlogging near subway entrance.',
    vehicleStuck: false,
    upvotes: 2,
    evidenceStatus: 'corroborated',
    operationalStatus: 'active',
    verified: false,
    createdAt: NOW_ISO,
    expiresAt: NOW_ISO,
  },
];

export const DEMO_RISK_GRID: RiskGridResponse = {
  type: 'FeatureCollection',
  modelVersion: 'v2.1-heuristic',
  telemetry: DEMO_TELEMETRY,
  summary: {
    totalSegments: 2,
    safeCount: 0,
    cautionCount: 1,
    deepCount: 0,
    criticalCount: 1,
    tidalLockCorridors: 1,
    avgRiskScore: 71,
    uncertainDrainageSegments: 2,
    predictedOnlySegments: 1,
    observedOrCorroboratedSegments: 1,
    hardBlockedSegments: 0,
  },
  features: [],
};
