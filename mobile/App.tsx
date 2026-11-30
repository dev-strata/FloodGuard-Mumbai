import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Bell, HelpCircle, Home, Navigation, Users } from 'lucide-react-native';
import HomeScreen from './src/screens/HomeScreen';
import MapNavigateScreen from './src/screens/MapNavigateScreen';
import CommunityScreen from './src/screens/CommunityScreen';
import AlertsScreen from './src/screens/AlertsScreen';
import HelpScreen from './src/screens/HelpScreen';
import ReportHazardScreen from './src/screens/ReportHazardScreen';
import type {
  CitizenFloodReport,
  HotspotStatus,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  TelemetryCondition,
} from '../shared/types';
import { URBAN_PALETTE } from './src/lib/constants';
import {
  fetchMobileHotspots,
  fetchMobileIsolation,
  fetchMobilePublicIncidents,
  fetchMobileReports,
  submitMobileFloodReport,
  upvoteMobileReport,
} from './src/lib/api';
import {
  loadCachedHotspots,
  loadOfflineReportQueue,
  loadReconciledReports,
  saveCachedHotspots,
  syncOfflineReportQueue,
  type QueuedFloodReport,
  type ReconciledReportEntry,
} from './src/lib/offlineCache';

type CitizenMobileTab = 'home' | 'travel' | 'community' | 'alerts' | 'help';

