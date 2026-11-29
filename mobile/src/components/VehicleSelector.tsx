import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { VEHICLE_PROFILES, type VehicleType } from '../lib/constants';

interface VehicleSelectorProps {
  selected: VehicleType;
  onSelect: (v: VehicleType) => void;
  isDark: boolean;
}

const ORDER: VehicleType[] = [
  'two_wheeler',
  'sedan',
  'suv',
  'pedestrian',
  'ambulance',
  'fire_truck',
];

export default function VehicleSelector({
  selected,
  onSelect,
  isDark,
}: VehicleSelectorProps) {
  return (
    <View style={styles.wrap}>
      <Text style={[styles.caption, { color: isDark ? '#94A3B8' : '#475569' }]}>
        VEHICLE CLEARANCE THRESHOLD
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {ORDER.map((vKey) => {
          const vp = VEHICLE_PROFILES[vKey];
          const active = selected === vKey;
          return (
            <TouchableOpacity
              key={vKey}
              onPress={() => onSelect(vKey)}
              activeOpacity={0.85}
              style={[
                styles.chip,
                {
                  backgroundColor: active
                    ? 'rgba(34, 211, 238, 0.18)'
                    : isDark
                    ? 'rgba(15, 23, 42, 0.85)'
                    : '#F1F5F9',
                  borderColor: active
                    ? '#22D3EE'
                    : isDark
                    ? 'rgba(51, 65, 85, 0.8)'
                    : '#CBD5E1',
                },
              ]}
            >
              <Text
                style={[
                  styles.chipTitle,
                  { color: active ? '#22D3EE' : isDark ? '#F8FAFC' : '#0F172A' },
                ]}
              >
                {vp.shortLabel}
              </Text>
              <Text style={[styles.chipSub, { color: isDark ? '#94A3B8' : '#64748B' }]}>
                ≤{vp.maxSafeDepthCm} cm
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 10 },
  caption: { fontSize: 10, fontWeight: '700', letterSpacing: 1, marginBottom: 6 },
  row: { gap: 8, paddingRight: 12 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 74,
  },
  chipTitle: { fontSize: 13, fontWeight: '700' },
  chipSub: { fontSize: 11, fontVariant: ['tabular-nums'], marginTop: 2 },
});
