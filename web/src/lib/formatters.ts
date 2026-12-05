const INTERNAL_KEY_LABELS: Record<string, string> = {
  imperviousness_10m_lulc_raster: '10m Surface Imperviousness Map',
  true_dem_flow_accumulation_hand: 'High-Res Terrain Flow (HAND)',
  local_swd_drainage_capacity: 'Underground SWD Drain Capacity',
  fresh_weather_model_fetch: 'Live Weather Model Fetch',
  stale_weather_model_uncertainty: 'Cached Weather Uncertainty',
  official_imd_rain_gauge_and_colaba_tide_gauge: 'Official IMD Rain & Colaba Tide Gauges',
  verified_field_observation: 'Verified Field Observation',
  SIMULATED_SCENARIO_CORRELATION: 'Simulated Virtual Sensor Overlap',
  UNVERIFIED_HISTORICAL_REFERENCE: 'Historical Archive',
  operator_login_succeeded: 'Login Succeeded',
  operator_login_failed: 'Login Failed',
  operator_logout: 'Logout',
  simulated_sensor_ingest: 'Simulated Spike',
  civic_operator: 'Civic Operator',
  emergency_operator: 'Emergency Operator',
  operator_session: 'Operator Session',
};

export function humanizeInternalKey(key: string): string {
  if (!key) return '';
  if (key in INTERNAL_KEY_LABELS) return INTERNAL_KEY_LABELS[key];
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}
