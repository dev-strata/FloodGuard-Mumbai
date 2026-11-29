import type { SeverityLevel, VehicleType } from './constants';

export type UserRole = 'citizen' | 'emergency' | 'civic';

export type TelemetryStatus = 'live' | 'cached' | 'stale' | 'simulated' | 'offline';

export type EvidenceStatus =
  | 'predicted_risk'
  | 'reported'
  | 'corroborated'
  | 'verified'
  | 'resolved'
  | 'rejected';

export interface DataProvenance {
  status: TelemetryStatus;
  source: string;
  licence: string;
  fetchedAt: string;
  dataTimestamp: string;
  ageMinutes: number;
  isFallback: boolean;
  isSimulated: boolean;
  note?: string;
}

export interface TelemetryCondition {
  rainfallMmHr: number;
  rainfall1hMm: number;
  rainfall6hMm: number;
  rainfall24hMm: number;
  forecastNext1hMm: number;
  forecastNext6hMm: number;
  tideHeightM: number;
  tideTrend: 'rising' | 'falling' | 'peak' | 'low';
  nextHighTideTime: string;
  nextHighTideHeightM: number;
  tidalLockActive: boolean;
  drainageEfficiencyPct: number;
  source:
    | 'open-meteo-live'
    | 'open-meteo-cached'
    | 'open-meteo-stale'
    | 'cached-monsoon-fallback'
    | 'simulated';
  provenance: DataProvenance;
  updatedAt: string;
  windSpeedKmh: number;
  humidityPct: number;
}

export type RiskCategory = 'low' | 'moderate' | 'high' | 'severe';
export type ConfidenceLevel = 'low' | 'medium' | 'high';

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
    handM: number;
    slopePct: number;
    imperviousPct: number;
    drainageDataKnown: boolean;
    twi: number;
    riskScore: number;
    riskCategory: RiskCategory;
    confidence: ConfidenceLevel;
    missingInputs: string[];
    modelVersion: string;
    predictionTime: string;
    forecastHorizon: string;
    dataFreshness: TelemetryStatus;
    evidenceStatus: EvidenceStatus;
    isSimulatedEvidence: boolean;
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
  modelVersion: string;
  telemetry: TelemetryCondition;
  summary: {
    totalSegments: number;
    safeCount: number;
    cautionCount: number;
    deepCount: number;
    criticalCount: number;
    tidalLockCorridors: number;
    avgRiskScore: number;
    uncertainDrainageSegments: number;
    predictedOnlySegments: number;
    observedOrCorroboratedSegments: number;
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
  handM: number;
  imperviousPct: number;
  drainageDataKnown: boolean;
  twi: number;
  pumpingStation: string;
  riskScore: number;
  riskCategory: RiskCategory;
  confidence: ConfidenceLevel;
  missingInputs: string[];
  modelVersion: string;
  evidenceStatus: EvidenceStatus;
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
  riskScore: number;
  riskCategory: RiskCategory;
  confidence: ConfidenceLevel;
  missingInputs: string[];
  modelVersion: string;
  predictionTime: string;
  forecastHorizon: string;
  dataFreshness: TelemetryStatus;
  evidenceStatus: EvidenceStatus;
  isSimulatedEvidence: boolean;
  handM: number;
  slopePct: number;
  imperviousPct: number;
  drainageDataKnown: boolean;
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
  riskScore: number;
  evidenceStatus: EvidenceStatus;
  depthCm: number;
  severity: SeverityLevel;
  lat: number;
  lng: number;
  message: string;
}

export interface ComputedRoute {
  found: boolean;
  strategy: 'lower_hazard_exposure' | 'shortest_standard' | 'conservative_fallback';
  distanceKm: number;
  etaMinutes: number;
  maxRiskScore: number;
  avgRiskScore: number;
  highHazardSegments: number;
  uncertainDrainageSegments: number;
  corroboratedSegments: number;
  meetsScreeningCriteria: boolean;
  maxEncounteredDepthCm: number;
  avgDepthCm: number;
  impassableSegments: number;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  warnings: RouteWarning[];
  turnHints: string[];
}

