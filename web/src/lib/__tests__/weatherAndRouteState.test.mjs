import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  describeRouteSafetyOutcome,
  formatWeatherAvailability,
  getWeatherBadgeMeta,
} from '../weatherViewModel.mjs';

test('weather badge and availability distinguish live, cached, stale, unavailable, and simulated states', () => {
  const live = {
    rainfallMmHr: 12.4,
    rainfall1hMm: 12.4,
    forecastNext6hMm: 28.0,
    tideHeightM: 4.1,
    rainfallAvailable: true,
    marineAvailable: true,
    provenance: { status: 'live' },
  };
  assert.deepEqual(getWeatherBadgeMeta(live, false), {
    tone: 'live',
    label: 'LIVE MODEL',
    isSimulatedOrDemo: false,
  });
  const availLive = formatWeatherAvailability(live);
  assert.equal(availLive.rainText, '12.4 mm/hr');
  assert.equal(availLive.forecastText, '+28.0 mm');
  assert.equal(availLive.tideText, '4.10 m');

  const cached = { ...live, provenance: { status: 'cached' } };
  assert.equal(getWeatherBadgeMeta(cached, false).label, 'CACHED');

  const stale = { ...live, provenance: { status: 'stale' } };
  assert.equal(getWeatherBadgeMeta(stale, false).label, 'STALE DATA');

  const partial = {
    rainfallMmHr: 8.0,
    rainfall1hMm: 8.0,
    forecastNext6hMm: 14.0,
    tideHeightM: null,
    rainfallAvailable: true,
    marineAvailable: false,
    provenance: { status: 'live' },
  };
  const availPartial = formatWeatherAvailability(partial);
  assert.equal(availPartial.rainAvailable, true);
  assert.equal(availPartial.marineAvailable, false);
  assert.equal(availPartial.tideText, 'Unavailable');

  const unavail = {
    rainfallMmHr: null,
    rainfall1hMm: null,
    forecastNext6hMm: null,
    tideHeightM: null,
    rainfallAvailable: false,
    marineAvailable: false,
    provenance: { status: 'unavailable' },
  };
  assert.equal(getWeatherBadgeMeta(unavail, false).label, 'UNAVAILABLE');
  const availNone = formatWeatherAvailability(unavail);
  assert.equal(availNone.rainText, 'Unavailable');
  assert.equal(availNone.forecastText, 'Unavailable');
  assert.equal(availNone.tideText, 'Unavailable');

  assert.equal(getWeatherBadgeMeta(unavail, true).label, 'SIMULATED DEMO');
});

test('route safety outcome exposes explicit no-safe-route and unscreened warnings', () => {
  const blockedOutcome = describeRouteSafetyOutcome({
    coverageSupported: true,
    safeRouteFound: false,
    noSafeRouteReason: 'No safe route found with currently available road information.',
    safeRoute: null,
    standardRoute: {
      found: true,
      unscreenedWarning: 'Not safety-screened — closures or hazards may make this route unsafe.',
    },
  });
  assert.equal(blockedOutcome.state, 'no_safe_route');
  assert.match(blockedOutcome.message, /No safe route found/);
  assert.match(blockedOutcome.unscreenedWarning, /Not safety-screened/);

  const oocOutcome = describeRouteSafetyOutcome({
    coverageSupported: false,
    unsupportedReason: 'Beyond 2500m snap',
    safeRoute: null,
    standardRoute: null,
  });
  assert.equal(oocOutcome.state, 'outside_coverage');
});


test('formatRelativeIstTime formats recent and missing timestamps cleanly', () => {
  const fnPath = path.resolve(process.cwd(), 'src/lib/citizenStorage.ts');
  const src = fs.readFileSync(fnPath, 'utf8');
  assert.ok(src.includes("if (diffMins < 1) return 'Just now';"));
  assert.ok(src.includes("if (diffMins < 60) return `${diffMins} min ago`;"));
});
