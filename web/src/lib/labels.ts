/**
 * Single Display-Only Label Registry for FloodGuard Mumbai.
 * Maps internal backend/model/audit/provenance keys to plain-English labels and descriptions.
 * Never mutates backend payload keys or stored identifiers.
 */

export interface LabelEntry {
  label: string;
  description: string;
}

export const LABEL_REGISTRY: Record<string, LabelEntry> = {
  // Missing inputs & model factors
  imperviousness_10m_lulc_raster: {
    label: 'Surface imperviousness (10 m land cover)',
    description: 'Gridded 10 m land-cover proxy used when parcel-level runoff surveys are unavailable.',
  },
  true_dem_flow_accumulation_hand: {
    label: 'True DEM flow accumulation (HAND)',
    description: 'Height Above Nearest Drainage proxy derived from coarse elevation data.',
  },
  local_swd_drainage_capacity: {
    label: 'Local SWD drainage capacity',
    description: 'Actual municipal stormwater drain pipe capacity is not mapped.',
  },
  stormwater_drain_capacity: {
    label: 'BMC stormwater drain capacity',
    description: 'Municipal stormwater drain pipe capacity is unmapped.',
  },
  bmc_swd_pipe_capacity: {
    label: 'BMC stormwater drain pipe capacity',
    description: 'Municipal stormwater drain pipe capacity is unmapped.',
  },
  live_tide_gauge: {
    label: 'Live coastal tide gauge',
    description: 'Real-time harbour tide gauge is not connected; provisional coastal model used.',
  },
  live_rain_gauge: {
    label: 'Live ward rain gauge',
    description: 'Automatic ward-level rain gauge is not connected; gridded forecast used.',
  },
  official_imd_rain_gauge: {
    label: 'Official IMD rain gauge',
    description: 'Direct IMD station gauge feed is not connected.',
  },
  official_colaba_apollo_bunder_tide_gauge: {
    label: 'Official Colaba / Apollo Bunder tide gauge',
    description: 'Official harmonic tide-gauge feed is not connected.',
  },
  official_imd_rain_gauge_and_colaba_tide_gauge: {
    label: 'Official IMD rain & Colaba tide gauges',
    description: 'Official IMD rain and Colaba tide-gauge feeds are not connected.',
  },
  open_meteo_hourly_precipitation_series: {
    label: 'Hourly precipitation forecast series',
    description: 'Hourly rainfall forecast array was unavailable from the upstream provider.',
  },
  valid_weather_source_timestamp: {
    label: 'Valid weather source timestamp',
    description: 'Upstream weather payload timestamp failed validation.',
  },
  valid_marine_source_timestamp: {
    label: 'Valid marine source timestamp',
    description: 'Upstream marine payload timestamp failed validation.',
  },
  imd_official_alert_feed: {
    label: 'Official IMD alert feed',
    description: 'No official IMD alert feed is connected.',
  },
  bmc_official_ward_feed: {
    label: 'Official BMC ward feed',
    description: 'No official BMC ward alert feed is connected.',
  },
  live_hospital_bed_capacity: {
    label: 'Live hospital bed capacity',
    description: 'Real-time hospital bed availability is not connected.',
  },
  ground_survey_depth: {
    label: 'Ground-surveyed water depth',
    description: 'No calibrated field depth measurement is available.',
  },

  // Evidence, sensor & memory classifications
  fresh_weather_model_fetch: {
    label: 'Fresh weather model fetch',
    description: 'Recent gridded weather model fetch within cache window.',
  },
  stale_weather_model_uncertainty: {
    label: 'Stale weather model uncertainty',
    description: 'Weather model data is older than the standard cache window.',
  },
  verified_field_observation: {
    label: 'Verified field observation',
    description: 'Observation reviewed and verified by an operator.',
  },
  SIMULATED_SCENARIO_CORRELATION: {
    label: 'Simulated scenario overlay',
    description: 'Ephemeral simulated sensor overlay; does not mutate citizen evidence.',
  },
  UNVERIFIED_HISTORICAL_REFERENCE: {
    label: 'Historical archive (unverified)',
    description: 'Historical monsoon reference event, not a confirmed flood footprint.',
  },
  PREDICTED_RISK: {
    label: 'Modelled heuristic risk',
    description: 'Heuristic screening index, not flood probability or measured depth.',
  },

  // Provenance & data freshness
  live: {
    label: 'LIVE',
    description: 'Fresh upstream model or API response.',
  },
  cached: {
    label: 'CACHED',
    description: 'Recent cached response within validity window.',
  },
  stale: {
    label: 'CACHED',
    description: 'Older cached snapshot retained when live refresh is unavailable.',
  },
  partial: {
    label: 'CACHED',
    description: 'Partial provider availability; one upstream feed is unavailable.',
  },
  invalid_timestamp: {
    label: 'UNAVAILABLE',
    description: 'Upstream timestamp failed validation.',
  },
  offline: {
    label: 'OFFLINE BASELINE',
    description: 'Offline monsoon baseline snapshot.',
  },
  simulated: {
    label: 'SIMULATED DEMO',
    description: 'Simulated scenario or local preview data.',
  },
  unavailable: {
    label: 'UNAVAILABLE',
    description: 'Upstream data is currently unavailable.',
  },
  historical: {
    label: 'HISTORICAL',
    description: 'Historical reference archive record.',
  },

  // Audit actions
  operator_login_succeeded: {
    label: 'Login Succeeded',
    description: 'Operator signed in successfully.',
  },
  operator_login_failed: {
    label: 'Login Failed',
    description: 'Operator sign-in attempt failed.',
  },
  operator_logout: {
    label: 'Logout',
    description: 'Operator signed out.',
  },
  simulated_sensor_ingest: {
    label: 'Simulated Spike',
    description: 'Simulated virtual sensor reading ingested.',
  },
  simulated_sensors_cleared: {
    label: 'Simulated Sensors Cleared',
    description: 'Cleared simulated virtual sensor overlays.',
  },
  incident_create: {
    label: 'Incident Created',
    description: 'New operational incident created.',
  },
  incident_created: {
    label: 'Incident Created',
    description: 'New operational incident created.',
  },
  incident_transition: {
    label: 'Incident Updated',
    description: 'Operational incident status transitioned.',
  },
  report_transition: {
    label: 'Report Status Updated',
    description: 'Citizen report evidence status transitioned.',
  },
  assessment_logged: {
    label: 'Assessment Logged',
    description: 'Operator assessment recorded in audit log.',
  },

  // Roles
  civic_operator: {
    label: 'Civic Operator',
    description: 'Municipal civic command operator.',
  },
  emergency_operator: {
    label: 'Emergency Operator',
    description: 'Emergency dispatch coordinator.',
  },
  citizen: {
    label: 'Citizen',
    description: 'Public citizen workspace user.',
  },
};

const loggedUnknownKeys = new Set<string>();

function humaniseSentenceCase(raw: string): string {
  const cleaned = raw.replaceAll('_', ' ').replaceAll('-', ' ').trim().toLowerCase();
  if (!cleaned) return 'Unknown';
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function getLabelEntry(raw: string): LabelEntry {
  const hit = LABEL_REGISTRY[raw];
  if (hit) return hit;

  if (process.env.NODE_ENV === 'development' && !loggedUnknownKeys.has(raw)) {
    loggedUnknownKeys.add(raw);
    console.warn(`[labels] Unregistered internal key: "${raw}"`);
  }
  const label = humaniseSentenceCase(raw);
  return { label, description: label };
}

export function formatMissingInputLabel(raw: string): string {
  return getLabelEntry(raw).label;
}

export function formatAuditActionLabel(raw: string): string {
  return getLabelEntry(raw).label;
}

export function formatRoleBadgeLabel(raw: string): string {
  return getLabelEntry(raw).label;
}
