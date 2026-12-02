import type {
  AuditLogEntry,
  AuditLogResponse,
  CitizenFloodReport,
  CivicPlaybookResponse,
  CreateReportPayload,
  EvaluationMetricsResponse,
  EvidenceStatus,
  ExplainResponse,
  FloodArchiveEvent,
  FloodIncident,
  HotspotsResponse,
  IncidentStatus,
  MedicalIsolationResponse,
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

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method || 'GET').toUpperCase();
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(isMutation ? { 'X-CSRF-Protection': '1' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new ApiError(res.status, `API ${res.status}: ${txt || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function loginOperator(
  passcode: string
): Promise<{ authenticated: boolean; role: string; expiresAt: string }> {
  return fetchJson(`${API_BASE_URL}/api/auth/operator-login`, {
    method: 'POST',
    body: JSON.stringify({ passcode }),
  });
}

export async function fetchOperatorSession(): Promise<{
  authenticated: boolean;
  configured?: boolean;
  role?: string;
  expiresAt?: string;
}> {
  return fetchJson(`${API_BASE_URL}/api/auth/operator-session`);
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

export async function fetchHotspots(params: SimQueryParams): Promise<HotspotsResponse> {
  return fetchJson<HotspotsResponse>(`${API_BASE_URL}/api/hotspots${buildSimQuery(params)}`);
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
