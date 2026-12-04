import AsyncStorage from '@react-native-async-storage/async-storage';
import { createSecureNotifyTokenStore } from './secureTokenStore.mjs';
import type { SecureStoreLike } from './secureTokenStore';
import { supabase } from './supabase';
import type {
  CitizenFloodReport,
  CreateReportPayload,
  HotspotsResponse,
  MedicalIsolationResponse,
  NotificationInboxResponse,
  NotificationPreferences,
  NotificationStatusResponse,
  PublicIncidentSummary,
  PushDeviceSummary,
  RouteRequest,
  RouteResponse,
} from '../../../shared/types';

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL || 'http://10.0.2.2:8000';

export const WEB_MAP_URL =
  process.env.EXPO_PUBLIC_WEB_MAP_URL || 'http://10.0.2.2:3000/mobile-map';

function loadExpoSecureStore(): SecureStoreLike | null {
  try {
    // Dynamic require preserves compatibility before `npx expo install` is run offline.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as SecureStoreLike;
  } catch {
    return null;
  }
}

const notifyTokenStore = createSecureNotifyTokenStore({
  secureStore: loadExpoSecureStore(),
  asyncStorage: AsyncStorage,
});

export async function getStoredNotifyClientToken(): Promise<string | null> {
  return notifyTokenStore.getToken();
}

export async function setStoredNotifyClientToken(token: string | null): Promise<void> {
  await notifyTokenStore.setToken(token);
}

export async function resetMobileNotifySession(): Promise<void> {
  try {
    await revokeMobilePushDevice();
  } catch {
    // ignore network failure during local session reset
  }
  await notifyTokenStore.deleteToken();
}

async function apiJson<T>(url: string, init?: RequestInit, retriedAuth = false): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const notifyToken = await getStoredNotifyClientToken();
    let bearerHeader: Record<string, string> = {};
    if (supabase) {
      try {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          bearerHeader = { Authorization: `Bearer ${data.session.access_token}` };
        }
      } catch {
        // ignore session lookup failure
      }
    }
    const res = await fetch(url, {
      credentials: 'include',
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Protection': '1',
        ...bearerHeader,
        ...(notifyToken ? { 'X-Notify-Client-Token': notifyToken } : {}),
        ...(init?.headers || {}),
      },
    });
    if (res.status === 401 && !retriedAuth && supabase) {
      try {
        const { data } = await supabase.auth.refreshSession();
        if (data?.session?.access_token) {
          return await apiJson<T>(url, init, true);
        }
      } catch {
        // fall through to throw HTTP 401
      }
    }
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

export async function fetchMobileReports(): Promise<CitizenFloodReport[]> {
  const data = await apiJson<{ reports: CitizenFloodReport[] }>(`${API_BASE_URL}/api/reports`);
  return data.reports || [];
}

export async function upvoteMobileReport(reportId: string): Promise<CitizenFloodReport> {
  const data = await apiJson<{ report: CitizenFloodReport }>(
    `${API_BASE_URL}/api/reports/${reportId}/upvote`,
    { method: 'POST' }
  );
  return data.report;
}

export async function fetchMobilePublicIncidents(): Promise<PublicIncidentSummary[]> {
  const data = await apiJson<{ incidents: PublicIncidentSummary[] }>(
    `${API_BASE_URL}/api/incidents/public`
  );
  return data.incidents || [];
}

export async function fetchMobileIsolation(
  offlineMode = false
): Promise<MedicalIsolationResponse> {
  const qs = offlineMode ? '?offline_mode=true' : '';
  return apiJson<MedicalIsolationResponse>(`${API_BASE_URL}/api/medical-isolation${qs}`);
}

export async function calculateMobileRoute(payload: RouteRequest): Promise<RouteResponse> {
  return apiJson<RouteResponse>(`${API_BASE_URL}/api/route`, {
    method: 'POST',
    body: JSON.stringify({ ...payload, allowSimulated: false }),
  });
}

export async function submitMobileFloodReport(
  payload: CreateReportPayload
): Promise<{ report: CitizenFloodReport; trackingToken: string; deduplicated: boolean }> {
  await ensureMobileNotifySession().catch(() => null);
  return apiJson<{ report: CitizenFloodReport; trackingToken: string; deduplicated: boolean }>(
    `${API_BASE_URL}/api/reports`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

// =====================================================================
// MOBILE NOTIFICATION SESSION, INBOX & EXPO PUSH REGISTRATION API
// =====================================================================

export async function ensureMobileNotifySession(): Promise<NotificationStatusResponse> {
  await notifyTokenStore.migrateLegacyToken(async (legacyToken: string) => {
    try {
      const res = await apiJson<NotificationStatusResponse>(
        `${API_BASE_URL}/api/notifications/session`,
        {
          method: 'POST',
          headers: { 'X-Notify-Client-Token': legacyToken },
        }
      );
      return res.clientToken || legacyToken;
    } catch {
      return null;
    }
  });
  const status = await apiJson<NotificationStatusResponse>(
    `${API_BASE_URL}/api/notifications/session`,
    { method: 'POST' }
  );
  if (status.clientToken) {
    await setStoredNotifyClientToken(status.clientToken);
  }
  return status;
}

export async function fetchMobileInbox(opts?: {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}): Promise<NotificationInboxResponse> {
  await ensureMobileNotifySession();
  const qs = new URLSearchParams();
  if (opts?.unreadOnly) qs.set('unread_only', 'true');
  if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
  if (opts?.offset !== undefined) qs.set('offset', String(opts.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return apiJson<NotificationInboxResponse>(`${API_BASE_URL}/api/notifications/inbox${suffix}`);
}

export async function markMobileNotificationRead(notificationId: string): Promise<void> {
  await apiJson(
    `${API_BASE_URL}/api/notifications/inbox/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' }
  );
}

export async function markAllMobileNotificationsRead(): Promise<{ markedRead: number }> {
  return apiJson<{ markedRead: number }>(`${API_BASE_URL}/api/notifications/inbox/read-all`, {
    method: 'POST',
  });
}

export async function archiveMobileNotification(notificationId: string): Promise<void> {
  await apiJson(
    `${API_BASE_URL}/api/notifications/inbox/${encodeURIComponent(notificationId)}/archive`,
    { method: 'POST' }
  );
}

export async function updateMobileNotificationPreferences(payload: {
  notificationsEnabled?: boolean;
  pushEnabled?: boolean;
  subscribedWards?: string[];
  enabledCategories?: string[];
}): Promise<NotificationPreferences> {
  await ensureMobileNotifySession();
  const res = await apiJson<{ preferences: NotificationPreferences }>(
    `${API_BASE_URL}/api/notifications/preferences`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return res.preferences;
}

export async function registerMobilePushDevice(payload: {
  expoPushToken: string;
  platform: 'android' | 'ios';
  appId: string;
  appVersion?: string;
}): Promise<{ device: PushDeviceSummary; registered: boolean }> {
  await ensureMobileNotifySession();
  return apiJson<{ device: PushDeviceSummary; registered: boolean }>(
    `${API_BASE_URL}/api/notifications/devices/register`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function revokeMobilePushDevice(deviceId?: string): Promise<{ revokedCount: number }> {
  return apiJson<{ revokedCount: number }>(`${API_BASE_URL}/api/notifications/devices/revoke`, {
    method: 'POST',
    body: JSON.stringify(deviceId ? { deviceId } : {}),
  });
}
