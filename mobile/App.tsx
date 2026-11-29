import React, { useCallback, useEffect, useState } from 'react';
import { Alert, AppState, SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import MapNavigateScreen from './src/screens/MapNavigateScreen';
import ReportHazardScreen from './src/screens/ReportHazardScreen';
import { submitMobileFloodReport } from './src/lib/api';
import {
  loadOfflineReportQueue,
  syncOfflineReportQueue,
  type QueuedFloodReport,
} from './src/lib/offlineCache';

export default function App() {
  const [tab, setTab] = useState<'map' | 'report'>('map');
  const [isDark, setIsDark] = useState(true);
  const [offlineMode, setOfflineMode] = useState(false);
  const [queuedReports, setQueuedReports] = useState<QueuedFloodReport[]>([]);

  const refreshQueue = useCallback(async () => {
    const items = await loadOfflineReportQueue();
    setQueuedReports(items);
  }, []);

  const attemptSync = useCallback(
    async (silent = true) => {
      if (offlineMode) return;
      const res = await syncOfflineReportQueue(submitMobileFloodReport, { force: !silent });
      await refreshQueue();
      if (!silent) {
        if (res.syncedCount > 0 && res.remainingCount === 0) {
          const reconciledIds = res.reconciled
            .map((r) => `${r.serverId.slice(0, 8)} (${r.evidenceStatus})`)
            .join(', ');
          Alert.alert(
            'Queue Synced',
            `${res.syncedCount} offline report(s) uploaded${reconciledIds ? `: ${reconciledIds}` : '.'}`
          );
        } else if (res.remainingCount > 0) {
          Alert.alert(
            'Sync Incomplete',
            `Synced ${res.syncedCount}, ${res.remainingCount} still pending (${res.lastError || 'offline'}).`
          );
        }
      }
    },
    [offlineMode, refreshQueue]
  );

  useEffect(() => {
    refreshQueue();
  }, [refreshQueue]);

  useEffect(() => {
    if (!offlineMode) {
      attemptSync(true);
    }
  }, [offlineMode, attemptSync]);

  useEffect(() => {
    if (offlineMode) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        attemptSync(true);
      }
    });
    const timer = setInterval(() => {
      attemptSync(true);
    }, 30000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [offlineMode, attemptSync]);

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: isDark ? '#020617' : '#F8FAFC' }]}>
      <StatusBar style={isDark ? 'light' : 'dark'} />

      {/* Minimal Top Brand Bar (Zero Login Walls) */}
      <View
        style={[
          styles.header,
          {
            backgroundColor: isDark ? '#020617' : '#FFFFFF',
            borderBottomColor: isDark ? '#1E293B' : '#E2E8F0',
          },
        ]}
      >
        <View>
          <Text style={[styles.brand, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
            FloodGuard <Text style={{ color: '#38BDF8' }}>Mumbai</Text>
          </Text>
          <Text style={styles.tagline}>LIVE HYDROLOGY &amp; SAFE NAV</Text>
        </View>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={() => setOfflineMode((o) => !o)}
            style={[
              styles.pillBtn,
              {
                backgroundColor: offlineMode ? 'rgba(245,158,11,0.2)' : 'rgba(16,185,129,0.16)',
              },
            ]}
          >
            <Text style={{ color: offlineMode ? '#FBBF24' : '#34D399', fontSize: 11, fontWeight: '700' }}>
              {offlineMode ? 'OFFLINE DEMO' : 'LIVE'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => setIsDark((d) => !d)}
            style={[
              styles.pillBtn,
              { backgroundColor: isDark ? '#1E293B' : '#E2E8F0' },
            ]}
          >
            <Text style={{ color: isDark ? '#F8FAFC' : '#0F172A', fontSize: 11, fontWeight: '700' }}>
              {isDark ? 'LIGHT' : 'DARK'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.body}>
        {tab === 'map' ? (
          <MapNavigateScreen
            isDark={isDark}
            offlineMode={offlineMode}
            onToggleOffline={() => setOfflineMode((o) => !o)}
            queuedCount={queuedReports.length}
            onRetrySync={() => attemptSync(false)}
          />
        ) : (
          <ReportHazardScreen
            isDark={isDark}
            offlineMode={offlineMode}
            queuedReports={queuedReports}
            onQueueChanged={refreshQueue}
            onRetrySync={() => attemptSync(false)}
            onReportSubmitted={() => {
              refreshQueue();
              setTab('map');
            }}
          />
        )}
      </View>

      {/* Bottom 2-Tab Navigation */}
      <View
        style={[
          styles.tabBar,
          {
            backgroundColor: isDark ? '#020617' : '#FFFFFF',
            borderTopColor: isDark ? '#1E293B' : '#E2E8F0',
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => setTab('map')}
          style={[styles.tabBtn, tab === 'map' && styles.tabBtnActive]}
        >
          <Text style={[styles.tabText, tab === 'map' && styles.tabTextActive]}>
            Map &amp; Navigate
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setTab('report')}
          style={[styles.tabBtn, tab === 'report' && styles.tabBtnReport]}
        >
          <Text style={[styles.tabText, tab === 'report' && styles.tabTextReport]}>
            Report Hazard{queuedReports.length > 0 ? ` (${queuedReports.length})` : ''}
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  brand: { fontSize: 16, fontWeight: '800' },
  tagline: { fontSize: 9, fontWeight: '700', color: '#64748B', letterSpacing: 1 },
  headerActions: { flexDirection: 'row', gap: 8 },
  pillBtn: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10 },
  body: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    padding: 8,
    gap: 8,
    borderTopWidth: 1,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
  },
  tabBtnActive: { backgroundColor: 'rgba(34, 211, 238, 0.16)' },
  tabBtnReport: { backgroundColor: 'rgba(245, 158, 11, 0.18)' },
  tabText: { fontSize: 13, fontWeight: '700', color: '#94A3B8' },
  tabTextActive: { color: '#22D3EE' },
  tabTextReport: { color: '#FBBF24' },
});
