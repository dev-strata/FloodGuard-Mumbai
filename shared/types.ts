import type { SeverityLevel, VehicleType } from './constants';

export type UserRole = 'citizen' | 'emergency' | 'civic';

export type TelemetryStatus =
  | 'live'
  | 'cached'
  | 'stale'
  | 'partial'
  | 'simulated'
  | 'offline'
  | 'unavailable'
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
  fetchedAt: string | null;
  dataTimestamp: string | null;
  snapshotCreatedAt?: string;
  validUntil?: string | null;
  ageMinutes: number | null;
  timestampValid?: boolean;
  isFallback: boolean;
  isSimulated: boolean;
  isDemo?: boolean;
  partialAvailability?: boolean;
  weatherStatus?: TelemetryStatus;
  marineStatus?: TelemetryStatus;
  weatherFetchedAt?: string | null;
  marineFetchedAt?: string | null;
  weatherDataTimestamp?: string | null;
  marineDataTimestamp?: string | null;
  locationScope?: string;
  scenarioDurationHours?: number;
  drainInterventionBoostPct?: number;
  tideContextNote?: string | null;
  note?: string;
}

export interface WeatherProviderBlock {
  status: TelemetryStatus;
  source: string;
  sourceType?: string;
  measurementType?: string;
  licence: string;
  currentPrecipitationMmHr: number | null;
  past1hMm: number | null;
  past6hMm: number | null;
  past24hMm: number | null;
  next1hForecastMm: number | null;
  next6hForecastMm: number | null;
  windSpeedKmh: number | null;
  humidityPct: number | null;
  fetchedAt: string | null;
  dataTimestamp: string | null;
  validUntil: string | null;
  ageMinutes: number | null;
  timestampValid?: boolean;
  locationScope: string;
  coordinates: { lat: number; lng: number };
  missingInputs: string[];
  error?: string | null;
}

export interface MarineProviderBlock {
  status: TelemetryStatus;
  source: string;
  sourceType?: string;
  measurementType?: string;
  licence: string;
  seaLevelMslM: number | null;
  provisionalChartDatumTideM: number | null;
  datumOffsetM: number;
  datumProvisional: boolean;
  tideTrend: 'rising' | 'falling' | 'peak' | 'low' | 'unavailable';
  nextHighTideTime: string;
  nextHighTideM: number | null;
  waveHeightM?: number | null;
  fetchedAt: string | null;
  dataTimestamp: string | null;
  validUntil: string | null;
  ageMinutes: number | null;
  timestampValid?: boolean;
  locationScope: string;
  coordinates: { lat: number; lng: number };
  tideContextNote: string;
  missingInputs: string[];
  error?: string | null;
}

export interface HourlyForecastSlot {
  offsetHours: number;
  label: string;
  timeIso: string;
  rainMm: number | null;
  tideHeightM: number | null;
  rainAvailable: boolean;
  tideAvailable: boolean;
}

export interface CrossingAlternative {
  edgeId: string;
  name: string;
  structureClass: StructureClass;
  distanceM: number;
  lat: number;
  lng: number;
  riskScore: number;
  riskCategory: RiskCategory;
}

export interface CrossingComparisonItem {
  id: string;
  name: string;
  ward: string;
  lat: number;
  lng: number;
  riskScore: number;
  riskCategory: RiskCategory;
  evidenceStatus: EvidenceStatus;
  dataFreshness: TelemetryStatus;
  alternativeAvailableInGraph: boolean;
  alternativeConnector: CrossingAlternative | null;
  alternativeNote: string;
}

export interface CrossingsResponse {
  telemetry: TelemetryCondition;
  crossings: CrossingComparisonItem[];
}

