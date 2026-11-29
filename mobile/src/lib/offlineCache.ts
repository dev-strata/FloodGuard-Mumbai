import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  CitizenFloodReport,
  CreateReportPayload,
  HotspotsResponse,
  RouteResponse,
} from '../../../shared/types';

const HOTSPOTS_CACHE_KEY = 'floodguard:last_hotspots_v2';
const ROUTE_CACHE_KEY = 'floodguard:last_route_v2';
const REPORT_QUEUE_KEY = 'floodguard:offline_report_queue_v1';

export interface CachedHotspotsSnapshot {
  data: HotspotsResponse;
  cachedAt: string;
  isBuiltInFallback: boolean;
}

export interface QueuedFloodReport {
  clientReportId: string;
  payload: CreateReportPayload;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export function generateClientReportId(): string {
  const rand = (len: number) =>
    Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${rand(8)}-${rand(4)}-4${rand(3)}-8${rand(3)}-${rand(12)}`;
}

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
          licence: 'Deterministic Offline Fallback Baseline (Not Live Telemetry)',
          fetchedAt: capturedAt,
          dataTimestamp: capturedAt,
          ageMinutes: 0,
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
          handM: 1.5,
          imperviousPct: 84,
          drainageDataKnown: true,
          twi: 12.8,
          pumpingStation: 'Mogara & Andheri Sump',
          riskScore: 84,
          riskCategory: 'severe',
          confidence: 'low',
          missingInputs: ['live_weather_observation'],
          modelVersion: 'v2.0-heuristic',
          evidenceStatus: 'predicted_risk',
          depthCm: 58,
          severity: 'critical',
          tidalLockActive: true,
          drainageRecoveryMins: 160,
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
          handM: 1.6,
          imperviousPct: 82,
          drainageDataKnown: true,
          twi: 12.6,
          pumpingStation: 'Milan Subway Sump',
          riskScore: 79,
          riskCategory: 'severe',
          confidence: 'low',
          missingInputs: ['live_weather_observation'],
          modelVersion: 'v2.0-heuristic',
          evidenceStatus: 'predicted_risk',
          depthCm: 52,
          severity: 'critical',
          tidalLockActive: true,
          drainageRecoveryMins: 145,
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
          handM: 2.1,
          imperviousPct: 87,
          drainageDataKnown: true,
          twi: 11.8,
          pumpingStation: 'Britannia Underground Sump',
          riskScore: 72,
          riskCategory: 'high',
          confidence: 'low',
          missingInputs: ['live_weather_observation'],
          modelVersion: 'v2.0-heuristic',
          evidenceStatus: 'predicted_risk',
          depthCm: 42,
          severity: 'critical',
          tidalLockActive: true,
          drainageRecoveryMins: 110,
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
  try {
    const raw = await AsyncStorage.getItem(REPORT_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as QueuedFloodReport[]) : [];
  } catch {
    return [];
  }
}

async function persistOfflineReportQueue(items: QueuedFloodReport[]): Promise<void> {
  try {
    await AsyncStorage.setItem(REPORT_QUEUE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}

export async function enqueueOfflineReport(
  payload: CreateReportPayload
): Promise<QueuedFloodReport[]> {
  const queue = await loadOfflineReportQueue();
  const clientReportId = payload.clientReportId || generateClientReportId();
  if (queue.some((q) => q.clientReportId === clientReportId)) {
    return queue;
  }
  const next: QueuedFloodReport[] = [
    ...queue,
    {
      clientReportId,
      payload: { ...payload, clientReportId },
      queuedAt: new Date().toISOString(),
      attempts: 0,
    },
  ];
  await persistOfflineReportQueue(next);
  return next;
}

export async function removeQueuedReport(clientReportId: string): Promise<QueuedFloodReport[]> {
  const queue = await loadOfflineReportQueue();
  const next = queue.filter((q) => q.clientReportId !== clientReportId);
  await persistOfflineReportQueue(next);
  return next;
}

export async function syncOfflineReportQueue(
  submitFn: (payload: CreateReportPayload) => Promise<CitizenFloodReport>
): Promise<{ syncedCount: number; remainingCount: number; lastError?: string }> {
  const queue = await loadOfflineReportQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  let syncedCount = 0;
  let lastError: string | undefined;
  const remaining: QueuedFloodReport[] = [];

  for (const item of queue) {
    try {
      await submitFn({ ...item.payload, clientReportId: item.clientReportId });
      syncedCount += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync error';
      // HTTP 409 means identical coordinate/report already exists server-side; reconcile cleanly
      if (msg.includes('HTTP 409')) {
        syncedCount += 1;
      } else {
        lastError = msg;
        remaining.push({
          ...item,
          attempts: item.attempts + 1,
          lastError: msg,
        });
      }
    }
  }

  await persistOfflineReportQueue(remaining);
  return { syncedCount, remainingCount: remaining.length, lastError };
}
