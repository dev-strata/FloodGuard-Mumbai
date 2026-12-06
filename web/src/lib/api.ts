import { supabase } from '@/lib/supabase';
import type {
  AuditLogEntry,
  AuditLogResponse,
  CitizenFloodReport,
  CivicPlaybookResponse,
  CreateReportPayload,
  CrossingsResponse,
  EvaluationMetricsResponse,
  EvidenceStatus,
  ExplainResponse,
  FloodArchiveEvent,
  FloodIncident,
  HotspotsResponse,
  IncidentStatus,
  MedicalIsolationResponse,
  NotificationDeliveryAuditResponse,
  NotificationInboxResponse,
  NotificationPreferences,
  NotificationStatusResponse,
  NotificationWorkspace,
  PublicIncidentSummary,
  RiskCategory,
  RiskGridResponse,
  RouteRequest,
  RouteResponse,
  ScenarioCompareResponse,
  SimulatedCorrelation,
  SimulatedSensorReading,
  SystemHealthStatus,
  TelemetryCondition,
  TelemetryStatus,
} from '@shared/types';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:8000';

export async function fetchSystemHealth(): Promise<SystemHealthStatus> {
  return fetchJson<SystemHealthStatus>(`${API_BASE_URL}/health`);
}

export interface SimQueryParams {
  rainfallMmHr?: number;
  rainfallDurationHours?: number;
  tideHeightM?: number;
  drainageEfficiencyPct?: number;
  drainInterventionBoostPct?: number;
  offlineMode?: boolean;
  includeSimulated?: boolean;
}

function buildSimQuery(params: SimQueryParams): string {
  const qs = new URLSearchParams();
  if (params.rainfallMmHr !== undefined) qs.set('rainfall_mm_hr', String(params.rainfallMmHr));
  if (params.rainfallDurationHours !== undefined)
    qs.set('rainfall_duration_hours', String(params.rainfallDurationHours));
  if (params.tideHeightM !== undefined) qs.set('tide_height_m', String(params.tideHeightM));
  if (params.drainageEfficiencyPct !== undefined)
    qs.set('drainage_efficiency_pct', String(params.drainageEfficiencyPct));
  if (params.drainInterventionBoostPct !== undefined && params.drainInterventionBoostPct > 0)
    qs.set('drain_intervention_boost_pct', String(params.drainInterventionBoostPct));
  if (params.offlineMode) qs.set('offline_mode', 'true');
  if (params.includeSimulated !== undefined)
    qs.set('include_simulated', String(params.includeSimulated));
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function formatOperatorAuthError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 503) {
      return 'Operator authentication is not configured safely on the server.';
    }
    if (err.status === 401 || err.status === 403) {
      return 'Invalid operator passcode.';
    }
    if (err.status === 429) {
      return 'Too many login attempts. Please wait 60 seconds and try again.';
    }
    return `Backend error (HTTP ${err.status}). Please retry.`;
  }
  return 'Unable to reach FloodGuard backend (network or CORS error). Check server connection.';
}

const DEFAULT_FETCH_TIMEOUT_MS = 15000;

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  let authHeader: Record<string, string> = {};
  if (supabase && !(init?.headers && 'Authorization' in (init.headers as Record<string, string>))) {
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        authHeader = { Authorization: `Bearer ${data.session.access_token}` };
      }
    } catch {
      // ignore session lookup failure
    }
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timeoutId =
      typeof window !== 'undefined'
        ? window.setTimeout(
            () => controller.abort(new Error('Server is waking up — retrying shortly')),
            DEFAULT_FETCH_TIMEOUT_MS
          )
        : setTimeout(
            () => controller.abort(new Error('Server is waking up — retrying shortly')),
            DEFAULT_FETCH_TIMEOUT_MS
          );

    const onExternalAbort = () => controller.abort(init?.signal?.reason);
    if (init?.signal) {
      if (init.signal.aborted) controller.abort(init.signal.reason);
      else init.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const res = await fetch(url, {
        ...init,
        signal: controller.signal,
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          ...authHeader,
          ...(isMutation ? { 'X-CSRF-Protection': '1' } : {}),
          ...(init?.headers || {}),
        },
      });
      if (!res.ok) {
        if ((res.status === 502 || res.status === 503) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 600));
          continue;
        }
        const txt = await res.text().catch(() => '');
        throw new ApiError(res.status, `API ${res.status}: ${txt || res.statusText}`);
      }
      return res.json() as Promise<T>;
    } catch (err) {
      if (err instanceof ApiError) {
        throw err;
      }
      const errName = err instanceof Error ? err.name : '';
      const errMsg = err instanceof Error ? err.message : String(err ?? '');
      if (errName === 'AbortError' || /signal is aborted/i.test(errMsg)) {
        throw new Error('Server is waking up — retrying shortly');
      }
      if (attempt === 0 && !init?.signal?.aborted) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      if (init?.signal) {
        init.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }

  throw new Error('Request failed after retry');
}

