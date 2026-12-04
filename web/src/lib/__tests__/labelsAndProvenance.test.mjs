import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const LABELS_PATH = path.resolve(process.cwd(), 'src/lib/labels.ts');
const PRIMITIVES_PATH = path.resolve(process.cwd(), 'src/components/ui/Primitives.tsx');

const REQUIRED_KEYS = [
  'imperviousness_10m_lulc_raster',
  'true_dem_flow_accumulation_hand',
  'local_swd_drainage_capacity',
  'fresh_weather_model_fetch',
  'stale_weather_model_uncertainty',
  'official_imd_rain_gauge_and_colaba_tide_gauge',
  'verified_field_observation',
  'SIMULATED_SCENARIO_CORRELATION',
  'UNVERIFIED_HISTORICAL_REFERENCE',
  'PREDICTED_RISK',
  'operator_login_succeeded',
  'operator_logout',
  'simulated_sensor_ingest',
  'incident_create',
  'live',
  'cached',
  'stale',
  'partial',
  'simulated',
  'offline',
  'unavailable',
];

test('labels.ts covers all required internal keys and contains no em dashes', () => {
  const src = fs.readFileSync(LABELS_PATH, 'utf8');
  assert.equal(src.includes('\u2014'), false, 'labels.ts must not contain em dashes');
  for (const key of REQUIRED_KEYS) {
    assert.ok(
      src.includes(`${key}:`),
      `Missing required key "${key}" in web/src/lib/labels.ts`
    );
  }
});

test('Primitives.tsx maps all freshness vocabulary states to ProvenanceBadge labels', () => {
  const src = fs.readFileSync(PRIMITIVES_PATH, 'utf8');
  assert.ok(src.includes('mapFreshnessToProvenance'));
  assert.ok(src.includes('ProvenanceBadge'));
  for (const expected of [
    'LIVE',
    'CACHED',
    'HISTORICAL',
    'OFFLINE BASELINE',
    'SIMULATED DEMO',
    'UNAVAILABLE',
  ]) {
    assert.ok(src.includes(`'${expected}'`), `Missing provenance label ${expected}`);
  }
});
