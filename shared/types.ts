import type { SeverityLevel, VehicleType } from './constants';

export type UserRole = 'citizen' | 'emergency' | 'civic';

export interface TelemetryCondition {
  rainfallMmHr: number;
  rainfall24hMm: number;
  tideHeightM: number;
  tideTrend: 'rising' | 'falling' | 'peak' | 'low';
  nextHighTideTime: string;
  nextHighTideHeightM: number;
  tidalLockActive: boolean;
  drainageEfficiencyPct: number;
  source: 'open-meteo-live' | 'cached-monsoon-fallback' | 'simulated';
  updatedAt: string;
  windSpeedKmh: number;
  humidityPct: number;
}

export interface RiskSegmentFeature {
  type: 'Feature';
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  properties: {
    edgeId: string;
    name: string;
    highway: string;
    ward: string;
    elevationM: number;
    twi: number;
    depthCm: number;
    severity: SeverityLevel;
    drainageRecoveryMins: number;
    tidalLockPenalty: number;
    citizenOverrideActive: boolean;
    lengthM: number;
  };
}

export interface RiskGridResponse {
  type: 'FeatureCollection';
  telemetry: TelemetryCondition;
  summary: {
    totalSegments: number;
    safeCount: number;
    cautionCount: number;
    deepCount: number;
    criticalCount: number;
    tidalLockCorridors: number;
    avgRecoveryMins: number;
  };
  features: RiskSegmentFeature[];
}

export interface HotspotStatus {
  id: string;
  name: string;
  ward: string;
  lat: number;
  lng: number;
  elevationM: number;
  twi: number;
  pumpingStation: string;
  depthCm: number;
  severity: SeverityLevel;
  tidalLockActive: boolean;
  drainageRecoveryMins: number;
  citizenReportsCount: number;
  recommendedAction: string;
}

export interface HotspotsResponse {
  telemetry: TelemetryCondition;
  hotspots: HotspotStatus[];
}

export interface ExplainFactor {
  label: string;
  value: string;
  impactPct: number;
  description: string;
}

export interface ExplainResponse {
  targetName: string;
  ward: string;
  lat: number;
  lng: number;
  depthCm: number;
  severity: SeverityLevel;
  tidalLockActive: boolean;
  drainageRecoveryMins: number;
  maxSafeVehicle: string;
  summaryText: string;
  factors: ExplainFactor[];
  telemetry: TelemetryCondition;
}

export interface RouteRequest {
  originLat: number;
  originLng: number;
  destLat: number;
  destLng: number;
  vehicleType: VehicleType;
  rainfallMmHr?: number;
  tideHeightM?: number;
  drainageEfficiencyPct?: number;
  offlineMode?: boolean;
}

export interface RouteWarning {
  segmentName: string;
  depthCm: number;
  severity: SeverityLevel;
  lat: number;
  lng: number;
  message: string;
}

export interface ComputedRoute {
  found: boolean;
  strategy: 'safe_clearance' | 'shortest_standard' | 'passable_fallback';
  distanceKm: number;
  etaMinutes: number;
  maxEncounteredDepthCm: number;
  avgDepthCm: number;
  impassableSegments: number;
  isSafeForVehicle: boolean;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  warnings: RouteWarning[];
  turnHints: string[];
}

export interface RouteResponse {
  vehicleType: VehicleType;
  vehicleMaxSafeDepthCm: number;
  telemetry: TelemetryCondition;
  safeRoute: ComputedRoute;
  standardRoute: ComputedRoute;
  comparison: {
    detourExtraKm: number;
    detourExtraMins: number;
    avoidedCriticalSegments: number;
    depthReductionCm: number;
  };
}

export interface HospitalReachability {
  id: string;
  name: string;
  ward: string;
  lat: number;
  lng: number;
  beds: number;
  traumaLevel: string;
  reachable: boolean;
  nearestPassableEtaMins: number | null;
  isolationSeverity: 'accessible' | 'restricted' | 'isolated';
  blockedApproachesCount: number;
  recommendedStagingLat: number;
  recommendedStagingLng: number;
}

export interface IsolationZone {
  id: string;
  ward: string;
  name: string;
  centerLat: number;
  centerLng: number;
  radiusM: number;
  estimatedPopulationAffected: number;
  nearestHospitalName: string;
  ambulanceEtaMins: number | null;
  status: 'isolated' | 'delayed';
  reason: string;
}

export interface AmbulanceStandbyPin {
  id: string;
  callsign: string;
  lat: number;
  lng: number;
  targetWard: string;
  targetHotspot: string;
  reason: string;
  coverageRadiusKm: number;
}

export interface MedicalIsolationResponse {
  telemetry: TelemetryCondition;
  summary: {
    totalHospitals: number;
    accessibleHospitals: number;
    restrictedHospitals: number;
    isolatedHospitals: number;
    isolatedZonesCount: number;
    estimatedCitizensInDelayedZones: number;
    recommendedStandbyAmbulances: number;
  };
  hospitals: HospitalReachability[];
  isolationZones: IsolationZone[];
  standbyPins: AmbulanceStandbyPin[];
}

export interface CivicPlaybookAction {
  id: string;
  priority: 'P0' | 'P1' | 'P2';
  ward: string;
  title: string;
  targetLocation: string;
  lat: number;
  lng: number;
  triggerMetric: string;
  actionType: 'dewatering_pump' | 'traffic_diversion' | 'subway_closure' | 'floodgate_ops' | 'ndr_standby';
  etaToCriticalMins: number;
  recommendedUnits: string;
}

export interface CivicPlaybookResponse {
  telemetry: TelemetryCondition;
  alertLevel: 'NORMAL' | 'ORANGE_ALERT' | 'RED_ALERT_TIDAL_LOCK';
  actions: CivicPlaybookAction[];
  wardReadiness: Array<{
    ward: string;
    riskScore: number;
    activeHotspots: number;
    pumpUtilizationPct: number;
    avgRecoveryMins: number;
  }>;
}

export interface CitizenFloodReport {
  id: string;
  lat: number;
  lng: number;
  locationName: string;
  ward: string;
  reportedDepthCm: number;
  severity: SeverityLevel;
  description: string;
  vehicleStuck: boolean;
  reporterName?: string;
  contactNumber?: string;
  photoUrl?: string | null;
  upvotes: number;
  verified: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface CreateReportPayload {
  lat: number;
  lng: number;
  locationName: string;
  reportedDepthCm: number;
  description: string;
  vehicleStuck: boolean;
  reporterName?: string;
  contactNumber?: string;
  photoBase64?: string | null;
}
