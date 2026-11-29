import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';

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
  const isOfflineSnapshot = offlineMode || sourceLabel === 'cached-monsoon-fallback';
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
        <View style={[styles.dot, !isOfflineSnapshot && { backgroundColor: '#38BDF8' }]} />
        <Text style={styles.text}>
          {isOfflineSnapshot
            ? `Offline Fallback Active${timeStr ? ` (captured ${timeStr} IST)` : ''}`
            : 'Pending Offline Reports Ready to Sync'}
          {queuedCount > 0 ? ` • ${queuedCount} queued report(s)` : ''}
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
    backgroundColor: 'rgba(245, 158, 11, 0.18)',
    borderColor: 'rgba(245, 158, 11, 0.5)',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  leftRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FBBF24' },
  text: { color: '#FDE68A', fontSize: 11, fontWeight: '600', flex: 1 },
  syncBtn: {
    backgroundColor: '#38BDF8',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  syncText: { color: '#020617', fontSize: 10, fontWeight: '800' },
});
