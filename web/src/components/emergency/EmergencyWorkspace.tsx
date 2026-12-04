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
  RefreshCw,
  Search,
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
  InAppNotificationItem,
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
  calculateSafeRoute,
  createIncident,
  fetchAdminReports,
  fetchAuditLog,
  fetchExplain,
  fetchHotspots,
  fetchIncidents,
  fetchMedicalIsolation,
  fetchOperatorSession,
  fetchRiskGrid,
  fetchSimulatedSensors,
  fetchSystemHealth,
  loginOperator,
  logoutOperator,
  transitionIncident,
} from '@/lib/api';
import { formatRelativeIstTime } from '@/lib/citizenStorage';
import { subscribeToLiveReports } from '@/lib/supabase';
import { useWorkspacePolling } from '@/lib/useWorkspacePolling';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import VolunteerRegistration from '@/components/VolunteerRegistration';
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
  | 'activity'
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
  const [offlineMode, setOfflineMode] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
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

  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(
    null
  );

  // Filters & inspection state
  const [incFilter, setIncFilter] = useState<string>('all');
  const [incSearch, setIncSearch] = useState('');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [taskInput, setTaskInput] = useState('');
  const [transitionBusy, setTransitionBusy] = useState(false);

  // Route analysis state
  const [facilityWardFilter, setFacilityWardFilter] = useState<string>('all');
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
  const [inspectTarget, setInspectTarget] = useState<{
    lat: number;
    lng: number;
    edgeId?: string;
  } | null>(null);
  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const explainSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const selectedIncident = useMemo(
    () => (selectedIncidentId ? incidents.find((i) => i.id === selectedIncidentId) ?? null : null),
    [incidents, selectedIncidentId]
  );

  const refreshWorld = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    setBackendError(null);
    try {
      const [sess, healthRes] = await Promise.all([
        fetchOperatorSession().catch(
          (): { authenticated: boolean; configured?: boolean; expiresAt?: string } => ({
            authenticated: false,
            configured: true,
          })
        ),
        fetchSystemHealth().catch(() => null),
      ]);
      if (refreshSeqRef.current !== seq) return;
      if (healthRes) setSystemHealth(healthRes);
      setAuthConfigured(sess.configured !== false);
      setSessionExpiresAt(sess.expiresAt || null);
      if (!sess.authenticated) {
        setAuthenticated(false);
        return;
      }
      setAuthenticated(true);

      const q = { offlineMode, includeSimulated: false };
      const [gridRes, spotsRes, isoRes, incRes, adminRepRes, sensRes, auditRes] =
        await Promise.all([
          fetchRiskGrid(q),
          fetchHotspots(q),
          fetchMedicalIsolation(q),
          fetchIncidents(),
          fetchAdminReports(),
          fetchSimulatedSensors().catch(() => ({
            sensors: [] as SimulatedSensorReading[],
            simulatedCorrelations: [],
          })),
          fetchAuditLog(60),
        ]);
      if (refreshSeqRef.current !== seq) return;
      setRiskGrid(gridRes);
      setTelemetry(gridRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setIsolation(isoRes);
      setIncidents(incRes);
      setReports(adminRepRes.reports);
      setSensors(sensRes.sensors);
      setAuditEntries(auditRes.entries);
    } catch (err) {
      if (refreshSeqRef.current !== seq) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAuthenticated(false);
      } else {
        setBackendError(
          err instanceof Error ? err.message : 'Unable to reach emergency operations backend'
        );
      }
    } finally {
      if (refreshSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [offlineMode]);

  useEffect(() => {
    refreshWorld();
  }, [refreshWorld]);

  useWorkspacePolling({
    enabled: authenticated,
    intervalMs: 30000,
    onRefresh: refreshWorld,
  });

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
      const res = await loginOperator(passcode);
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
      setSelectedIncidentId(updated.id);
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
      setIncidents((prev) => [created, ...prev.filter((i) => i.id !== created.id)]);
      setSelectedIncidentId(created.id);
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

  const activeIncidents = useMemo(
    () => incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)),
    [incidents]
  );

  const activeIncidentWards = useMemo(
    () => Array.from(new Set(activeIncidents.map((i) => i.ward).filter(Boolean))),
    [activeIncidents]
  );

  const facilityWards = useMemo(() => {
    if (!isolation) return [];
    return Array.from(new Set(isolation.hospitals.map((h) => h.ward).filter(Boolean)));
  }, [isolation]);

  const filteredHospitals = useMemo(() => {
    if (!isolation) return [];
    if (facilityWardFilter === 'all') return isolation.hospitals;
    return isolation.hospitals.filter((h) => h.ward === facilityWardFilter);
  }, [isolation, facilityWardFilter]);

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
    { id: 'activity', label: 'Activity Log', icon: <Activity className="w-4 h-4" /> },
    { id: 'volunteers', label: 'Volunteer Registration', icon: <UserPlus className="w-4 h-4" /> },
  ];

  return (
    <OperatorShell
      workspaceTitle="Emergency Operations"
      workspaceSubtitle="Incident Assessment, Hospital Graph Screening & Exposure Analysis"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as DispatchTab)}
      authenticated={authenticated}
      authConfigured={authConfigured}
      sessionExpiresAt={sessionExpiresAt}
      telemetry={telemetry}
      health={systemHealth}
      apiReachable={!backendError}
      offlineMode={offlineMode}
      onToggleOffline={() => setOfflineMode((o) => !o)}
      onRefresh={refreshWorld}
      onLogin={handleLogin}
      onLogout={handleLogout}
      authError={authError}
      toast={toast}
      onDismissToast={() => setToast(null)}
      workspaceNotificationScope="emergency"
      onNavigateNotification={(item: InAppNotificationItem) => {
        if (item.incidentId) {
          setSelectedIncidentId(item.incidentId);
          setActiveTab('incidents');
        } else if (item.category === 'road_closure') {
          setActiveTab('routes');
        } else if (item.category === 'incident') {
          setActiveTab('incidents');
        } else {
          setActiveTab('overview');
        }
      }}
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

              <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />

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
                        onClick={() => setActiveTab('activity')}
                        className="text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] hover:underline transition-colors"
                      >
                        Full log →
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
                        onClick={() => setSelectedIncidentId(inc.id)}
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
                      </p>
                      <p className="text-sm text-[#627586]">{selectedIncident.triggerReason}</p>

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
                  {(() => {
                    const feedStatus = offlineMode
                      ? 'offline'
                      : telemetry?.provenance?.status || 'unavailable';
                    const feedStatusLabel =
                      feedStatus === 'offline'
                        ? 'Offline baseline snapshot'
                        : feedStatus === 'live'
                        ? 'Live telemetry active'
                        : feedStatus === 'cached'
                        ? 'Cached weather snapshot'
                        : feedStatus === 'stale' || feedStatus === 'invalid_timestamp'
                        ? 'Stale / delayed weather feed'
                        : feedStatus === 'simulated'
                        ? 'Simulated scenario feed'
                        : 'Telemetry status unavailable';
                    const ageSuffix =
                      telemetry?.provenance?.ageMinutes !== null &&
                      telemetry?.provenance?.ageMinutes !== undefined
                        ? ` (${telemetry.provenance.ageMinutes}m old)`
                        : '';
                    const rainfallSummary = telemetry
                      ? `${
                          telemetry.rainfallMmHr !== null
                            ? `${telemetry.rainfallMmHr.toFixed(1)} mm/hr rain`
                            : 'Rainfall unavailable'
                        } • ${
                          telemetry.tideHeightM !== null
                            ? `${telemetry.tideHeightM.toFixed(2)}m tide`
                            : 'Tide unavailable'
                        }${telemetry.tidalLockActive ? ' (tidal lock active)' : ''}`
                      : 'Weather metrics pending';
                    const locationSummary = selectedIncident
                      ? `Focused incident: Ward ${selectedIncident.ward} (${selectedIncident.locationName})`
                      : facilityWardFilter !== 'all'
                      ? `Filtered to Ward ${facilityWardFilter}`
                      : activeIncidentWards.length > 0
                      ? `Active incident wards: ${activeIncidentWards.slice(0, 4).join(', ')}${activeIncidentWards.length > 4 ? ` +${activeIncidentWards.length - 4} more` : ''}`
                      : `Route staging context: ${origin.name} → ${dest.name}`;
                    const highRiskScreening =
                      isolation.summary.isolatedHospitals > 0 ||
                      isolation.summary.restrictedHospitals > 0 ||
                      activeIncidents.length > 0 ||
                      Boolean(telemetry?.tidalLockActive);

                    return (
                      <div className="space-y-3">
                        {/* Situation & Location-Aware Advisory Banner */}
                        <div className="rounded-2xl border border-[#E2E8F0] border-l-4 border-l-[#0D9488] bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-bold uppercase tracking-wider text-[#0C2334] flex items-center gap-1.5">
                                <Hospital className="w-4 h-4 text-[#0D9488]" />
                                <span>Situation &amp; Location-Aware Screening Advisory</span>
                              </div>
                              <p className="text-xs text-[#475569] mt-1 leading-relaxed">
                                {highRiskScreening
                                  ? `${activeIncidents.length} active incident(s), ${reports.length} citizen report(s), and ${isolation.summary.restrictedHospitals + isolation.summary.isolatedHospitals}/${isolation.summary.totalHospitals} hospital approach screening concern(s) under ${feedStatusLabel.toLowerCase()}${ageSuffix}.`
                                  : `Normal arterial graph screening baseline under ${feedStatusLabel.toLowerCase()}${ageSuffix}; ${activeIncidents.length} active incident(s) and ${reports.length} citizen report(s) logged.`}{' '}
                                Hospital approach screening is scoped strictly to the{' '}
                                <strong className="text-[#0C2334]">Mumbai arterial road graph</strong>{' '}
                                and does <strong className="text-[#0C2334]">not</strong> replace live
                                local street or drainage checks.
                              </p>
                            </div>
                            <StatusBadge
                              tone={telemetryToBadgeTone(
                                telemetry?.provenance?.status,
                                offlineMode
                              )}
                            />
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7FA] px-3 py-2">
                              <div className="text-[11px] font-semibold text-[#64748B] uppercase">
                                Current Situation
                              </div>
                              <div className="font-semibold text-[#0C2334] mt-0.5">
                                {feedStatusLabel}
                                {ageSuffix}
                              </div>
                              <div className="text-[11px] text-[#475569] font-mono tabular-nums mt-0.5">
                                {rainfallSummary}
                              </div>
                            </div>

                            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7FA] px-3 py-2">
                              <div className="text-[11px] font-semibold text-[#64748B] uppercase">
                                Active Location Context
                              </div>
                              <div className="font-semibold text-[#0C2334] mt-0.5">
                                {locationSummary}
                              </div>
                              <div className="text-[11px] text-[#475569] mt-0.5">
                                Scoped to Mumbai arterial road graph only
                              </div>
                            </div>

                            <div className="rounded-xl border border-[#E11D48]/25 bg-[#FFF1F2]/70 px-3 py-2">
                              <div className="text-[11px] font-semibold text-[#9F1239] uppercase">
                                Passability &amp; ER Guardrails
                              </div>
                              <div className="text-[11px] text-[#881337] mt-0.5 space-y-0.5">
                                <div>
                                  <strong>Ambulance passability:</strong> Not guaranteed
                                </div>
                                <div>
                                  <strong>Live bed / ER intake:</strong> Unconfirmed
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#0C2334] leading-relaxed">
                            <strong>Operational Guardrail:</strong> Flooded local streets,
                            unmapped drainage, or obstructions may still prevent access, and live
                            bed/ER intake is unconfirmed here. Verify current road conditions, check
                            directly with the hospital/authority, and use official emergency
                            services (<strong>108</strong>, <strong>112</strong>,{' '}
                            <strong>1916</strong>) for urgent emergencies.
                          </div>
                        </div>

                        {/* Population Provenance & NO CLEAR GRAPH ROUTE Note */}
                        <div className="rounded-xl border border-[#D97706]/35 bg-[#FFFBEB] px-4 py-3 text-xs text-[#92400E] space-y-1.5">
                          <div>
                            <strong>Population Method ({isolation.populationSource}):</strong>{' '}
                            {isolation.populationMethodology}
                          </div>
                          <div>{isolation.disclaimer}</div>
                          <div className="pt-1 border-t border-[#D97706]/20 text-[#78350F]">
                            <strong>What NO CLEAR GRAPH ROUTE means:</strong> The available mapped
                            graph did not identify a clear candidate route under current network and
                            screening rules—it does <strong>not</strong> prove that no physical road
                            exists or that the hospital is inaccessible, as the mapped graph may be
                            incomplete or disconnected.
                          </div>
                        </div>

                        {/* Ward Location Context Filter */}
                        {facilityWards.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-semibold text-[#475569] mr-1">
                              Ward Context:
                            </span>
                            <button
                              type="button"
                              onClick={() => setFacilityWardFilter('all')}
                              className={`rounded-full border px-3 py-1 font-semibold transition-colors ${
                                facilityWardFilter === 'all'
                                  ? 'border-[#0C2334] bg-[#0C2334] text-white'
                                  : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]'
                              }`}
                            >
                              All Wards ({isolation.hospitals.length})
                            </button>
                            {facilityWards.map((w) => {
                              const hasActiveIncident = activeIncidentWards.includes(w);
                              return (
                                <button
                                  key={w}
                                  type="button"
                                  onClick={() => setFacilityWardFilter(w)}
                                  className={`rounded-full border px-3 py-1 font-semibold transition-colors inline-flex items-center gap-1.5 ${
                                    facilityWardFilter === w
                                      ? 'border-[#0C2334] bg-[#0C2334] text-white'
                                      : 'border-[#E2E8F0] bg-white text-[#475569] hover:border-[#CBD5E1]'
                                  }`}
                                >
                                  <span>Ward {w}</span>
                                  {hasActiveIncident && (
                                    <span
                                      className="w-2 h-2 rounded-full bg-[#E11D48]"
                                      title="Active incident in this ward"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredHospitals.map((h) => {
                      const hasClearGraphRoute =
                        h.reachable && h.nearestPassableEtaMins !== null;
                      const wardHasIncident = activeIncidentWards.includes(h.ward);
                      const matchesSelectedIncident = selectedIncident?.ward === h.ward;
                      return (
                        <div
                          key={h.id}
                          className={`rounded-2xl border bg-white p-4 shadow-[0_1px_3px_rgba(12,35,52,0.05)] hover:border-[#CBD5E1] hover:shadow-md transition-all space-y-3 ${
                            matchesSelectedIncident
                              ? 'border-[#0D9488] ring-1 ring-[#0D9488]/30'
                              : 'border-[#E2E8F0]'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="text-xs font-semibold text-[#64748B] flex flex-wrap items-center gap-1.5">
                                <span>
                                  Ward {h.ward} • {h.traumaLevel} ({h.beds} ref. beds)
                                </span>
                                {wardHasIncident && (
                                  <span className="rounded-full bg-[#FFF1F2] border border-[#E11D48]/30 px-2 py-0.5 text-[10px] font-semibold text-[#BE123C]">
                                    Active incident in ward
                                  </span>
                                )}
                              </div>
                              <h3 className="text-base font-semibold text-[#0C2334]">{h.name}</h3>
                            </div>
                            <StatusBadge
                              tone={
                                h.isolationSeverity === 'accessible'
                                  ? 'accessible'
                                  : h.isolationSeverity === 'restricted'
                                  ? 'restricted'
                                  : 'isolated'
                              }
                            />
                          </div>

                          <div className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 text-xs text-[#475569] font-mono tabular-nums space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#64748B]">Clear graph route:</span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                  hasClearGraphRoute
                                    ? 'border-[#0D9488]/30 bg-[#F0FDFA] text-[#0F766E]'
                                    : 'border-[#E11D48]/30 bg-[#FFF1F2] text-[#BE123C]'
                                }`}
                              >
                                {hasClearGraphRoute
                                  ? 'Identified'
                                  : 'Not identified (NO CLEAR GRAPH ROUTE)'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#64748B]">Nearest clear graph ETA:</span>
                              <span className="font-semibold text-[#0C2334] text-right">
                                {h.nearestPassableEtaMins !== null
                                  ? `${h.nearestPassableEtaMins} min`
                                  : 'Insufficient clear graph edges'}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#64748B]">High-exposure approaches:</span>
                              <span className="font-semibold text-[#0C2334]">
                                {h.blockedApproachesCount}
                              </span>
                            </div>
                          </div>

                          <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F7FA] px-3 py-2 text-[11px] text-[#475569] space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span>Ambulance passability:</span>
                              <span className="font-semibold text-[#9F1239]">Not guaranteed</span>
                            </div>
                            <div className="flex items-center justify-between gap-2">
                              <span>Live bed / ER intake:</span>
                              <span className="font-semibold text-[#92400E]">Unconfirmed</span>
                            </div>
                            {!hasClearGraphRoute && (
                              <p className="pt-1 text-[#64748B] leading-snug">
                                Graph screening found no clear candidate route; verify local streets
                                and coordinate directly via 108 / 112 / 1916.
                              </p>
                            )}
                          </div>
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

                  {routeResult && routeResult.coverageSupported && !routeResult.safeRoute && (
                    <div className="rounded-xl border border-[#C65B50]/50 bg-[#FCEBE9] p-3.5 text-xs text-[#8A2E25] space-y-2">
                      <div className="font-bold">
                        {routeResult.noSafeRouteReason ||
                          'No safe route found with currently available road information.'}
                      </div>
                      {routeResult.excludedBlockedSegments &&
                        routeResult.excludedBlockedSegments.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-semibold">
                              Excluded Verified Closures ({routeResult.excludedBlockedCount ?? 0}):
                            </div>
                            {routeResult.excludedBlockedSegments.slice(0, 4).map((b, i) => (
                              <div key={`${b.edgeId}-${i}`} className="bg-white rounded px-2 py-1 border border-[#C65B50]/30">
                                <strong>{b.segmentName}:</strong> {b.reason}
                              </div>
                            ))}
                          </div>
                        )}
                      {routeResult.standardRoute && (
                        <div className="rounded-lg border border-[#D69A35]/60 bg-[#FDF5E6] p-2.5 text-[#85580A]">
                          <div className="font-bold uppercase">
                            {routeResult.standardRoute.unscreenedWarning ||
                              'Not safety-screened — closures or hazards may make this route unsafe.'}
                          </div>
                          <div className="font-mono mt-0.5 tabular-nums">
                            Unscreened reference: {routeResult.standardRoute.distanceKm} km • ~
                            {routeResult.standardRoute.etaMinutes} min • Blocked:{' '}
                            {routeResult.standardRoute.blockedSegmentsCount ?? 0}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {routeResult && routeResult.safeRoute && routeResult.standardRoute && (
                    <div className="space-y-3 pt-2 border-t border-[#DCE4E9] text-xs">
                      {(routeResult.excludedBlockedCount ?? 0) > 0 && (
                        <div className="rounded-lg bg-[#E6F4F4] border border-[#176B70]/35 px-3 py-2 text-[#115256] font-semibold">
                          Excluded {routeResult.excludedBlockedCount} verified closure/blocking segment(s) cleanly.
                        </div>
                      )}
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
                        <div className="font-semibold text-[#102A43]">
                          Fastest Reference ({routeResult.standardRoute.unscreenedWarning ? 'Unscreened' : 'Standard'})
                        </div>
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
              <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />
              <div className="flex flex-wrap gap-2 text-xs">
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

          {/* 6. ACTIVITY LOG */}
          {activeTab === 'activity' && (
            <div className="space-y-4">
              <SectionHeader
                title="Immutable Operator Activity Log"
                subtitle="Read-only audit stream of incident transitions, report verifications, and operational notes."
              />
              {auditEntries.length === 0 ? (
                <EmptyState
                  title="No activity logged yet"
                  description="Operator actions and transitions will be recorded chronologically here."
                />
              ) : (
                <div className="rounded-2xl border border-[#E2E8F0] bg-white shadow-[0_1px_3px_rgba(12,35,52,0.05)] overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#64748B] uppercase">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Timestamp</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                        <th className="px-4 py-3 font-semibold">Actor</th>
                        <th className="px-4 py-3 font-semibold">Entity ID</th>
                        <th className="px-4 py-3 font-semibold">Audit Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {auditEntries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-[#F8FAFC] transition-colors">
                          <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap text-[#64748B]">
                            {formatRelativeIstTime(entry.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-[#0C2334]">
                            {entry.action}
                          </td>
                          <td className="px-4 py-3 text-[#64748B]">{entry.operatorRole}</td>
                          <td className="px-4 py-3 font-mono text-[#0D9488]">
                            {entry.targetId ? entry.targetId.slice(0, 12) : '—'}
                          </td>
                          <td className="px-4 py-3 text-[#0C2334]">{entry.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 7. VOLUNTEER REGISTRATION */}
          {activeTab === 'volunteers' && (
            <div className="space-y-5">
              <SectionHeader
                title="Volunteer Registration & Field Roster"
                subtitle="Coordinate local emergency volunteers by Mumbai ward and support specialty (operator browser staging roster)."
              />
              <VolunteerRegistration theme="light" />
            </div>
          )}
        </>
      )}
    </OperatorShell>
  );
}
