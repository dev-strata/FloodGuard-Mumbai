import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { RouteResponse } from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';

interface RouteSummaryCardProps {
  route: RouteResponse;
  cacheMeta?: {
    isCached: boolean;
    cachedAt: string | null;
    ageMinutes: number | null;
    freshlyScreened: boolean;
  } | null;
}

export default function RouteSummaryCard({ route, cacheMeta }: RouteSummaryCardProps) {
  const weatherStatus = String(route.telemetry?.provenance?.status || 'unavailable').toUpperCase();
  const statusBannerText = cacheMeta?.isCached
    ? `CACHED DEVICE ROUTE • Saved ${cacheMeta.ageMinutes ?? 0}m ago (${cacheMeta.cachedAt || 'unknown'}) • NOT freshly screened against live road closures`
    : cacheMeta?.freshlyScreened
    ? `FRESHLY SCREENED • Telemetry: ${weatherStatus}`
    : `Telemetry: ${weatherStatus}`;
  if (!route.coverageSupported) {
    return (
      <View style={styles.unsupportedBox}>
        <Text style={styles.unsupportedText}>
          {route.unsupportedReason || 'Origin or destination lies outside covered Mumbai arterial graph.'}
        </Text>
      </View>
    );
  }

  if (!route.safeRoute) {
    return (
      <View style={styles.unsupportedBox}>
        <Text style={[styles.unsupportedText, { fontSize: 11, marginBottom: 4 }]}>{statusBannerText}</Text>
        <Text style={styles.unsupportedText}>
          {route.noSafeRouteReason || 'No safe route found with currently available road information.'}
        </Text>
        {(route.excludedBlockedCount ?? 0) > 0 && (
          <Text style={[styles.unsupportedText, { marginTop: 4, fontWeight: '500' }]}>
            Excluded {route.excludedBlockedCount} verified closed/blocked road segment(s).
          </Text>
        )}
        {route.standardRoute && (
          <Text style={[styles.unsupportedText, { marginTop: 6 }]}>
            {route.standardRoute.unscreenedWarning ||
              'Not safety-screened — closures or hazards may make this route unsafe.'}{' '}
            ({route.standardRoute.distanceKm} km, ~{route.standardRoute.etaMinutes} min)
          </Text>
        )}
      </View>
    );
  }

  if (!route.standardRoute) {
    return null;
  }

  const safe = route.safeRoute;
  const std = route.standardRoute;

  return (
    <View style={styles.card}>
      <View style={[styles.savingPill, { marginTop: 0, marginBottom: 8, backgroundColor: cacheMeta?.isCached ? '#FDF5E6' : '#F3F6F8' }]}>
        <Text style={[styles.savingText, { color: cacheMeta?.isCached ? '#85580A' : URBAN_PALETTE.navy }]}>
          {statusBannerText}
        </Text>
      </View>
      <View style={styles.topRow}>
        <View style={styles.metricCol}>
          <Text style={styles.badgeLower}>LOWER EST. EXPOSURE</Text>
          <Text style={styles.etaText}>
            {safe.etaMinutes} min • {safe.distanceKm} km
          </Text>
          <Text style={styles.riskLower}>
            Max Risk {safe.maxRiskScore}/100 • {safe.uncertainDrainageSegments} unmapped
          </Text>
        </View>

        <View style={styles.divider} />

        <View style={styles.metricCol}>
          <Text style={styles.badgeStd}>FASTEST CANDIDATE</Text>
          <Text style={styles.etaTextStd}>
            {std.etaMinutes} min • {std.distanceKm} km
          </Text>
          <Text
            style={[
              styles.riskStd,
              {
                color:
                  std.highHazardSegments > 0
                    ? URBAN_PALETTE.coral
                    : URBAN_PALETTE.textSecondary,
              },
            ]}
          >
            Max Risk {std.maxRiskScore}/100
          </Text>
        </View>
      </View>

      {route.comparison.riskScoreReduction > 0 && (
        <View style={styles.savingPill}>
          <Text style={styles.savingText}>
            Avoids {route.comparison.avoidedHighHazardSegments} high-exposure corridor(s) • Risk -
            {route.comparison.riskScoreReduction} pts (+{route.comparison.detourExtraKm} km)
          </Text>
        </View>
      )}

      {safe.turnHints.slice(0, 3).map((hint, idx) => (
        <Text key={idx} numberOfLines={1} style={styles.hintText}>
          {idx + 1}. {hint}
        </Text>
      ))}

      <Text style={styles.disclaimer}>
        Lower estimated exposure does not guarantee road passability or dry tarmac.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  unsupportedBox: {
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#FCEBE9',
    borderColor: URBAN_PALETTE.coral,
    borderWidth: 1,
  },
  unsupportedText: { color: '#8A2E25', fontSize: 12, fontWeight: '600' },
  card: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: '#FFFFFF',
    padding: 14,
    marginTop: 10,
  },
  topRow: { flexDirection: 'row', alignItems: 'center' },
  metricCol: { flex: 1 },
  divider: { width: 1, height: 48, marginHorizontal: 10, backgroundColor: URBAN_PALETTE.border },
  badgeLower: { fontSize: 10, fontWeight: '800', color: URBAN_PALETTE.teal, letterSpacing: 0.4 },
  badgeStd: { fontSize: 10, fontWeight: '700', color: URBAN_PALETTE.textSecondary, letterSpacing: 0.4 },
  etaText: {
    fontSize: 15,
    fontWeight: '700',
    color: URBAN_PALETTE.navy,
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  etaTextStd: {
    fontSize: 15,
    fontWeight: '600',
    color: URBAN_PALETTE.textMain,
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  riskLower: { fontSize: 11, fontWeight: '600', color: URBAN_PALETTE.teal, marginTop: 2, fontVariant: ['tabular-nums'] },
  riskStd: { fontSize: 11, fontWeight: '600', marginTop: 2, fontVariant: ['tabular-nums'] },
  savingPill: {
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#E6F4F4',
  },
  savingText: { color: '#115256', fontSize: 11, fontWeight: '700' },
  hintText: { fontSize: 12, color: URBAN_PALETTE.textMain, marginTop: 5 },
  disclaimer: { fontSize: 11, color: URBAN_PALETTE.textSecondary, marginTop: 8, lineHeight: 15 },
});
