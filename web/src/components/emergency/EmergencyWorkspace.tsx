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
  formatOperatorAuthError,
  loginOperator,
  logoutOperator,
  transitionIncident,
} from '@/lib/api';
import { formatRelativeIstTime } from '@/lib/citizenStorage';
import { subscribeToLiveReports } from '@/lib/supabase';
import { useWorkspacePolling } from '@/lib/useWorkspacePolling';
import { useTabHistory } from '@/lib/useTabHistory';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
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

type DispatchTab = 'overview' | 'incidents' | 'facilities' | 'routes' | 'map' | 'activity';

const VALID_NEXT: Record<IncidentStatus, Array<Exclude<IncidentStatus, 'new'>>> = {
  new: ['reviewing', 'acknowledged', 'rejected'],
  reviewing: ['acknowledged', 'assigned', 'rejected'],
  acknowledged: ['assigned', 'in_progress', 'resolved', 'rejected'],
  assigned: ['in_progress', 'resolved', 'rejected'],
  in_progress: ['resolved', 'rejected'],
  resolved: [],
  rejected: [],
};

const DISPATCH_TABS: readonly DispatchTab[] = ['overview', 'incidents', 'facilities', 'routes', 'map', 'activity'];

export default function EmergencyWorkspace() {
  const [activeTab, setActiveTab] = useTabHistory<DispatchTab>('overview', DISPATCH_TABS);
  const [offlineMode, setOfflineMode] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(true);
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
        fetchOperatorSession('emergency').catch(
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
      const [gridRes, spotsRes, isoRes, incRes, adminRepRes, sensRes] =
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
        ]);
      if (refreshSeqRef.current !== seq) return;
      setRiskGrid(gridRes);
      setTelemetry(gridRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setIsolation(isoRes);
      setIncidents(incRes);
      setReports(adminRepRes.reports);
      setSensors(sensRes.sensors);
    } catch (err) {
      if (refreshSeqRef.current !== seq) return;
      if (err instanceof ApiError && err.status === 401) {
        setAuthenticated(false);
      } else if (err instanceof ApiError && err.status === 403) {
        setBackendError('Access denied for restricted emergency resource (HTTP 403).');
      } else {
        setBackendError(
          err instanceof Error ? err.message : 'Unable to reach emergency operations backend'
        );
      }
    } finally {
      if (refreshSeqRef.current === seq) {
        setLoading(false);
        setSessionChecking(false);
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
      const res = await loginOperator(passcode, 'emergency');
      setSessionExpiresAt(res.expiresAt);
      setAuthenticated(true);
      if (typeof window !== 'undefined') {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      await refreshWorld();
    } catch (err) {
      setAuthError(formatOperatorAuthError(err));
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
  ];

  return (
    <OperatorShell
      workspaceTitle="Emergency Operations"
      workspaceSubtitle="Incident Assessment, Hospital Graph Screening & Exposure Analysis"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as DispatchTab)}
      authenticated={authenticated}
      sessionChecking={sessionChecking}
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
              />

              <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <MetricCard
                  label="Active Incidents"
                  value={`${incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)).length}`}
                  subtext={`${incidents.filter((i) => i.evidenceClassification === 'verified').length} verified classification`}
                  tone="coral"
                  icon={<Ambulance className="w-4 h-4 text-[#C65B50]" />}
                />
                <MetricCard
                  label="Incoming Citizen Reports"
                  value={`${reports.length}`}
                  subtext={`${reports.filter((r) => r.evidenceStatus === 'corroborated').length} corroborated • ${reports.filter((r) => r.evidenceStatus === 'reported').length} single reported`}
                  tone="amber"
                />
                <MetricCard
                  label="Facilities Screening Concerns"
                  value={
                    isolation
                      ? `${isolation.summary.restrictedHospitals + isolation.summary.isolatedHospitals}/${isolation.summary.totalHospitals}`
                      : '—'
                  }
                  subtext="Graph approach exposure (not live hospital status)"
                  tone="teal"
                />
                <MetricCard
                  label="Audit Entries Logged"
                  value={`${auditEntries.length}`}
                  subtext="Immutable operator trail"
                />
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-7 space-y-3">
                  <div className="h-[420px]">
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
                  <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-[#102A43]">
                        Reports Waiting Intake ({unpromotedReports.length})
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('incidents')}
                        className="text-xs font-semibold text-[#176B70] hover:underline"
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
                            className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 flex items-start justify-between gap-2"
                          >
                            <div>
                              <div className="text-sm font-semibold text-[#102A43]">
                                {r.locationName}
                              </div>
                              <div className="text-xs text-[#627586] mt-0.5">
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
                              className="shrink-0 rounded-lg bg-[#102A43] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#172B3A]"
                            >
                              Create Incident
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-2.5">
                    <h3 className="text-base font-semibold text-[#102A43]">Recent Activity</h3>
                    {auditEntries.slice(0, 4).map((a) => (
                      <div
                        key={a.id}
                        className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-xs"
                      >
                        <div className="flex justify-between font-mono">
                          <span className="font-bold text-[#102A43]">{a.action}</span>
                          <span className="text-[#627586]">{formatRelativeIstTime(a.createdAt)}</span>
                        </div>
                        <div className="text-[#627586] mt-0.5 truncate">{a.notes}</div>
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

              <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm flex flex-wrap gap-3 items-center">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#627586] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={incSearch}
                    onChange={(e) => setIncSearch(e.target.value)}
                    placeholder="Filter incidents by title, junction, or ward..."
                    className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] pl-9 pr-3 py-2 text-sm outline-none focus:border-[#176B70]"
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
                      className={`rounded-full border px-3 py-1 text-xs font-semibold capitalize ${
                        incFilter === st
                          ? 'border-[#102A43] bg-[#102A43] text-white'
                          : 'border-[#DCE4E9] bg-[#F8FAFB] text-[#627586]'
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
                        className={`w-full text-left rounded-2xl border bg-white p-4 shadow-sm transition-colors space-y-2 ${
                          selectedIncident?.id === inc.id
                            ? 'border-[#176B70] ring-1 ring-[#176B70]'
                            : 'border-[#DCE4E9] hover:border-[#94A3B8]'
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
                    <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DCE4E9] pb-3">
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
                  <div className="rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] px-4 py-3 text-xs text-[#85580A] space-y-1">
                    <div>
                      <strong>Population Method ({isolation.populationSource}):</strong>{' '}
                      {isolation.populationMethodology}
                    </div>
                    <div>{isolation.disclaimer}</div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {isolation.hospitals.map((h) => (
                      <div
                        key={h.id}
                        className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[#627586]">
                              Ward {h.ward} • {h.traumaLevel} ({h.beds} ref. beds)
                            </div>
                            <h3 className="text-base font-semibold text-[#102A43]">{h.name}</h3>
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
                    ))}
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
                <div className="lg:col-span-5 rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-4">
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
                    className={`rounded-full border px-3 py-1 font-semibold ${
                      layers[k]
                        ? 'border-[#102A43] bg-[#102A43] text-white'
                        : 'border-[#DCE4E9] bg-white text-[#627586]'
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
                <div className="rounded-2xl border border-[#DCE4E9] bg-white shadow-sm overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFB] border-b border-[#DCE4E9] text-[#627586] uppercase">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Timestamp</th>
                        <th className="px-4 py-3 font-semibold">Action</th>
                        <th className="px-4 py-3 font-semibold">Actor</th>
                        <th className="px-4 py-3 font-semibold">Entity ID</th>
                        <th className="px-4 py-3 font-semibold">Audit Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE4E9]">
                      {auditEntries.map((entry) => (
                        <tr key={entry.id} className="hover:bg-[#F8FAFB]">
                          <td className="px-4 py-3 font-mono tabular-nums whitespace-nowrap text-[#627586]">
                            {formatRelativeIstTime(entry.createdAt)}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-[#102A43]">
                            {entry.action}
                          </td>
                          <td className="px-4 py-3 text-[#627586]">{entry.operatorRole}</td>
                          <td className="px-4 py-3 font-mono text-[#176B70]">
                            {entry.targetId ? entry.targetId.slice(0, 12) : '—'}
                          </td>
                          <td className="px-4 py-3 text-[#172B3A]">{entry.notes || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </OperatorShell>
  );
}
