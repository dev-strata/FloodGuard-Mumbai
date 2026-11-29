import AsyncStorage from '@react-native-async-storage/async-storage';
import type { HotspotsResponse, RouteResponse } from '../../../shared/types';

const HOTSPOTS_CACHE_KEY = 'floodguard:last_hotspots_v1';
const ROUTE_CACHE_KEY = 'floodguard:last_route_v1';

export const DETERMINISTIC_OFFLINE_HOTSPOTS: HotspotsResponse = {
  telemetry: {
    rainfallMmHr: 96.5,
    rainfall1hMm: 96.5,
    rainfall6hMm: 185.0,
    rainfall24hMm: 248.0,
    forecastNext1hMm: 72.0,
    forecastNext6hMm: 210.0,
    tideHeightM: 4.68,
    tideTrend: 'peak',
    nextHighTideTime: '14:25 IST',
    nextHighTideHeightM: 4.74,
    tidalLockActive: true,
    drainageEfficiencyPct: 62,
    source: 'cached-monsoon-fallback',
    provenance: {
      status: 'offline',
      source: 'cached-monsoon-fallback',
      licence: 'Deterministic Synthetic Monsoon Snapshot (Offline Demo Only)',
      fetchedAt: '2026-07-26T14:15:00+05:30',
      dataTimestamp: '2026-07-26T14:15:00+05:30',
      ageMinutes: 0,
      isFallback: true,
      isSimulated: false,
      note: 'Offline cached mobile monsoon snapshot.',
    },
    updatedAt: '2026-07-26T14:15:00+05:30',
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
      elevationM: 1.5,
      twi: 12.8,
      pumpingStation: 'Mogara & Andheri Sump',
      depthCm: 58,
      severity: 'critical',
      tidalLockActive: true,
      drainageRecoveryMins: 160,
      citizenReportsCount: 3,
      recommendedAction: 'Use Gokhale Bridge / Captain Gore Flyover.',
    },
    {
      id: 'milan_subway',
      name: 'Milan Subway (Santacruz West)',
      ward: 'H/W',
      lat: 19.0837,
      lng: 72.8407,
      elevationM: 1.6,
      twi: 12.6,
      pumpingStation: 'Milan Subway Sump',
      depthCm: 52,
      severity: 'critical',
      tidalLockActive: true,
      drainageRecoveryMins: 145,
      citizenReportsCount: 2,
      recommendedAction: 'Detour via Milan Rail Overbridge (ROB).',
    },
    {
      id: 'hindmata',
      name: 'Hindmata Junction (Dadar East)',
      ward: 'F/S',
      lat: 19.0076,
      lng: 72.8424,
      elevationM: 2.1,
      twi: 11.8,
      pumpingStation: 'Britannia Underground Sump',
      depthCm: 42,
      severity: 'critical',
      tidalLockActive: true,
      drainageRecoveryMins: 110,
      citizenReportsCount: 4,
      recommendedAction: 'Take Dadar TT Flyover bypass.',
    },
  ],
};

export async function saveCachedHotspots(data: HotspotsResponse): Promise<void> {
  try {
    await AsyncStorage.setItem(HOTSPOTS_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore storage errors
  }
}

export async function loadCachedHotspots(): Promise<HotspotsResponse> {
  try {
    const raw = await AsyncStorage.getItem(HOTSPOTS_CACHE_KEY);
    if (raw) return JSON.parse(raw) as HotspotsResponse;
  } catch {
    // ignore storage errors
  }
  return DETERMINISTIC_OFFLINE_HOTSPOTS;
}

export async function saveCachedRoute(data: RouteResponse): Promise<void> {
  try {
    await AsyncStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

export async function loadCachedRoute(): Promise<RouteResponse | null> {
  try {
    const raw = await AsyncStorage.getItem(ROUTE_CACHE_KEY);
    if (raw) return JSON.parse(raw) as RouteResponse;
  } catch {
    // ignore
  }
  return null;
}