export interface TelemetryCondition {
  rainfallMmHr: number | null;
  rainfall1hMm: number | null;
  rainfall6hMm: number | null;
  rainfall24hMm: number | null;
  forecastNext1hMm: number | null;
  forecastNext6hMm: number | null;
  tideHeightM: number | null;
  seaLevelMslM?: number | null;
  tideTrend: 'rising' | 'falling' | 'peak' | 'low' | 'unavailable';
  nextHighTideTime: string;
  nextHighTideHeightM: number | null;
  tidalLockActive: boolean;
  hourlyForecast6h?: HourlyForecastSlot[];
  drainageEfficiencyPct: number;
  rainfallAvailable?: boolean;
  marineAvailable?: boolean;
  partialAvailability?: boolean;
  locationScope?: string;
  dataQualityLevel?: DataQualityLevel;
  missingInputs?: string[];
  weather?: WeatherProviderBlock;
  marine?: MarineProviderBlock;
  source: string;
  provenance: DataProvenance;
  updatedAt: string;
  windSpeedKmh: number | null;
  humidityPct: number | null;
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
    isHardBlocked?: boolean;
    blockReasons?: string[];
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
    hardBlockedSegments?: number;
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
  hourlyForecast6h?: HourlyForecastSlot[];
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
  hourlyForecast6h?: HourlyForecastSlot[];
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
  safetyScreened?: boolean;
  unscreenedWarning?: string | null;
  distanceKm: number;
  etaMinutes: number;
  maxRiskScore: number;
  avgRiskScore: number;
  maxExposureCost: number;
  avgExposureCost: number;
  highHazardSegments: number;
  blockedSegmentsCount?: number;
  uncertainDrainageSegments: number;
  unknownSegments?: number;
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

export interface ExcludedBlockedSegment {
  edgeId: string;
  segmentName: string;
  reason: string;
  evidenceStatus: EvidenceStatus;
  lat: number;
  lng: number;
}

export interface AmbiguousClosureNote {
  id?: string;
  label: string;
  lat: number;
  lng: number;
  hazardType: string;
  nearestCandidateName?: string | null;
  nearestDistanceM?: number | null;
  evidenceStatus?: EvidenceStatus;
  reason: string;
}

export interface RouteResponse {
  coverageSupported: boolean;
  safeRouteFound?: boolean;
  noSafeRouteReason?: string | null;
  unsupportedReason?: string;
  vehicleType: VehicleType;
  vehicleScreeningMaxRisk: number;
  originSnapMeters: number;
  destSnapMeters: number;
  isSimulated: boolean;
  excludedBlockedSegments?: ExcludedBlockedSegment[];
  excludedBlockedCount?: number;
  ambiguousClosures?: AmbiguousClosureNote[];
  routeLimitations?: string[];
  screeningAssumptions: string[];
  telemetry: TelemetryCondition;
  safeRoute: ComputedRoute | null;
  standardRoute: ComputedRoute | null;
  comparison: {
    detourExtraKm: number;
    detourExtraMins: number;
    avoidedHighHazardSegments: number;
    avoidedBlockedSegments?: number;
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

export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent';

export type NotificationCategory =
  | 'citizen_report'
  | 'verification'
  | 'road_closure'
  | 'incident'
  | 'weather';

export type NotificationWorkspace = 'citizen' | 'civic' | 'emergency';

export interface InAppNotificationItem {
  id: string;
  recipientRecordId: string;
  eventKey: string;
  eventType: string;
  title: string;
  message: string;
  priority: NotificationPriority;
  category: NotificationCategory | string;
  targetWorkspace: string;
  reportId?: string | null;
  incidentId?: string | null;
  ward?: string | null;
  sourceVerificationStatus: string;
  metadata?: Record<string, unknown>;
  isRead: boolean;
  readAt?: string | null;
  isArchived?: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  clientIdHash?: string;
  notificationsEnabled: boolean;
  pushEnabled: boolean;
  subscribedWards: string[];
  enabledCategories: string[];
  updatedAt?: string | null;
}

export interface PushDeviceSummary {
  id: string;
  platform: 'android' | 'ios';
  appId: string;
  appVersion?: string | null;
  tokenPreview: string;
  tokenStatus: 'active' | 'revoked' | 'invalid_token';
  lastRegisteredAt?: string | null;
  lastError?: string | null;
}

export interface NotificationStatusResponse {
  registered: boolean;
  activeDeviceCount: number;
  devices: PushDeviceSummary[];
  preferences: NotificationPreferences;
  clientToken?: string;
}

export interface NotificationInboxResponse {
  items: InAppNotificationItem[];
  unreadCount: number;
  total: number;
  hasMore: boolean;
}

export interface NotificationOutboxSummary {
  id: string;
  event_key: string;
  event_type: string;
  priority: NotificationPriority;
  category: string;
  ward?: string | null;
  source_verification_status?: string | null;
  created_at: string;
}

export interface NotificationDeliveryRecord {
  id: string;
  notification_id: string;
  channel: 'in_app' | 'expo_push';
  delivery_status:
    | 'pending'
    | 'processing'
    | 'submitted'
    | 'delivered'
    | 'retry_waiting'
    | 'failed'
    | 'invalid_token'
    | 'dead_letter';
  attempt_count: number;
  expo_ticket_id?: string | null;
  expo_receipt_id?: string | null;
  last_error?: string | null;
  last_attempt_at?: string | null;
  next_retry_at?: string | null;
  delivered_at?: string | null;
  created_at: string;
}

export interface NotificationDeliveryAuditResponse {
  notifications: NotificationOutboxSummary[];
  deliveries: NotificationDeliveryRecord[];
  deliverySummary: Record<string, number>;
}

export type TrafficCrossCheckTag =
  | 'normal_traffic_disruption'
  | 'traffic_corroborated_disruption';

export interface TrafficIncidentItem {
  id: string;
  geometryType: 'LineString' | 'Point' | string;
  coordinates: unknown;
  iconCategory: number;
  categoryLabel: string;
  magnitudeOfDelay: number;
  magnitudeLabel: string;
  from: string;
  to: string;
  delaySeconds?: number | null;
  nearestCorridor?: string | null;
  distanceToCorridorM?: number | null;
  crossCheckTag: TrafficCrossCheckTag;
}

export interface TrafficIncidentsResponse {
  status: 'live' | 'unavailable';
  reason?: string | null;
  provenance: string;
  fetchedAt?: string | null;
  rainfallMmHr: number;
  incidents: TrafficIncidentItem[];
}
