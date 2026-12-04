'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Bell,
  HelpCircle,
  Home,
  Lock,
  LogOut,
  Navigation,
  PlusCircle,
  Shield,
  Users,
  WifiOff,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS, type VehicleType } from '@shared/constants';
import type {
  CitizenFloodReport,
  ExplainResponse,
  HotspotStatus,
  InAppNotificationItem,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  RiskGridResponse,
  RouteResponse,
  SystemHealthStatus,
  TelemetryCondition,
} from '@shared/types';
import { NotificationBell } from '@/components/notifications/NotificationCentre';
import {
  calculateSafeRoute,
  fetchExplain,
  fetchHotspots,
  fetchMedicalIsolation,
  fetchPublicIncidents,
  fetchReports,
  fetchRiskGrid,
  fetchSystemHealth,
  submitCitizenReportWithMeta,
  trackCitizenReports,
  upvoteCitizenReport,
} from '@/lib/api';
import {
  loadCitizenPrefs,
  loadConfirmedReportIds,
  loadSubmittedReports,
  loadWebOfflineQueue,
  markReportConfirmedLocally,
  recordSubmittedReport,
  saveCitizenPrefs,
  saveWebOfflineQueue,
  type CitizenPreferences,
  type QueuedWebReport,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';
import { subscribeToLiveReports } from '@/lib/supabase';
import { supabase } from '@/lib/supabase';
import { useWorkspacePolling } from '@/lib/useWorkspacePolling';
import { useTabHistory } from '@/lib/useTabHistory';
import {
  ErrorBanner,
  FreshnessIndicator,
  LoadingSkeleton,
  OfflineBanner,
  ToastNotice,
} from '@/components/ui/Primitives';
import ReportFloodModal from '@/components/ReportFloodModal';
import CitizenHomeTab, { type CitizenSection } from '@/components/citizen/CitizenHomeTab';
import CitizenTravelTab from '@/components/citizen/CitizenTravelTab';
import CitizenCommunityTab from '@/components/citizen/CitizenCommunityTab';
import CitizenAlertsTab from '@/components/citizen/CitizenAlertsTab';
import CitizenHelpTab from '@/components/citizen/CitizenHelpTab';

const NAV_ITEMS: Array<{ id: CitizenSection; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'travel', label: 'Travel', icon: <Navigation className="w-4 h-4" /> },
  { id: 'community', label: 'Community', icon: <Users className="w-4 h-4" /> },
  { id: 'alerts', label: 'Alerts', icon: <Bell className="w-4 h-4" /> },
  { id: 'help', label: 'Help', icon: <HelpCircle className="w-4 h-4" /> },
];

const CITIZEN_SECTIONS: readonly CitizenSection[] = ['home', 'travel', 'community', 'alerts', 'help'];

