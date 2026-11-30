import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import type { HotspotStatus, PublicIncidentSummary } from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';

interface AlertsScreenProps {
  hotspots: HotspotStatus[];
  publicIncidents: PublicIncidentSummary[];
}

export default function AlertsScreen({ hotspots, publicIncidents }: AlertsScreenProps) {
  const highSpots = hotspots.filter((h) => h.riskScore >= 50);

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Alerts &amp; Advisories</Text>

      <View style={styles.card}>
        <Text style={styles.catLabel}>1. OFFICIAL ALERTS (UNAVAILABLE)</Text>
        <Text style={styles.muted}>
          No statutory BMC or IMD official warning API is connected in this prototype. Monitor BMC 1916 / IMD Mumbai directly for statutory warnings.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>2. OPERATOR-REVIEWED UPDATES ({publicIncidents.length})</Text>
        {publicIncidents.length === 0 ? (
          <Text style={styles.muted}>No active operator-reviewed public incidents.</Text>
        ) : (
          publicIncidents.slice(0, 6).map((inc) => (
            <View key={inc.id} style={styles.row}>
              <Text style={styles.rowTitle}>{inc.title}</Text>
              <Text style={styles.rowSub}>
                Ward {inc.ward} • {inc.evidenceClassification.toUpperCase()} • {inc.status.toUpperCase()}
              </Text>
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>3. MODEL FORECAST ADVISORIES ({highSpots.length})</Text>
        {highSpots.length === 0 ? (
          <Text style={styles.muted}>No corridors exceed elevated heuristic risk right now.</Text>
        ) : (
          highSpots.slice(0, 6).map((h) => (
            <View key={h.id} style={styles.row}>
              <Text style={styles.rowTitle}>
                {h.name} (Risk {h.riskScore.toFixed(0)}/100)
              </Text>
              <Text style={styles.rowSub}>{h.recommendedAction}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  content: { padding: 14, paddingBottom: 28, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: URBAN_PALETTE.navy },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    padding: 14,
    gap: 8,
  },
  catLabel: { fontSize: 11, fontWeight: '800', color: URBAN_PALETTE.teal },
  muted: { fontSize: 13, color: URBAN_PALETTE.textSecondary, lineHeight: 19 },
  row: {
    backgroundColor: URBAN_PALETTE.mist,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
  },
  rowTitle: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy },
  rowSub: { fontSize: 12, color: URBAN_PALETTE.textSecondary, marginTop: 2 },
});
