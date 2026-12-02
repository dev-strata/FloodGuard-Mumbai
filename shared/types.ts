import type { SeverityLevel, VehicleType } from './constants';

export type UserRole = 'citizen' | 'emergency' | 'civic';

export type TelemetryStatus =
  | 'live'
  | 'cached'
  | 'stale'
  | 'simulated'
  | 'offline'
  | 'invalid_timestamp';

export type EvidenceStatus =
  | 'predicted_risk'
  | 'reported'
  | 'corroborated'
  | 'verified'
  | 'rejected';

export type OperationalStatus = 'active' | 'resolved';

export type StructureClass =
  | 'bridge_deck'
  | 'bridge_approach'
  | 'tunnel'
  | 'underpass'
  | 'surface'
  | 'unclassified';

export interface DataProvenance {
  status: TelemetryStatus;
  source: string;
  sourceType?: string;
  measurementType?: string;
  licence: string;
  fetchedAt: string;
  dataTimestamp: string | null;
  snapshotCreatedAt?: string;
  ageMinutes: number | null;
  timestampValid?: boolean;
  isFallback: boolean;
  isSimulated: boolean;
  scenarioDurationHours?: number;
  drainInterventionBoostPct?: number;
  tideContextNote?: string;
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
export type DataQualityLevel = 'low' | 'medium' | 'high';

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
    structureClass: StructureClass;
    ward: string;
    elevationM: number;
    handProxyM: number;
    slopePct: number;
    imperviousnessProxyPct: number;
    drainageCapacityKnown: boolean;
    nearMappedPumpingStation: boolean;
    riskScore: number;
    riskCategory: RiskCategory;
    dataQualityLevel: DataQualityLevel;
    confidence: DataQualityLevel; // deprecated alias for dataQualityLevel
    missingInputs: string[];
    modelVersion: string;
    predictionTime: string;
    forecastHorizon: string;
    dataFreshness: TelemetryStatus;
    evidenceStatus: EvidenceStatus;
    isSimulatedCorrelation: boolean;
    simulatedClassification?: string | null;
    citizenReportedDepthCm?: number | null;
    severity: SeverityLevel;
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
  handProxyM: number;
  imperviousnessProxyPct: number;
  drainageCapacityKnown: boolean;
  nearMappedPumpingStation: boolean;
  pumpingStation: string;
  riskScore: number;
  riskCategory: RiskCategory;
  dataQualityLevel: DataQualityLevel;
  confidence: DataQualityLevel;
  missingInputs: string[];
  modelVersion: string;
  evidenceStatus: EvidenceStatus;
  isSimulatedCorrelation: boolean;
  citizenReportedDepthCm?: number | null;
  severity: SeverityLevel;
  tidalLockActive: boolean;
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
  edgeId: string;
  snapDistanceM: number;
  targetName: string;
  ward: string;
  lat: number;
  lng: number;
  structureClass: StructureClass;
  riskScore: number;
  riskCategory: RiskCategory;
  dataQualityLevel: DataQualityLevel;
  confidence: DataQualityLevel;
  missingInputs: string[];
  modelVersion: string;
  predictionTime: string;
  forecastHorizon: string;
  dataFreshness: TelemetryStatus;
  evidenceStatus: EvidenceStatus;
  isSimulatedCorrelation: boolean;
  simulatedClassification?: string | null;
  citizenReportedDepthCm?: number | null;
  simulatedSensorDepthCm?: number | null;
  handProxyM: number;
  slopePct: number;
  imperviousnessProxyPct: number;
  drainageCapacityKnown: boolean;
  nearMappedPumpingStation: boolean;
  severity: SeverityLevel;
  tidalLockActive: boolean;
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
  rainfallDurationHours?: number;
  tideHeightM?: number;
  drainageEfficiencyPct?: number;
  drainInterventionBoostPct?: number;
  offlineMode?: boolean;
  allowSimulated?: boolean;
}

export interface RouteWarning {
  segmentName: string;
  riskScore: number;
  effectiveExposureCost: number;
  evidenceStatus: EvidenceStatus;
  severity: SeverityLevel;
  lat: number;
  lng: number;
  message: string;
}

export interface ComputedRoute {
  found: boolean;
  strategy: 'lower_risk_candidate_route' | 'shortest_standard' | 'conservative_fallback';
  distanceKm: number;
  etaMinutes: number;
  maxRiskScore: number;
  avgRiskScore: number;
  maxExposureCost: number;
  avgExposureCost: number;
  highHazardSegments: number;
  uncertainDrainageSegments: number;
  staleDataSegments: number;
  corroboratedSegments: number;
  meetsScreeningCriteria: boolean;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
  warnings: RouteWarning[];
  turnHints: string[];
}