export async function loginOperator(
  passcode: string,
  workspace: 'civic' | 'emergency' = 'civic'
): Promise<{ authenticated: boolean; role: string; expiresAt: string }> {
  return fetchJson(`${API_BASE_URL}/api/auth/operator-login`, {
    method: 'POST',
    body: JSON.stringify({ passcode, workspace }),
  });
}

export async function fetchOperatorSession(workspace?: 'civic' | 'emergency'): Promise<{
  authenticated: boolean;
  configured?: boolean;
  role?: string;
  expiresAt?: string;
}> {
  const qs = workspace ? `?workspace=${encodeURIComponent(workspace)}` : '';
  return fetchJson(`${API_BASE_URL}/api/auth/operator-session${qs}`);
}

export async function logoutOperator(): Promise<void> {
  await fetchJson(`${API_BASE_URL}/api/auth/operator-logout`, { method: 'POST' });
}

export async function fetchTelemetry(params: SimQueryParams): Promise<TelemetryCondition> {
  return fetchJson<TelemetryCondition>(`${API_BASE_URL}/api/telemetry${buildSimQuery(params)}`);
}

export async function fetchRiskGrid(params: SimQueryParams): Promise<RiskGridResponse> {
  return fetchJson<RiskGridResponse>(`${API_BASE_URL}/api/risk-grid${buildSimQuery(params)}`);
}

export async function fetchPublicTelemetry(params: SimQueryParams = {}): Promise<TelemetryCondition> {
  return fetchJson<TelemetryCondition>(`${API_BASE_URL}/api/telemetry${buildSimQuery(params)}`);
}

export interface WeatherSearchResult {
  name: string;
  state: string;
  lat: number;
  lon: number;
}

export interface WeatherForecastResponse {
  name: string;
  lat: number;
  lon: number;
  provider: string;
  attribution: string;
  providerTime: string | null;
  fetchedAt: string;
  freshness: 'live' | 'cached' | 'stale' | 'unavailable';
  ageMinutes: number | null;
  availability: Record<string, boolean>;
  current: {
    temperature2m: number | null;
    relativeHumidity2m: number | null;
    precipitation: number | null;
    weatherCode: number | null;
    cloudCover: number | null;
    windSpeed10m: number | null;
  } | null;
  hourly: {
    time: string[];
    temperature2m: Array<number | null>;
    precipitation: Array<number | null>;
    precipitationProbability: Array<number | null>;
    weatherCode: Array<number | null>;
  } | null;
  daily: {
    time: string[];
    weatherCode: Array<number | null>;
    temperature2mMax: Array<number | null>;
    temperature2mMin: Array<number | null>;
    precipitationSum: Array<number | null>;
    precipitationProbabilityMax: Array<number | null>;
  } | null;
  alerts: unknown[];
  alertsSource: string;
}

export async function searchWeatherLocations(q: string): Promise<{ query: string; results: WeatherSearchResult[] }> {
  return fetchJson<{ query: string; results: WeatherSearchResult[] }>(
    `${API_BASE_URL}/api/weather/search?q=${encodeURIComponent(q)}`
  );
}

export async function fetchWeatherForecast(
  lat: number,
  lon: number,
  name: string
): Promise<WeatherForecastResponse> {
  return fetchJson<WeatherForecastResponse>(
    `${API_BASE_URL}/api/weather/forecast?lat=${lat}&lon=${lon}&name=${encodeURIComponent(name)}`
  );
}

