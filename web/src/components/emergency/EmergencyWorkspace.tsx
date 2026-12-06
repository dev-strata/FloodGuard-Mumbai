'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ambulance,
  ClipboardList,
  Hospital,
  LayoutDashboard,
  Map as MapIcon,
  Navigation,
  Radio,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_NEIGHBOURHOODS,
  VEHICLE_PROFILES,
  type VehicleType,
} from '@shared/constants';
import type {
  AuditLogEntry,
  CitizenFloodReport,
  ExplainResponse,
  FloodIncident,
  HotspotStatus,
  IncidentStatus,
  MedicalIsolationResponse,
  RiskGridResponse,
  RouteResponse,
  SimulatedSensorReading,
  SystemHealthStatus,
  TelemetryCondition,
} from '@shared/types';
import {
  ApiError,
  assignVolunteerToSos,
  calculateSafeRoute,
  clearZoneAndBroadcastSafe,
  createEmergencyZone,
  createIncident,
  dispatchVolunteersToZone,
  fetchAdminReports,
  fetchExplain,
  fetchHotspots,
  fetchIncidents,
  fetchMedicalIsolation,
  fetchOperatorSession,
  fetchRescueState,
  fetchRiskGrid,
  fetchSimulatedSensors,
  fetchSystemHealth,
  ingestSimulatedSensor,
  loginOperator,
  logoutOperator,
  registerRescueVolunteer,
  transitionIncident,
  updateSosRescueStatus,
  type RescueStateResponse,
} from '@/lib/api';
import { formatRelativeIstTime } from '@/lib/citizenStorage';
import { humanizeInternalKey } from '@/lib/formatters';
import { MotionButton } from '@/components/ui/Button';
import { subscribeToLiveReports } from '@/lib/supabase';
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import VolunteerRegistration from '@/components/VolunteerRegistration';
import { VirtualIoTSensorPanel } from '../civic/VirtualIoTSensorPanel';
import OperatorShell, { type OperatorNavItem } from '@/components/operator/OperatorShell';
import {
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  MapLegendPanel,
  MetricCard,
  SectionHeader,
  StatusBadge,
  evidenceToBadgeTone,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';

type DispatchTab =
  | 'overview'
  | 'incidents'
  | 'facilities'
  | 'routes'
  | 'map'
  | 'rescue'
  | 'volunteers';

const VALID_NEXT: Record<IncidentStatus, Array<Exclude<IncidentStatus, 'new'>>> = {
  new: ['reviewing', 'acknowledged', 'rejected'],
  reviewing: ['acknowledged', 'assigned', 'rejected'],
  acknowledged: ['assigned', 'in_progress', 'resolved', 'rejected'],
  assigned: ['in_progress', 'resolved', 'rejected'],
  in_progress: ['resolved', 'rejected'],
  resolved: [],
  rejected: [],
};

export default function EmergencyWorkspace() {
  const [activeTab, setActiveTab] = useState<DispatchTab>('overview');
  // TEMPORARY DEV PREVIEW: remove this query-parameter bypass after UI review.
  const [showDevVolunteerPreview, setShowDevVolunteerPreview] = useState(false);
  const [offlineMode, setOfflineMode] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [apiReachable, setApiReachable] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [riskGrid, setRiskGrid] = useState<RiskGridResponse | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [isolation, setIsolation] = useState<MedicalIsolationResponse | null>(null);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [sensors, setSensors] = useState<SimulatedSensorReading[]>([]);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [systemHealth, setSystemHealth] = useState<SystemHealthStatus | null>(null);
  const [rescueState, setRescueState] = useState<RescueStateResponse | null>(null);
  const [selectedUnitBySos, setSelectedUnitBySos] = useState<Record<string, string>>({});
  const [zoneForm, setZoneForm] = useState({
    name: 'Hindmata Staging Zone',
    ward: 'F/S',
    centerLat: 19.0076,
    centerLng: 72.8424,
    radiusMeters: 800,
    severity: 'critical' as 'high' | 'critical' | 'moderate',
    instructions: 'Operational staging zone open; NDRF boat & MFB rescue deployed.',
  });
  const [newVolForm, setNewVolForm] = useState({ name: '', ward: 'G/N (Dadar)', specialty: 'Water Rescue' });

  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(
    null
  );

  // Filters & inspection state
  const [incFilter, setIncFilter] = useState<string>('all');
  const [incSearch, setIncSearch] = useState('');
  const [selectedIncident, setSelectedIncident] = useState<FloodIncident | null>(null);
  const [wardVolunteers, setWardVolunteers] = useState<
    Array<{
      id: string;
      name: string;
      phone: string;
      ward: string;
      specialty: string;
      equipment: string[];
      status: 'Standby' | 'Assigned' | 'On-Scene' | 'Off-Duty';
      assignedIncidentId?: string;
      lastGroundCheck?: { condition: string; depth: string; note: string; at: string };
    }>
  >(() => [
    {
      id: 'vol-fs-01',
      name: 'Rohan Deshmukh',
      phone: '+91-98200-11201',
      ward: 'F/S',
      specialty: 'Ground Depth Scout',
      equipment: ['Torch', 'Rain Gear'],
      status: 'Standby',
    },
    {
      id: 'vol-gs-02',
      name: 'Sneha Patil',
      phone: '+91-98200-11202',
      ward: 'G/S',
      specialty: 'First Aid & Triage',
      equipment: ['First Aid Kit', 'Torch'],
      status: 'Standby',
    },
    {
      id: 'vol-kw-03',
      name: 'Vikram Sawant',
      phone: '+91-98200-11203',
      ward: 'K/W',
      specialty: 'Water Rescue',
      equipment: ['Rope', 'Torch', 'Rain Gear'],
      status: 'Standby',
    },
  ]);
  const [groundCheckVolId, setGroundCheckVolId] = useState<string | null>(null);
  const [groundCheckCond, setGroundCheckCond] = useState<'Passable' | 'Waterlogged' | 'Blocked'>('Waterlogged');
  const [groundCheckDepth, setGroundCheckDepth] = useState<string>('Unknown');
  const [groundCheckNote, setGroundCheckNote] = useState<string>('');
  const [noteInput, setNoteInput] = useState('');
  const [taskInput, setTaskInput] = useState('');
  const [transitionBusy, setTransitionBusy] = useState(false);

  // Route analysis state
  const [vehicleType, setVehicleType] = useState<VehicleType>('ambulance');
  const [origin, setOrigin] = useState<{ name: string; lat: number; lng: number }>({
    name: MUMBAI_NEIGHBOURHOODS[1].name,
    lat: MUMBAI_NEIGHBOURHOODS[1].lat,
    lng: MUMBAI_NEIGHBOURHOODS[1].lng,
  });
  const [dest, setDest] = useState<{ name: string; lat: number; lng: number }>({
    name: MUMBAI_HOSPITALS_META[0].name,
    lat: MUMBAI_HOSPITALS_META[0].lat,
    lng: MUMBAI_HOSPITALS_META[0].lng,
  });
  const [routeResult, setRouteResult] = useState<RouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);

  // Map inspection
  const [layers, setLayers] = useState<MapLayerVisibility>(DEFAULT_LAYER_VISIBILITY);
  const [showVirtualIoT, setShowVirtualIoT] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<{
    lat: number;
    lng: number;
    edgeId?: string;
  } | null>(null);
  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const explainSeqRef = useRef(0);

  const refreshWorld = useCallback(async () => {
    setLoading(true);
    setBackendError(null);
    try {
      const [sessResult, healthRes] = await Promise.allSettled([
        fetchOperatorSession('emergency'),
        fetchSystemHealth().catch(() => null),
      ]);
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        setSystemHealth(healthRes.value);
        setApiReachable(true);
      }
      if (sessResult.status === 'rejected') {
        setBackendError(
          sessResult.reason instanceof Error
            ? sessResult.reason.message
            : 'Unable to reach Emergency Dispatch API'
        );
        return;
      }
      const sess = sessResult.value;
      setAuthConfigured(sess.configured !== false);
      setSessionExpiresAt(sess.expiresAt || null);
      if (!sess.authenticated || sess.role !== 'emergency_operator') {
        setAuthenticated(false);
        return;
      }
      setAuthenticated(true);
      setApiReachable(true);

      const q = { offlineMode, includeSimulated: layers.simulated || showVirtualIoT };
      const [gridRes, spotsRes, isoRes, incRes, adminRepRes, sensRes, rState] =
        await Promise.all([
          fetchRiskGrid(q).catch(() => null),
          fetchHotspots(q).catch(() => null),
          fetchMedicalIsolation(q).catch(() => null),
          fetchIncidents().catch(() => null),
          fetchAdminReports().catch(() => null),
          fetchSimulatedSensors().catch(() => ({
            sensors: [] as SimulatedSensorReading[],
            simulatedCorrelations: [],
          })),
          fetchRescueState().catch(() => null),
        ]);
      if (!gridRes && !spotsRes) {
        setBackendError('Unable to reach emergency operations backend');
        return;
      }
      if (gridRes) {
        setRiskGrid(gridRes);
        setTelemetry(gridRes.telemetry);
      }
      if (spotsRes) setHotspots(spotsRes.hotspots);
      if (isoRes) setIsolation(isoRes);
      if (incRes) {
        setIncidents(incRes);
        if (selectedIncident) {
          const refreshed = incRes.find((i) => i.id === selectedIncident.id);
          if (refreshed) setSelectedIncident(refreshed);
        }
      }
      if (adminRepRes) setReports(adminRepRes.reports);
      setSensors(sensRes.sensors);
      if (rState) setRescueState(rState);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setApiReachable(true);
        setAuthenticated(false);
      } else if (err instanceof ApiError && err.status === 403) {
        setApiReachable(true);
        setBackendError('Access denied for restricted emergency resource (HTTP 403).');
      } else if (err instanceof ApiError) {
        setApiReachable(true);
        setBackendError(err.message);
      } else {
        setApiReachable(false);
        setBackendError(
          err instanceof Error ? err.message : 'Unable to reach emergency operations backend'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [offlineMode, selectedIncident, layers.simulated, showVirtualIoT]);

  useEffect(() => {
    if (
      process.env.NODE_ENV === 'development' &&
      new URLSearchParams(window.location.search).get('devPreview') === 'volunteers'
    ) {
      setActiveTab('volunteers');
      setShowDevVolunteerPreview(true);
      return;
    }
    refreshWorld();
  }, [refreshWorld]);

  useEffect(() => {
    if (!authenticated) return;
    const unsub = subscribeToLiveReports(() => {
      refreshWorld();
    });
    return unsub;
  }, [authenticated, refreshWorld]);

  useEffect(() => {
    if (!inspectTarget) return;
    const seq = ++explainSeqRef.current;
    const ctrl = new AbortController();
    fetchExplain(
      inspectTarget.lat,
      inspectTarget.lng,
      { offlineMode, includeSimulated: true },
      inspectTarget.edgeId,
      ctrl.signal
    )
      .then((res) => {
        if (explainSeqRef.current === seq) setExplainData(res);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [inspectTarget, offlineMode]);

  const handleLogin = async (passcode: string) => {
    setAuthError(null);
    try {
      const res = await loginOperator(passcode, 'emergency');
      setSessionExpiresAt(res.expiresAt);
      setAuthenticated(true);
      await refreshWorld();
    } catch (err) {
      setAuthError(
        err instanceof ApiError && err.status === 503
          ? 'Operator authentication is not configured safely on the server.'
          : 'Invalid operator passcode.'
      );
    }
  };

  const handleLogout = async () => {
    await logoutOperator().catch(() => {});
    setAuthenticated(false);
    setIncidents([]);
    setReports([]);
    setAuditEntries([]);
  };

  const handleTransitionIncident = async (
    incidentId: string,
    targetStatus: Exclude<IncidentStatus, 'new'>
  ) => {
    setTransitionBusy(true);
    try {
      const updated = await transitionIncident(incidentId, {
        targetStatus,
        assignedTask: taskInput.trim() || undefined,
        operatorNotes: noteInput.trim() || undefined,
      });
      setIncidents((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setSelectedIncident(updated);
      setNoteInput('');
      setTaskInput('');
      setToast({
        msg: `Incident ${updated.id} updated to ${targetStatus.toUpperCase()}.`,
        tone: 'success',
      });
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to persist transition.',
        tone: 'error',
      });
    } finally {
      setTransitionBusy(false);
    }
  };

  const handlePromoteReport = async (rep: CitizenFloodReport) => {
    try {
      const created = await createIncident({
        title: `Field Report: ${rep.locationName}`,
        locationName: rep.locationName,
        ward: rep.ward,
        lat: rep.lat,
        lng: rep.lng,
        severity: (rep.reportedDepthCm ?? 0) >= 40 ? 'severe' : 'high',
        triggerReason: rep.corroborationReason || `Citizen report (${rep.hazardType})`,
        evidenceClassification: rep.evidenceStatus === 'rejected' ? 'reported' : rep.evidenceStatus,
        dataFreshness: telemetry?.provenance?.status || 'live',
        linkedReportIds: [rep.id],
      });
      setToast({ msg: `Incident ticket ${created.id} created.`, tone: 'success' });
      setActiveTab('incidents');
      setSelectedIncident(created);
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to create incident ticket.',
        tone: 'error',
      });
    }
  };

  const handleComputeRoute = async () => {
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
      setRouteError(err instanceof Error ? err.message : 'Route computation error');
    } finally {
      setRouteLoading(false);
    }
  };

  const filteredIncidents = useMemo(() => {
    const q = incSearch.trim().toLowerCase();
    return incidents
      .filter((i) => (incFilter === 'all' ? true : i.status === incFilter))
      .filter((i) =>
        !q
          ? true
          : i.title.toLowerCase().includes(q) ||
            i.locationName.toLowerCase().includes(q) ||
            i.ward.toLowerCase().includes(q)
      );
  }, [incidents, incFilter, incSearch]);

  const unpromotedReports = useMemo(() => {
    const linked = new Set(incidents.flatMap((i) => i.linkedReportIds || []));
    return reports.filter((r) => !linked.has(r.id));
  }, [reports, incidents]);

  const navItems: OperatorNavItem[] = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: 'incidents',
      label: 'Incidents',
      icon: <ClipboardList className="w-4 h-4" />,
      badge: incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)).length,
    },
    { id: 'facilities', label: 'Facilities', icon: <Hospital className="w-4 h-4" /> },
    { id: 'routes', label: 'Route Analysis', icon: <Navigation className="w-4 h-4" /> },
    { id: 'map', label: 'Situation Map', icon: <MapIcon className="w-4 h-4" /> },
    {
      id: 'rescue',
      label: 'Rescue',
      icon: <ShieldCheck className="w-4 h-4" />,
      badge: (rescueState?.sosRequests ?? []).filter((s) => s.status !== 'RESCUED_SAFE').length,
    },
    { id: 'volunteers', label: 'Volunteer Registration', icon: <UserPlus className="w-4 h-4" /> },
  ];

  // TEMPORARY DEV PREVIEW: keep this outside OperatorShell to avoid implying an authenticated session.
  if (showDevVolunteerPreview) {
    return (
      <main className="min-h-screen bg-[#F4F7FA] p-4 text-[#0C2334] sm:p-6">
        <div className="mx-auto max-w-7xl space-y-5">
          <div
            role="note"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#D97706]/40 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E]"
          >
            <strong>TEMPORARY LOCAL-DEV PREVIEW — operator sign-in is bypassed for this view only.</strong>
            <a href="/dispatch" className="font-semibold underline hover:no-underline">
              Exit preview
            </a>
          </div>
          <SectionHeader
            title="Volunteer Registration & Field Roster"
            subtitle="Local development preview of the volunteer registration workspace."
          />
          <VolunteerRegistration theme="light" />
        </div>
      </main>
    );
  }

  return (
    <OperatorShell
      workspaceTitle="Emergency Tactical Dispatch"
      workspaceSubtitle="NDRF / Fire Brigade / Disaster Management Unit"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as DispatchTab)}
      authenticated={authenticated}
      authConfigured={authConfigured}
      sessionExpiresAt={sessionExpiresAt}
      telemetry={telemetry}
      health={systemHealth}
      apiReachable={apiReachable}
      offlineMode={offlineMode}
      onToggleOffline={() => setOfflineMode((o) => !o)}
      onRefresh={refreshWorld}
      onLogin={handleLogin}
      onLogout={handleLogout}
      authError={authError}
      toast={toast}
      onDismissToast={() => setToast(null)}
    >
      {backendError && <ErrorBanner message={backendError} onRetry={refreshWorld} />}

      {loading && !telemetry ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          {/* 1. OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <SectionHeader
                title="Emergency Situational Overview"
                subtitle="Live operational screening counters sourced directly from reports, triage incidents, and hospital approach graph calculations."
                action={
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white px-3 py-1 text-[11px] font-medium text-[#475569] shadow-sm">
                    <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                    <span>Heuristic score, NOT flood probability or measured depth</span>
                  </span>
                }
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MetricCard
                  label="Active Incidents"
                  value={`${incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)).length}`}
                  subtext={`${incidents.filter((i) => i.evidenceClassification === 'verified').length} verified classification`}
                  leftAccent="crimson"
                  icon={<Ambulance className="w-4 h-4" />}
                />
                <MetricCard
                  label="Incoming Citizen Reports"
                  value={`${reports.length}`}
                  subtext={`${reports.filter((r) => r.evidenceStatus === 'corroborated').length} corroborated • ${reports.filter((r) => r.evidenceStatus === 'reported').length} single reported`}
                  leftAccent="amber"
                  icon={<AlertTriangle className="w-4 h-4" />}
                />
                <MetricCard
                  label="Facilities Screening Concerns"
                  value={
                    isolation
                      ? `${isolation.summary.restrictedHospitals + isolation.summary.isolatedHospitals}/${isolation.summary.totalHospitals}`
                      : '—'
                  }
                  subtext="Graph approach exposure (not live hospital status)"
                  leftAccent="teal"
                  icon={<Hospital className="w-4 h-4" />}
                />
                <MetricCard
                  label="Audit Entries Logged"
                  value={`${auditEntries.length}`}
                  subtext="Immutable operator trail"
                  leftAccent="slate"
                  icon={<ClipboardList className="w-4 h-4" />}
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-7 space-y-3">
                  <div className="h-[420px] rounded-2xl overflow-hidden border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(12,35,52,0.05)]">
                    <MapCanvas
                      theme="light"
                      role="emergency"
                      riskGrid={riskGrid}
                      hotspots={hotspots}
                      routeResult={routeResult}
                      isolation={isolation}
                      reports={reports}
                      sensors={sensors}
                      pickMode={null}
                      originCoord={null}
                      destCoord={null}
                      selectedEdgeId={inspectTarget?.edgeId || null}
                      onMapClick={(lat, lng, edgeId) => setInspectTarget({ lat, lng, edgeId })}
                    />
                  </div>
                  {explainData && (
                    <ExplainPopup
                      data={explainData}
                      onClose={() => {
                        setInspectTarget(null);
                        setExplainData(null);
                      }}
                    />
                  )}
                  <MapLegendPanel showEmergency />
                </div>

                <div className="lg:col-span-5 space-y-4">
                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-[#0C2334]">
                        Reports Waiting Intake ({unpromotedReports.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('incidents')}
                        className="text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] hover:underline transition-colors"
                      >
                        Manage queue →
                      </button>
                    </div>
                    {unpromotedReports.length === 0 ? (
                      <EmptyState
                        title="All active citizen reports linked or reviewed"
                        description="Incoming resident reports will appear here for incident intake assessment."
                      />
                    ) : (
                      <div className="space-y-2">
                        {unpromotedReports.slice(0, 4).map((r) => (
                          <div
                            key={r.id}
                            className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#CBD5E1] transition-all p-3 flex items-start justify-between gap-2"
                          >
                            <div>
                              <div className="text-sm font-semibold text-[#0C2334]">
                                {r.locationName}
                              </div>
                              <div className="text-xs text-[#64748B] mt-0.5">
                                Ward {r.ward} •{' '}
                                {r.depthUnknown || r.reportedDepthCm === null
                                  ? 'Depth unknown'
                                  : `~${r.reportedDepthCm}cm est.`}
                              </div>
                              <StatusBadge
                                tone={evidenceToBadgeTone(r.evidenceStatus)}
                                className="mt-1.5"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => handlePromoteReport(r)}
                              className="shrink-0 rounded-lg bg-[#0C2334] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#13354E] transition-colors"
                            >
                              Create Incident
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-[#0C2334]">Recent Activity</h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('rescue')}
                        className="text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] hover:underline transition-colors"
                      >
                        Rescue Queue →
                      </button>
                    </div>
                    {auditEntries.slice(0, 4).map((a) => (
                      <div
                        key={a.id}
                        className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-white hover:border-[#CBD5E1] transition-all px-3 py-2 text-xs"
                      >
                        <div className="flex justify-between font-mono">
                          <span className="font-bold text-[#0C2334]">{a.action}</span>
                          <span className="text-[#64748B]">{formatRelativeIstTime(a.createdAt)}</span>
                        </div>
                        <div className="text-[#64748B] mt-0.5 truncate">{a.notes}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. INCIDENTS */}
          {activeTab === 'incidents' && (
            <div className="space-y-4">
              <SectionHeader
                title="Incident Intake & Assessment Queue"
                subtitle="Every state change validates against the backend workflow state machine and appends to the immutable audit log."
              />

              <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] flex flex-wrap gap-3 items-center">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={incSearch}
                    onChange={(e) => setIncSearch(e.target.value)}
                    placeholder="Filter incidents by title, junction, or ward..."
                    className="w-full rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] pl-9 pr-3 py-2 text-sm text-[#0C2334] outline-none focus:border-[#0D9488] focus:bg-white transition-colors"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      'all',
                      'new',
                      'reviewing',
                      'acknowledged',
                      'assigned',
                      'in_progress',
                      'resolved',
                      'rejected',
                    ] as const
                  ).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setIncFilter(st)}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                        incFilter === st
                          ? 'border-[#0C2334] bg-[#0C2334] text-white'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1] hover:bg-white'
                      }`}
                    >
                      {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-6 space-y-2.5">
                  {filteredIncidents.length === 0 ? (
                    <EmptyState
                      title="No incidents match current filter"
                      description="Create an incident from incoming citizen reports or adjust filters."
                    />
                  ) : (
                    filteredIncidents.map((inc) => (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => setSelectedIncident(inc)}
                        className={`w-full text-left rounded-2xl border bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] transition-all space-y-2 ${
                          selectedIncident?.id === inc.id
                            ? 'border-[#0D9488] ring-1 ring-[#0D9488] shadow-md'
                            : 'border-[#E2E8F0] hover:border-[#CBD5E1] hover:shadow-md'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-mono text-[#627586]">
                              {inc.id} • Ward {inc.ward}
                            </div>
                            <div className="text-base font-semibold text-[#102A43]">{inc.title}</div>
                          </div>
                          <StatusBadge
                            tone={evidenceToBadgeTone(inc.evidenceClassification)}
                            label={inc.status.replace('_', ' ').toUpperCase()}
                          />
                        </div>
                        <p className="text-xs text-[#627586]">{inc.triggerReason}</p>
                        <div className="text-[11px] font-mono text-[#627586] flex justify-between">
                          <span>Reports linked: {inc.linkedReportIds.length}</span>
                          <span>Updated {formatRelativeIstTime(inc.updatedAt)}</span>
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <div className="lg:col-span-6">
                  {selectedIncident ? (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E2E8F0] pb-3">
                        <div>
                          <div className="text-xs font-mono text-[#627586]">
                            {selectedIncident.id} • Ward {selectedIncident.ward}
                          </div>
                          <h3 className="text-lg font-bold text-[#102A43]">
                            {selectedIncident.title}
                          </h3>
                        </div>
                        <div className="flex gap-1.5">
                          <StatusBadge
                            tone={evidenceToBadgeTone(selectedIncident.evidenceClassification)}
                          />
                          <StatusBadge
                            tone={telemetryToBadgeTone(selectedIncident.dataFreshness)}
                          />
                        </div>
                      </div>

                      <p className="text-sm text-[#172B3A]">
                        <strong>Location:</strong> {selectedIncident.locationName} (
                        {selectedIncident.lat.toFixed(4)}, {selectedIncident.lng.toFixed(4)})
                        {(() => {
                          const linkedRep = reports.find(
                            (r) => r.ward === selectedIncident.ward && r.locationName === selectedIncident.locationName
                          );
                          return linkedRep?.reporterName ? ` · Reporter: ${linkedRep.reporterName}` : '';
                        })()}
                      </p>
                      <p className="text-sm text-[#627586]">{selectedIncident.triggerReason}</p>

                      {(() => {
                        const linked = reports.find(
                          (r) =>
                            r.ward === selectedIncident.ward && r.locationName === selectedIncident.locationName
                        );
                        const breakdown = linked?.trustBreakdown ?? {
                          zoneConsensusPts: selectedIncident.evidenceClassification === 'verified' ? 26 : 8,
                          photoIntegrityPts: 10,
                          crossSignalPts: 15,
                        };
                        const flags = linked?.trustFlags ?? [];
                        const FLAG_LABELS: Record<string, string> = {
                          DUPLICATE_PHOTO_DETECTED: 'Duplicate Photo Blocked',
                          DRY_WEATHER_MISMATCH: 'Dry Weather Mismatch',
                          CROWD_CORROBORATED: 'Crowd Corroborated',
                          LIVE_CAMERA_CAPTURE: 'Live Camera Capture',
                          AI_GENERATED_SUSPECTED: 'Suspected AI Image',
                        };
                        const forensics = linked?.aiForensics;
                        return (
                          <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#102A43]">
                                Multi-Signal Trust Breakdown
                              </span>
                              {linked?.trustScore !== undefined && (
                                <span className="font-mono font-bold text-[#0D9488]">
                                  Score {linked.trustScore}/100
                                </span>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-2 text-[11px] font-mono text-[#475569]">
                              <span>Zone Consensus: {breakdown.zoneConsensusPts}/40</span>
                              <span>·</span>
                              <span>Photo Integrity: {breakdown.photoIntegrityPts}/25</span>
                              <span>·</span>
                              <span>Cross-Signal: {breakdown.crossSignalPts}/35</span>
                            </div>
                            {forensics && forensics.aiVerdict !== 'NO_PHOTO' && (
                              <div className="pt-1 border-t border-[#E2E8F0] space-y-1">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[11px] font-semibold text-[#102A43]">
                                    AI Authenticity Check
                                  </span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                                      forensics.aiVerdict === 'AUTHENTIC_CAMERA'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : forensics.aiVerdict === 'METADATA_STRIPPED'
                                        ? 'bg-amber-100 text-amber-800'
                                        : 'bg-red-100 text-red-800'
                                    }`}
                                  >
                                    {forensics.aiVerdict === 'AUTHENTIC_CAMERA'
                                      ? 'Camera Verified'
                                      : forensics.aiVerdict === 'METADATA_STRIPPED'
                                      ? 'Metadata Stripped'
                                      : 'Suspected AI Image — Quarantined'}
                                  </span>
                                </div>
                                {forensics.forensicSignals.length > 0 && (
                                  <ul className="list-disc pl-4 text-[11px] text-[#475569] space-y-0.5">
                                    {forensics.forensicSignals.map((sig, i) => (
                                      <li key={i}>{sig}</li>
                                    ))}
                                  </ul>
                                )}
                              </div>
                            )}
                            {flags.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {flags.map((flag) => (
                                  <span
                                    key={flag}
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                                      flag === 'DUPLICATE_PHOTO_DETECTED' || flag === 'DRY_WEATHER_MISMATCH'
                                        ? 'bg-red-100 text-red-800'
                                        : 'bg-emerald-100 text-emerald-800'
                                    }`}
                                  >
                                    {FLAG_LABELS[flag] || humanizeInternalKey(flag)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {VALID_NEXT[selectedIncident.status].length > 0 && (
                        <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3.5 space-y-3">
                          <div className="text-xs font-semibold text-[#102A43]">
                            Permitted Workflow Actions
                          </div>
                          <input
                            type="text"
                            placeholder="Optional assessment / dispatch task label..."
                            value={taskInput}
                            onChange={(e) => setTaskInput(e.target.value)}
                            className="w-full rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs outline-none focus:border-[#176B70]"
                          />
                          <textarea
                            rows={2}
                            placeholder="Operator audit note (required for clear traceability)..."
                            value={noteInput}
                            onChange={(e) => setNoteInput(e.target.value)}
                            className="w-full rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs outline-none focus:border-[#176B70]"
                          />
                          <div className="flex flex-wrap gap-2">
                            {VALID_NEXT[selectedIncident.status].map((nextSt) => (
                              <button
                                key={nextSt}
                                type="button"
                                disabled={transitionBusy}
                                onClick={() =>
                                  handleTransitionIncident(selectedIncident.id, nextSt)
                                }
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize text-white disabled:opacity-50 ${
                                  nextSt === 'rejected'
                                    ? 'bg-[#C65B50] hover:bg-[#A8483E]'
                                    : nextSt === 'resolved'
                                    ? 'bg-[#176B70] hover:bg-[#115256]'
                                    : 'bg-[#102A43] hover:bg-[#172B3A]'
                                }`}
                              >
                                {nextSt.replace('_', ' ')}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-2 border-t border-[#DCE4E9] pt-3">
                        <div className="text-xs font-semibold uppercase text-[#627586]">
                          Evidence &amp; Status History
                        </div>
                        {selectedIncident.statusHistory.map((h, i) => (
                          <div
                            key={i}
                            className="rounded-lg bg-[#F8FAFB] border border-[#DCE4E9] px-3 py-2 text-xs"
                          >
                            <div className="flex justify-between font-mono">
                              <span className="font-bold uppercase text-[#102A43]">{h.status}</span>
                              <span className="text-[#627586]">
                                {formatRelativeIstTime(h.timestamp)} • {h.actor}
                              </span>
                            </div>
                            {h.notes && <div className="text-[#627586] mt-0.5">{h.notes}</div>}
                          </div>
                        ))}
                      </div>

                      {/* Nearest Standby Volunteers & Field Ground-Check Loop */}
                      <div className="pt-3 border-t border-[#DCE4E9] space-y-2.5">
                        <div className="text-xs font-bold uppercase tracking-wider text-[#102A43]">
                          Ward Volunteer Coordination (Aapda Mitra Prototype)
                        </div>
                        {wardVolunteers
                          .filter((v) => v.assignedIncidentId === selectedIncident.id)
                          .map((v) => (
                            <div
                              key={v.id}
                              className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 text-xs space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#102A43]">
                                  {v.name} ({v.ward}) · {v.specialty}
                                </span>
                                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                                  {v.status}
                                </span>
                              </div>
                              {v.lastGroundCheck && (
                                <div className="rounded-lg bg-white px-2.5 py-1.5 text-[11px] text-[#059669] font-medium border border-emerald-200">
                                  Field Ground-Check Logged: {v.lastGroundCheck.condition} ({v.lastGroundCheck.depth}) — {v.lastGroundCheck.note || 'No note'}
                                </div>
                              )}
                              <div className="flex flex-wrap gap-1.5">
                                <MotionButton
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    const msg = `FloodGuard Brief (${v.id}): ${selectedIncident.title} [Ward ${selectedIncident.ward}]. Report field condition.`;
                                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                                      void navigator.clipboard.writeText(msg);
                                    }
                                    setToast({ msg: 'Mission brief copied for WhatsApp/SMS.', tone: 'success' });
                                  }}
                                >
                                  Copy Mission Brief
                                </MotionButton>
                                <MotionButton
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  onClick={() =>
                                    setGroundCheckVolId(groundCheckVolId === v.id ? null : v.id)
                                  }
                                >
                                  Log Field Ground-Check
                                </MotionButton>
                              </div>
                              {groundCheckVolId === v.id && (
                                <div className="rounded-xl bg-white p-2.5 border border-[#DCE4E9] space-y-2">
                                  <div className="grid grid-cols-2 gap-2">
                                    <select
                                      value={groundCheckCond}
                                      onChange={(e) =>
                                        setGroundCheckCond(e.target.value as 'Passable' | 'Waterlogged' | 'Blocked')
                                      }
                                      className="rounded-lg border border-[#DCE4E9] px-2 py-1.5 text-xs"
                                    >
                                      <option value="Passable">Passable</option>
                                      <option value="Waterlogged">Waterlogged</option>
                                      <option value="Blocked">Blocked</option>
                                    </select>
                                    <select
                                      value={groundCheckDepth}
                                      onChange={(e) => setGroundCheckDepth(e.target.value)}
                                      className="rounded-lg border border-[#DCE4E9] px-2 py-1.5 text-xs"
                                    >
                                      <option value="Unknown">Unknown</option>
                                      <option value="Ankle ~15cm">Ankle ~15cm</option>
                                      <option value="Bumper ~30cm">Bumper ~30cm</option>
                                      <option value="Waist ~50cm+">Waist ~50cm+</option>
                                    </select>
                                  </div>
                                  <input
                                    type="text"
                                    value={groundCheckNote}
                                    onChange={(e) => setGroundCheckNote(e.target.value)}
                                    placeholder="1-line field observation..."
                                    className="w-full rounded-lg border border-[#DCE4E9] px-2.5 py-1.5 text-xs"
                                  />
                                  <MotionButton
                                    type="button"
                                    variant="primary"
                                    size="sm"
                                    onClick={() => {
                                      setWardVolunteers((prev) =>
                                        prev.map((item) =>
                                          item.id === v.id
                                            ? {
                                                ...item,
                                                status: 'On-Scene',
                                                lastGroundCheck: {
                                                  condition: groundCheckCond,
                                                  depth: groundCheckDepth,
                                                  note: groundCheckNote,
                                                  at: new Date().toISOString(),
                                                },
                                              }
                                            : item
                                        )
                                      );
                                      setGroundCheckVolId(null);
                                      setGroundCheckNote('');
                                    }}
                                    className="w-full"
                                  >
                                    Save Ground-Check
                                  </MotionButton>
                                </div>
                              )}
                            </div>
                          ))}

                        <div className="space-y-1.5">
                          <div className="text-[11px] font-semibold text-[#627586]">
                            Nearest Standby Volunteers
                          </div>
                          {wardVolunteers
                            .filter((v) => v.status === 'Standby')
                            .sort((a, b) =>
                              a.ward === selectedIncident.ward ? -1 : b.ward === selectedIncident.ward ? 1 : 0
                            )
                            .slice(0, 3)
                            .map((v) => (
                              <div
                                key={v.id}
                                className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#102A43] truncate">
                                    {v.name} · Ward {v.ward}
                                  </div>
                                  <div className="text-[11px] text-[#627586]">
                                    {v.specialty} · {v.equipment.join(', ')}
                                  </div>
                                </div>
                                <MotionButton
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => {
                                    setWardVolunteers((prev) =>
                                      prev.map((item) =>
                                        item.id === v.id
                                          ? { ...item, status: 'Assigned', assignedIncidentId: selectedIncident.id }
                                          : item
                                      )
                                    );
                                  }}
                                >
                                  Assign Volunteer
                                </MotionButton>
                              </div>
                            ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      title="Select an incident to inspect"
                      description="Choose an item on the left to examine linked evidence, timelines, and permitted workflow transitions."
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. FACILITIES */}
          {activeTab === 'facilities' && (
            <div className="space-y-5">
              <SectionHeader
                title="Hospital Approach Screening"
                subtitle="Graph-based road exposure assessment around major Mumbai hospitals (NOT live bed capacity, operational readiness, or 108 dispatch)."
              />

              {isolation ? (
                <>
                  <details className="rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] px-4 py-2.5 text-xs text-[#85580A]">
                    <summary className="cursor-pointer font-semibold">
                      Screening Methodology &amp; Caveats
                    </summary>
                    <div className="mt-2 space-y-1">
                      <div>
                        <strong>Population Method ({isolation.populationSource}):</strong>{' '}
                        {isolation.populationMethodology}
                      </div>
                      <div>{isolation.disclaimer}</div>
                    </div>
                  </details>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {isolation.hospitals.map((h) => {
                      const isRestricted = h.isolationSeverity !== 'accessible';
                      const alternate = isRestricted
                        ? isolation.hospitals
                            .filter((cand) => cand.id !== h.id && cand.isolationSeverity === 'accessible')
                            .sort(
                              (a, b) =>
                                (a.nearestPassableEtaMins ?? 999) - (b.nearestPassableEtaMins ?? 999)
                            )[0]
                        : null;
                      return (
                        <div
                          key={h.id}
                          className="rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:shadow-md transition-all flex flex-col justify-between gap-3"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#627586]">
                                  Ward {h.ward} • {h.traumaLevel} ({h.beds} ref. beds)
                                </div>
                                <h3 className="text-base font-semibold text-[#102A43] truncate">
                                  {h.name}
                                </h3>
                              </div>
                              <StatusBadge
                                tone={
                                  h.isolationSeverity === 'accessible'
                                    ? 'accessible'
                                    : h.isolationSeverity === 'restricted'
                                    ? 'restricted'
                                    : 'isolated'
                                }
                                label={
                                  h.isolationSeverity === 'accessible'
                                    ? 'Accessible'
                                    : 'Approach Caution'
                                }
                                className="shrink-0 whitespace-nowrap"
                              />
                            </div>
                            <div className="text-xs text-[#627586] font-mono tabular-nums space-y-0.5">
                              <div>
                                Nearest clear graph ETA:{' '}
                                {h.nearestPassableEtaMins !== null
                                  ? `${h.nearestPassableEtaMins} min`
                                  : 'Insufficient clear graph edges'}
                              </div>
                              <div>High-exposure approaches: {h.blockedApproachesCount}</div>
                            </div>
                          </div>

                          {isRestricted && alternate && (
                            <details className="rounded-xl border border-amber-200 bg-amber-50/60 p-2.5 text-xs">
                              <summary className="cursor-pointer font-semibold text-amber-900">
                                View Alternate Facility →
                              </summary>
                              <div className="mt-2 space-y-2">
                                <div className="font-semibold text-[#102A43]">
                                  {alternate.name} (Ward {alternate.ward})
                                </div>
                                <div className="text-[11px] font-mono text-[#475569]">
                                  Clear graph ETA:{' '}
                                  {alternate.nearestPassableEtaMins !== null
                                    ? `${alternate.nearestPassableEtaMins} min`
                                    : 'N/A'}
                                </div>
                                <MotionButton
                                  type="button"
                                  variant="primary"
                                  size="sm"
                                  trailingArrow
                                  onClick={() => setActiveTab('routes')}
                                  className="w-full"
                                >
                                  Analyse Route to Alternate
                                </MotionButton>
                                <p className="text-[10px] text-[#64748B]">
                                  Graph-based screening recommendation only — not live ER bed availability or 108 dispatch.
                                </p>
                              </div>
                            </details>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <LoadingSkeleton rows={3} />
              )}
            </div>
          )}

          {/* 4. ROUTE ANALYSIS */}
          {activeTab === 'routes' && (
            <div className="space-y-5">
              <SectionHeader
                title="Operational Route Analysis"
                subtitle="Lower estimated exposure candidates only — route modeling cannot guarantee physical ambulance passability."
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 rounded-2xl border border-[#E2E8F0] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#627586] mb-1.5">
                      Response Vehicle Profile
                    </label>
                    <select
                      value={vehicleType}
                      onChange={(e) => setVehicleType(e.target.value as VehicleType)}
                      className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-sm text-[#102A43]"
                    >
                      {(Object.keys(VEHICLE_PROFILES) as VehicleType[]).map((vk) => (
                        <option key={vk} value={vk}>
                          {VEHICLE_PROFILES[vk].label} ({VEHICLE_PROFILES[vk].description})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#627586] mb-1.5">
                      Staging Origin
                    </label>
                    <select
                      value={origin.name}
                      onChange={(e) => {
                        const found = MUMBAI_NEIGHBOURHOODS.find((q) => q.name === e.target.value);
                        if (found) setOrigin({ name: found.name, lat: found.lat, lng: found.lng });
                      }}
                      className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-sm text-[#102A43]"
                    >
                      {MUMBAI_NEIGHBOURHOODS.map((n) => (
                        <option key={n.id} value={n.name}>
                          {n.name} (Ward {n.ward})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#627586] mb-1.5">
                      Receiving Hospital / Destination
                    </label>
                    <select
                      value={dest.name}
                      onChange={(e) => {
                        const found = MUMBAI_HOSPITALS_META.find((h) => h.name === e.target.value);
                        if (found) setDest({ name: found.name, lat: found.lat, lng: found.lng });
                      }}
                      className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-sm text-[#102A43]"
                    >
                      {MUMBAI_HOSPITALS_META.map((h) => (
                        <option key={h.id} value={h.name}>
                          {h.name} (Ward {h.ward})
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={handleComputeRoute}
                    disabled={routeLoading}
                    className="w-full rounded-xl bg-[#102A43] py-2.5 text-sm font-semibold text-white hover:bg-[#172B3A] inline-flex items-center justify-center gap-2"
                  >
                    {routeLoading ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Navigation className="w-4 h-4" />
                    )}
                    <span>Analyse Candidate Routes</span>
                  </button>

                  {routeError && <ErrorBanner message={routeError} />}

                  {routeResult && routeResult.safeRoute && routeResult.standardRoute && (
                    <div className="space-y-3 pt-2 border-t border-[#DCE4E9] text-xs">
                      <div className="rounded-xl bg-[#E6F4F4] border border-[#176B70]/30 p-3">
                        <div className="font-semibold text-[#115256]">
                          Lower Estimated Exposure Candidate
                        </div>
                        <div className="font-mono font-bold text-sm text-[#102A43] mt-1 tabular-nums">
                          {routeResult.safeRoute.distanceKm} km • ~{routeResult.safeRoute.etaMinutes}{' '}
                          min • Max Risk {routeResult.safeRoute.maxRiskScore}/100
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F8FAFB] border border-[#DCE4E9] p-3">
                        <div className="font-semibold text-[#102A43]">Fastest Available Candidate</div>
                        <div className="font-mono text-sm text-[#627586] mt-1 tabular-nums">
                          {routeResult.standardRoute.distanceKm} km • ~
                          {routeResult.standardRoute.etaMinutes} min • Max Risk{' '}
                          {routeResult.standardRoute.maxRiskScore}/100
                        </div>
                      </div>
                      <div className="text-[#85580A] bg-[#FDF5E6] border border-[#D69A35]/40 rounded-lg p-2.5">
                        Warning: Lower estimated exposure does not guarantee road clearance; inspect unmapped drainage count ({routeResult.safeRoute.uncertainDrainageSegments}) before advising movement.
                      </div>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 space-y-3">
                  <div className="h-[520px]">
                    <MapCanvas
                      theme="light"
                      role="emergency"
                      riskGrid={riskGrid}
                      hotspots={hotspots}
                      routeResult={routeResult}
                      isolation={isolation}
                      reports={reports}
                      pickMode={null}
                      originCoord={origin}
                      destCoord={dest}
                      onMapClick={(lat, lng, edgeId) => setInspectTarget({ lat, lng, edgeId })}
                    />
                  </div>
                  {explainData && (
                    <ExplainPopup
                      data={explainData}
                      onClose={() => {
                        setInspectTarget(null);
                        setExplainData(null);
                      }}
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 5. SITUATION MAP */}
          {activeTab === 'map' && (
            <div className="space-y-4">
              <SectionHeader
                title="Emergency Situation Map"
                subtitle="Toggle operational layers and inspect corridor provenance."
              />
              <div className="rounded-xl border border-[#E2E8F0] bg-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3">
                  <span className="font-semibold text-[#102A43]">Field Volunteer Coverage:</span>
                  <span className="font-mono text-[#059669] font-bold">
                    {wardVolunteers.filter((v) => v.status === 'Standby').length} Standby
                  </span>
                  <span className="font-mono text-[#4F46E5] font-bold">
                    {wardVolunteers.filter((v) => v.status === 'Assigned' || v.status === 'On-Scene').length} Deployed / On-Scene
                  </span>
                </div>
                <span className="text-[11px] text-[#64748B]">
                  Community coordination prototype — not official BMC/NDRF/108 dispatch
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ['modelledRisk', 'Modelled Risk'],
                      ['reports', 'Citizen Reports'],
                      ['corroborated', 'Corroborated'],
                      ['verifiedIncidents', 'Verified Incidents'],
                      ['facilities', 'Hospitals & Screening Zones'],
                      ['unknownCoverage', 'Unknown Drainage'],
                      ['simulated', 'Simulated Overlays'],
                    ] as Array<[keyof MapLayerVisibility, string]>
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setLayers((prev) => ({ ...prev, [k]: !prev[k] }))}
                      className={`rounded-full border px-3 py-1 font-semibold transition-colors ${
                        layers[k]
                          ? 'border-[#0C2334] bg-[#0C2334] text-white'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowVirtualIoT((prev) => {
                      const next = !prev;
                      if (next) {
                        setLayers((l) => (l.simulated ? l : { ...l, simulated: true }));
                      }
                      return next;
                    });
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-semibold transition-colors ${
                    showVirtualIoT
                      ? 'border-indigo-600 bg-indigo-600 text-white'
                      : 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  <span>Stream Virtual IoT Spike</span>
                </button>
              </div>
              {showVirtualIoT && (
                <VirtualIoTSensorPanel
                  onTriggerReading={async (reading) => {
                    await ingestSimulatedSensor(reading);
                    setLayers((prev) => (prev.simulated ? prev : { ...prev, simulated: true }));
                    await refreshWorld();
                  }}
                />
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-8 h-[560px]">
                  <MapCanvas
                    theme="light"
                    role="emergency"
                    riskGrid={riskGrid}
                    hotspots={hotspots}
                    routeResult={routeResult}
                    isolation={isolation}
                    reports={reports}
                    sensors={sensors}
                    emergencyZones={rescueState?.emergencyZones ?? []}
                    visibleLayers={layers}
                    pickMode={null}
                    originCoord={null}
                    destCoord={null}
                    selectedEdgeId={inspectTarget?.edgeId || null}
                    onMapClick={(lat, lng, edgeId) => setInspectTarget({ lat, lng, edgeId })}
                  />
                </div>
                <div className="lg:col-span-4 space-y-3">
                  {explainData ? (
                    <ExplainPopup
                      data={explainData}
                      onClose={() => {
                        setInspectTarget(null);
                        setExplainData(null);
                      }}
                    />
                  ) : (
                    <EmptyState
                      title="Inspect any corridor or marker"
                      description="Tap a road segment or marker on the map to examine risk score, data freshness, structure class, and missing inputs."
                    />
                  )}
                  <MapLegendPanel showEmergency showSimulated={layers.simulated} />
                </div>
              </div>
            </div>
          )}

          {/* 6. TACTICAL RESCUE DISPATCH */}
          {activeTab === 'rescue' && (() => {
            const zones = rescueState?.emergencyZones ?? [];
            const activeZones = zones.filter((z) => z.status === 'ACTIVE');
            const sosList = rescueState?.sosRequests ?? [];
            const availableUnits = (rescueState?.volunteers ?? []).filter((v) => v.status === 'AVAILABLE');
            const unitsDeployed = (rescueState?.volunteers ?? []).filter((v) => v.status === 'ASSIGNED').length;
            const rescuedSafe = sosList.filter((s) => s.status === 'RESCUED_SAFE').length;
            const activeZoneIds = new Set(activeZones.map((z) => z.id));
            const sortedSos = [...sosList].sort((a, b) => {
              const aInActive = a.zoneId && activeZoneIds.has(a.zoneId) ? 1 : 0;
              const bInActive = b.zoneId && activeZoneIds.has(b.zoneId) ? 1 : 0;
              if (aInActive !== bInActive) return bInActive - aInActive;
              if (a.needsMedical !== b.needsMedical) return a.needsMedical ? -1 : 1;
              return (b.waterDepthCm || 0) - (a.waterDepthCm || 0);
            });

            return (
              <div className="space-y-5">
                <SectionHeader
                  title="Emergency Tactical Rescue Dispatch"
                  subtitle="Declare operational staging zones, triage incoming SOS tickets by active Danger Zone, assign NDRF/Fire Brigade units, and execute field rescuer status transitions."
                  action={
                    <button
                      type="button"
                      onClick={() => void fetchRescueState().then(setRescueState).catch(() => {})}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4E9] bg-white px-3 py-1.5 text-xs font-semibold text-[#102A43] hover:bg-slate-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Refresh Queue</span>
                    </button>
                  }
                />

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <MetricCard
                    label="Active Zones"
                    value={`${activeZones.length}`}
                    subtext="Synchronized danger/staging sectors"
                    tone="coral"
                  />
                  <MetricCard
                    label="Inbound SOS Queue"
                    value={`${sosList.filter((s) => s.status !== 'RESCUED_SAFE').length}`}
                    subtext={`${sosList.length} total tickets logged`}
                    tone="amber"
                  />
                  <MetricCard
                    label="Units Deployed"
                    value={`${unitsDeployed}`}
                    subtext={`${availableUnits.length} standby units ready`}
                    tone="teal"
                  />
                  <MetricCard
                    label="Citizens Rescued Safe"
                    value={`${rescuedSafe}`}
                    subtext="Confirmed by field units"
                    tone="teal"
                  />
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                  {/* Left: Incoming SOS Triage Queue */}
                  <div className="lg:col-span-7 space-y-3">
                    <h3 className="text-sm font-bold text-[#102A43]">
                      Incoming SOS Triage Queue (Prioritized by Active Danger Zone)
                    </h3>
                    {sortedSos.length === 0 ? (
                      <EmptyState
                        title="No inbound SOS tickets"
                        description="Resident SOS tickets submitted from Citizen Portal appear here immediately for tactical dispatch."
                      />
                    ) : (
                      sortedSos.map((sos) => {
                        const zoneMatch = zones.find((z) => z.id === sos.zoneId);
                        const isDeepWater =
                          (sos.waterDepthCm ?? 0) >= 60 ||
                          (sos.hazardSeverity || '').toLowerCase().includes('waist');
                        const isElderly =
                          (sos.note || '').toLowerCase().includes('elder') ||
                          (sos.immediateNeeds || []).some((n) => n.toLowerCase().includes('senior'));
                        const defaultUnitId =
                          selectedUnitBySos[sos.id] || availableUnits[0]?.id || '';

                        return (
                          <div
                            key={sos.id}
                            className={`rounded-2xl border bg-white p-4 space-y-2.5 text-xs shadow-sm ${
                              zoneMatch?.status === 'ACTIVE'
                                ? 'border-rose-300 ring-1 ring-rose-500/20'
                                : 'border-[#DCE4E9]'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-bold text-sm text-[#102A43]">
                                  {sos.citizenName}
                                </span>
                                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                                  #{sos.id}
                                </span>
                                <span className="text-[#475569] font-semibold">Ward {sos.ward}</span>
                                {zoneMatch && (
                                  <span className="rounded-full bg-rose-50 text-rose-700 border border-rose-200 px-2 py-0.5 text-[10px] font-bold">
                                    Zone: {zoneMatch.name}
                                  </span>
                                )}
                              </div>
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                                  sos.status === 'RESCUED_SAFE'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : sos.status === 'EN_ROUTE'
                                    ? 'bg-blue-100 text-blue-800'
                                    : sos.status === 'VOLUNTEER_DISPATCHED'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-rose-100 text-rose-800'
                                }`}
                              >
                                {sos.status.replaceAll('_', ' ')}
                              </span>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {isElderly && (
                                <span className="rounded-full bg-purple-100 text-purple-800 px-2 py-0.5 text-[10px] font-bold">
                                  ELDERLY PRIORITY
                                </span>
                              )}
                              {sos.needsMedical && (
                                <span className="rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-[10px] font-bold">
                                  MEDICAL
                                </span>
                              )}
                              {isDeepWater && (
                                <span className="rounded-full bg-amber-100 text-amber-900 px-2 py-0.5 text-[10px] font-bold">
                                  DEEP WATER ({Math.round(sos.waterDepthCm)} cm)
                                </span>
                              )}
                            </div>

                            <div className="text-[#334155]">
                              {sos.peopleCount} person(s) · {sos.hazardSeverity || `${sos.waterDepthCm} cm`}
                              {sos.landmark ? ` · Near ${sos.landmark}` : ''} ·{' '}
                              <span className="font-mono text-[11px]">
                                {sos.lat.toFixed(4)}, {sos.lng.toFixed(4)}
                              </span>
                            </div>
                            {(sos.note || sos.callbackNote) && (
                              <div className="rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] px-2.5 py-1.5 text-[#475569]">
                                {sos.note && <div>Notes: {sos.note}</div>}
                                {sos.callbackNote && <div>Contact Note: {sos.callbackNote}</div>}
                              </div>
                            )}

                            {/* One-Click Tactical Unit Dispatch */}
                            {sos.status !== 'RESCUED_SAFE' && (
                              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                                <select
                                  value={defaultUnitId}
                                  onChange={(e) =>
                                    setSelectedUnitBySos((prev) => ({ ...prev, [sos.id]: e.target.value }))
                                  }
                                  className="flex-1 min-w-[200px] rounded-lg border border-[#DCE4E9] bg-white px-2.5 py-1.5 text-xs font-medium"
                                >
                                  {availableUnits.length === 0 ? (
                                    <option value="">All units currently deployed</option>
                                  ) : (
                                    availableUnits.map((u) => (
                                      <option key={u.id} value={u.id}>
                                        {u.name} ({u.ward})
                                      </option>
                                    ))
                                  )}
                                </select>
                                <button
                                  type="button"
                                  disabled={!defaultUnitId}
                                  onClick={async () => {
                                    await assignVolunteerToSos(sos.id, defaultUnitId);
                                    const next = await fetchRescueState();
                                    setRescueState(next);
                                    setToast({
                                      msg: `Tactical unit dispatched to SOS #${sos.id}.`,
                                      tone: 'success',
                                    });
                                  }}
                                  className="rounded-lg bg-[#2563EB] hover:bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                                >
                                  {sos.assignedVolunteerName ? 'Reassign Unit' : 'Dispatch Unit'}
                                </button>
                              </div>
                            )}

                            {/* Inline Field Rescuer Execution Lifecycle Toggle */}
                            {(sos.assignedVolunteerName || sos.status !== 'STRANDED') && (
                              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                                <div className="text-[11px]">
                                  <span className="font-bold text-[#102A43]">Field Rescuer Update:</span>{' '}
                                  <span className="text-[#475569]">
                                    {sos.assignedVolunteerName || 'Assigned Unit'}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {sos.status !== 'EN_ROUTE' && sos.status !== 'RESCUED_SAFE' && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await updateSosRescueStatus(sos.id, 'EN_ROUTE');
                                        const next = await fetchRescueState();
                                        setRescueState(next);
                                        setToast({ msg: `Unit marked En Route for #${sos.id}.`, tone: 'info' });
                                      }}
                                      className="rounded-lg bg-[#0C2334] px-2.5 py-1 text-[11px] font-semibold text-white"
                                    >
                                      Mark Unit En Route
                                    </button>
                                  )}
                                  {sos.status !== 'RESCUED_SAFE' && (
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        await updateSosRescueStatus(sos.id, 'RESCUED_SAFE');
                                        const next = await fetchRescueState();
                                        setRescueState(next);
                                        setToast({
                                          msg: `Ticket #${sos.id} marked Rescued & Safe! Citizen notified.`,
                                          tone: 'success',
                                        });
                                      }}
                                      className="rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white"
                                    >
                                      Mark Rescued &amp; Safe
                                    </button>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Right: Operational Staging Zone Control */}
                  <div className="lg:col-span-5 space-y-4">
                    <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3 text-xs">
                      <h3 className="text-sm font-bold text-[#102A43]">
                        Declare Operational Staging Zone
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="text"
                          value={zoneForm.name}
                          onChange={(e) => setZoneForm((f) => ({ ...f, name: e.target.value }))}
                          placeholder="Staging Zone Name"
                          className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                        />
                        <input
                          type="text"
                          value={zoneForm.ward}
                          onChange={(e) => setZoneForm((f) => ({ ...f, ward: e.target.value }))}
                          placeholder="Ward (e.g. F/S)"
                          className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                        />
                      </div>
                      <MotionButton
                        size="sm"
                        variant="primary"
                        onClick={async () => {
                          await createEmergencyZone({ ...zoneForm, source: 'emergency' });
                          const next = await fetchRescueState();
                          setRescueState(next);
                          setToast({ msg: 'Operational staging zone declared.', tone: 'success' });
                        }}
                      >
                        Activate Staging Zone
                      </MotionButton>
                    </div>

                    {zones.map((zone) => (
                      <div key={zone.id} className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-[#102A43]">{zone.name}</div>
                            <div className="text-[#64748B]">
                              Ward {zone.ward} · {zone.rescuedCitizensCount}/{zone.strandedCitizensCount} rescued
                            </div>
                          </div>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              zone.status === 'CLEARED_SAFE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {zone.status}
                          </span>
                        </div>
                        {zone.status === 'ACTIVE' && (
                          <div className="flex flex-wrap gap-2">
                            {availableUnits[0] && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await dispatchVolunteersToZone(zone.id, [availableUnits[0].id]);
                                  const next = await fetchRescueState();
                                  setRescueState(next);
                                  setToast({ msg: `${availableUnits[0].name} dispatched to ${zone.name}.`, tone: 'success' });
                                }}
                                className="rounded-lg bg-[#0C2334] px-3 py-1.5 font-semibold text-white"
                              >
                                Dispatch {availableUnits[0].name}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                await clearZoneAndBroadcastSafe(zone.id);
                                const next = await fetchRescueState();
                                setRescueState(next);
                                setToast({ msg: 'Zone cleared & All-Safe broadcast sent.', tone: 'success' });
                              }}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white"
                            >
                              Clear Zone &amp; All-Safe
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 7. VOLUNTEER REGISTRATION */}
          {activeTab === 'volunteers' && (
            <div className="space-y-5">
              <SectionHeader
                title="Volunteer Registration & Field Roster"
                subtitle="Coordinate local emergency volunteers by Mumbai ward and respond to Civic Rescue Zones."
              />

              {/* Active Civic Rescue Zones & Stranded Citizens */}
              <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#102A43]">
                    Active Civic Rescue Zones ({(rescueState?.emergencyZones ?? []).filter((z) => z.status === 'ACTIVE').length}) &amp; Stranded Citizens ({rescueState?.sosRequests.length ?? 0})
                  </h3>
                  <button
                    type="button"
                    onClick={() => void fetchRescueState().then(setRescueState).catch(() => {})}
                    className="text-xs font-semibold text-[#0D9488] hover:underline"
                  >
                    Refresh
                  </button>
                </div>
                {(rescueState?.sosRequests ?? []).length === 0 ? (
                  <p className="text-xs text-[#64748B]">No stranded citizen SOS requests right now.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(rescueState?.sosRequests ?? []).map((sos) => (
                      <div key={sos.id} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[#102A43]">
                            {sos.citizenName} · Ward {sos.ward}
                          </span>
                          <div className="flex items-center gap-1">
                            {sos.needsMedical && (
                              <span className="rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-[10px] font-bold">
                                MEDICAL
                              </span>
                            )}
                            <span className="rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-[10px] font-bold">
                              {sos.status}
                            </span>
                          </div>
                        </div>
                        <div className="text-[#475569]">
                          {sos.peopleCount} person(s) · {sos.hazardSeverity || `${sos.waterDepthCm} cm`}
                          {sos.landmark ? ` · ${sos.landmark}` : ''} · {sos.lat.toFixed(4)}, {sos.lng.toFixed(4)}
                          {sos.assignedVolunteerName ? ` · Assigned: ${sos.assignedVolunteerName}` : ''}
                        </div>
                        {sos.immediateNeeds && sos.immediateNeeds.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {sos.immediateNeeds.map((need) => (
                              <span
                                key={need}
                                className="rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 px-2 py-0.5 text-[10px] font-semibold"
                              >
                                {need}
                              </span>
                            ))}
                          </div>
                        )}
                        {sos.note && <div className="text-[#64748B]">{sos.note}</div>}
                        <div className="flex flex-wrap gap-2">
                          {sos.status !== 'EN_ROUTE' && sos.status !== 'RESCUED_SAFE' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateSosRescueStatus(sos.id, 'EN_ROUTE');
                                const next = await fetchRescueState();
                                setRescueState(next);
                              }}
                              className="rounded-lg bg-[#0C2334] px-3 py-1 font-semibold text-white"
                            >
                              Accept &amp; En Route
                            </button>
                          )}
                          {sos.status !== 'RESCUED_SAFE' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateSosRescueStatus(sos.id, 'RESCUED_SAFE');
                                const next = await fetchRescueState();
                                setRescueState(next);
                              }}
                              className="rounded-lg bg-emerald-600 px-3 py-1 font-semibold text-white"
                            >
                              Mark Rescued &amp; Safe
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Register Volunteer to Civic Dispatch */}
              <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3 text-xs">
                <div className="font-bold text-sm text-[#102A43]">
                  Register Volunteer for Civic Dispatch
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={newVolForm.name}
                    onChange={(e) => setNewVolForm((f) => ({ ...f, name: e.target.value }))}
                    placeholder="Volunteer Name"
                    className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={newVolForm.ward}
                    onChange={(e) => setNewVolForm((f) => ({ ...f, ward: e.target.value }))}
                    placeholder="Ward"
                    className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                  />
                  <input
                    type="text"
                    value={newVolForm.specialty}
                    onChange={(e) => setNewVolForm((f) => ({ ...f, specialty: e.target.value }))}
                    placeholder="Specialty"
                    className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!newVolForm.name.trim()) return;
                    await registerRescueVolunteer(newVolForm);
                    setNewVolForm({ name: '', ward: 'G/N (Dadar)', specialty: 'Water Rescue' });
                    const next = await fetchRescueState();
                    setRescueState(next);
                    setToast({ msg: 'Volunteer registered & synced to Civic Dispatch.', tone: 'success' });
                  }}
                  className="rounded-lg bg-[#0D9488] px-3.5 py-2 font-semibold text-white"
                >
                  Register Volunteer to Civic Dispatch
                </button>
              </div>

              <VolunteerRegistration theme="light" />
            </div>
          )}
        </>
      )}
    </OperatorShell>
  );
}
