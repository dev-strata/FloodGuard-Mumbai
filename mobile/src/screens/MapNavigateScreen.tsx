import React, { useState } from 'react';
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
  MUMBAI_NEIGHBOURHOODS,
  URBAN_PALETTE,
  type VehicleType,
} from '../lib/constants';
import type { HotspotStatus, RouteResponse, TelemetryCondition } from '../../../shared/types';
import { calculateMobileRoute, WEB_MAP_URL } from '../lib/api';
import { loadCachedRoute, saveCachedRoute } from '../lib/offlineCache';
import VehicleSelector from '../components/VehicleSelector';
import RouteSummaryCard from '../components/RouteSummaryCard';
import OfflineBanner from '../components/OfflineBanner';

interface MapNavigateScreenProps {
  offlineMode: boolean;
  onToggleOffline: () => void;
  telemetry: TelemetryCondition | null;
  hotspots: HotspotStatus[];
  cachedAt: string | null;
  queuedCount: number;
  onRetrySync: () => Promise<void>;
}

export default function MapNavigateScreen({
  offlineMode,
  onToggleOffline,
  telemetry,
  hotspots,
  cachedAt,
  queuedCount,
  onRetrySync,
}: MapNavigateScreenProps) {
  const [vehicle, setVehicle] = useState<VehicleType>('sedan');
  const [origin, setOrigin] = useState({
    name: MUMBAI_NEIGHBOURHOODS[0].name,
    lat: MUMBAI_NEIGHBOURHOODS[0].lat,
    lng: MUMBAI_NEIGHBOURHOODS[0].lng,
  });
  const [destIdx, setDestIdx] = useState(6);
  const [route, setRoute] = useState<RouteResponse | null>(null);
  const [routeCacheMeta, setRouteCacheMeta] = useState<{
    isCached: boolean;
    cachedAt: string | null;
    ageMinutes: number | null;
    freshlyScreened: boolean;
  } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [sheetMode, setSheetMode] = useState<'collapsed' | 'medium' | 'expanded'>('medium');

  const dest = MUMBAI_HOSPITALS_META[destIdx] || MUMBAI_HOSPITALS_META[0];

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
      // keep existing neighbourhood selection
    }
  };

  const handleComputeRoute = async () => {
    setLoading(true);
    setRouteError(null);
    const reqPayload = {
      originLat: origin.lat,
      originLng: origin.lng,
      destLat: dest.lat,
      destLng: dest.lng,
      vehicleType: vehicle,
      offlineMode,
      allowSimulated: false,
    };
    try {
      const res = await calculateMobileRoute(reqPayload);
      setRoute(res);
      setRouteCacheMeta({
        isCached: false,
        cachedAt: res.telemetry?.updatedAt || null,
        ageMinutes: res.telemetry?.provenance?.ageMinutes ?? 0,
        freshlyScreened: true,
      });
      await saveCachedRoute(reqPayload, res);
    } catch {
      const cached = await loadCachedRoute(reqPayload, { maxAgeMinutes: 30 });
      if (cached) {
        setRoute(cached.data);
        setRouteCacheMeta({
          isCached: true,
          cachedAt: cached.cachedAt,
          ageMinutes: cached.ageMinutes,
          freshlyScreened: false,
        });
      } else {
        setRoute(null);
        setRouteCacheMeta(null);
        setRouteError(
          'Offline or backend unreachable, and no fresh cached route matches this origin, destination, and vehicle.'
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const mapUri = `${WEB_MAP_URL}?theme=light&offline=${offlineMode}&vehicle=${vehicle}&oLat=${origin.lat}&oLng=${origin.lng}&dLat=${dest.lat}&dLng=${dest.lng}`;
  const mapFlex = sheetMode === 'collapsed' ? 2.2 : sheetMode === 'medium' ? 1.05 : 0.45;
  const sheetFlex = sheetMode === 'collapsed' ? 0.55 : sheetMode === 'medium' ? 1.0 : 1.8;

  return (
    <View style={styles.container}>
      <View style={[styles.mapFrame, { flex: mapFlex }]}>
        {mapLoadError ? (
          <ScrollView style={styles.fallbackCard} contentContainerStyle={styles.fallbackContent}>
            <View style={styles.fallbackHeader}>
              <Text style={styles.fallbackTitle}>Offline Risk Summary Snapshot</Text>
              <TouchableOpacity onPress={() => setMapLoadError(false)} style={styles.retryMapBtn}>
                <Text style={styles.retryMapText}>Retry Map</Text>
              </TouchableOpacity>
            </View>
            <Text style={styles.fallbackMeta}>
              Map tiles unavailable offline. Showing cached arterial hotspots.
            </Text>
            {hotspots.slice(0, 4).map((h) => (
              <View key={h.id} style={styles.fallbackRow}>
                <Text style={styles.fallbackSpot}>
                  {h.name} (Ward {h.ward}) — {h.riskScore.toFixed(0)}/100
                </Text>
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

      <View style={[styles.sheetWrap, { flex: sheetFlex }]}>
        {/* Drag / Height Mode Header */}
        <View style={styles.sheetHandleRow}>
          <Text style={styles.sheetHeading}>Journey Exposure Planner</Text>
          <View style={styles.sheetModeBtns}>
            {(['collapsed', 'medium', 'expanded'] as const).map((m) => (
              <TouchableOpacity
                key={m}
                onPress={() => setSheetMode(m)}
                style={[
                  styles.modeChip,
                  sheetMode === m && { backgroundColor: URBAN_PALETTE.navy, borderColor: URBAN_PALETTE.navy },
                ]}
              >
                <Text style={[styles.modeText, sheetMode === m && { color: '#FFFFFF' }]}>
                  {m === 'collapsed' ? 'Map' : m === 'medium' ? 'Split' : 'Full'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.sheetContent}>
          <OfflineBanner
            offlineMode={offlineMode}
            onToggleOffline={onToggleOffline}
            sourceLabel={telemetry?.source}
            cachedAt={cachedAt}
            queuedCount={queuedCount}
            onRetrySync={onRetrySync}
          />

          <VehicleSelector
            selected={vehicle}
            onSelect={(v) => {
              setVehicle(v);
              setRoute(null);
              setRouteCacheMeta(null);
              setRouteError(null);
            }}
          />

          <View style={styles.routeControls}>
            <TouchableOpacity
              onPress={() => {
                setRoute(null);
                setRouteCacheMeta(null);
                setRouteError(null);
                useCurrentGps();
              }}
              style={styles.locBtn}
            >
              <Text style={styles.locLabel}>ORIGIN (TAP FOR GPS)</Text>
              <Text numberOfLines={1} style={styles.locValue}>
                {origin.name}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setDestIdx((i) => (i + 1) % MUMBAI_HOSPITALS_META.length);
                setRoute(null);
                setRouteCacheMeta(null);
                setRouteError(null);
              }}
              style={styles.locBtn}
            >
              <Text style={styles.locLabelDest}>DESTINATION (TAP TO CYCLE)</Text>
              <Text numberOfLines={1} style={styles.locValue}>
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
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.navBtnText}>Compare Route Candidates</Text>
            )}
          </TouchableOpacity>

          {routeError && (
            <View style={{ marginTop: 10, padding: 10, borderRadius: 10, backgroundColor: '#FCEBE9', borderWidth: 1, borderColor: '#C65B50' }}>
              <Text style={{ color: '#8A2E25', fontSize: 12, fontWeight: '600' }}>{routeError}</Text>
            </View>
          )}

          {route && <RouteSummaryCard route={route} cacheMeta={routeCacheMeta} />}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  mapFrame: { minHeight: 150 },
  webview: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  fallbackCard: { flex: 1, padding: 14, backgroundColor: URBAN_PALETTE.mist },
  fallbackContent: { paddingBottom: 20, gap: 8 },
  fallbackHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fallbackTitle: { color: URBAN_PALETTE.navy, fontSize: 14, fontWeight: '800' },
  retryMapBtn: { backgroundColor: URBAN_PALETTE.navy, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  retryMapText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  fallbackMeta: { color: URBAN_PALETTE.textSecondary, fontSize: 12 },
  fallbackRow: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
  },
  fallbackSpot: { color: URBAN_PALETTE.navy, fontSize: 13, fontWeight: '700' },
  fallbackAction: { color: URBAN_PALETTE.textSecondary, fontSize: 12, marginTop: 2 },
  sheetWrap: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    borderColor: URBAN_PALETTE.border,
    marginTop: -12,
  },
  sheetHandleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: URBAN_PALETTE.border,
  },
  sheetHeading: { fontSize: 14, fontWeight: '800', color: URBAN_PALETTE.navy },
  sheetModeBtns: { flexDirection: 'row', gap: 6 },
  modeChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: URBAN_PALETTE.mist,
  },
  modeText: { fontSize: 11, fontWeight: '700', color: URBAN_PALETTE.textSecondary },
  sheetContent: { padding: 14, paddingBottom: 26 },
  routeControls: { flexDirection: 'row', gap: 8, marginBottom: 10 },
  locBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: URBAN_PALETTE.mist,
    padding: 10,
  },
  locLabel: { fontSize: 10, fontWeight: '800', color: URBAN_PALETTE.teal },
  locLabelDest: { fontSize: 10, fontWeight: '800', color: URBAN_PALETTE.navy },
  locValue: { fontSize: 13, fontWeight: '600', color: URBAN_PALETTE.navy, marginTop: 2 },
  navBtn: {
    backgroundColor: URBAN_PALETTE.teal,
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
  },
  navBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
});
