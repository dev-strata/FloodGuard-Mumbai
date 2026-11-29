import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import { WebView } from 'react-native-webview';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_QUICK_ORIGINS,
  SEVERITY_COLORS,
  type VehicleType,
} from '../lib/constants';
import type { HotspotStatus, RouteResponse, TelemetryCondition } from '../../../shared/types';
import { calculateMobileRoute, fetchMobileHotspots, WEB_MAP_URL } from '../lib/api';
import {
  loadCachedHotspots,
  loadCachedRoute,
  saveCachedHotspots,
  saveCachedRoute,
} from '../lib/offlineCache';
import VehicleSelector from '../components/VehicleSelector';
import RouteSummaryCard from '../components/RouteSummaryCard';
import OfflineBanner from '../components/OfflineBanner';

interface MapNavigateScreenProps {
  isDark: boolean;
  offlineMode: boolean;
  onToggleOffline: () => void;
  queuedCount: number;
  onRetrySync: () => Promise<void>;
}

export default function MapNavigateScreen({
  isDark,
  offlineMode,
  onToggleOffline,
  queuedCount,
  onRetrySync,
}: MapNavigateScreenProps) {
  const [vehicle, setVehicle] = useState<VehicleType>('sedan');
  const [origin, setOrigin] = useState({
    name: MUMBAI_QUICK_ORIGINS[0].name,
    lat: MUMBAI_QUICK_ORIGINS[0].lat,
    lng: MUMBAI_QUICK_ORIGINS[0].lng,
  });
  const [destIdx, setDestIdx] = useState(6);
  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [route, setRoute] = useState<RouteResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);

  const dest = MUMBAI_HOSPITALS_META[destIdx] || MUMBAI_HOSPITALS_META[0];

  const loadHotspots = useCallback(async () => {
    try {
      if (offlineMode) {
        throw new Error('Offline mode active');
      }
      const res = await fetchMobileHotspots(false);
      setTelemetry(res.telemetry);
      setHotspots(res.hotspots);
      const savedTs = await saveCachedHotspots(res);
      setCachedAt(savedTs);
    } catch {
      const snap = await loadCachedHotspots();
      setTelemetry(snap.data.telemetry);
      setHotspots(snap.data.hotspots);
      setCachedAt(snap.cachedAt);
    }
  }, [offlineMode]);

  useEffect(() => {
    loadHotspots();
  }, [loadHotspots]);

  const useCurrentGps = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') return;
      const loc = await Location.getCurrentPositionAsync({});
      setOrigin({
        name: 'Current GPS Location',
        lat: loc.coords.latitude,
        lng: loc.coords.longitude,
      });
    } catch {
      // Fallback to CSMT origin
    }
  };

  const handleComputeRoute = async () => {
    setLoading(true);
    try {
      const res = await calculateMobileRoute({
        originLat: origin.lat,
        originLng: origin.lng,
        destLat: dest.lat,
        destLng: dest.lng,
        vehicleType: vehicle,
        offlineMode,
      });
      setRoute(res);
      await saveCachedRoute(res);
    } catch {
      const cached = await loadCachedRoute();
      if (cached) setRoute(cached);
    } finally {
      setLoading(false);
    }
  };

  const mapUri = `${WEB_MAP_URL}?theme=${isDark ? 'dark' : 'light'}&offline=${offlineMode}&vehicle=${vehicle}&oLat=${origin.lat}&oLng=${origin.lng}&dLat=${dest.lat}&dLng=${dest.lng}`;
  const criticalSpots = hotspots.filter((h) => h.severity === 'critical' || h.severity === 'deep');
  const showOfflineMapFallback = mapLoadError;

  return (
    <View style={[styles.container, { backgroundColor: isDark ? '#020617' : '#F8FAFC' }]}>
      {/* Live MapLibre View OR Clean Offline Risk Summary Fallback Card */}
      <View style={styles.mapFrame}>
        {showOfflineMapFallback ? (
          <ScrollView
            style={[
              styles.fallbackCard,
              { backgroundColor: isDark ? '#0F172A' : '#E2E8F0' },
            ]}
            contentContainerStyle={styles.fallbackContent}
          >
            <View style={styles.fallbackHeader}>
              <Text style={styles.fallbackTitle}>Offline Hotspot &amp; Risk Summary</Text>
              <TouchableOpacity
                onPress={() => setMapLoadError(false)}
                style={styles.retryMapBtn}
              >
                <Text style={styles.retryMapText}>Retry Map</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.fallbackMeta}>
              Map tiles unavailable offline. Showing cached Mumbai basin risk snapshot
              {cachedAt
                ? ` (${new Date(cachedAt).toLocaleString('en-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                    day: '2-digit',
                    month: 'short',
                  })})`
                : ''}
              .
            </Text>
            {hotspots.slice(0, 4).map((h) => (
              <View key={h.id} style={styles.fallbackRow}>
                <View style={styles.alertTop}>
                  <Text style={styles.fallbackSpot}>
                    {h.name} ({h.ward})
                  </Text>
                  <Text style={{ color: SEVERITY_COLORS[h.severity].text, fontSize: 11, fontWeight: '800' }}>
                    Risk {h.riskScore.toFixed(0)}/100
                  </Text>
                </View>
                <Text style={styles.fallbackAction}>{h.recommendedAction}</Text>
              </View>
            ))}
          </ScrollView>
        ) : (
          <WebView
            source={{ uri: mapUri }}
            style={styles.webview}
            javaScriptEnabled
            onError={() => setMapLoadError(true)}
            onHttpError={() => setMapLoadError(true)}
            onLoad={() => setMapLoadError(false)}
          />
        )}
      </View>

      {/* Bottom Interactive Navigation Sheet */}
      <ScrollView
        style={[
          styles.sheet,
          {
            backgroundColor: isDark ? 'rgba(2, 6, 23, 0.94)' : 'rgba(255, 255, 255, 0.96)',
            borderColor: isDark ? 'rgba(51, 65, 85, 0.8)' : '#E2E8F0',
          },
        ]}
        contentContainerStyle={styles.sheetContent}
      >
        <OfflineBanner
          offlineMode={offlineMode}
          onToggleOffline={onToggleOffline}
          sourceLabel={telemetry?.source}
          cachedAt={cachedAt}
          queuedCount={queuedCount}
          onRetrySync={onRetrySync}
        />

        {telemetry && (
          <View style={styles.telemetryStrip}>
            <Text style={styles.metricText}>
              RAIN {telemetry.rainfallMmHr.toFixed(0)} mm/hr
            </Text>
            <Text
              style={[
                styles.metricText,
                { color: telemetry.tidalLockActive ? '#F87171' : '#FBBF24' },
              ]}
            >
              TIDE {telemetry.tideHeightM.toFixed(2)}m {telemetry.tidalLockActive ? '• LOCK' : ''}
            </Text>
          </View>
        )}

        <VehicleSelector selected={vehicle} onSelect={setVehicle} isDark={isDark} />

        <View style={styles.routeControls}>
          <TouchableOpacity
            onPress={useCurrentGps}
            style={[
              styles.locBtn,
              {
                backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                borderColor: isDark ? '#1E293B' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.locLabel, { color: '#34D399' }]}>FROM (TAP FOR GPS)</Text>
            <Text numberOfLines={1} style={[styles.locValue, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
              {origin.name}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setDestIdx((i) => (i + 1) % MUMBAI_HOSPITALS_META.length)}
            style={[
              styles.locBtn,
              {
                backgroundColor: isDark ? '#0F172A' : '#F1F5F9',
                borderColor: isDark ? '#1E293B' : '#CBD5E1',
              },
            ]}
          >
            <Text style={[styles.locLabel, { color: '#38BDF8' }]}>TO (TAP TO CYCLE HOSPITAL)</Text>
            <Text numberOfLines={1} style={[styles.locValue, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
              {dest.name} ({dest.ward})
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          onPress={handleComputeRoute}
          disabled={loading}
          activeOpacity={0.88}
          style={styles.navBtn}
        >
          {loading ? (
            <ActivityIndicator color="#020617" />
          ) : (
            <Text style={styles.navBtnText}>Compute Vehicle-Safe Route</Text>
          )}
        </TouchableOpacity>

        {route && <RouteSummaryCard route={route} isDark={isDark} />}

        {criticalSpots.length > 0 && (
          <View style={styles.alertsWrap}>
            <Text style={[styles.alertsHeader, { color: isDark ? '#94A3B8' : '#475569' }]}>
              PROACTIVE WATERLOGGING ALERTS ({criticalSpots.length})
            </Text>
            {criticalSpots.slice(0, 3).map((spot) => (
              <View
                key={spot.id}
                style={[
                  styles.alertRow,
                  {
                    backgroundColor: isDark ? 'rgba(15, 23, 42, 0.8)' : '#FEF2F2',
                    borderColor: SEVERITY_COLORS[spot.severity].border,
                  },
                ]}
              >
                <View style={styles.alertTop}>
                  <Text style={[styles.alertName, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
                    {spot.name}
                  </Text>
                  <Text
                    style={[styles.alertDepth, { color: SEVERITY_COLORS[spot.severity].text }]}
                  >
                    Risk {spot.riskScore.toFixed(0)}/100
                  </Text>
                </View>
                <Text style={[styles.alertHint, { color: isDark ? '#CBD5E1' : '#475569' }]}>
                  {spot.recommendedAction}
                </Text>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  mapFrame: { flex: 1.05, minHeight: 240 },
  webview: { flex: 1, backgroundColor: '#020617' },
  fallbackCard: { flex: 1, padding: 14 },
  fallbackContent: { paddingBottom: 24, gap: 8 },
  fallbackHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fallbackTitle: { color: '#38BDF8', fontSize: 13, fontWeight: '800' },
  retryMapBtn: { backgroundColor: '#1E293B', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  retryMapText: { color: '#F8FAFC', fontSize: 10, fontWeight: '700' },
  fallbackMeta: { color: '#94A3B8', fontSize: 11 },
  fallbackRow: {
    backgroundColor: 'rgba(2, 6, 23, 0.6)',
    borderRadius: 10,
    padding: 9,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  fallbackSpot: { color: '#F8FAFC', fontSize: 12, fontWeight: '700', flex: 1 },
  fallbackAction: { color: '#CBD5E1', fontSize: 11, marginTop: 2 },
  sheet: {
    flex: 1,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    marginTop: -18,
  },
  sheetContent: { padding: 14, paddingBottom: 26 },
  telemetryStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
  },
  metricText: { fontSize: 12, fontWeight: '700', color: '#38BDF8', fontVariant: ['tabular-nums'] },
  routeControls: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  locBtn: { flex: 1, borderRadius: 12, borderWidth: 1, padding: 9 },
  locLabel: { fontSize: 9, fontWeight: '800', letterSpacing: 0.6 },
  locValue: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  navBtn: {
    backgroundColor: '#22D3EE',
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
  },
  navBtnText: { color: '#020617', fontWeight: '800', fontSize: 13 },
  alertsWrap: { marginTop: 14, gap: 8 },
  alertsHeader: { fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  alertRow: { borderRadius: 12, borderWidth: 1, padding: 10 },
  alertTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  alertName: { fontSize: 12, fontWeight: '700', flex: 1 },
  alertDepth: { fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] },
  alertHint: { fontSize: 11, marginTop: 3 },
});