export default function CitizenWorkspace() {
  const [activeTab, setActiveTab] = useTabHistory<CitizenSection>('home', CITIZEN_SECTIONS);
  const [citizenUser, setCitizenUser] = useState<{ email?: string } | null>(null);
  const [sessionChecking, setSessionChecking] = useState(true);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [prefs, setPrefs] = useState<CitizenPreferences>(() => loadCitizenPrefs());

  const selectedArea = useMemo(
    () =>
      MUMBAI_NEIGHBOURHOODS.find((n) => n.id === prefs.neighbourhoodId) ||
      MUMBAI_NEIGHBOURHOODS[1],
    [prefs.neighbourhoodId]
  );

  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [riskGrid, setRiskGrid] = useState<RiskGridResponse | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [publicIncidents, setPublicIncidents] = useState<PublicIncidentSummary[]>([]);
  const [isolation, setIsolation] = useState<MedicalIsolationResponse | null>(null);
  const [systemHealth, setSystemHealth] = useState<SystemHealthStatus | null>(null);

  const [initialLoading, setInitialLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);

  // Travel planner state
  const [vehicleType, setVehicleType] = useState<VehicleType>('sedan');
  const [origin, setOrigin] = useState<{ name: string; lat: number; lng: number } | null>({
    name: selectedArea.name,
    lat: selectedArea.lat,
    lng: selectedArea.lng,
  });
  const [dest, setDest] = useState<{ name: string; lat: number; lng: number } | null>({
    name: MUMBAI_NEIGHBOURHOODS[8].name,
    lat: MUMBAI_NEIGHBOURHOODS[8].lat,
    lng: MUMBAI_NEIGHBOURHOODS[8].lng,
  });
  const [routeResult, setRouteResult] = useState<RouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [pickMode, setPickMode] = useState<'origin' | 'dest' | 'report' | null>(null);

  // Explain popup synced cleanly with AbortController
  const [selectedInspectTarget, setSelectedInspectTarget] = useState<{
    lat: number;
    lng: number;
    edgeId?: string;
  } | null>(null);
  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const explainSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  // Reporting, tracking & community confirmation
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [pickedReportCoord, setPickedReportCoord] = useState<{
    lat: number;
    lng: number;
    name?: string;
  } | null>(null);
  const [selectedCommunityReport, setSelectedCommunityReport] =
    useState<CitizenFloodReport | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedWebReport[]>([]);
  const [submittedHistory, setSubmittedHistory] = useState<SubmittedReportRecord[]>([]);
  const [confirmedIds, setConfirmedIds] = useState<string[]>([]);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(
    null
  );
  const syncingRef = useRef(false);

  const reloadLocalRecords = useCallback(() => {
    setOfflineQueue(loadWebOfflineQueue());
    setSubmittedHistory(loadSubmittedReports());
    setConfirmedIds(loadConfirmedReportIds());
  }, []);

  useEffect(() => {
    reloadLocalRecords();
  }, [reloadLocalRecords]);

  const handleUpdatePrefs = (next: CitizenPreferences) => {
    setPrefs(next);
    saveCitizenPrefs(next);
  };

  const refreshWorld = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    try {
      setBackendError(null);
      const q = { offlineMode, includeSimulated: false };
      const [gridRes, spotsRes, repsRes, pubIncRes, isoRes, healthRes] = await Promise.all([
        fetchRiskGrid(q),
        fetchHotspots(q),
        fetchReports(),
        fetchPublicIncidents().catch(() => [] as PublicIncidentSummary[]),
        fetchMedicalIsolation(q).catch(() => null),
        fetchSystemHealth().catch(() => null),
      ]);
      if (refreshSeqRef.current !== seq) return;
      setRiskGrid(gridRes);
      setTelemetry(gridRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setReports(repsRes);
      setPublicIncidents(pubIncRes);
      setIsolation(isoRes);
      if (healthRes) setSystemHealth(healthRes);

      // Reconcile server tracking statuses for locally submitted reports using signed tracking tokens
      const localHist = loadSubmittedReports();
      const tokensToTrack = localHist
        .map((h) => h.trackingToken)
        .filter((tok): tok is string => Boolean(tok));
      if (tokensToTrack.length > 0) {
        const tracked = await trackCitizenReports(tokensToTrack).catch(() => [] as CitizenFloodReport[]);
        if (tracked.length > 0) {
          const mapById = new Map(tracked.map((t) => [t.id, t]));
          localHist.forEach((h) => {
            const match = h.serverId ? mapById.get(h.serverId) : undefined;
            if (match) {
              recordSubmittedReport({
                ...h,
                evidenceStatus: match.evidenceStatus,
                operationalStatus: match.operationalStatus,
                ward: match.ward,
                reportedDepthCm: match.reportedDepthCm,
                depthUnknown: match.depthUnknown,
                synced: true,
              });
            }
          });
          setSubmittedHistory(loadSubmittedReports());
        }
      }
    } catch (err) {
      if (refreshSeqRef.current !== seq) return;
      setBackendError(
        err instanceof Error ? err.message : 'Unable to reach FloodGuard intelligence API'
      );
    } finally {
      if (refreshSeqRef.current === seq) {
        setInitialLoading(false);
      }
    }
  }, [offlineMode]);

  useEffect(() => {
    refreshWorld();
  }, [refreshWorld]);

  useWorkspacePolling({ intervalMs: 45000, onRefresh: refreshWorld });

  useEffect(() => {
    const unsub = subscribeToLiveReports(() => {
      refreshWorld();
    });
    return unsub;
  }, [refreshWorld]);

  const syncOfflineQueue = useCallback(async () => {
    if (offlineMode || syncingRef.current) return;
    const queue = loadWebOfflineQueue();
    if (queue.length === 0) return;

    syncingRef.current = true;
    const remaining: QueuedWebReport[] = [];
    let syncedCount = 0;

    try {
      for (const item of queue) {
        try {
          const res = await submitCitizenReportWithMeta(item.payload);
          recordSubmittedReport({
            clientReportId: item.clientReportId,
            serverId: res.report.id,
            trackingToken: res.trackingToken,
            locationName: res.report.locationName,
            ward: res.report.ward,
            hazardType: res.report.hazardType,
            submittedAt: res.report.createdAt,
            synced: true,
            deduplicated: res.deduplicated,
            evidenceStatus: res.report.evidenceStatus,
            operationalStatus: res.report.operationalStatus,
            reportedDepthCm: res.report.reportedDepthCm,
            depthUnknown: res.report.depthUnknown,
          });
          syncedCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Network error';
          if (msg.includes('API 409')) {
            syncedCount += 1;
          } else {
            remaining.push({ ...item, attempts: item.attempts + 1, lastError: msg });
          }
        }
      }
      saveWebOfflineQueue(remaining);
      reloadLocalRecords();
      if (syncedCount > 0) {
        setToast({ msg: `Synced ${syncedCount} queued report(s) to FloodGuard.`, tone: 'success' });
        await refreshWorld();
      }
    } finally {
      syncingRef.current = false;
    }
  }, [offlineMode, refreshWorld, reloadLocalRecords]);

  useEffect(() => {
    if (!offlineMode) {
      syncOfflineQueue();
    }
  }, [offlineMode, syncOfflineQueue]);

  useEffect(() => {
    if (!selectedInspectTarget) return;
    const seq = ++explainSeqRef.current;
    const controller = new AbortController();
    fetchExplain(
      selectedInspectTarget.lat,
      selectedInspectTarget.lng,
      { offlineMode, includeSimulated: false },
      selectedInspectTarget.edgeId,
      controller.signal
    )
      .then((res) => {
        if (explainSeqRef.current === seq) {
          setExplainData(res);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      });
    return () => controller.abort();
  }, [selectedInspectTarget, offlineMode]);

  const handleLocateMe = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setToast({
        msg: 'GPS unavailable in this browser. Choose a neighbourhood manually.',
        tone: 'info',
      });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pt = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setUserLocation(pt);
        setOrigin({ name: 'Current GPS Location', lat: pt.lat, lng: pt.lng });
        setToast({ msg: 'Device location locked for nearby distance screening.', tone: 'success' });
      },
      () => {
        setToast({
          msg: 'Location permission denied. Using manually selected Mumbai neighbourhood.',
          tone: 'info',
        });
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handleComputeRoute = async () => {
    if (!origin || !dest) return;
    setRouteLoading(true);
    setRouteError(null);
    try {
      const res = await calculateSafeRoute({
        originLat: origin.lat,
        originLng: origin.lng,
        destLat: dest.lat,
        destLng: dest.lng,
        vehicleType,
        offlineMode,
        allowSimulated: false,
      });
      setRouteResult(res);
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Unable to compute route');
    } finally {
      setRouteLoading(false);
    }
  };

  const handleMapClick = (lat: number, lng: number, edgeId?: string) => {
    if (pickMode === 'origin') {
      setOrigin({ name: `Map Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`, lat, lng });
      setPickMode(null);
      return;
    }
    if (pickMode === 'dest') {
      setDest({ name: `Map Pin (${lat.toFixed(4)}, ${lng.toFixed(4)})`, lat, lng });
      setPickMode(null);
      return;
    }
    if (pickMode === 'report') {
      setPickedReportCoord({ lat, lng });
      setPickMode(null);
      setReportModalOpen(true);
      return;
    }
    setSelectedInspectTarget({ lat, lng, edgeId });
  };

  const handleConfirmObservation = async (reportId: string) => {
    try {
      const updated = await upvoteCitizenReport(reportId);
      markReportConfirmedLocally(reportId);
      setConfirmedIds(loadConfirmedReportIds());
      setReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      if (selectedCommunityReport?.id === updated.id) {
        setSelectedCommunityReport(updated);
      }
      setToast({ msg: 'Confirmation recorded against this citizen observation.', tone: 'success' });
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Unable to record confirmation right now.',
        tone: 'error',
      });
    }
  };

  useEffect(() => {
    if (!supabase) {
      setSessionChecking(false);
      return;
    }
    let active = true;
    let authEventSeen = false;
    supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active || authEventSeen) return;
        setCitizenUser(data.session?.user ? { email: data.session.user.email } : null);
        setSessionChecking(false);
      })
      .catch(() => {
        if (active && !authEventSeen) setSessionChecking(false);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      authEventSeen = true;
      setCitizenUser(session?.user ? { email: session.user.email } : null);
      setSessionChecking(false);
    });
    return () => {
      active = false;
      sub?.subscription?.unsubscribe();
    };
  }, []);

  const handleCitizenAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setAuthError('Supabase Auth is not configured in web environment variables.');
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
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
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
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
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
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname);
    }
  };

  if (sessionChecking) {
    return (
      <div className="min-h-screen bg-[#F3F6F8] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-6 shadow-sm text-center space-y-2">
          <div className="text-sm font-semibold text-[#102A43]">Restoring Citizen Session...</div>
          <div className="text-xs text-[#627586]">Checking Supabase authentication state.</div>
        </div>
      </div>
    );
  }

  if (!citizenUser) {
    return (
      <div className="min-h-screen bg-[#F3F6F8] flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-[#DCE4E9] bg-white p-6 shadow-lg space-y-5">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-xl bg-[#E6F4F4] text-[#176B70]">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-[#102A43]">
                {authMode === 'signin' ? 'Citizen Sign-In' : 'Create Citizen Account'}
              </h1>
              <p className="text-xs text-[#627586] mt-1 leading-relaxed">
                Sign in with your Supabase account to access FloodGuard Mumbai citizen intelligence, routing, and reporting.
              </p>
            </div>
          </div>

          <form onSubmit={handleCitizenAuth} className="space-y-3.5">
            <div className="space-y-1">
              <label htmlFor="citizen-email" className="block text-xs font-semibold text-[#102A43]">
                Email
              </label>
              <input
                id="citizen-email"
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#172B3A] outline-none focus:border-[#176B70] focus:bg-white"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="citizen-password" className="block text-xs font-semibold text-[#102A43]">
                Password
              </label>
              <input
                id="citizen-password"
                type="password"
                required
                minLength={6}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3.5 py-2.5 text-sm text-[#172B3A] outline-none focus:border-[#176B70] focus:bg-white"
              />
            </div>
            {authError && (
              <div role="alert" className="rounded-xl border border-[#C65B50]/40 bg-[#FCEBE9] px-3 py-2 text-xs text-[#8A2E25]">
                {authError}
              </div>
            )}
            {authNotice && (
              <div className="rounded-xl border border-[#176B70]/40 bg-[#E6F4F4] px-3 py-2 text-xs text-[#115256]">
                {authNotice}
              </div>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-xl bg-[#176B70] px-4 py-3 text-sm font-semibold text-white hover:bg-[#115256] disabled:opacity-50"
            >
              {authBusy ? 'Please wait...' : authMode === 'signin' ? 'Sign In' : 'Sign Up'}
            </button>
          </form>

          <div className="border-t border-[#DCE4E9] pt-3 flex items-center justify-between text-xs text-[#627586]">
            <button
              type="button"
              onClick={() => {
                setAuthMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                setAuthError(null);
                setAuthNotice(null);
              }}
              className="font-semibold text-[#176B70] hover:underline"
            >
              {authMode === 'signin' ? 'Need an account? Sign Up' : 'Already have an account? Sign In'}
            </button>
            <Link href="/" className="font-semibold text-[#102A43] hover:underline">
              ← Back Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`min-h-screen bg-[#F3F6F8] text-[#172B3A] pb-24 md:pb-10 ${
        prefs.textScale === 'large' ? 'text-[16px]' : 'text-[15px]'
      }`}
    >
      {/* Citizen Shell Header */}
      <header className="sticky top-0 z-30 border-b border-[#DCE4E9] bg-white/95 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2.5 text-[#102A43] hover:opacity-90 min-w-0"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#102A43] text-white">
                <Shield className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <div className="text-base font-bold leading-tight tracking-tight">
                  FloodGuard <span className="text-[#176B70]">Mumbai</span>
                </div>
                <div className="text-[11px] font-medium text-[#627586] leading-snug break-words">
                  Know before you go • Citizen Portal
                </div>
              </div>
            </Link>
          </div>

          {/* Desktop Navigation */}
          <nav aria-label="Citizen workspace navigation" className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-semibold transition-colors min-h-[40px] ${
                    active
                      ? 'bg-[#102A43] text-white'
                      : 'text-[#627586] hover:bg-[#F3F6F8] hover:text-[#102A43]'
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.id === 'alerts' && publicIncidents.length > 0 && (
                    <span className="ml-0.5 rounded-full bg-[#C65B50] px-1.5 py-0.5 text-[10px] font-mono text-white">
                      {publicIncidents.length}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Status & Primary Report CTA */}
          <div className="flex flex-wrap items-center gap-2">
            <FreshnessIndicator
              telemetry={telemetry}
              offlineMode={offlineMode}
              health={systemHealth}
              apiReachable={!backendError}
              queuedCount={offlineQueue.length}
            />

            <NotificationBell
              workspace="citizen"
              variant="light"
              offlineMode={offlineMode}
              onOpenPreferences={() => setActiveTab('alerts')}
              onNavigateNotification={(item: InAppNotificationItem) => {
                if (item.reportId) {
                  const found = reports.find((r) => r.id === item.reportId) || null;
                  if (found) setSelectedCommunityReport(found);
                  setActiveTab('community');
                } else {
                  setActiveTab('alerts');
                }
              }}
            />

            <button
              type="button"
              onClick={() => setOfflineMode((o) => !o)}
              title="Toggle simulated offline mode to test local queue persistence"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold min-h-[36px] ${
                offlineMode
                  ? 'border-[#D69A35] bg-[#FDF5E6] text-[#85580A]'
                  : 'border-[#DCE4E9] bg-white text-[#627586] hover:text-[#102A43]'
              }`}
            >
              <WifiOff className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{offlineMode ? 'Offline Sim' : 'Network On'}</span>
            </button>

            <button
              type="button"
              onClick={() => setReportModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#D69A35] px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#102A43] hover:bg-[#C48926] shadow-sm min-h-[38px]"
            >
              <PlusCircle className="w-4 h-4" />
              <span>Report Waterlogging</span>
            </button>

            <button
              type="button"
              onClick={handleCitizenLogout}
              aria-label="Sign Out"
              className="inline-flex items-center gap-1 rounded-xl border border-[#DCE4E9] bg-white px-2.5 py-2 text-xs font-semibold text-[#627586] hover:text-[#102A43] min-h-[38px]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-5 space-y-5">
        <OfflineBanner
          offlineMode={offlineMode}
          isOfflineSnapshot={
            telemetry?.provenance?.status === 'unavailable' ||
            telemetry?.provenance?.status === 'offline'
          }
          cachedAt={telemetry?.updatedAt}
          queuedCount={offlineQueue.length}
          onRetrySync={syncOfflineQueue}
          onToggleLive={() => setOfflineMode(false)}
        />

        {pickMode === 'report' && (
          <div className="rounded-xl border border-[#176B70] bg-[#E6F4F4] px-4 py-3 text-sm text-[#115256] flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Tap anywhere on the map below to place your waterlogging report pin.
            </span>
            <button
              type="button"
              onClick={() => setPickMode(null)}
              className="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-[#102A43] border border-[#DCE4E9]"
            >
              Cancel Pin
            </button>
          </div>
        )}

        {backendError && (
          <ErrorBanner
            message={backendError}
            staleNote={
              telemetry
                ? 'Showing last loaded snapshot below; new updates paused until reconnection.'
                : undefined
            }
            onRetry={refreshWorld}
          />
        )}

        {initialLoading && !telemetry ? (
          <LoadingSkeleton rows={4} />
        ) : (
          <>
            {activeTab === 'home' && (
              <CitizenHomeTab
                selectedArea={selectedArea}
                userLocation={userLocation}
                telemetry={telemetry}
                offlineMode={offlineMode}
                riskGrid={riskGrid}
                hotspots={hotspots}
                reports={reports}
                publicIncidents={publicIncidents}
                submittedHistory={submittedHistory}
                offlineQueue={offlineQueue}
                explainData={explainData}
                selectedEdgeId={selectedInspectTarget?.edgeId || null}
                onSelectNeighbourhood={(id) =>
                  handleUpdatePrefs({ ...prefs, neighbourhoodId: id })
                }
                onLocateMe={handleLocateMe}
                onNavigateTab={setActiveTab}
                onOpenReportModal={() => setReportModalOpen(true)}
                onMapInspect={handleMapClick}
                onCloseExplain={() => {
                  setSelectedInspectTarget(null);
                  setExplainData(null);
                }}
                onSyncOfflineQueue={syncOfflineQueue}
                onOpenReportDetail={(rep) => {
                  setSelectedCommunityReport(rep);
                  setActiveTab('community');
                }}
              />
            )}

            {activeTab === 'travel' && (
              <CitizenTravelTab
                vehicleType={vehicleType}
                onVehicleChange={setVehicleType}
                origin={origin}
                dest={dest}
                onSelectOrigin={setOrigin}
                onSelectDest={setDest}
                onUseGpsOrigin={handleLocateMe}
                pickMode={pickMode === 'origin' || pickMode === 'dest' ? pickMode : null}
                onStartPick={(m) => setPickMode(m)}
                onComputeRoute={handleComputeRoute}
                routeResult={routeResult}
                routeLoading={routeLoading}
                routeError={routeError}
                telemetry={telemetry}
                offlineMode={offlineMode}
                riskGrid={riskGrid}
                hotspots={hotspots}
                reports={reports}
                publicIncidents={publicIncidents}
                userLocation={userLocation}
                explainData={explainData}
                selectedEdgeId={selectedInspectTarget?.edgeId || null}
                onMapInspect={handleMapClick}
                onCloseExplain={() => {
                  setSelectedInspectTarget(null);
                  setExplainData(null);
                }}
              />
            )}

            {activeTab === 'community' && (
              <CitizenCommunityTab
                selectedArea={selectedArea}
                userLocation={userLocation}
                telemetry={telemetry}
                offlineMode={offlineMode}
                riskGrid={riskGrid}
                hotspots={hotspots}
                reports={reports}
                publicIncidents={publicIncidents}
                confirmedReportIds={confirmedIds}
                submittedHistory={submittedHistory}
                selectedReport={selectedCommunityReport}
                onSelectReport={setSelectedCommunityReport}
                onConfirmObservation={handleConfirmObservation}
                onOpenReportModal={() => setReportModalOpen(true)}
              />
            )}

            {activeTab === 'alerts' && (
              <CitizenAlertsTab
                telemetry={telemetry}
                offlineMode={offlineMode}
                hotspots={hotspots}
                reports={reports}
                publicIncidents={publicIncidents}
                submittedHistory={submittedHistory}
                prefs={prefs}
                onUpdatePrefs={handleUpdatePrefs}
                onNavigateNotification={(item: InAppNotificationItem) => {
                  if (item.reportId) {
                    const found = reports.find((r) => r.id === item.reportId) || null;
                    if (found) setSelectedCommunityReport(found);
                    setActiveTab('community');
                  } else {
                    setActiveTab('home');
                  }
                }}
              />
            )}

            {activeTab === 'help' && (
              <CitizenHelpTab
                isolation={isolation}
                prefs={prefs}
                onUpdatePrefs={handleUpdatePrefs}
              />
            )}
          </>
        )}
      </main>

      {/* Fixed Mobile Bottom Navigation (5 Destinations) */}
      <nav
        aria-label="Mobile citizen bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-[#DCE4E9] bg-white/95 backdrop-blur pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 py-2.5 text-[11px] font-semibold min-h-[56px] ${
                  active ? 'text-[#176B70]' : 'text-[#627586]'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Guided Citizen Reporting Modal */}
      <ReportFloodModal
        open={reportModalOpen}
        offlineMode={offlineMode}
        pickedCoord={pickedReportCoord}
        defaultArea={{ name: selectedArea.name, lat: selectedArea.lat, lng: selectedArea.lng }}
        onClose={() => setReportModalOpen(false)}
        onStartPickCoord={() => {
          setPickMode('report');
          setActiveTab('home');
        }}
        onReportCompleted={(outcome) => {
          reloadLocalRecords();
          setPickedReportCoord(null);
          setToast({ msg: outcome.message, tone: outcome.synced ? 'success' : 'info' });
          if (outcome.synced) {
            refreshWorld();
          }
        }}
      />

      <ToastNotice
        message={toast?.msg || null}
        tone={toast?.tone || 'info'}
        onDismiss={() => setToast(null)}
      />
    </div>
  );
}
