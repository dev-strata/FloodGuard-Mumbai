import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const GAUGE_PATH = path.resolve(process.cwd(), 'src/components/ui/RiskGauge.tsx');
const TIDE_PATH = path.resolve(process.cwd(), 'src/components/citizen/TideLockAdvisor.tsx');
const TOKENS_PATH = path.resolve(process.cwd(), 'src/styles/tokens.ts');

test('RiskGauge uses RISK_BANDS from tokens.ts and never hardcodes band thresholds', () => {
  const gaugeSrc = fs.readFileSync(GAUGE_PATH, 'utf8');
  const tokensSrc = fs.readFileSync(TOKENS_PATH, 'utf8');
  assert.ok(tokensSrc.includes('RISK_BANDS'), 'tokens.ts must export RISK_BANDS');
  assert.ok(gaugeSrc.includes('RISK_BANDS.high.min'), 'RiskGauge must use RISK_BANDS.high.min');
  assert.ok(gaugeSrc.includes('RISK_BANDS.moderate.min'), 'RiskGauge must use RISK_BANDS.moderate.min');
  assert.ok(
    gaugeSrc.includes('Heuristic score, NOT flood probability or measured depth.'),
    'RiskGauge must include exact heuristic disclosure'
  );
});

test('TideLockAdvisor overlap requires both rainAvailable and tideAvailable plus FLOOD_GATE_THRESHOLD_TIDE_M', () => {
  const tideSrc = fs.readFileSync(TIDE_PATH, 'utf8');
  assert.ok(tideSrc.includes('FLOOD_GATE_THRESHOLD_TIDE_M'), 'TideLockAdvisor must import FLOOD_GATE_THRESHOLD_TIDE_M');
  assert.ok(
    tideSrc.includes('if (!slot.rainAvailable || !slot.tideAvailable) return false;'),
    'Overlap must require both rainAvailable and tideAvailable'
  );
  assert.ok(
    tideSrc.includes('slot.tideHeightM >= FLOOD_GATE_THRESHOLD_TIDE_M'),
    'Overlap must compare against FLOOD_GATE_THRESHOLD_TIDE_M'
  );
});