export interface HistoryEventItem {
  id: string;
  eventDate: string;
  title: string;
  ward: string;
  locationName: string;
  summary: string;
  source?: string;
  verificationStatus?: string;
}

export interface HistoryEventsResponse {
  year: number | null;
  yearsWithEvents: number[];
  events: HistoryEventItem[];
  attribution: string;
  limitations: string;
}

export interface HistoryRainfallResponse {
  year: number;
  freshness: 'historical' | 'unavailable';
  label: string;
  attribution: string;
  daily: { time: string[]; precipitationSum: Array<number | null> } | null;
  monthlyTotals: number[];
  top5Days: Array<{ date: string; precipitationMm: number }>;
}

export async function fetchMumbaiHistoryEvents(year?: number): Promise<HistoryEventsResponse> {
  const qs = year !== undefined ? `?year=${year}` : '';
  return fetchJson<HistoryEventsResponse>(`${API_BASE_URL}/api/weather/history/events${qs}`);
}

export async function fetchMumbaiHistoryRainfall(year: number): Promise<HistoryRainfallResponse> {
  return fetchJson<HistoryRainfallResponse>(`${API_BASE_URL}/api/weather/history/rainfall?year=${year}`);
}

export async function fetchHotspots(params: SimQueryParams): Promise<HotspotsResponse> {
  return fetchJson<HotspotsResponse>(`${API_BASE_URL}/api/hotspots${buildSimQuery(params)}`);
}

export async function fetchCrossings(params: SimQueryParams = {}): Promise<CrossingsResponse> {
  return fetchJson<CrossingsResponse>(`${API_BASE_URL}/api/crossings${buildSimQuery(params)}`);
}

export async function fetchExplain(
  lat: number,
  lng: number,
  params: SimQueryParams,
  edgeId?: string,
  signal?: AbortSignal
): Promise<ExplainResponse> {
  const base = buildSimQuery(params);
  const sep = base ? '&' : '?';
  const edgePart = edgeId ? `&edge_id=${encodeURIComponent(edgeId)}` : '';
  return fetchJson<ExplainResponse>(
    `${API_BASE_URL}/api/explain${base}${sep}lat=${lat}&lng=${lng}${edgePart}`,
    { signal }
  );
}

