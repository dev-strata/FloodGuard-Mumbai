import type {
  CitizenFloodReport,
  CivicPlaybookResponse,
  CreateReportPayload,
  ExplainResponse,
  HotspotsResponse,
  MedicalIsolationResponse,
  RiskGridResponse,
  RouteRequest,
  RouteResponse,
  TelemetryCondition,
} from '@shared/types';

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  'http://localhost:8000';

const OPERATOR_TOKEN_STORAGE_KEY = 'floodguard:operator_token';
export const DEMO_OPERATOR_PASSCODE = 'floodguard-ops-demo';

export function getOperatorToken(): string {
  if (typeof window === 'undefined') return '';
  return window.sessionStorage.getItem(OPERATOR_TOKEN_STORAGE_KEY) || '';
}

export function setOperatorToken(token: string): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.setItem(OPERATOR_TOKEN_STORAGE_KEY, token);
}

export function clearOperatorToken(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(OPERATOR_TOKEN_STORAGE_KEY);
}

export interface SimQueryParams {
  rainfallMmHr?: number;
  tideHeightM?: number;
  drainageEfficiencyPct?: number;
  offlineMode?: boolean;
}

function buildSimQuery(params: SimQueryParams): string {
  const qs = new URLSearchParams();
  if (params.rainfallMmHr !== undefined) qs.set('rainfall_mm_hr', String(params.rainfallMmHr));
  if (params.tideHeightM !== undefined) qs.set('tide_height_m', String(params.tideHeightM));
  if (params.drainageEfficiencyPct !== undefined)
    qs.set('drainage_efficiency_pct', String(params.drainageEfficiencyPct));
  if (params.offlineMode) qs.set('offline_mode', 'true');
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
  const res = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new ApiError(res.status, `API ${res.status}: ${txt || res.statusText}`);
  }
  return res.json() as Promise<T>;
}

export async function verifyOperatorPasscode(passcode: string): Promise<boolean> {
  await fetchJson<{ authenticated: boolean }>(`${API_BASE_URL}/api/auth/operator-verify`, {
    method: 'POST',
    body: JSON.stringify({ passcode }),
  });
  setOperatorToken(passcode);
  return true;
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
  params: SimQueryParams
): Promise<ExplainResponse> {
  const base = buildSimQuery(params);
  const sep = base ? '&' : '?';
  return fetchJson<ExplainResponse>(
    `${API_BASE_URL}/api/explain${base}${sep}lat=${lat}&lng=${lng}`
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
  const token = getOperatorToken();
  return fetchJson<CivicPlaybookResponse>(
    `${API_BASE_URL}/api/civic-playbook${buildSimQuery(params)}`,
    {
      headers: token ? { 'X-Operator-Token': token } : {},
    }
  );
}

export async function fetchReports(): Promise<CitizenFloodReport[]> {
  const data = await fetchJson<{ reports: CitizenFloodReport[] }>(`${API_BASE_URL}/api/reports`);
  return data.reports;
}

export async function submitCitizenReport(
  payload: CreateReportPayload
): Promise<CitizenFloodReport> {
  const data = await fetchJson<{ report: CitizenFloodReport }>(`${API_BASE_URL}/api/reports`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.report;
}

export async function upvoteCitizenReport(reportId: string): Promise<CitizenFloodReport> {
  const data = await fetchJson<{ report: CitizenFloodReport }>(
    `${API_BASE_URL}/api/reports/${reportId}/upvote`,
    { method: 'POST' }
  );
  return data.report;
}
