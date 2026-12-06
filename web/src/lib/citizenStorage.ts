import type {
  CreateReportPayload,
  EvidenceStatus,
  OperationalStatus,
} from '@shared/types';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';

export interface QueuedWebReport {
  clientReportId: string;
  payload: CreateReportPayload;
  queuedAt: string;
  attempts: number;
  lastError?: string;
}

export interface SubmittedReportRecord {
  clientReportId: string;
  serverId?: string;
  trackingToken?: string;
  locationName: string;
  ward?: string;
  hazardType: string;
  submittedAt: string;
  synced: boolean;
  deduplicated?: boolean;
  evidenceStatus: Exclude<EvidenceStatus, 'predicted_risk'> | 'queued_offline';
  operationalStatus: OperationalStatus;
  reportedDepthCm: number | null;
  depthUnknown?: boolean;
}

export interface CitizenPreferences {
  neighbourhoodId: string;
  textScale: 'standard' | 'large';
  alertWatchWards: string[];
  enableAdvisoryBanners: boolean;
  enableCommunityUpdates: boolean;
}

const PREFS_KEY = 'floodguard:citizen_prefs_v1';
const QUEUE_KEY = 'floodguard:web_offline_queue_v1';
const HISTORY_KEY = 'floodguard:web_my_reports_v1';
const CONFIRMED_KEY = 'floodguard:web_confirmed_reports_v1';

const DEFAULT_PREFS: CitizenPreferences = {
  neighbourhoodId: MUMBAI_NEIGHBOURHOODS[1].id, // Dadar TT / Hindmata
  textScale: 'standard',
  alertWatchWards: ['F/S', 'H/W', 'K/W'],
  enableAdvisoryBanners: true,
  enableCommunityUpdates: true,
};

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, val: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // ignore storage quota errors gracefully
  }
}

export function loadCitizenPrefs(): CitizenPreferences {
  const stored = safeReadJson<Partial<CitizenPreferences>>(PREFS_KEY, {});
  return { ...DEFAULT_PREFS, ...stored };
}

export function saveCitizenPrefs(prefs: CitizenPreferences): void {
  safeWriteJson(PREFS_KEY, prefs);
}

