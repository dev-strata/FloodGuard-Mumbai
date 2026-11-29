import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

interface OfflineBannerProps {
  offlineMode: boolean;
  onToggleOffline: () => void;
  sourceLabel?: string;
}

export default function OfflineBanner({
  offlineMode,
  onToggleOffline,
  sourceLabel,
}: OfflineBannerProps) {
  if (!offlineMode && sourceLabel !== 'cached-monsoon-fallback') {
    return null;
  }

  return (
    <TouchableOpacity onPress={onToggleOffline} activeOpacity={0.85} style={styles.banner}>
      <View style={styles.dot} />
      <Text style={styles.text}>
        Offline Monsoon Cache Active • Using deterministic Mumbai flood snapshot
      </Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FBBF24' },
  text: { color: '#FDE68A', fontSize: 11, fontWeight: '600', flex: 1 },
});
