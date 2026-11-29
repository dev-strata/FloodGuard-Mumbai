import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  CitizenFloodReport,
  CreateReportPayload,
  HotspotsResponse,
  RouteResponse,
} from '../../../shared/types';
import {
  createOfflineReportQueueManager,
  generateClientReportId,
  type QueuedFloodReport,
  type ReconciledReportEntry,
  type SubmitReportSyncResult,
  type SyncQueueOutcome,
} from './offlineQueueCore';

const HOTSPOTS_CACHE_KEY = 'floodguard:last_hotspots_v2';
const ROUTE_CACHE_KEY = 'floodguard:last_route_v2';

export { generateClientReportId };
export type { QueuedFloodReport, ReconciledReportEntry, SubmitReportSyncResult, SyncQueueOutcome };

export interface CachedHotspotsSnapshot {
  data: HotspotsResponse;
  cachedAt: string;
  isBuiltInFallback: boolean;
}

const queueManager = createOfflineReportQueueManager(AsyncStorage);

export function buildFallbackHotspotsSnapshot(): CachedHotspotsSnapshot {
  const capturedAt = new Date().toISOString();
  return {
    cachedAt: capturedAt,
    isBuiltInFallback: true,
    data: {
      telemetry: {
        rainfallMmHr: 96.5,
        rainfall1hMm: 96.5,
        rainfall6hMm: 185.0,
        rainfall24hMm: 248.0,
        forecastNext1hMm: 72.0,
        forecastNext6hMm: 210.0,
        tideHeightM: 4.68,
        tideTrend: 'peak',
        nextHighTideTime: 'High tide window',
        nextHighTideHeightM: 4.74,
        tidalLockActive: true,
        drainageEfficiencyPct: 62,
        source: 'cached-monsoon-fallback',
        provenance: {
          status: 'offline',
          source: 'cached-monsoon-fallback',
          sourceType: 'Offline Monsoon Scenario Baseline',
          measurementType: 'Synthetic scenario baseline (not live sensor or NWP output)',
          licence: 'Deterministic Offline Fallback Baseline (Not Live Telemetry)',
          fetchedAt: capturedAt,
          dataTimestamp: null,
          snapshotCreatedAt: capturedAt,
          ageMinutes: null,
          timestampValid: true,
          isFallback: true,
          isSimulated: false,
          note: 'Built-in offline fallback baseline (no live weather or sensor feed).',
        },
        updatedAt: capturedAt,
        windSpeedKmh: 44,
        humidityPct: 96,
      },
      hotspots: [
        {
          id: 'andheri_subway',
          name: 'Andheri Subway (Andheri West)',
          ward: 'K/W',
          lat: 19.1197,
          lng: 72.8464,
          elevationM: 6.0,
          handProxyM: 1.5,
          imperviousnessProxyPct: 84,
          drainageCapacityKnown: false,
          nearMappedPumpingStation: true,
          pumpingStation: 'Mogara & Andheri Sump',
          riskScore: 84,
          riskCategory: 'severe',
          dataQualityLevel: 'low',
          confidence: 'low',
          missingInputs: ['live_weather_observation', 'local_swd_drainage_capacity'],
          modelVersion: 'v2.1-heuristic',
          evidenceStatus: 'predicted_risk',
          isSimulatedCorrelation: false,
          severity: 'critical',
          tidalLockActive: true,
          citizenReportsCount: 0,
          recommendedAction: 'Use Gokhale Bridge / Captain Gore Flyover.',
        },
        {
          id: 'milan_subway',
          name: 'Milan Subway (Santacruz West)',
          ward: 'H/W',
          lat: 19.0837,
          lng: 72.8407,
          elevationM: 5.5,
          handProxyM: 1.6,
          imperviousnessProxyPct: 82,
          drainageCapacityKnown: false,
          nearMappedPumpingStation: true,
          pumpingStation: 'Milan Subway Sump',
          riskScore: 79,
          riskCategory: 'severe',
          dataQualityLevel: 'low',
          confidence: 'low',
          missingInputs: ['live_weather_observation', 'local_swd_drainage_capacity'],
          modelVersion: 'v2.1-heuristic',
          evidenceStatus: 'predicted_risk',
          isSimulatedCorrelation: false,
          severity: 'critical',
          tidalLockActive: true,
          citizenReportsCount: 0,
          recommendedAction: 'Detour via Milan Rail Overbridge (ROB).',
        },
        {
          id: 'hindmata',
          name: 'Hindmata Junction (Dadar East)',
          ward: 'F/S',
          lat: 19.0076,
          lng: 72.8424,
          elevationM: 5.2,
          handProxyM: 2.1,
          imperviousnessProxyPct: 87,
          drainageCapacityKnown: false,
          nearMappedPumpingStation: true,
          pumpingStation: 'Britannia Underground Sump',
          riskScore: 72,
          riskCategory: 'high',
          dataQualityLevel: 'low',
          confidence: 'low',
          missingInputs: ['live_weather_observation', 'local_swd_drainage_capacity'],
          modelVersion: 'v2.1-heuristic',
          evidenceStatus: 'predicted_risk',
          isSimulatedCorrelation: false,
          severity: 'critical',
          tidalLockActive: true,
          citizenReportsCount: 0,
          recommendedAction: 'Take Dadar TT Flyover bypass.',
        },
      ],
    },
  };
}

export async function saveCachedHotspots(data: HotspotsResponse): Promise<string> {
  const cachedAt = new Date().toISOString();
  const payload: CachedHotspotsSnapshot = {
    data,
    cachedAt,
    isBuiltInFallback: false,
  };
  try {
    await AsyncStorage.setItem(HOTSPOTS_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors
  }
  return cachedAt;
}

export async function loadCachedHotspots(): Promise<CachedHotspotsSnapshot> {
  try {
    const raw = await AsyncStorage.getItem(HOTSPOTS_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedHotspotsSnapshot;
      if (parsed?.data?.hotspots && parsed?.cachedAt) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return buildFallbackHotspotsSnapshot();
}

export async function saveCachedRoute(data: RouteResponse): Promise<void> {
  try {
    await AsyncStorage.setItem(
      ROUTE_CACHE_KEY,
      JSON.stringify({ data, cachedAt: new Date().toISOString() })
    );
  } catch {
    // ignore
  }
}

export async function loadCachedRoute(): Promise<RouteResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(ROUTE_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { data?: RouteResponse };
      return parsed.data || null;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function loadOfflineReportQueue(): Promise<QueuedFloodReport[]> {
  return queueManager.loadQueue();
}

export async function loadReconciledReports(): Promise<ReconciledReportEntry[]> {
  return queueManager.loadReconciled();
}

export async function enqueueOfflineReport(
  payload: CreateReportPayload
): Promise<QueuedFloodReport[]> {
  return queueManager.enqueue(payload);
}

export async function removeQueuedReport(clientReportId: string): Promise<QueuedFloodReport[]> {
  return queueManager.remove(clientReportId);
}

export async function syncOfflineReportQueue(
  submitFn: (payload: CreateReportPayload) => Promise<SubmitReportSyncResult | CitizenFloodReport>,
  opts?: { force?: boolean }
): Promise<SyncQueueOutcome> {
  return queueManager.sync(submitFn, opts);
}
