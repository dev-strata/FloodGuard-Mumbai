import React from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { MedicalIsolationResponse } from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';

interface HelpScreenProps {
  isolation: MedicalIsolationResponse | null;
}

const HELPLINES = [
  { label: 'BMC Monsoon Helpline', num: '1916' },
  { label: 'Unified Emergency', num: '112' },
  { label: '108 Ambulance (External)', num: '108' },
  { label: 'Disaster Helpline', num: '1077' },
];

export default function HelpScreen({ isolation }: HelpScreenProps) {
  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Safety Guidance &amp; Help</Text>

      <View style={styles.card}>
        <Text style={styles.heading}>Monsoon Road Precautions</Text>
        <Text style={styles.body}>
          • Never enter flooded railway or road subways with unknown standing water depth.{'\n'}
          • Avoid downed power lines, streetlamp boxes, and fast-flowing runoff near open drains.{'\n'}
          • Follow physical police/BMC closures regardless of app estimates.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Official Mumbai Helplines</Text>
        <Text style={styles.warning}>
          FloodGuard does NOT dispatch ambulances or BMC teams. Always call emergency numbers directly.
        </Text>
        <View style={{ gap: 8 }}>
          {HELPLINES.map((h) => (
            <TouchableOpacity
              key={h.num}
              onPress={() => Linking.openURL(`tel:${h.num}`).catch(() => {})}
              style={styles.telRow}
            >
              <Text style={styles.telLabel}>{h.label}</Text>
              <Text style={styles.telNum}>{h.num}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Hospital Graph Screening ({isolation?.hospitals.length ?? 0})</Text>
        <Text style={styles.body}>
          Displays graph reachability screening only — not real-time open status or ER bed capacity.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.heading}>Offline Behaviour &amp; Language Notice</Text>
        <Text style={styles.body}>
          Reports filed offline save to persistent AsyncStorage (`Waiting to Sync`) and reconcile idempotently by client UUID once online. Current screens operate consistently in English.
        </Text>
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
  heading: { fontSize: 15, fontWeight: '700', color: URBAN_PALETTE.navy },
  body: { fontSize: 13, color: URBAN_PALETTE.textMain, lineHeight: 20 },
  warning: { fontSize: 12, color: '#8A2E25', backgroundColor: '#FCEBE9', padding: 10, borderRadius: 10 },
  telRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: URBAN_PALETTE.mist,
    borderRadius: 10,
    padding: 10,
  },
  telLabel: { fontSize: 13, fontWeight: '600', color: URBAN_PALETTE.navy },
  telNum: { fontSize: 14, fontWeight: '800', color: URBAN_PALETTE.teal, fontVariant: ['tabular-nums'] },
});
