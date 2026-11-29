import type {
  CitizenFloodReport,
  CreateReportPayload,
  HotspotsResponse,
  RouteRequest,
  RouteResponse,
} from '../../../shared/types';

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || 'http://10.0.2.2:8000';

export const WEB_MAP_URL =
  process.env.EXPO_PUBLIC_WEB_MAP_URL || 'http://10.0.2.2:3000/mobile-map';

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

export async function fetchMobileHotspots(offlineMode = false): Promise<HotspotsResponse> {
  const qs = offlineMode ? '?offline_mode=true' : '';
  return apiJson<HotspotsResponse>(`${API_BASE_URL}/api/hotspots${qs}`);
}

export async function calculateMobileRoute(payload: RouteRequest): Promise<RouteResponse> {
  return apiJson<RouteResponse>(`${API_BASE_URL}/api/route`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function submitMobileFloodReport(
  payload: CreateReportPayload
): Promise<{ report: CitizenFloodReport; deduplicated: boolean }> {
  return apiJson<{ report: CitizenFloodReport; deduplicated: boolean }>(`${API_BASE_URL}/api/reports`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
