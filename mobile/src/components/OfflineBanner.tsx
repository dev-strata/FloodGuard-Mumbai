import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { URBAN_PALETTE } from '../lib/constants';

interface OfflineBannerProps {
  offlineMode: boolean;
  onToggleOffline: () => void;
  sourceLabel?: string;
  cachedAt?: string | null;
  queuedCount?: number;
  onRetrySync?: () => void;
}

export default function OfflineBanner({
  offlineMode,
  onToggleOffline,
  sourceLabel,
  cachedAt,
  queuedCount = 0,
  onRetrySync,
}: OfflineBannerProps) {
  const isOfflineSnapshot =
    offlineMode ||
    sourceLabel === 'unavailable' ||
    sourceLabel === 'simulated-monsoon-demo' ||
    sourceLabel === 'cached-monsoon-fallback';
  if (!isOfflineSnapshot && queuedCount === 0) {
    return null;
  }

  const timeStr = cachedAt
    ? new Date(cachedAt).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
    : null;

  return (
    <View style={styles.banner}>
      <TouchableOpacity onPress={onToggleOffline} activeOpacity={0.85} style={styles.leftRow}>
        <View
          style={[
            styles.dot,
            !isOfflineSnapshot && { backgroundColor: URBAN_PALETTE.teal },
          ]}
        />
        <Text style={styles.text}>
          {isOfflineSnapshot
            ? `Offline Baseline Active${timeStr ? ` (snapshot ${timeStr} IST)` : ''}`
            : 'Pending Offline Reports Ready'}
          {queuedCount > 0 ? ` • ${queuedCount} waiting to sync` : ''}
        </Text>
      </TouchableOpacity>
      {queuedCount > 0 && onRetrySync && (
        <TouchableOpacity onPress={onRetrySync} style={styles.syncBtn}>
          <Text style={styles.syncText}>Sync Now</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    backgroundColor: '#FDF5E6',
    borderColor: '#D69A35',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 10,
  },
  leftRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#D69A35' },
  text: { color: '#85580A', fontSize: 12, fontWeight: '600', flex: 1 },
  syncBtn: {
    backgroundColor: URBAN_PALETTE.teal,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  syncText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
});
