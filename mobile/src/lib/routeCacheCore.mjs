export const ROUTE_CACHE_KEY = 'floodguard:last_route_v3';

export function buildRouteIdentityKey(req) {
  if (!req) return '';
  const oLat = Number(req.originLat).toFixed(4);
  const oLng = Number(req.originLng).toFixed(4);
  const dLat = Number(req.destLat).toFixed(4);
  const dLng = Number(req.destLng).toFixed(4);
  const vehicle = String(req.vehicleType || 'sedan');
  const offline = Boolean(req.offlineMode);
  const allowSim = Boolean(req.allowSimulated);
  return `${oLat},${oLng}->${dLat},${dLng}|${vehicle}|off=${offline}|sim=${allowSim}`;
}

export function createRouteCacheManager(storage, opts = {}) {
  const nowFn = opts.now || (() => Date.now());
  const defaultMaxAgeMinutes = Number.isFinite(opts.maxAgeMinutes) ? opts.maxAgeMinutes : 30;

  async function save(requestParams, routeData) {
    const nowMs = nowFn();
    const cachedAt = new Date(nowMs).toISOString();
    const identity = buildRouteIdentityKey(requestParams);
    const weatherStatus = routeData?.telemetry?.provenance?.status || 'unavailable';
    const safeRouteFound = Boolean(routeData?.safeRouteFound && routeData?.safeRoute);
    const entry = {
      identity,
      requestParams: {
        originLat: Number(requestParams.originLat),
        originLng: Number(requestParams.originLng),
        destLat: Number(requestParams.destLat),
        destLng: Number(requestParams.destLng),
        vehicleType: String(requestParams.vehicleType || 'sedan'),
        offlineMode: Boolean(requestParams.offlineMode),
        allowSimulated: Boolean(requestParams.allowSimulated),
      },
      cachedAt,
      cachedAtMs: nowMs,
      weatherStatus,
      safeRouteFound,
      freshlyScreened: false,
      data: routeData,
    };
    try {
      await storage.setItem(ROUTE_CACHE_KEY, JSON.stringify(entry));
    } catch {
      // ignore storage errors
    }
    return entry;
  }

  async function load(requestParams, loadOpts = {}) {
    const maxAgeMinutes = Number.isFinite(loadOpts.maxAgeMinutes)
      ? loadOpts.maxAgeMinutes
      : defaultMaxAgeMinutes;
    try {
      const raw = await storage.getItem(ROUTE_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.data || !parsed.identity || !parsed.cachedAt) {
        return null;
      }
      const expectedId = buildRouteIdentityKey(requestParams);
      if (parsed.identity !== expectedId) {
        return null;
      }
      const savedMs = Number.isFinite(parsed.cachedAtMs)
        ? parsed.cachedAtMs
        : Date.parse(parsed.cachedAt);
      if (!Number.isFinite(savedMs)) {
        return null;
      }
      const ageMs = nowFn() - savedMs;
      if (ageMs < -60_000) {
        return null;
      }
      const ageMinutes = Math.max(0, Math.round(ageMs / 60_000));
      if (ageMinutes > maxAgeMinutes) {
        return null;
      }
      return {
        data: parsed.data,
        cachedAt: parsed.cachedAt,
        ageMinutes,
        weatherStatus: parsed.weatherStatus || parsed.data?.telemetry?.provenance?.status || 'unavailable',
        safeRouteFound: Boolean(parsed.safeRouteFound),
        isCached: true,
        freshlyScreened: false,
      };
    } catch {
      return null;
    }
  }

  async function clear() {
    try {
      await storage.setItem(ROUTE_CACHE_KEY, '');
    } catch {
      // ignore
    }
  }

  return { save, load, clear };
}