export async function calculateSafeRoute(payload: RouteRequest): Promise<RouteResponse> {
  return fetchJson<RouteResponse>(`${API_BASE_URL}/api/route`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMedicalIsolation(
  params: SimQueryParams
): Promise<MedicalIsolationResponse> {
  return fetchJson<MedicalIsolationResponse>(
    `${API_BASE_URL}/api/medical-isolation${buildSimQuery(params)}`
  );
}

export async function fetchCivicPlaybook(
  params: SimQueryParams
): Promise<CivicPlaybookResponse> {
  return fetchJson<CivicPlaybookResponse>(
    `${API_BASE_URL}/api/civic-playbook${buildSimQuery(params)}`
  );
}

export async function fetchReports(): Promise<CitizenFloodReport[]> {
  const data = await fetchJson<{ reports: CitizenFloodReport[] }>(`${API_BASE_URL}/api/reports`);
  return data.reports;
}

export async function fetchAdminReports(): Promise<{
  reports: CitizenFloodReport[];
  simulatedCorrelations: SimulatedCorrelation[];
}> {
  return fetchJson(`${API_BASE_URL}/api/reports/admin`);
}

export async function submitCitizenReport(
  payload: CreateReportPayload
): Promise<CitizenFloodReport> {
  const data = await fetchJson<{ report: CitizenFloodReport; deduplicated?: boolean }>(
    `${API_BASE_URL}/api/reports`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return data.report;
}

export async function submitCitizenReportWithMeta(
  payload: CreateReportPayload
): Promise<{ report: CitizenFloodReport; trackingToken: string; deduplicated: boolean }> {
  await ensureNotificationSessionOnce().catch(() => null);
  return fetchJson<{ report: CitizenFloodReport; trackingToken: string; deduplicated: boolean }>(
    `${API_BASE_URL}/api/reports`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function trackCitizenReports(tokens: string[]): Promise<CitizenFloodReport[]> {
  const validTokens = tokens.filter(Boolean).slice(0, 25);
  if (validTokens.length === 0) return [];
  const data = await fetchJson<{ reports: CitizenFloodReport[] }>(
    `${API_BASE_URL}/api/reports/track?tokens=${encodeURIComponent(validTokens.join(','))}`
  );
  return data.reports;
}

export async function upvoteCitizenReport(reportId: string): Promise<CitizenFloodReport> {
  const data = await fetchJson<{ report: CitizenFloodReport }>(
    `${API_BASE_URL}/api/reports/${reportId}/upvote`,
    { method: 'POST' }
  );
  return data.report;
}

export async function transitionCitizenReport(
  reportId: string,
  targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected',
  operatorNotes = ''
): Promise<CitizenFloodReport> {
  const data = await fetchJson<{ report: CitizenFloodReport }>(
    `${API_BASE_URL}/api/reports/${reportId}/transition`,
    {
      method: 'POST',
      body: JSON.stringify({ targetStatus, operatorNotes }),
    }
  );
  return data.report;
}

export async function fetchSimulatedSensors(): Promise<{
  sensors: SimulatedSensorReading[];
  simulatedCorrelations: SimulatedCorrelation[];
}> {
  return fetchJson(`${API_BASE_URL}/api/sensors`);
}

export async function ingestSimulatedSensor(payload: {
  deviceId: string;
  locationName: string;
  lat: number;
  lng: number;
  depthCm: number;
  thresholdCm?: number;
  ward?: string;
}): Promise<{ sensor: SimulatedSensorReading; simulatedCorrelations: SimulatedCorrelation[] }> {
  return fetchJson(`${API_BASE_URL}/api/sensors/ingest`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function clearSimulatedSensors(): Promise<{ cleared: number }> {
  return fetchJson(`${API_BASE_URL}/api/sensors`, { method: 'DELETE' });
}

export async function fetchIncidents(statusFilter?: IncidentStatus): Promise<FloodIncident[]> {
  const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
  const data = await fetchJson<{ incidents: FloodIncident[] }>(`${API_BASE_URL}/api/incidents${qs}`);
  return data.incidents;
}

export async function fetchPublicIncidents(): Promise<PublicIncidentSummary[]> {
  const data = await fetchJson<{ incidents: PublicIncidentSummary[] }>(
    `${API_BASE_URL}/api/incidents/public`
  );
  return data.incidents;
}

export async function createIncident(payload: {
  title: string;
  locationName: string;
  ward: string;
  lat: number;
  lng: number;
  severity: RiskCategory;
  triggerReason: string;
  evidenceClassification: Extract<EvidenceStatus, 'predicted_risk' | 'reported' | 'corroborated' | 'verified'>;
  dataFreshness: TelemetryStatus;
  linkedReportIds?: string[];
  linkedSensorIds?: string[];
  assignedTask?: string;
  assignedTeam?: string;
  operatorNotes?: string;
}): Promise<FloodIncident> {
  const data = await fetchJson<{ incident: FloodIncident }>(`${API_BASE_URL}/api/incidents`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.incident;
}

export async function transitionIncident(
  incidentId: string,
  payload: {
    targetStatus: Exclude<IncidentStatus, 'new'>;
    assignedTask?: string;
    assignedTeam?: string;
    operatorNotes?: string;
    observedFloodOutcome?: boolean | null;
  }
): Promise<FloodIncident> {
  const data = await fetchJson<{ incident: FloodIncident }>(
    `${API_BASE_URL}/api/incidents/${incidentId}/transition`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  return data.incident;
}

export async function compareWhatIfScenario(payload: {
  rainfallMmHr: number;
  rainfallDurationHours: number;
  tideHeightM: number;
  drainageEfficiencyPct: number;
  drainInterventionBoostPct: number;
  offlineMode?: boolean;
}): Promise<ScenarioCompareResponse> {
  return fetchJson<ScenarioCompareResponse>(`${API_BASE_URL}/api/scenarios/compare`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchFloodArchive(): Promise<{
  events: FloodArchiveEvent[];
  snapshotsCount: number;
  topRecurringWards: Array<{ ward: string; eventsCount: number }>;
}> {
  return fetchJson(`${API_BASE_URL}/api/memory/archive`);
}

export async function fetchEvaluationMetrics(): Promise<EvaluationMetricsResponse> {
  return fetchJson<EvaluationMetricsResponse>(`${API_BASE_URL}/api/memory/evaluation`);
}

export async function fetchAuditLog(limit = 60): Promise<AuditLogResponse> {
  return fetchJson<AuditLogResponse>(`${API_BASE_URL}/api/audit-log?limit=${limit}`);
}

export async function recordPlaybookAssessment(payload: {
  actionId: string;
  ward: string;
  targetLocation: string;
  decision: 'reviewed' | 'simulated' | 'deferred';
  notes: string;
}): Promise<{ entry: AuditLogEntry }> {
  return fetchJson<{ entry: AuditLogEntry }>(`${API_BASE_URL}/api/audit-log/assessment`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchBackendHealth(): Promise<{
  status: string;
  operatorAuthConfigured: boolean;
  nodes: number;
  edges: number;
  persistence?: { degraded?: boolean; lastError?: string | null };
}> {
  return fetchJson(`${API_BASE_URL}/health`);
}

// =====================================================================
// IN-APP NOTIFICATION CENTRE & OPT-IN PREFERENCES API
// =====================================================================

let _notifySessionPromise: Promise<NotificationStatusResponse> | null = null;

export async function initNotificationSession(): Promise<NotificationStatusResponse> {
  return fetchJson<NotificationStatusResponse>(`${API_BASE_URL}/api/notifications/session`, {
    method: 'POST',
  });
}

export async function ensureNotificationSessionOnce(): Promise<NotificationStatusResponse> {
  if (!_notifySessionPromise) {
    _notifySessionPromise = initNotificationSession().catch((err) => {
      _notifySessionPromise = null;
      throw err;
    });
  }
  return _notifySessionPromise;
}

export async function resetNotificationSession(): Promise<void> {
  _notifySessionPromise = null;
  await fetchJson(`${API_BASE_URL}/api/notifications/session/reset`, {
    method: 'POST',
  });
}

export async function fetchNotificationStatus(): Promise<NotificationStatusResponse> {
  return fetchJson<NotificationStatusResponse>(`${API_BASE_URL}/api/notifications/devices/status`);
}

export async function fetchNotificationPreferences(): Promise<NotificationPreferences> {
  const data = await fetchJson<{ preferences: NotificationPreferences }>(
    `${API_BASE_URL}/api/notifications/preferences`
  );
  return data.preferences;
}

export async function updateNotificationPreferences(payload: {
  notificationsEnabled?: boolean;
  pushEnabled?: boolean;
  subscribedWards?: string[];
  enabledCategories?: string[];
}): Promise<NotificationPreferences> {
  const data = await fetchJson<{ preferences: NotificationPreferences }>(
    `${API_BASE_URL}/api/notifications/preferences`,
    {
      method: 'PUT',
      body: JSON.stringify(payload),
    }
  );
  return data.preferences;
}

export async function fetchCitizenInbox(opts?: {
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}): Promise<NotificationInboxResponse> {
  const qs = new URLSearchParams();
  if (opts?.unreadOnly) qs.set('unread_only', 'true');
  if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
  if (opts?.offset !== undefined) qs.set('offset', String(opts.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return fetchJson<NotificationInboxResponse>(`${API_BASE_URL}/api/notifications/inbox${suffix}`);
}

export async function markCitizenNotificationRead(notificationId: string): Promise<void> {
  await fetchJson(
    `${API_BASE_URL}/api/notifications/inbox/${encodeURIComponent(notificationId)}/read`,
    { method: 'POST' }
  );
}

export async function markAllCitizenNotificationsRead(): Promise<{ markedRead: number }> {
  return fetchJson<{ markedRead: number }>(`${API_BASE_URL}/api/notifications/inbox/read-all`, {
    method: 'POST',
  });
}

export async function archiveCitizenNotification(notificationId: string): Promise<void> {
  await fetchJson(
    `${API_BASE_URL}/api/notifications/inbox/${encodeURIComponent(notificationId)}/archive`,
    { method: 'POST' }
  );
}

export async function fetchOperatorNotifications(opts?: {
  workspace?: NotificationWorkspace | 'all';
  unreadOnly?: boolean;
  limit?: number;
  offset?: number;
}): Promise<NotificationInboxResponse> {
  const qs = new URLSearchParams();
  if (opts?.workspace) qs.set('workspace', opts.workspace);
  if (opts?.unreadOnly) qs.set('unread_only', 'true');
  if (opts?.limit !== undefined) qs.set('limit', String(opts.limit));
  if (opts?.offset !== undefined) qs.set('offset', String(opts.offset));
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return fetchJson<NotificationInboxResponse>(`${API_BASE_URL}/api/notifications/operator${suffix}`);
}

export async function markOperatorNotificationRead(
  notificationId: string,
  workspace: NotificationWorkspace | 'all' = 'civic'
): Promise<void> {
  await fetchJson(
    `${API_BASE_URL}/api/notifications/operator/${encodeURIComponent(notificationId)}/read?workspace=${encodeURIComponent(workspace)}`,
    { method: 'POST' }
  );
}

export async function markAllOperatorNotificationsRead(
  workspace: NotificationWorkspace | 'all' = 'civic'
): Promise<{ markedRead: number }> {
  return fetchJson<{ markedRead: number }>(
    `${API_BASE_URL}/api/notifications/operator/read-all?workspace=${encodeURIComponent(workspace)}`,
    { method: 'POST' }
  );
}

export async function archiveOperatorNotification(
  notificationId: string,
  workspace: NotificationWorkspace | 'all' = 'civic'
): Promise<void> {
  await fetchJson(
    `${API_BASE_URL}/api/notifications/operator/${encodeURIComponent(notificationId)}/archive?workspace=${encodeURIComponent(workspace)}`,
    { method: 'POST' }
  );
}

export async function fetchNotificationDeliveriesAudit(
  limit = 60
): Promise<NotificationDeliveryAuditResponse> {
  return fetchJson<NotificationDeliveryAuditResponse>(
    `${API_BASE_URL}/api/notifications/admin/deliveries?limit=${limit}`
  );
}

export interface PumpAllocationResult {
  isSimulated: boolean;
  label: string;
  pumpCount: number;
  recommendedJunctions: Array<{
    name: string;
    ward: string;
    currentRisk: number;
    projectedRisk: number;
    riskDropPts: number;
    nearbyHospitalsCount: number;
  }>;
  segmentsRelieved: number;
  meanRiskDropPts: number;
  hospitalApproachesImproved: number;
}

export async function simulatePumpAllocation(payload: {
  pumpCount: number;
  rainfallIntensityMmHr: number;
  durationHours: number;
  tideMeters: number;
  drainageEfficiencyPct: number;
}): Promise<PumpAllocationResult> {
  return fetchJson<PumpAllocationResult>(`${API_BASE_URL}/api/simulate-pumps`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

declare module '@shared/types' {
  interface CitizenFloodReport {
    trustScore?: number;
    verificationTier?: 'VERIFIED' | 'PENDING_AUDIT' | 'UNVERIFIED';
    trustBreakdown?: {
      zoneConsensusPts: number;
      photoIntegrityPts: number;
      crossSignalPts: number;
    };
    trustFlags?: string[];
    aiForensics?: {
      aiVerdict: 'AUTHENTIC_CAMERA' | 'METADATA_STRIPPED' | 'SUSPECTED_AI_SYNTHETIC' | 'NO_PHOTO';
      syntheticRiskScore: number;
      forensicEngine: string;
      forensicSignals: string[];
    };
    anonymous?: boolean;
    reporterName?: string;
  }

  interface CreateReportPayload {
    captureSource?: 'live_camera' | 'gallery' | 'none';
    capturedAt?: string;
    anonymous?: boolean;
    reporterName?: string;
    imageMetadata?: {
      originalWidth: number;
      originalHeight: number;
      originalFileName: string;
      hasExif: boolean;
      aiMarkers: string[];
    };
  }

  interface HotspotStatus {
    estimatedDepthCm?: number;
    depthSource?: 'LIVE_IOT_SENSOR' | 'HYDROLOGICAL_ESTIMATE' | 'CROWD_CORROBORATED' | 'HISTORICAL_BASELINE';
  }

  interface RouteResponse {
    routeExplanation?: {
      avoidedCorridors: number;
      tomtomDelayMinutes: number;
      maxEstimatedDepthCm: number;
      modelMethod: string;
    };
  }
}

export interface RailCorridorStatus {
  id: string;
  name: string;
  stations: string[];
  status: string;
  delayMinutes: number;
  note?: string;
}

export interface RailStatusResponse {
  status: 'LIVE' | 'STALE_CACHE' | 'FALLBACK';
  live: boolean;
  cached?: boolean;
  provider: string;
  updatedAt: string;
  corridors: RailCorridorStatus[];
  note?: string;
}

export interface TrafficIncidentItem {
  id: string;
  description: string;
  from: string;
  to: string;
  delaySeconds?: number | null;
  lengthMeters?: number | null;
  lat?: number | null;
  lng?: number | null;
}

export interface TrafficIncidentsResponse {
  status: 'LIVE' | 'STALE_CACHE' | 'FALLBACK';
  live: boolean;
  cached?: boolean;
  provider: string;
  bbox: string;
  updatedAt: string;
  incidentCount: number;
  incidents: TrafficIncidentItem[];
  note?: string;
}

export async function fetchRailStatus(): Promise<RailStatusResponse> {
  return fetchJson<RailStatusResponse>(`${API_BASE_URL}/api/rail/status`);
}

export async function fetchTrafficIncidents(): Promise<TrafficIncidentsResponse> {
  return fetchJson<TrafficIncidentsResponse>(`${API_BASE_URL}/api/traffic/incidents`);
}

export interface MultimodalRouteResponse {
  roadOption: {
    etaMin: number;
    distanceKm: number;
    maxDepthCm: number;
    activeTrafficDelays: number;
    trafficLive: boolean;
    safetyScore: number;
    safeRouteFound: boolean;
  };
  railOption: {
    lines: string[];
    stations: string[];
    interchange: string | null;
    delayMinutes: number;
    sampleTrains: Array<{
      trainNumber: string;
      trainName: string;
      delayMinutes: number;
      platform: string;
      status: string;
    }>;
    trackFloodWarnings: string[];
    firstMileKm: number;
    lastMileKm: number;
    totalEtaMin: number;
    safetyScore: number;
    railLive: boolean;
  };
  recommendedMode: 'RAIL' | 'ROAD';
  recommendationReason: string;
}

export async function fetchMultimodalRoute(payload: {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  originName?: string;
  destName?: string;
  vehicleType?: string;
  offlineMode?: boolean;
}): Promise<MultimodalRouteResponse> {
  return fetchJson<MultimodalRouteResponse>(`${API_BASE_URL}/api/routing/multimodal`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export type RescueSosStatus = 'STRANDED' | 'VOLUNTEER_DISPATCHED' | 'EN_ROUTE' | 'RESCUED_SAFE';

export interface RescueSosItem {
  id: string;
  citizenName: string;
  ward: string;
  lat: number;
  lng: number;
  peopleCount: number;
  waterDepthCm: number;
  needsMedical: boolean;
  note: string;
  landmark?: string;
  hazardSeverity?: string;
  immediateNeeds?: string[];
  callbackNote?: string;
  status: RescueSosStatus;
  zoneId: string | null;
  assignedVolunteerId?: string | null;
  assignedVolunteerName: string | null;
  assignedVolunteerSpecialty?: string | null;
  assignedVolunteerStatus?: string | null;
  createdAt: string;
}

export interface RescueZoneItem {
  id: string;
  name: string;
  ward: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  severity: 'high' | 'critical' | 'moderate';
  instructions: string;
  status: 'ACTIVE' | 'CLEARED_SAFE';
  assignedVolunteerIds: string[];
  strandedCitizensCount: number;
  rescuedCitizensCount: number;
  allCitizensRescued: boolean;
  depthCm?: number | null;
  source?: string;
  createdAt: string;
}

export interface RescueVolunteerItem {
  id: string;
  name: string;
  ward: string;
  specialty: string;
  phone: string;
  status: 'AVAILABLE' | 'ASSIGNED';
  assignedZoneId: string | null;
}

export interface AllSafeBroadcastItem {
  id: string;
  zoneId: string;
  zoneName: string;
  ward: string;
  rescuedCount: number;
  message: string;
  clearedAt: string;
}

export interface RescueTacticalSummary {
  activeZonesCount: number;
  clearedZonesCount: number;
  totalInboundSos: number;
  pendingSosCount: number;
  unitsDeployedCount: number;
  rescuedSafeCount: number;
  inboundByWard: Record<string, number>;
}

export interface RescueStateResponse {
  sosRequests: RescueSosItem[];
  emergencyZones: RescueZoneItem[];
  volunteers: RescueVolunteerItem[];
  allSafeBroadcasts: AllSafeBroadcastItem[];
  tacticalSummary?: RescueTacticalSummary;
}

export async function fetchRescueState(ticketIds?: string[]): Promise<RescueStateResponse> {
  const qs =
    ticketIds && ticketIds.length > 0
      ? `?ticket_id=${encodeURIComponent(ticketIds.join(','))}`
      : '';
  return fetchJson<RescueStateResponse>(`${API_BASE_URL}/api/rescue/state${qs}`);
}

export async function submitCitizenSos(payload: {
  citizenName: string;
  ward: string;
  lat: number;
  lng: number;
  peopleCount: number;
  waterDepthCm: number;
  needsMedical: boolean;
  note: string;
  landmark?: string;
  hazardSeverity?: string;
  immediateNeeds?: string[];
  callbackNote?: string;
}): Promise<{ sos: RescueSosItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/sos`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function assignVolunteerToSos(
  sosId: string,
  volunteerId: string
): Promise<{ sos: RescueSosItem; volunteer: RescueVolunteerItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/sos/${sosId}/assign`, {
    method: 'POST',
    body: JSON.stringify({ volunteerId }),
  });
}

export async function createEmergencyZone(payload: {
  name: string;
  ward: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  severity: 'high' | 'critical' | 'moderate';
  instructions: string;
  depthCm?: number;
  source?: string;
}): Promise<{ zone: RescueZoneItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/zones`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function dispatchVolunteersToZone(
  zoneId: string,
  volunteerIds: string[]
): Promise<{ zone: RescueZoneItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/zones/${zoneId}/dispatch`, {
    method: 'POST',
    body: JSON.stringify({ volunteerIds }),
  });
}

export async function updateSosRescueStatus(
  sosId: string,
  status: RescueSosStatus
): Promise<{ sos: RescueSosItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/sos/${sosId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export async function clearZoneAndBroadcastSafe(
  zoneId: string
): Promise<{ zone: RescueZoneItem; broadcast: AllSafeBroadcastItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/zones/${zoneId}/clear-and-broadcast`, {
    method: 'POST',
  });
}

export async function registerRescueVolunteer(payload: {
  name: string;
  ward: string;
  specialty: string;
  phone?: string;
}): Promise<{ volunteer: RescueVolunteerItem }> {
  return fetchJson(`${API_BASE_URL}/api/rescue/volunteers`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}


export interface AssistantQuickAction {
  label: string;
  tab: 'home' | 'transit' | 'travel' | 'weather' | 'rescue';
}

export interface AssistantChatMessage {
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  quickActions?: AssistantQuickAction[];
  engine?: 'n8n_agent' | 'fastapi_gemini_grounded' | 'fastapi_live_grounded';
}

export interface AssistantChatResponse {
  reply: string;
  engine: 'n8n_agent' | 'fastapi_gemini_grounded' | 'fastapi_live_grounded';
  sources: string[];
  quickActions: AssistantQuickAction[];
}

export async function sendAssistantChat(payload: {
  message: string;
  ward?: string;
  lat?: number;
  lng?: number;
  history?: Array<{ role: string; content: string }>;
}): Promise<AssistantChatResponse> {
  return fetchJson<AssistantChatResponse>(`${API_BASE_URL}/api/assistant/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
