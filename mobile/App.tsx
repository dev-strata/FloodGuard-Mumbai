import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppState,
  Modal,
  SafeAreaView,
  StyleSheet,
  Text,
  TextInput,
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
  InAppNotificationItem,
  MedicalIsolationResponse,
  NotificationStatusResponse,
  PublicIncidentSummary,
  TelemetryCondition,
} from '../shared/types';
import { URBAN_PALETTE } from './src/lib/constants';
import { supabase } from './src/lib/supabase';
import {
  archiveMobileNotification,
  ensureMobileNotifySession,
  fetchMobileHotspots,
  fetchMobileInbox,
  fetchMobileIsolation,
  fetchMobilePublicIncidents,
  fetchMobileReports,
  markAllMobileNotificationsRead,
  markMobileNotificationRead,
  submitMobileFloodReport,
  updateMobileNotificationPreferences,
  upvoteMobileReport,
} from './src/lib/api';
import {
  attachMobileNotificationListeners,
  configureForegroundPushHandler,
  disableMobilePushNotifications,
  enableMobilePushNotifications,
} from './src/lib/pushNotifications';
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
  const [citizenUser, setCitizenUser] = useState<{ email?: string } | null>(null);
  const [sessionChecking, setSessionChecking] = useState(true);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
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
  const [inboxItems, setInboxItems] = useState<InAppNotificationItem[]>([]);
  const [inboxUnread, setInboxUnread] = useState(0);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [notifyStatus, setNotifyStatus] = useState<NotificationStatusResponse | null>(null);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  const loadSeqRef = useRef(0);
  const tabRef = useRef<CitizenMobileTab>(tab);
  tabRef.current = tab;
  const telemetryRef = useRef<TelemetryCondition | null>(null);
  telemetryRef.current = telemetry;

  const refreshInbox = useCallback(async () => {
    if (offlineMode) return;
    try {
      const [status, inbox] = await Promise.all([
        ensureMobileNotifySession(),
        fetchMobileInbox({ limit: 25, offset: 0 }),
      ]);
      setNotifyStatus(status);
      setInboxItems(inbox.items);
      setInboxUnread(inbox.unreadCount);
      setInboxError(null);
    } catch (err) {
      setInboxError(err instanceof Error ? err.message : 'Unable to sync notifications');
    }
  }, [offlineMode]);

  const refreshQueue = useCallback(async () => {
    const [q, r] = await Promise.all([loadOfflineReportQueue(), loadReconciledReports()]);
    setQueuedReports(q);
    setReconciledReports(r);
  }, []);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoadingCommunity(true);
    try {
      if (offlineMode) {
        const spotsRes = await fetchMobileHotspots(true).catch(() => null);
        if (loadSeqRef.current !== seq) return;
        if (spotsRes) {
          setTelemetry(spotsRes.telemetry);
          setHotspots(spotsRes.hotspots);
          return;
        }
        throw new Error('Offline mode');
      }
      const [spotsRes, repsRes, pubIncRes, isoRes] = await Promise.all([
        fetchMobileHotspots(false),
        fetchMobileReports().catch(() => [] as CitizenFloodReport[]),
        fetchMobilePublicIncidents().catch(() => [] as PublicIncidentSummary[]),
        fetchMobileIsolation(false).catch(() => null),
      ]);
      if (loadSeqRef.current !== seq) return;
      setTelemetry(spotsRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setReports(repsRes);
      setPublicIncidents(pubIncRes);
      setIsolation(isoRes);
      const savedTs = await saveCachedHotspots(spotsRes);
      setCachedAt(savedTs);
    } catch {
      if (loadSeqRef.current !== seq) return;
      if (!telemetryRef.current) {
        const snap = await loadCachedHotspots();
        if (loadSeqRef.current !== seq) return;
        setTelemetry(snap.data.telemetry);
        setHotspots(snap.data.hotspots);
        setCachedAt(snap.cachedAt);
      }
    } finally {
      if (loadSeqRef.current === seq) {
        setLoadingCommunity(false);
      }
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
    void refreshInbox();
  }, [refreshQueue, loadData, refreshInbox]);

  useEffect(() => {
    configureForegroundPushHandler(() => tabRef.current === 'alerts');
    return attachMobileNotificationListeners({
      onRefreshInbox: () => {
        void refreshInbox();
      },
      onTapRoute: (route) => {
        if (route.notificationId && !offlineMode) {
          void markMobileNotificationRead(route.notificationId).catch(() => {});
        }
        setTab(route.tab);
        void refreshInbox();
      },
    });
  }, [offlineMode, refreshInbox]);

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
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('403')) {
        Alert.alert('Cannot Confirm', 'You cannot confirm your own submission or lack a valid session cookie.');
      } else if (msg.includes('409')) {
        Alert.alert('Already Confirmed', 'This device already confirmed this observation.');
      } else {
        Alert.alert('Offline / Busy', 'Unable to confirm observation right now.');
      }
    }
  };

  useEffect(() => {
    if (!supabase) {
      setSessionChecking(false);
      return;
    }
    let active = true;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        setCitizenUser(data.session?.user ? { email: data.session.user.email } : null);
        setSessionChecking(false);
      })
      .catch(() => {
        if (active) setSessionChecking(false);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setCitizenUser(session?.user ? { email: session.user.email } : null);
      setSessionChecking(false);
    });
    return () => {
      active = false;
      sub?.subscription?.unsubscribe();
    };
  }, []);

  const handleCitizenAuth = async () => {
    if (!supabase) {
      setAuthError('Supabase Auth is not configured (EXPO_PUBLIC_SUPABASE_URL / ANON_KEY).');
      return;
    }
    setAuthBusy(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) {
          setAuthError(error.message);
        } else if (!data.session) {
          setAuthNotice('Check your email to verify your account before signing in.');
        } else {
          setCitizenUser({ email: data.user?.email });
        }
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) {
          setAuthError(error.message);
        } else if (data.session) {
          setCitizenUser({ email: data.user?.email });
        }
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCitizenLogout = async () => {
    if (supabase) {
      await supabase.auth.signOut().catch(() => {});
    }
    setCitizenUser(null);
  };

  if (sessionChecking) {
    return (
      <SafeAreaView style={styles.authRoot}>
        <StatusBar style="dark" />
        <View style={styles.authCard}>
          <Text style={styles.authTitle}>Restoring Citizen Session...</Text>
          <Text style={styles.authSub}>Checking Supabase authentication state.</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!citizenUser) {
    return (
      <SafeAreaView style={styles.authRoot}>
        <StatusBar style="dark" />
        <View style={styles.authCard}>
          <Text style={styles.authTitle}>
            {authMode === 'signin' ? 'Citizen Sign-In' : 'Create Citizen Account'}
          </Text>
          <Text style={styles.authSub}>
            Sign in with your Supabase account to access FloodGuard Mumbai.
          </Text>
          <TextInput
            value={authEmail}
            onChangeText={setAuthEmail}
            placeholder="Email"
            autoCapitalize="none"
            keyboardType="email-address"
            style={styles.authInput}
          />
          <TextInput
            value={authPassword}
            onChangeText={setAuthPassword}
            placeholder="Password (min 6 chars)"
            secureTextEntry
            style={styles.authInput}
          />
          {authError && <Text style={styles.authErr}>{authError}</Text>}
          {authNotice && <Text style={styles.authNotice}>{authNotice}</Text>}
          <TouchableOpacity
            disabled={authBusy}
            onPress={() => void handleCitizenAuth()}
            style={styles.authBtn}
          >
            <Text style={styles.authBtnText}>
              {authBusy ? 'Please wait...' : authMode === 'signin' ? 'Sign In' : 'Sign Up'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
              setAuthError(null);
              setAuthNotice(null);
            }}
          >
            <Text style={styles.authSwitch}>
              {authMode === 'signin' ? 'Need an account? Sign Up' : 'Already have an account? Sign In'}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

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
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <TouchableOpacity
            onPress={() => setOfflineMode((o) => !o)}
            style={[styles.pillBtn, offlineMode && { backgroundColor: '#FDF5E6' }]}
          >
            <Text style={[styles.pillText, offlineMode && { color: '#85580A' }]}>
              {offlineMode ? 'OFFLINE SIM' : 'LIVE MODE'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => void handleCitizenLogout()} style={styles.pillBtn}>
            <Text style={styles.pillText}>SIGN OUT</Text>
          </TouchableOpacity>
        </View>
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
          <AlertsScreen
            telemetry={telemetry}
            hotspots={hotspots}
            publicIncidents={publicIncidents}
            offlineMode={offlineMode}
            inboxItems={inboxItems}
            unreadCount={inboxUnread}
            inboxError={inboxError}
            notifyStatus={notifyStatus}
            pushFeedback={pushFeedback}
            pushBusy={pushBusy}
            onRefreshInbox={() => void refreshInbox()}
            onMarkRead={(notificationId) => {
              void markMobileNotificationRead(notificationId).then(() => {
                setInboxItems((prev) =>
                  prev.map((x) => (x.id === notificationId ? { ...x, isRead: true } : x))
                );
                setInboxUnread((c) => Math.max(0, c - 1));
              });
            }}
            onMarkAllRead={() => {
              void markAllMobileNotificationsRead().then(() => {
                setInboxItems((prev) => prev.map((x) => ({ ...x, isRead: true })));
                setInboxUnread(0);
              });
            }}
            onArchive={(notificationId) => {
              void archiveMobileNotification(notificationId).then(() => {
                setInboxItems((prev) => prev.filter((x) => x.id !== notificationId));
                void refreshInbox();
              });
            }}
            onToggleNotificationsEnabled={(enabled) => {
              void updateMobileNotificationPreferences({ notificationsEnabled: enabled }).then(
                (prefs) => {
                  setNotifyStatus((prev) => (prev ? { ...prev, preferences: prefs } : prev));
                  void refreshInbox();
                }
              );
            }}
            onToggleWardWatch={(ward) => {
              const current = notifyStatus?.preferences?.subscribedWards || [];
              const next = current.includes(ward)
                ? current.filter((w) => w !== ward)
                : [...current, ward];
              void updateMobileNotificationPreferences({ subscribedWards: next }).then((prefs) => {
                setNotifyStatus((prev) => (prev ? { ...prev, preferences: prefs } : prev));
              });
            }}
            onEnablePush={async () => {
              setPushBusy(true);
              setPushFeedback(null);
              try {
                const res = await enableMobilePushNotifications(
                  notifyStatus?.preferences?.subscribedWards
                );
                if (res.registered) {
                  setPushFeedback('Device registered cleanly for verified ward & report push alerts.');
                  await refreshInbox();
                } else {
                  setPushFeedback(res.error || `Push setup status: ${res.status}`);
                }
                return res;
              } finally {
                setPushBusy(false);
              }
            }}
            onDisablePush={async () => {
              setPushBusy(true);
              try {
                const res = await disableMobilePushNotifications(
                  notifyStatus?.preferences?.subscribedWards
                );
                setPushFeedback(
                  `Revoked ${res.revokedCount} push device registration(s). In-app inbox remains available.`
                );
                await refreshInbox();
              } finally {
                setPushBusy(false);
              }
            }}
            onNavigateFromNotification={(item) => {
              if (!item.isRead) {
                void markMobileNotificationRead(item.id).catch(() => {});
              }
              if (item.category === 'road_closure') {
                setTab('travel');
              } else if (item.reportId) {
                setTab('community');
              }
            }}
          />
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
              <Text style={[styles.tabLabel, { color }]}>
                {id === 'alerts' && inboxUnread > 0 ? `${label} (${inboxUnread})` : label}
              </Text>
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
  authRoot: { flex: 1, backgroundColor: URBAN_PALETTE.mist, justifyContent: 'center', padding: 16 },
  authCard: { backgroundColor: '#FFFFFF', borderRadius: 16, borderWidth: 1, borderColor: URBAN_PALETTE.border, padding: 20, gap: 12 },
  authTitle: { fontSize: 18, fontWeight: '800', color: URBAN_PALETTE.navy },
  authSub: { fontSize: 13, color: URBAN_PALETTE.textSecondary },
  authInput: { borderWidth: 1, borderColor: URBAN_PALETTE.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: URBAN_PALETTE.navy, backgroundColor: '#F8FAFB' },
  authErr: { fontSize: 12, color: '#8A2E25', fontWeight: '600' },
  authNotice: { fontSize: 12, color: '#115256', fontWeight: '600' },
  authBtn: { backgroundColor: URBAN_PALETTE.teal, borderRadius: 10, paddingVertical: 12, alignItems: 'center' },
  authBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  authSwitch: { fontSize: 12, color: URBAN_PALETTE.teal, fontWeight: '700', textAlign: 'center', marginTop: 4 },
});
