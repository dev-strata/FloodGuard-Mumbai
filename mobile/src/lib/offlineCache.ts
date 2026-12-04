import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  CitizenFloodReport,
  CreateReportPayload,
  HotspotsResponse,
  RouteRequest,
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
import { createRouteCacheManager, type CachedRouteEntry } from './routeCacheCore';

const HOTSPOTS_CACHE_KEY = 'floodguard:last_hotspots_v2';

export { generateClientReportId };
export type {
  CachedRouteEntry,
  QueuedFloodReport,
  ReconciledReportEntry,
  SubmitReportSyncResult,
  SyncQueueOutcome,
};

export interface CachedHotspotsSnapshot {
  data: HotspotsResponse;
  cachedAt: string;
  isBuiltInFallback: boolean;
}

const queueManager = createOfflineReportQueueManager(AsyncStorage);
const routeCacheManager = createRouteCacheManager(AsyncStorage);

export function buildFallbackHotspotsSnapshot(): CachedHotspotsSnapshot {
  const capturedAt = new Date().toISOString();
  return {
    cachedAt: capturedAt,
    isBuiltInFallback: true,
    data: {
      telemetry: {
        rainfallMmHr: null,
        rainfall1hMm: null,
        rainfall6hMm: null,
        rainfall24hMm: null,
        forecastNext1hMm: null,
        forecastNext6hMm: null,
        tideHeightM: null,
        seaLevelMslM: null,
        tideTrend: 'unavailable',
        nextHighTideTime: 'Unavailable',
        nextHighTideHeightM: null,
        tidalLockActive: false,
        drainageEfficiencyPct: 85,
        rainfallAvailable: false,
        marineAvailable: false,
        partialAvailability: false,
        locationScope: 'Greater Mumbai city reference coordinates (modelled grid, not ward-level station gauge)',
        source: 'unavailable',
        provenance: {
          status: 'unavailable',
          source: 'unavailable',
          sourceType: 'none',
          measurementType: 'unavailable',
          licence: 'No live or cached telemetry available locally',
          fetchedAt: null,
          dataTimestamp: null,
          snapshotCreatedAt: capturedAt,
          ageMinutes: null,
          timestampValid: false,
          isFallback: true,
          isSimulated: false,
          note: 'No live or cached weather snapshot available locally — zero synthetic rainfall substituted.',
        },
        updatedAt: capturedAt,
        windSpeedKmh: null,
        humidityPct: null,
      },
      hotspots: [],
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

export async function saveCachedRoute(
  requestParams: RouteRequest,
  data: RouteResponse
): Promise<void> {
  await routeCacheManager.save(requestParams, data);
}

export async function loadCachedRoute(
  requestParams: RouteRequest,
  opts?: { maxAgeMinutes?: number }
): Promise<CachedRouteEntry | null> {
  return routeCacheManager.load(requestParams, opts);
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