export interface RouteResponse {
  coverageSupported: boolean;
  unsupportedReason?: string;
  vehicleType: VehicleType;
  vehicleScreeningMaxRisk: number;
  originSnapMeters: number;
  destSnapMeters: number;
  isSimulated: boolean;
  screeningAssumptions: string[];
  telemetry: TelemetryCondition;
  safeRoute: ComputedRoute | null;
  standardRoute: ComputedRoute | null;
  comparison: {
    detourExtraKm: number;
    detourExtraMins: number;
    avoidedHighHazardSegments: number;
    riskScoreReduction: number;
    exposureCostReduction: number;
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
  screeningThresholdRisk: number;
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
  evidenceClassification: Extract<EvidenceStatus, 'predicted_risk' | 'reported' | 'corroborated' | 'verified'>;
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

export interface PublicIncidentSummary {
  id: string;
  title: string;
  locationName: string;
  ward: string;
  lat: number;
  lng: number;
  severity: RiskCategory;
  evidenceClassification: Extract<EvidenceStatus, 'predicted_risk' | 'reported' | 'corroborated' | 'verified'>;
  dataFreshness: TelemetryStatus;
  status: IncidentStatus;
  isSimulated: boolean;
  updatedAt: string;
}

export interface FloodArchiveEvent {
  id: string;
  eventDate: string;
  ward: string;
  corridorName: string;
  lat: number | null;
  lng: number | null;
  geographicPrecision: string;
  coordinatesVerified: boolean;
  durationHours: number;
  peakRainfallMm24h: number;
  causeSummary: string;
  recordType: 'historical_reference' | 'recorded_outcome';
  verificationStatus: string;
  sourceAttribution: string;
  sourceOrganization: string;
  sourceTitle: string;
  sourceUrl: string | null;
  retrievalDate: string;
  limitations: string;
  isSimulated: false;
}

export interface EvaluationMetricsResponse {
  evaluationStatus: 'computed' | 'insufficient_data';
  methodologyStatus: string;
  minimumRequiredOutcomes: number;
  realOutcomesCount: number;
  pairedSnapshotOutcomesCount: number;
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
  telemetry: TelemetryCondition;
  variablesChanged: string[];
  baselineSummary: {
    avgRiskScore: number;
    highRiskSegments: number;
    severeSegments: number;
    dataFreshness: TelemetryStatus;
  };
  scenarioSummary: {
    avgRiskScore: number;
    highRiskSegments: number;
    severeSegments: number;
    dataFreshness: 'simulated';
  };
  delta: {
    avgRiskDelta: number;
    highRiskSegmentsDelta: number;
    severeSegmentsDelta: number;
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
  status: string;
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
  reportedDepthCm: number | null;
  depthUnknown?: boolean;
  severity: SeverityLevel;
  description: string;
  vehicleStuck: boolean;
  photoUrl?: string | null;
  hasPhoto?: boolean;
  upvotes: number;
  evidenceStatus: Exclude<EvidenceStatus, 'predicted_risk'>;
  operationalStatus: OperationalStatus;
  corroborationReason?: string | null;
  operatorNotes?: string;
  verifiedAt?: string | null;
  resolvedAt?: string | null;
  statusHistory?: StatusHistoryEntry[];
  verified: boolean;
  persistenceStatus?: string;
  createdAt: string;
  expiresAt: string;
}

export interface CreateReportPayload {
  clientReportId?: string;
  lat: number;
  lng: number;
  locationName: string;
  hazardType?: HazardType;
  reportedDepthCm?: number;
  depthUnknown?: boolean;
  description: string;
  vehicleStuck: boolean;
  photoBase64?: string | null;
}

export interface AuditLogEntry {
  id: string;
  action: string;
  targetId: string | null;
  operatorRole: string;
  notes: string;
  createdAt: string;
}

export interface AuditLogResponse {
  entries: AuditLogEntry[];
  securitySummary: {
    appEnv: string;
    operatorAuthConfigured: boolean;
    expectedWorkers: number;
    reportRateLimitPerMin: number;
    persistence: {
      degraded: boolean;
      supabaseConfigured: boolean;
      mode?: 'supabase_postgres' | 'local_json_fallback';
      dbReadFailures: number;
      dbWriteFailures: number;
      localFallbackWrites?: number;
      lastError?: string | null;
      lastErrorOperation?: string | null;
      lastErrorAt?: string | null;
    };
  };
}

export interface SystemHealthStatus {
  status: 'ok' | 'degraded';
  degraded: boolean;
  service: string;
  appEnv: string;
  operatorAuthConfigured: boolean;
  expectedWorkers: number;
  nodes: number;
  edges: number;
  graphLoaded?: boolean;
  dbReadFailures?: number;
  dbWriteFailures?: number;
  hotspots: number;
  hospitals: number;
  persistence: {
    supabaseConfigured?: boolean;
    mode: 'supabase_postgres' | 'local_json_fallback';
    degraded: boolean;
    dbWriteFailures: number;
    dbReadFailures: number;
    localFallbackWrites: number;
    lastError?: string | null;
    lastErrorOperation: string | null;
    lastErrorAt: string | null;
  };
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

export interface SimulatedCorrelation {
  classification: 'SIMULATED_SCENARIO_CORRELATION';
  isSimulated: true;
  reportId: string;
  sensorId: string;
  deviceId: string;
  distanceM: number;
  handProxyM: number;
  note: string;
}