export interface RouteResponse {
  vehicleType: VehicleType;
  vehicleScreeningMaxRisk: number;
  vehicleMaxSafeDepthCm: number;
  originSnapMeters: number;
  destSnapMeters: number;
  screeningAssumptions: string[];
  telemetry: TelemetryCondition;
  safeRoute: ComputedRoute;
  standardRoute: ComputedRoute;
  comparison: {
    detourExtraKm: number;
    detourExtraMins: number;
    avoidedHighHazardSegments: number;
    riskReductionScore: number;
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
  label: string;
  isSimulated: true;
  screeningCriteria: string;
  lat: number;
  lng: number;
  targetWard: string;
  targetHotspot: string;
  reason: string;
  coverageRadiusKm: number;
}

export interface MedicalIsolationResponse {
  telemetry: TelemetryCondition;
  populationSource: string;
  populationMethodology: string;
  disclaimer: string;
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
  triggerRule: string;
  supportingEvidence: string;
  isRecommendedSimulated: true;
  actionType:
    | 'dewatering_pump'
    | 'traffic_diversion'
    | 'subway_closure'
    | 'floodgate_ops'
    | 'ndr_standby';
  etaToCriticalMins: number;
  recommendedUnits: string;
}

export interface CivicPlaybookResponse {
  telemetry: TelemetryCondition;
  alertLevel: 'NORMAL' | 'ORANGE_ALERT' | 'RED_ALERT_TIDAL_LOCK';
  disclaimer: string;
  actions: CivicPlaybookAction[];
  wardReadiness: Array<{
    ward: string;
    riskScore: number;
    activeHotspots: number;
    pumpUtilizationPct: number;
    avgRecoveryMins: number;
  }>;
}

export type IncidentStatus =
  | 'new'
  | 'reviewing'
  | 'acknowledged'
  | 'assigned'
  | 'in_progress'
  | 'resolved'
  | 'rejected';

export interface IncidentStatusHistoryEntry {
  status: IncidentStatus;
  timestamp: string;
  actor: string;
  notes?: string;
}

export interface FloodIncident {
  id: string;
  title: string;
  locationName: string;
  ward: string;
  lat: number;
  lng: number;
  severity: RiskCategory;
  triggerReason: string;
  evidenceClassification: EvidenceStatus;
  dataFreshness: TelemetryStatus;
  linkedReportIds: string[];
  linkedSensorIds: string[];
  assignedTask: string;
  assignedTeam: string;
  operatorNotes: string;
  status: IncidentStatus;
  statusHistory: IncidentStatusHistoryEntry[];
  isSimulated: boolean;
  createdAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
}

export interface FloodArchiveEvent {
  id: string;
  eventDate: string;
  ward: string;
  corridorName: string;
  durationHours: number;
  peakRainfallMm24h: number;
  causeSummary: string;
  recordType: 'historical_reference' | 'recorded_outcome';
  sourceAttribution: string;
  isSimulated: false;
}

export interface EvaluationMetricsResponse {
  evaluationStatus: 'computed' | 'insufficient_data';
  minimumRequiredOutcomes: number;
  realOutcomesCount: number;
  excludedSimulatedCount: number;
  precision: number | null;
  recall: number | null;
  f1Score: number | null;
  accuracy: number | null;
  confusionMatrix: {
    tp: number;
    fp: number;
    tn: number;
    fn: number;
  } | null;
  explanation: string;
}

export interface ScenarioCompareResponse {
  isSimulated: true;
  variablesChanged: string[];
  baselineSummary: {
    avgRiskScore: number;
    highRiskSegments: number;
    severeSegments: number;
    avgRecoveryMins: number;
    dataFreshness: TelemetryStatus;
  };
  scenarioSummary: {
    avgRiskScore: number;
    highRiskSegments: number;
    severeSegments: number;
    avgRecoveryMins: number;
    dataFreshness: 'simulated';
  };
  delta: {
    avgRiskDelta: number;
    highRiskSegmentsDelta: number;
    severeSegmentsDelta: number;
    avgRecoveryMinsDelta: number;
  };
  topWardDeltas: Array<{
    ward: string;
    baselineRisk: number;
    scenarioRisk: number;
    delta: number;
  }>;
}

export type HazardType =
  | 'waterlogging'
  | 'drain_overflow'
  | 'subway_flood'
  | 'road_closure';

export interface StatusHistoryEntry {
  status: EvidenceStatus;
  timestamp: string;
  actor: string;
  notes?: string;
}

export interface CitizenFloodReport {
  id: string;
  clientReportId?: string;
  lat: number;
  lng: number;
  locationName: string;
  ward: string;
  hazardType: HazardType;
  reportedDepthCm: number;
  severity: SeverityLevel;
  description: string;
  vehicleStuck: boolean;
  photoUrl?: string | null;
  upvotes: number;
  evidenceStatus: EvidenceStatus;
  corroborationReason?: string | null;
  operatorNotes?: string;
  verifiedAt?: string | null;
  resolvedAt?: string | null;
  statusHistory?: StatusHistoryEntry[];
  verified: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface CreateReportPayload {
  clientReportId?: string;
  lat: number;
  lng: number;
  locationName: string;
  hazardType?: HazardType;
  reportedDepthCm: number;
  description: string;
  vehicleStuck: boolean;
  photoBase64?: string | null;
}

export interface SimulatedSensorReading {
  id: string;
  deviceId: string;
  locationName: string;
  ward: string;
  lat: number;
  lng: number;
  depthCm: number;
  thresholdCm: number;
  thresholdExceeded: boolean;
  isSimulated: true;
  source: 'simulated_virtual_sensor';
  label: string;
  createdAt: string;
  expiresAt: string;
}
