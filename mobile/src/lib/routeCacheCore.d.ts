import type { RouteRequest, RouteResponse, TelemetryStatus } from '../../../shared/types';
import type { StorageLike } from './offlineQueueCore';

export interface CachedRouteEntry {
  data: RouteResponse;
  cachedAt: string;
  ageMinutes: number;
  weatherStatus: TelemetryStatus | string;
  safeRouteFound: boolean;
  isCached: boolean;
  freshlyScreened: boolean;
}

export interface RouteCacheManager {
  save(requestParams: RouteRequest, routeData: RouteResponse): Promise<unknown>;
  load(requestParams: RouteRequest, opts?: { maxAgeMinutes?: number }): Promise<CachedRouteEntry | null>;
  clear(): Promise<void>;
}

export const ROUTE_CACHE_KEY: string;
export function buildRouteIdentityKey(req: RouteRequest): string;
export function createRouteCacheManager(
  storage: StorageLike,
  opts?: { now?: () => number; maxAgeMinutes?: number }
): RouteCacheManager;