export default function App() {
  const [tab, setTab] = useState<CitizenMobileTab>('home');
  const [offlineMode, setOfflineMode] = useState(false);
  const [reportModalVisible, setReportModalVisible] = useState(false);
  const [selectedAreaIdx, setSelectedAreaIdx] = useState(1);

  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [publicIncidents, setPublicIncidents] = useState<PublicIncidentSummary[]>([]);
  const [isolation, setIsolation] = useState<MedicalIsolationResponse | null>(null);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  const [queuedReports, setQueuedReports] = useState<QueuedFloodReport[]>([]);
  const [reconciledReports, setReconciledReports] = useState<ReconciledReportEntry[]>([]);

  const refreshQueue = useCallback(async () => {
    const [q, r] = await Promise.all([loadOfflineReportQueue(), loadReconciledReports()]);
    setQueuedReports(q);
    setReconciledReports(r);
  }, []);

  const loadData = useCallback(async () => {
    setLoadingCommunity(true);
    try {
      if (offlineMode) throw new Error('Offline mode');
      const [spotsRes, repsRes, pubIncRes, isoRes] = await Promise.all([
        fetchMobileHotspots(false),
        fetchMobileReports().catch(() => [] as CitizenFloodReport[]),
        fetchMobilePublicIncidents().catch(() => [] as PublicIncidentSummary[]),
        fetchMobileIsolation(false).catch(() => null),
      ]);
      setTelemetry(spotsRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setReports(repsRes);
      setPublicIncidents(pubIncRes);
      setIsolation(isoRes);
      const savedTs = await saveCachedHotspots(spotsRes);
      setCachedAt(savedTs);
    } catch {
      const snap = await loadCachedHotspots();
      setTelemetry(snap.data.telemetry);
      setHotspots(snap.data.hotspots);
      setCachedAt(snap.cachedAt);
    } finally {
      setLoadingCommunity(false);
    }
  }, [offlineMode]);

  const attemptSync = useCallback(
    async (silent = true) => {
      if (offlineMode) return;
      const res = await syncOfflineReportQueue(submitMobileFloodReport, { force: !silent });
      await refreshQueue();
      if (res.syncedCount > 0) {
        await loadData();
      }
      if (!silent) {
        if (res.syncedCount > 0 && res.remainingCount === 0) {
          Alert.alert('Queue Synced', `${res.syncedCount} offline report(s) confirmed by server.`);
        } else if (res.remainingCount > 0) {
          Alert.alert(
            'Sync Incomplete',
            `${res.remainingCount} pending report(s) remain waiting to sync.`
          );
        }
      }
    },
    [offlineMode, refreshQueue, loadData]
  );

  useEffect(() => {
    refreshQueue();
    loadData();
  }, [refreshQueue, loadData]);

  useEffect(() => {
    if (!offlineMode) {
      attemptSync(true);
    }
  }, [offlineMode, attemptSync]);

  useEffect(() => {
    if (offlineMode) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') attemptSync(true);
    });
    const timer = setInterval(() => attemptSync(true), 30000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [offlineMode, attemptSync]);

  const handleConfirmReport = async (id: string) => {
    try {
      const updated = await upvoteMobileReport(id);
      setReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch {
      Alert.alert('Offline / Busy', 'Unable to confirm observation right now.');
    }
  };

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />

      {/* Compact Top Urban Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.brand}>
            FloodGuard <Text style={{ color: '#7DD3D8' }}>Mumbai</Text>
          </Text>
          <Text style={styles.tagline}>
            {(telemetry?.provenance?.status || 'offline').toUpperCase()} • CITIZEN PORTAL
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => setOfflineMode((o) => !o)}
          style={[styles.pillBtn, offlineMode && { backgroundColor: '#FDF5E6' }]}
        >
          <Text style={[styles.pillText, offlineMode && { color: '#85580A' }]}>
            {offlineMode ? 'OFFLINE SIM' : 'LIVE MODE'}
          </Text>
        </TouchableOpacity>
      </View>

      {/* Main Content */}
      <View style={styles.body}>
        {tab === 'home' && (
          <HomeScreen
            selectedAreaIdx={selectedAreaIdx}
            onSelectAreaIdx={setSelectedAreaIdx}
            offlineMode={offlineMode}
            onToggleOffline={() => setOfflineMode((o) => !o)}
            telemetry={telemetry}
            hotspots={hotspots}
            reports={reports}
            cachedAt={cachedAt}
            queuedReports={queuedReports}
            reconciledReports={reconciledReports}
            onRetrySync={() => attemptSync(false)}
            onNavigateTab={setTab}
            onOpenReportModal={() => setReportModalVisible(true)}
          />
        )}
        {tab === 'travel' && (
          <MapNavigateScreen
            offlineMode={offlineMode}
            onToggleOffline={() => setOfflineMode((o) => !o)}
            telemetry={telemetry}
            hotspots={hotspots}
            cachedAt={cachedAt}
            queuedCount={queuedReports.length}
            onRetrySync={() => attemptSync(false)}
          />
        )}
        {tab === 'community' && (
          <CommunityScreen
            reports={reports}
            loading={loadingCommunity}
            onRefresh={loadData}
            onConfirmReport={handleConfirmReport}
            onOpenReportModal={() => setReportModalVisible(true)}
          />
        )}
        {tab === 'alerts' && (
          <AlertsScreen hotspots={hotspots} publicIncidents={publicIncidents} />
        )}
        {tab === 'help' && <HelpScreen isolation={isolation} />}
      </View>

      {/* 5-Tab Bottom Navigation Bar */}
      <View style={styles.tabBar}>
        {(
          [
            { id: 'home', label: 'Home', Icon: Home },
            { id: 'travel', label: 'Travel', Icon: Navigation },
            { id: 'community', label: 'Community', Icon: Users },
            { id: 'alerts', label: 'Alerts', Icon: Bell },
            { id: 'help', label: 'Help', Icon: HelpCircle },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = tab === id;
          const color = active ? URBAN_PALETTE.teal : URBAN_PALETTE.textSecondary;
          return (
            <TouchableOpacity
              key={id}
              onPress={() => setTab(id)}
              style={styles.tabBtn}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
            >
              <Icon size={20} color={color} />
              <Text style={[styles.tabLabel, { color }]}>{label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Modal
        visible={reportModalVisible}
        animationType="slide"
        onRequestClose={() => setReportModalVisible(false)}
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: URBAN_PALETTE.mist }}>
          <ReportHazardScreen
            offlineMode={offlineMode}
            queuedReports={queuedReports}
            onQueueChanged={refreshQueue}
            onRetrySync={() => attemptSync(false)}
            onClose={() => setReportModalVisible(false)}
            onReportSubmitted={() => {
              setReportModalVisible(false);
              refreshQueue();
              loadData();
            }}
          />
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: URBAN_PALETTE.navy },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: URBAN_PALETTE.navy,
  },
  brand: { fontSize: 17, fontWeight: '800', color: '#FFFFFF' },
  tagline: { fontSize: 10, fontWeight: '700', color: '#94A3B8', letterSpacing: 0.7, marginTop: 1 },
  pillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  pillText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  body: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: URBAN_PALETTE.border,
    paddingVertical: 6,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
    gap: 3,
  },
  tabLabel: { fontSize: 11, fontWeight: '700' },
});
