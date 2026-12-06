'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CitizenProfileDrawer, loadCitizenProfile } from '@/components/citizen/CitizenProfileDrawer';
import { LocalPreviewGateway } from '@/components/auth/LocalPreviewGateway';
import {
  DEMO_CROSSINGS,
  DEMO_HOTSPOTS,
  DEMO_REPORTS,
  DEMO_RISK_GRID,
  DEMO_TELEMETRY,
  disableDevDemoMode,
  enableDevDemoMode,
  isDevDemoActive,
  shouldShowLocalPreviewGateway,
} from '@/lib/devDemoMode';
import { motion, useReducedMotion } from 'framer-motion';
import { FadeInSection, SlidingTabPill, ThemeToggle } from '@/components/ui/MotionPrimitives';
import { AnimatedButton } from '@/components/ui/Button';
import {
  Bell,
  CloudRain,
  Home,
  Layers,
  LifeBuoy,
  LogOut,
  Map as MapIcon,
  MoreVertical,
  Navigation,
  PlusCircle,
  Radio,
  RotateCcw,
  Shield,
  Users,
  WifiOff,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS, type VehicleType } from '@shared/constants';
import type {
  CitizenFloodReport,
  CrossingComparisonItem,
  ExplainResponse,
  HotspotStatus,
  InAppNotificationItem,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  RiskGridResponse,
  RouteResponse,
  SimulatedSensorReading,
  SystemHealthStatus,
  TelemetryCondition,
} from '@shared/types';
import { NotificationBell } from '@/components/notifications/NotificationCentre';
import {
  calculateSafeRoute,
  fetchCitizenInbox,
  fetchCrossings,
  fetchExplain,
  fetchHotspots,
  fetchMedicalIsolation,
  fetchPublicIncidents,
  fetchReports,
  fetchRescueState,
  fetchRiskGrid,
  fetchSimulatedSensors,
  fetchSystemHealth,
  submitCitizenReportWithMeta,
  submitCitizenSos,
  trackCitizenReports,
  upvoteCitizenReport,
  type RescueStateResponse,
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
  EmptyState,
  ErrorBanner,
  FreshnessIndicator,
  LoadingSkeleton,
  OfflineBanner,
  Popover,
  StatusBadge,
  ToastNotice,
} from '@/components/ui/Primitives';
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import { MapLegendPanel } from '@/components/ui/Primitives';
import { EastWestCrossingMonitor } from '@/components/citizen/EastWestCrossingMonitor';
import ReportFloodModal from '@/components/ReportFloodModal';
import CitizenHomeTab, { type CitizenSection } from '@/components/citizen/CitizenHomeTab';
import CitizenTravelTab from '@/components/citizen/CitizenTravelTab';
import CitizenCommunityTab from '@/components/citizen/CitizenCommunityTab';
import CitizenSafetyTab from '@/components/citizen/CitizenSafetyTab';
import CitizenWeatherTab from '@/components/citizen/CitizenWeatherTab';
import CitizenHelpTab from '@/components/citizen/CitizenHelpTab';
import { WeatherLocationProvider } from '@/lib/weatherLocationContext';

const NAV_ITEMS: Array<{ id: CitizenSection; label: string; icon: React.ReactNode }> = [
  { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'map', label: 'Map', icon: <MapIcon className="w-4 h-4" /> },
  { id: 'travel', label: 'Travel', icon: <Navigation className="w-4 h-4" /> },
  { id: 'weather', label: 'Weather', icon: <CloudRain className="w-4 h-4" /> },
  { id: 'alerts', label: 'Safety', icon: <LifeBuoy className="w-4 h-4" /> },
];

const CITIZEN_SECTIONS: readonly CitizenSection[] = ['home', 'map', 'travel', 'community', 'weather', 'alerts', 'help'];

