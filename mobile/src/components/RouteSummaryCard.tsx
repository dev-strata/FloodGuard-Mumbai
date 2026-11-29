import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { RouteResponse } from '../../../shared/types';

interface RouteSummaryCardProps {
  route: RouteResponse;
  isDark: boolean;
}

export default function RouteSummaryCard({ route, isDark }: RouteSummaryCardProps) {
  if (!route.coverageSupported || !route.safeRoute || !route.standardRoute) {
    return (
      <View style={styles.unsupportedBox}>
        <Text style={styles.unsupportedText}>
          {route.unsupportedReason || 'Origin or destination lies outside mapped road coverage.'}
        </Text>
      </View>
    );
  }

  const safe = route.safeRoute;
  const std = route.standardRoute;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: isDark ? 'rgba(2, 6, 23, 0.9)' : 'rgba(255, 255, 255, 0.95)',
          borderColor: isDark ? 'rgba(34, 211, 238, 0.35)' : '#CBD5E1',
        },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.metricCol}>
          <Text style={styles.badgeSafe}>LOWER-RISK CANDIDATE</Text>
          <Text style={[styles.etaText, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
            {safe.etaMinutes} min • {safe.distanceKm} km
          </Text>
          <Text style={styles.depthSafe}>
            Peak Risk: {safe.maxRiskScore}/100 (Exp: {safe.maxExposureCost})
          </Text>
        </View>

        <View
          style={[
            styles.divider,
            { backgroundColor: isDark ? 'rgba(51,65,85,0.6)' : '#E2E8F0' },
          ]}
        />

        <View style={styles.metricCol}>
          <Text style={styles.badgeStd}>SHORTEST PATH</Text>
          <Text style={[styles.etaText, { color: isDark ? '#CBD5E1' : '#334155' }]}>
            {std.etaMinutes} min • {std.distanceKm} km
          </Text>
          <Text
            style={[
              styles.depthStd,
              { color: std.highHazardSegments > 0 ? '#F87171' : '#94A3B8' },
            ]}
          >
            Peak Risk: {std.maxRiskScore}/100 (Exp: {std.maxExposureCost})
          </Text>
        </View>
      </View>

      {route.comparison.riskScoreReduction > 0 && (
        <View style={styles.savingPill}>
          <Text style={styles.savingText}>
            Avoids {route.comparison.avoidedHighHazardSegments} high-hazard segment(s) • Risk -
            {route.comparison.riskScoreReduction} pts (+{route.comparison.detourExtraKm} km)
          </Text>
        </View>
      )}

      {safe.turnHints.slice(0, 3).map((hint, idx) => (
        <Text
          key={idx}
          numberOfLines={1}
          style={[styles.hintText, { color: isDark ? '#CBD5E1' : '#475569' }]}
        >
          0{idx + 1}. {hint}
        </Text>
      ))}

      <Text style={[styles.disclaimer, { color: isDark ? '#64748B' : '#64748B' }]}>
        Hazard-aware screening route only — NOT a guarantee of road passability.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  unsupportedBox: {
    marginTop: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(239, 68, 68, 0.16)',
    borderColor: 'rgba(239, 68, 68, 0.45)',
    borderWidth: 1,
  },
  unsupportedText: { color: '#FCA5A5', fontSize: 12, fontWeight: '600' },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginTop: 8,
  },
  topRow: { flexDirection: 'row', alignItems: 'center' },
  metricCol: { flex: 1 },
  divider: { width: 1, height: 46, marginHorizontal: 10 },
  badgeSafe: { fontSize: 10, fontWeight: '800', color: '#22D3EE', letterSpacing: 0.5 },
  badgeStd: { fontSize: 10, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.7 },
  etaText: { fontSize: 15, fontWeight: '700', marginTop: 3 },
  depthSafe: { fontSize: 10, fontWeight: '600', color: '#34D399', marginTop: 2 },
  depthStd: { fontSize: 10, fontWeight: '600', marginTop: 2 },
  savingPill: {
    marginTop: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(16, 185, 129, 0.14)',
    marginBottom: 8,
  },
  savingText: { color: '#34D399', fontSize: 11, fontWeight: '600' },
  hintText: { fontSize: 11, marginTop: 3 },
  disclaimer: { fontSize: 10, marginTop: 8, fontStyle: 'italic' },
});
