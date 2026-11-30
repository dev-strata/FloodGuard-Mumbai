import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { URBAN_PALETTE, VEHICLE_PROFILES, type VehicleType } from '../lib/constants';

interface VehicleSelectorProps {
  selected: VehicleType;
  onSelect: (v: VehicleType) => void;
}

const ORDER: VehicleType[] = ['pedestrian', 'two_wheeler', 'sedan', 'suv'];

export default function VehicleSelector({ selected, onSelect }: VehicleSelectorProps) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.caption}>TRAVEL MODE (SCREENING PROFILE)</Text>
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
                  backgroundColor: active ? '#E6F4F4' : '#FFFFFF',
                  borderColor: active ? URBAN_PALETTE.teal : URBAN_PALETTE.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.chipTitle,
                  { color: active ? URBAN_PALETTE.teal : URBAN_PALETTE.navy },
                ]}
              >
                {vp.shortLabel}
              </Text>
              <Text style={styles.chipSub}>~{vp.maxSafeDepthCm} cm</Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 10 },
  caption: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 6,
    color: URBAN_PALETTE.textSecondary,
  },
  row: { gap: 8, paddingRight: 12 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    minWidth: 78,
  },
  chipTitle: { fontSize: 13, fontWeight: '700' },
  chipSub: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
    color: URBAN_PALETTE.textSecondary,
  },
});