export default function CitizenWorkspace() {
  const prefersReducedMotion = useReducedMotion();
  const [activeTab, setActiveTab] = useTabHistory<CitizenSection>('home', CITIZEN_SECTIONS);
  const [citizenUser, setCitizenUser] = useState<{ email?: string } | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(true);
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [offlineMode, setOfflineMode] = useState(false);
  const [liveDemoSync, setLiveDemoSync] = useState(false);
  const [simulatedSensors, setSimulatedSensors] = useState<SimulatedSensorReading[]>([]);
  const [rescueState, setRescueState] = useState<RescueStateResponse | null>(null);
  const [mySosId, setMySosId] = useState<string | null>(null);
  const [sosModalOpen, setSosModalOpen] = useState(false);
  const [sosSubmitting, setSosSubmitting] = useState(false);
  const [mapSubTab, setMapSubTab] = useState<'flood' | 'crossings' | 'community'>('flood');
  const [mapLayers, setMapLayers] = useState<MapLayerVisibility>(DEFAULT_LAYER_VISIBILITY);
  const [mapLegendOpen, setMapLegendOpen] = useState(false);
  const [mapResetKey, setMapResetKey] = useState(0);
  const [sosForm, setSosForm] = useState({
    citizenName: '',
    peopleCount: 1,
    waterDepthCm: 45,
    needsMedical: false,
    note: '',
  });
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
  const [crossings, setCrossings] = useState<CrossingComparisonItem[]>([]);
  const [unreadAlertsCount, setUnreadAlertsCount] = useState(0);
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
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [outsideMumbaiGps, setOutsideMumbaiGps] = useState(false);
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

  useEffect(() => {
    if (isDevDemoActive()) {
      setDemoMode(true);
      setRiskGrid(DEMO_RISK_GRID);
      setTelemetry(DEMO_TELEMETRY);
      setHotspots(DEMO_HOTSPOTS);
      setCrossings(DEMO_CROSSINGS);
      setReports(DEMO_REPORTS);
    }
  }, []);

  const refreshWorld = useCallback(async () => {
    if (demoMode) {
      setRiskGrid(DEMO_RISK_GRID);
      setTelemetry(DEMO_TELEMETRY);
      setHotspots(DEMO_HOTSPOTS);
      setCrossings(DEMO_CROSSINGS);
      setReports(DEMO_REPORTS);
      return;
    }
    const seq = ++refreshSeqRef.current;
    try {
      setBackendError(null);
      const q = { offlineMode, includeSimulated: liveDemoSync };

      // Stage 1 (Fast UI unlock): fetch hotspots (+ telemetry) & reports first
      const [spotsRes, repsRes] = await Promise.allSettled([
        fetchHotspots(q),
        fetchReports(),
      ]);
      if (refreshSeqRef.current !== seq) return;

      if (spotsRes.status === 'fulfilled') {
        setHotspots(spotsRes.value.hotspots);
        if (spotsRes.value.telemetry) {
          setTelemetry(spotsRes.value.telemetry);
        }
      }
      if (repsRes.status === 'fulfilled') {
        setReports(repsRes.value);
      }

      if (spotsRes.status === 'rejected' && hotspots.length === 0) {
        const msg = spotsRes.reason instanceof Error ? spotsRes.reason.message : '';
        if (!/waking up|signal is aborted/i.test(msg)) {
          setBackendError(msg || 'Unable to reach FloodGuard intelligence API');
        }
      }

      // Unlock UI immediately after Stage 1
      setInitialLoading(false);

      // Stage 2 (Background hydrate): heavy map & secondary feeds independently
      void fetchRiskGrid(q)
        .then((gridRes) => {
          if (refreshSeqRef.current !== seq) return;
          setRiskGrid(gridRes);
          setTelemetry(gridRes.telemetry);
        })
        .catch(() => {});

      void fetchCrossings(q)
        .then((crossingsRes) => {
          if (refreshSeqRef.current !== seq) return;
          if (crossingsRes?.crossings) setCrossings(crossingsRes.crossings);
        })
        .catch(() => {});

      void fetchMedicalIsolation(q)
        .then((isoRes) => {
          if (refreshSeqRef.current !== seq) return;
          setIsolation(isoRes);
        })
        .catch(() => {});

      void fetchPublicIncidents()
        .then((pubIncRes) => {
          if (refreshSeqRef.current !== seq) return;
          setPublicIncidents(pubIncRes);
        })
        .catch(() => {});

      void fetchSystemHealth()
        .then((healthRes) => {
          if (refreshSeqRef.current !== seq) return;
          if (healthRes) setSystemHealth(healthRes);
        })
        .catch(() => {});

      void fetchRescueState()
        .then((rState) => {
          if (refreshSeqRef.current !== seq) return;
          setRescueState(rState);
        })
        .catch(() => {});

      if (!offlineMode) {
        void fetchCitizenInbox({ unreadOnly: true, limit: 20 })
          .then((inbox) => setUnreadAlertsCount(inbox.unreadCount || 0))
          .catch(() => {});
      }

      if (liveDemoSync && !offlineMode) {
        void fetchSimulatedSensors()
          .then((sensRes) => {
            if (refreshSeqRef.current !== seq) return;
            setSimulatedSensors(sensRes.sensors);
          })
          .catch(() => {});
      } else {
        setSimulatedSensors([]);
      }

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
      const msg = err instanceof Error ? err.message : '';
      if (!/waking up|signal is aborted/i.test(msg)) {
        setBackendError(msg || 'Unable to reach FloodGuard intelligence API');
      }
    } finally {
      if (refreshSeqRef.current === seq) {
        setInitialLoading(false);
      }
    }
  }, [offlineMode, liveDemoSync, hotspots.length]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('demo') === 'iot') {
      setLiveDemoSync(true);
      try {
        window.localStorage.setItem('fg_live_iot_sync', 'true');
      } catch {
        // ignore storage errors
      }
      return;
    }
    try {
      if (window.localStorage.getItem('fg_live_iot_sync') === 'true') {
        setLiveDemoSync(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleLiveDemoSync = useCallback(() => {
    setLiveDemoSync((prev) => {
      const next = !prev;
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem('fg_live_iot_sync', String(next));
        } catch {
          // ignore storage errors
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    refreshWorld();
  }, [refreshWorld]);

  const iotInFlightRef = useRef(false);

  useEffect(() => {
    if (!liveDemoSync) return;
    const timer = window.setInterval(() => {
      if (iotInFlightRef.current) return;
      iotInFlightRef.current = true;
      void refreshWorld().finally(() => {
        iotInFlightRef.current = false;
      });
    }, 5000);
    return () => window.clearInterval(timer);
  }, [liveDemoSync, refreshWorld]);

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
        const inMumbai = pt.lat >= 18.88 && pt.lat <= 19.32 && pt.lng >= 72.76 && pt.lng <= 73.02;
        if (!inMumbai) {
          setOutsideMumbaiGps(true);
          setToast({
            msg: `Desktop Wi-Fi GPS resolved outside Mumbai. Showing ${selectedArea.name}.`,
            tone: 'info',
          });
          return;
        }
        setOutsideMumbaiGps(false);
        setUserLocation(pt);
        setOrigin({ name: 'Current GPS Location', lat: pt.lat, lng: pt.lng });
        setToast({ msg: `Live GPS synced to ${selectedArea.name}.`, tone: 'success' });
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
      window.location.replace('/auth?role=citizen&mode=signin');
    }
  };

  if (sessionChecking) {
    return (
      <div className="min-h-screen bg-[var(--fg-canvas)] flex items-center justify-center p-4">
        <div className="w-full max-w-md civic-card rounded-2xl p-6 text-center space-y-2">
          <div className="text-sm font-semibold text-[var(--fg-ink)]">Restoring Citizen Session...</div>
          <div className="text-xs text-[var(--fg-muted)]">Checking Supabase authentication state.</div>
        </div>
      </div>
    );
  }

  if (!citizenUser && !demoMode) {
    if (process.env.NODE_ENV === 'development' && shouldShowLocalPreviewGateway()) {
      return (
        <LocalPreviewGateway
          onEnterDemo={() => {
            enableDevDemoMode();
            setDemoMode(true);
            setRiskGrid(DEMO_RISK_GRID);
            setTelemetry(DEMO_TELEMETRY);
            setHotspots(DEMO_HOTSPOTS);
            setCrossings(DEMO_CROSSINGS);
            setReports(DEMO_REPORTS);
          }}
        />
      );
    }
    if (typeof window !== 'undefined') {
      window.location.replace('/auth?role=citizen&mode=signin');
    }
    return null;
  }

  return (
    <div
      className={`min-h-screen bg-[var(--fg-canvas)] text-[var(--fg-ink)] pb-28 overflow-x-hidden ${
        prefs.textScale === 'large' ? 'text-[16px]' : 'text-[15px]'
      }`}
    >
      {/* Citizen Shell Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--fg-border)] bg-[var(--fg-surface)]/95 backdrop-blur-md">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 h-14 md:h-auto md:min-h-[64px] md:py-2 flex flex-nowrap items-center justify-between gap-2 md:gap-3">
          <div className="flex items-center gap-2 md:gap-3 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2 text-[var(--fg-navy)] hover:opacity-90 min-w-0"
            >
              <span className="flex h-8 w-8 md:h-9 md:w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--fg-navy)] text-white">
                <Shield className="w-4 h-4 md:w-5 md:h-5" />
              </span>
              <div className="min-w-0 flex items-center gap-1.5">
                <span className="font-heading text-sm md:text-base font-bold leading-tight tracking-tight truncate">
                  FloodGuard
                </span>
                <span className="rounded-full bg-[var(--fg-teal-soft)] px-2 py-0.5 text-[10px] font-bold text-[var(--fg-teal)] whitespace-nowrap">
                  Ward {selectedArea.ward}
                </span>
              </div>
            </Link>
          </div>

          {/* Right Controls: SOS Pill + Bell + Profile Avatar */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSosModalOpen(true)}
              className="inline-flex items-center gap-1 rounded-full bg-red-600 hover:bg-red-700 px-2.5 py-1.5 text-[11px] font-bold text-white shadow-sm active:scale-95 transition-all whitespace-nowrap"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-ping" />
              <span>SOS</span>
            </button>

            <NotificationBell
              workspace="citizen"
              variant="light"
              offlineMode={offlineMode}
              onOpenPreferences={() => setActiveTab('alerts')}
              onNavigateNotification={(item: InAppNotificationItem) => {
                if (item.reportId) {
                  const found = reports.find((r) => r.id === item.reportId) || null;
                  if (found) setSelectedCommunityReport(found);
                  setMapSubTab('community');
                  setActiveTab('map');
                } else {
                  setActiveTab('alerts');
                }
              }}
            />

            <div className="hidden md:flex items-center gap-2">
              <ThemeToggle />
              <FreshnessIndicator
                telemetry={telemetry}
                offlineMode={offlineMode}
                health={systemHealth}
                apiReachable={!backendError}
                queuedCount={offlineQueue.length}
              />
              <AnimatedButton
                variant={offlineMode ? 'amber' : 'secondary'}
                size="sm"
                leftIcon={<WifiOff className="w-3.5 h-3.5" />}
                onClick={() => setOfflineMode((o) => !o)}
              >
                {offlineMode ? 'Offline Sim' : 'Network On'}
              </AnimatedButton>
              <AnimatedButton
                variant={liveDemoSync ? 'amber' : 'secondary'}
                size="sm"
                leftIcon={<Radio className="w-3.5 h-3.5" />}
                onClick={toggleLiveDemoSync}
              >
                {liveDemoSync ? 'IoT Sync: ON' : 'IoT Sync'}
              </AnimatedButton>
            </div>

            {/* Visible Profile Avatar Button (Mobile + Desktop) */}
            <button
              type="button"
              aria-label="Open profile and settings"
              onClick={() => setProfileDrawerOpen(true)}
              className="h-9 w-9 md:w-auto md:px-2.5 inline-flex items-center justify-center gap-2 rounded-full border border-[var(--fg-border)] bg-[var(--fg-subtle)]/80 text-xs font-semibold text-[var(--fg-ink)] hover:border-[var(--fg-teal)] transition-colors shrink-0"
            >
              <span className="w-7 h-7 rounded-full bg-gradient-to-br from-[#0C2D48] to-[#0D9488] text-white text-[11px] font-bold inline-flex items-center justify-center shrink-0">
                {(loadCitizenProfile(citizenUser?.email).displayName?.[0] || citizenUser?.email?.[0] || 'M').toUpperCase()}
              </span>
              <span className="hidden md:inline truncate max-w-[110px]">
                {loadCitizenProfile(citizenUser?.email).displayName}
              </span>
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

        {outsideMumbaiGps && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>
              Desktop Wi-Fi GPS resolved outside Mumbai. Showing {selectedArea.name} — tap Simulate Mumbai GPS for live field demo.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const hindmata = { lat: 19.0076, lng: 72.8424 };
                  setUserLocation(hindmata);
                  setOrigin({ name: 'Hindmata Junction (Simulated GPS)', ...hindmata });
                  setOutsideMumbaiGps(false);
                  setToast({ msg: 'Simulated Mumbai GPS set to Hindmata Junction.', tone: 'success' });
                }}
                className="rounded-lg bg-[#0D9488] px-3 py-1.5 text-[11px] font-semibold text-white"
              >
                Simulate Mumbai GPS (Hindmata)
              </button>
              <button
                type="button"
                onClick={() => setOutsideMumbaiGps(false)}
                className="text-[11px] font-semibold underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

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
          <FadeInSection key={activeTab}>
            {activeTab === 'home' && (
              <CitizenHomeTab
                selectedArea={selectedArea}
                userLocation={userLocation}
                telemetry={telemetry}
                offlineMode={offlineMode}
                riskGrid={riskGrid}
                hotspots={hotspots}
                crossings={crossings}
                simulatedSensors={liveDemoSync ? simulatedSensors : []}
                rescueState={rescueState}
                mySosId={mySosId}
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
                onOpenSosModal={() => setSosModalOpen(true)}
                onRouteViaAlternate={(nextOrigin, nextDest) => {
                  setOrigin(nextOrigin);
                  setDest(nextDest);
                  setActiveTab('travel');
                }}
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

            {activeTab === 'map' && (
              <div className="space-y-4">
                {/* Top Segmented Switcher: Flood Map | Crossings | Community */}
                <div className="flex justify-center">
                  <div className="inline-grid grid-cols-3 rounded-full border border-[var(--fg-border)] bg-[var(--fg-surface)]/90 backdrop-blur-md p-1 shadow-sm text-xs font-semibold">
                    {(
                      [
                        { id: 'flood', label: 'Flood Map' },
                        { id: 'crossings', label: 'Crossings' },
                        { id: 'community', label: 'Community' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setMapSubTab(sub.id)}
                        className={`min-h-[34px] px-4 rounded-full transition-colors whitespace-nowrap ${
                          mapSubTab === sub.id
                            ? 'bg-[#0D9488] text-white shadow-sm'
                            : 'text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>
                </div>

                {mapSubTab === 'flood' && (
                  <div className="relative h-[calc(100dvh-180px)] min-h-[460px] md:min-h-[600px] rounded-2xl overflow-hidden border border-[var(--fg-border)] shadow-md">
                    <MapCanvas
                      key={mapResetKey}
                      role="citizen"
                      riskGrid={riskGrid}
                      hotspots={hotspots}
                      reports={reports}
                      publicIncidents={publicIncidents}
                      sensors={liveDemoSync ? simulatedSensors : []}
                      routeResult={null}
                      isolation={null}
                      pickMode={pickMode}
                      originCoord={null}
                      destCoord={null}
                      userLocation={userLocation}
                      selectedEdgeId={selectedInspectTarget?.edgeId || null}
                      visibleLayers={{
                        ...mapLayers,
                        simulated: mapLayers.simulated || (liveDemoSync && simulatedSensors.length > 0),
                      }}
                      onMapClick={handleMapClick}
                    />

                    {/* Floating Layer Filter Chips */}
                    <div className="absolute top-3 left-3 right-3 z-10 flex flex-nowrap gap-1.5 overflow-x-auto no-scrollbar pointer-events-auto">
                      {(
                        [
                          ['modelledRisk', 'Modelled Risk'],
                          ['reports', 'Citizen Reports'],
                          ['verifiedIncidents', 'Verified Incidents'],
                          ['unknownCoverage', 'Unknown Drainage'],
                        ] as Array<[keyof MapLayerVisibility, string]>
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          onClick={() => setMapLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                          className={`shrink-0 whitespace-nowrap rounded-full border px-3 py-1.5 text-[11px] font-semibold backdrop-blur-md shadow-sm transition-colors ${
                            mapLayers[key]
                              ? 'border-[#0D9488] bg-[#0D9488] text-white'
                              : 'border-[var(--fg-border)] bg-[var(--fg-surface)]/85 text-[var(--fg-ink)]'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    {/* Floating Right FABs: Reset Mumbai & + Report */}
                    <div className="absolute bottom-4 right-3 z-10 flex flex-col gap-2">
                      <button
                        type="button"
                        onClick={() => setMapResetKey((k) => k + 1)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[var(--fg-border)] bg-[var(--fg-surface)]/90 backdrop-blur-md px-3 py-2 text-xs font-semibold text-[var(--fg-ink)] shadow-md hover:border-[#0D9488]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Mumbai</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportModalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0D9488] px-3.5 py-2 text-xs font-bold text-white shadow-md hover:opacity-95"
                      >
                        <PlusCircle className="w-4 h-4" />
                        <span>+ Report</span>
                      </button>
                    </div>

                    {/* Collapsible Legend Pill */}
                    <div className="absolute bottom-4 left-3 z-10 max-w-[260px]">
                      {mapLegendOpen ? (
                        <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-surface)]/95 backdrop-blur-md p-3 shadow-lg space-y-2">
                          <div className="flex items-center justify-between text-xs font-bold text-[var(--fg-ink)]">
                            <span>Map Legend</span>
                            <button
                              type="button"
                              onClick={() => setMapLegendOpen(false)}
                              className="text-[11px] text-[#0D9488] hover:underline"
                            >
                              Hide
                            </button>
                          </div>
                          <MapLegendPanel />
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setMapLegendOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--fg-border)] bg-[var(--fg-surface)]/90 backdrop-blur-md px-3 py-1.5 text-xs font-semibold text-[var(--fg-ink)] shadow-md"
                        >
                          <Layers className="w-3.5 h-3.5 text-[#0D9488]" />
                          <span>Legend</span>
                        </button>
                      )}
                    </div>

                    {explainData && (
                      <div className="absolute top-14 left-3 right-3 z-20 max-w-md">
                        <ExplainPopup
                          data={explainData}
                          onClose={() => {
                            setSelectedInspectTarget(null);
                            setExplainData(null);
                          }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {mapSubTab === 'crossings' && (
                  <EastWestCrossingMonitor
                    crossings={crossings}
                    offlineMode={offlineMode}
                    onInspectOnMap={(lat, lng, edgeId) => {
                      setMapSubTab('flood');
                      handleMapClick(lat, lng, edgeId);
                    }}
                    onRouteViaAlternate={(nextOrigin, nextDest) => {
                      setOrigin(nextOrigin);
                      setDest(nextDest);
                      setActiveTab('travel');
                    }}
                  />
                )}

                {mapSubTab === 'community' && (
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
              </div>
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
              <CitizenSafetyTab
                telemetry={telemetry}
                hotspots={hotspots}
                publicIncidents={publicIncidents}
                reports={reports}
                isolation={isolation}
                prefs={prefs}
                onUpdatePrefs={handleUpdatePrefs}
                onSelectReport={(reportId) => {
                  const found = reports.find((r) => r.id === reportId) || null;
                  if (found) setSelectedCommunityReport(found);
                  setActiveTab('community');
                }}
              />
            )}

            {activeTab === 'weather' && (
              <WeatherLocationProvider>
                <CitizenWeatherTab />
              </WeatherLocationProvider>
            )}

            {activeTab === 'help' && (
              <CitizenHelpTab
                isolation={isolation}
                prefs={prefs}
                onUpdatePrefs={handleUpdatePrefs}
              />
            )}
          </FadeInSection>
        )}
      </main>

      {/* Floating Pill Bottom Navigation (5 Destinations) */}
      <nav
        aria-label="Citizen bottom navigation"
        className="fixed bottom-3 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] max-w-lg rounded-full border border-[var(--fg-border)] bg-[var(--fg-surface)]/85 backdrop-blur-xl shadow-xl px-2 py-1.5"
      >
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                aria-label={
                  item.id === 'alerts' && unreadAlertsCount > 0
                    ? `Safety, ${unreadAlertsCount} unread`
                    : item.label
                }
                className={`relative z-10 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 text-[10px] font-semibold min-h-[46px] rounded-full transition-all active:scale-95 ${
                  active
                    ? 'text-[var(--fg-teal)]'
                    : 'text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]'
                }`}
              >
                {active && (
                  <SlidingTabPill
                    layoutId="citizen-bottom-pill"
                    className="!bg-[var(--fg-teal-soft)] !border-[var(--fg-teal)]/25 !rounded-full"
                  />
                )}
                <span className={`relative z-10 transition-transform ${active ? 'scale-110' : ''}`}>
                  {item.icon}
                </span>
                <span className="relative z-10 truncate max-w-full">{item.label}</span>
                {item.id === 'alerts' && unreadAlertsCount > 0 && (
                  <span className="absolute top-1 right-2 z-20 rounded-full bg-[var(--fg-crimson)] px-1.5 py-0.5 text-[9px] font-mono leading-none text-white">
                    {unreadAlertsCount > 9 ? '9+' : unreadAlertsCount}
                  </span>
                )}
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
        reporterEmail={citizenUser?.email}
        defaultArea={{ name: selectedArea.name, lat: selectedArea.lat, lng: selectedArea.lng }}
        onClose={() => setReportModalOpen(false)}
        onStartPickCoord={() => {
          setPickMode('report');
          setMapSubTab('flood');
          setActiveTab('map');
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

      {sosModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-[var(--fg-border)] bg-[var(--fg-surface)] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                Stranded / Need Rescue SOS
              </h2>
              <button
                type="button"
                onClick={() => setSosModalOpen(false)}
                className="text-xs font-semibold text-[var(--fg-secondary)] hover:text-[var(--fg-ink)]"
              >
                Close
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Your Name</label>
                <input
                  type="text"
                  value={sosForm.citizenName}
                  onChange={(e) => setSosForm((f) => ({ ...f, citizenName: e.target.value }))}
                  placeholder="e.g. Priya Sharma"
                  className="w-full rounded-lg border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">Ward / Area</label>
                  <div className="rounded-lg border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 py-2 font-semibold">
                    {selectedArea.ward} ({selectedArea.name})
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">People Count</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={sosForm.peopleCount}
                    onChange={(e) => setSosForm((f) => ({ ...f, peopleCount: Number(e.target.value) || 1 }))}
                    className="w-full rounded-lg border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 font-semibold cursor-pointer">
                <input
                  type="checkbox"
                  checked={sosForm.needsMedical}
                  onChange={(e) => setSosForm((f) => ({ ...f, needsMedical: e.target.checked }))}
                />
                <span>Medical / Elderly / Infant priority</span>
              </label>
              <div>
                <label className="block font-semibold mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={sosForm.note}
                  onChange={(e) => setSosForm((f) => ({ ...f, note: e.target.value }))}
                  placeholder="Floor, landmark, or water level..."
                  className="w-full rounded-lg border border-[var(--fg-border)] bg-[var(--fg-subtle)] px-3 py-2 text-xs"
                />
              </div>
            </div>
            <AnimatedButton
              variant="primary"
              loading={sosSubmitting}
              className="w-full !bg-red-600 hover:!bg-red-700 !text-white"
              onClick={async () => {
                if (!sosForm.citizenName.trim()) return;
                setSosSubmitting(true);
                try {
                  const res = await submitCitizenSos({
                    citizenName: sosForm.citizenName.trim(),
                    ward: selectedArea.ward,
                    lat: userLocation?.lat ?? selectedArea.lat,
                    lng: userLocation?.lng ?? selectedArea.lng,
                    peopleCount: sosForm.peopleCount,
                    waterDepthCm: sosForm.waterDepthCm,
                    needsMedical: sosForm.needsMedical,
                    note: sosForm.note,
                  });
                  setMySosId(res.sos.id);
                  setSosModalOpen(false);
                  setToast({ msg: 'SOS sent to Civic & Emergency Operations.', tone: 'success' });
                  const nextState = await fetchRescueState();
                  setRescueState(nextState);
                } catch {
                  setToast({ msg: 'Could not send SOS. Please retry.', tone: 'error' });
                } finally {
                  setSosSubmitting(false);
                }
              }}
            >
              Send SOS Now
            </AnimatedButton>
          </div>
        </div>
      )}
      <CitizenProfileDrawer
        open={profileDrawerOpen}
        onClose={() => setProfileDrawerOpen(false)}
        email={citizenUser?.email}
        submittedHistory={submittedHistory}
        watchedWardsCount={prefs.neighbourhoodId ? 1 : 0}
        onSignOut={handleCitizenLogout}
      />
    </div>
  );
}
