/**
 * Pure presentation helpers for shared WeatherSummaryCard & Route safety displays.
 */

export function getWeatherBadgeMeta(telemetry, offlineMode = false) {
  const status = telemetry?.provenance?.status ?? 'unavailable';
  if (offlineMode) {
    return { tone: 'simulated', label: 'SIMULATED DEMO', isSimulatedOrDemo: true };
  }
  switch (status) {
    case 'live':
      return { tone: 'live', label: 'LIVE MODEL', isSimulatedOrDemo: false };
    case 'cached':
      return { tone: 'cached', label: 'CACHED', isSimulatedOrDemo: false };
    case 'stale':
      return { tone: 'stale', label: 'STALE DATA', isSimulatedOrDemo: false };
    case 'partial':
      return { tone: 'stale', label: 'PARTIAL FEED', isSimulatedOrDemo: false };
    case 'simulated':
      return { tone: 'simulated', label: 'SIMULATED', isSimulatedOrDemo: true };
    case 'invalid_timestamp':
      return { tone: 'stale', label: 'TIMESTAMP UNTRUSTED', isSimulatedOrDemo: false };
    case 'offline':
      return { tone: 'offline', label: 'DEMO SNAPSHOT', isSimulatedOrDemo: true };
    case 'unavailable':
    default:
      return { tone: 'unavailable', label: 'UNAVAILABLE', isSimulatedOrDemo: false };
  }
}

export function formatWeatherAvailability(telemetry) {
  const rainAvailable = Boolean(
    telemetry && (telemetry.rainfallAvailable ?? telemetry.rainfallMmHr !== null)
  );
  const marineAvailable = Boolean(
    telemetry && (telemetry.marineAvailable ?? telemetry.tideHeightM !== null)
  );
  const rainText =
    rainAvailable && telemetry?.rainfall1hMm !== null && telemetry?.rainfall1hMm !== undefined
      ? `${Number(telemetry.rainfall1hMm).toFixed(1)} mm/hr`
      : 'Unavailable';
  const forecastText =
    rainAvailable &&
    telemetry?.forecastNext6hMm !== null &&
    telemetry?.forecastNext6hMm !== undefined
      ? `+${Number(telemetry.forecastNext6hMm).toFixed(1)} mm`
      : 'Unavailable';
  const tideText =
    marineAvailable && telemetry?.tideHeightM !== null && telemetry?.tideHeightM !== undefined
      ? `${Number(telemetry.tideHeightM).toFixed(2)} m`
      : 'Unavailable';
  return {
    rainAvailable,
    marineAvailable,
    rainText,
    forecastText,
    tideText,
  };
}

export function describeRouteSafetyOutcome(routeResult) {
  if (!routeResult) return { state: 'idle', message: null, unscreenedWarning: null };
  if (!routeResult.coverageSupported) {
    return {
      state: 'outside_coverage',
      message:
        routeResult.unsupportedReason ||
        'One or both selected pins are outside covered Mumbai arterial roads.',
      unscreenedWarning: null,
    };
  }
  if (!routeResult.safeRoute) {
    return {
      state: 'no_safe_route',
      message:
        routeResult.noSafeRouteReason ||
        'No safe route found with currently available road information.',
      unscreenedWarning:
        routeResult.standardRoute?.unscreenedWarning ||
        'Not safety-screened — closures or hazards may make this route unsafe.',
    };
  }
  return {
    state: 'safe_candidate_found',
    message: null,
    unscreenedWarning:
      routeResult.standardRoute?.unscreenedWarning ||
      'Not safety-screened — closures or hazards may make this route unsafe.',
  };
}