export function loadWebOfflineQueue(): QueuedWebReport[] {
  const arr = safeReadJson<QueuedWebReport[]>(QUEUE_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function saveWebOfflineQueue(items: QueuedWebReport[]): void {
  safeWriteJson(QUEUE_KEY, items);
}

export function enqueueWebOfflineReport(payload: CreateReportPayload): QueuedWebReport[] {
  const queue = loadWebOfflineQueue();
  const cid =
    payload.clientReportId ||
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `fg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`);
  if (queue.some((q) => q.clientReportId === cid)) return queue;
  const next: QueuedWebReport[] = [
    ...queue,
    {
      clientReportId: cid,
      payload: { ...payload, clientReportId: cid },
      queuedAt: new Date().toISOString(),
      attempts: 0,
    },
  ];
  saveWebOfflineQueue(next);
  recordSubmittedReport({
    clientReportId: cid,
    locationName: payload.locationName,
    hazardType: payload.hazardType || 'waterlogging',
    submittedAt: new Date().toISOString(),
    synced: false,
    evidenceStatus: 'queued_offline',
    operationalStatus: 'active',
    reportedDepthCm: payload.depthUnknown ? null : (payload.reportedDepthCm ?? null),
    depthUnknown: payload.depthUnknown,
  });
  return next;
}

export function loadSubmittedReports(): SubmittedReportRecord[] {
  const arr = safeReadJson<SubmittedReportRecord[]>(HISTORY_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function recordSubmittedReport(entry: SubmittedReportRecord): SubmittedReportRecord[] {
  const existing = loadSubmittedReports();
  const idx = existing.findIndex((x) => x.clientReportId === entry.clientReportId);
  const next =
    idx >= 0
      ? existing.map((x, i) => (i === idx ? { ...x, ...entry } : x))
      : [entry, ...existing].slice(0, 25);
  safeWriteJson(HISTORY_KEY, next);
  return next;
}

export function loadConfirmedReportIds(): string[] {
  const arr = safeReadJson<string[]>(CONFIRMED_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function markReportConfirmedLocally(reportId: string): string[] {
  const prev = loadConfirmedReportIds();
  if (prev.includes(reportId)) return prev;
  const next = [reportId, ...prev].slice(0, 100);
  safeWriteJson(CONFIRMED_KEY, next);
  return next;
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatRelativeIstTime(iso?: string | null): string {
  if (!iso) return 'Timestamp unavailable';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Unverified timestamp';
  const diffMins = Math.round((Date.now() - ts) / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins} min ago`;
  const hrs = Math.floor(diffMins / 60);
  if (hrs < 24) return `${hrs}h ${diffMins % 60}m ago`;
  return new Date(ts).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}


const MY_SOS_IDS_KEY = 'floodguard:my_sos_ids_v1';
const LOCAL_ALERTS_KEY = 'floodguard:local_citizen_alerts_v1';
export const LOCAL_ALERTS_EVENT = 'floodguard:local-alerts-updated';

export interface LocalCitizenAlertRecord {
  id: string;
  dedupeKey?: string;
  title: string;
  message: string;
  priority: 'urgent' | 'high' | 'normal';
  category: string;
  ward?: string | null;
  createdAt: string;
  isRead: boolean;
  readAt?: string | null;
}

export function loadMySosIds(): string[] {
  const arr = safeReadJson<string[]>(MY_SOS_IDS_KEY, []);
  return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x.trim()) : [];
}

export function saveMySosId(sosId: string): string[] {
  const clean = sosId.trim();
  if (!clean) return loadMySosIds();
  const prev = loadMySosIds();
  if (prev.includes(clean)) return prev;
  const next = [clean, ...prev].slice(0, 20);
  safeWriteJson(MY_SOS_IDS_KEY, next);
  return next;
}

export function loadLocalCitizenAlerts(): LocalCitizenAlertRecord[] {
  const arr = safeReadJson<LocalCitizenAlertRecord[]>(LOCAL_ALERTS_KEY, []);
  return Array.isArray(arr) ? arr : [];
}

export function pushLocalCitizenAlert(entry: {
  dedupeKey?: string;
  title: string;
  message: string;
  priority?: 'urgent' | 'high' | 'normal';
  category?: string;
  ward?: string | null;
}): LocalCitizenAlertRecord[] {
  const existing = loadLocalCitizenAlerts();
  if (entry.dedupeKey && existing.some((a) => a.dedupeKey === entry.dedupeKey)) {
    return existing;
  }
  const rec: LocalCitizenAlertRecord = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    dedupeKey: entry.dedupeKey,
    title: entry.title,
    message: entry.message,
    priority: entry.priority || 'high',
    category: entry.category || 'incident',
    ward: entry.ward ?? null,
    createdAt: new Date().toISOString(),
    isRead: false,
    readAt: null,
  };
  const next = [rec, ...existing].slice(0, 30);
  safeWriteJson(LOCAL_ALERTS_KEY, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_ALERTS_EVENT));
  }
  return next;
}

export function markLocalCitizenAlertRead(alertId: string): LocalCitizenAlertRecord[] {
  const now = new Date().toISOString();
  const next = loadLocalCitizenAlerts().map((a) =>
    a.id === alertId ? { ...a, isRead: true, readAt: a.readAt || now } : a
  );
  safeWriteJson(LOCAL_ALERTS_KEY, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_ALERTS_EVENT));
  }
  return next;
}

export function markAllLocalCitizenAlertsRead(): LocalCitizenAlertRecord[] {
  const now = new Date().toISOString();
  const next = loadLocalCitizenAlerts().map((a) => ({
    ...a,
    isRead: true,
    readAt: a.readAt || now,
  }));
  safeWriteJson(LOCAL_ALERTS_KEY, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_ALERTS_EVENT));
  }
  return next;
}

export function archiveLocalCitizenAlert(alertId: string): LocalCitizenAlertRecord[] {
  const next = loadLocalCitizenAlerts().filter((a) => a.id !== alertId);
  safeWriteJson(LOCAL_ALERTS_KEY, next);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LOCAL_ALERTS_EVENT));
  }
  return next;
}
