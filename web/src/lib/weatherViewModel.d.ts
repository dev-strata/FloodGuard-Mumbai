import type { RouteResponse, TelemetryCondition } from '@shared/types';
import type { BadgeTone } from '@/components/ui/Primitives';

export function getWeatherBadgeMeta(
  telemetry: TelemetryCondition | null | undefined,
  offlineMode?: boolean
): { tone: BadgeTone; label: string; isSimulatedOrDemo: boolean };

export function formatWeatherAvailability(telemetry: TelemetryCondition | null | undefined): {
  rainAvailable: boolean;
  marineAvailable: boolean;
  rainText: string;
  forecastText: string;
  tideText: string;
};

export function describeRouteSafetyOutcome(routeResult: RouteResponse | null | undefined): {
  state: 'idle' | 'outside_coverage' | 'no_safe_route' | 'safe_candidate_found';
  message: string | null;
  unscreenedWarning: string | null;
};
