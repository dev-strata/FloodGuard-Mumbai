'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatAuditActionLabel } from '@/lib/labels';
import {
  Activity,
  Building2,
  CheckCircle2,
  ClipboardList,
  FlaskConical,
  GitCompareArrows,
  History,
  LayoutDashboard,
  Radio,
  Search,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  AuditLogResponse,
  CitizenFloodReport,
  CivicPlaybookAction,
  CivicPlaybookResponse,
  EvaluationMetricsResponse,
  ExplainResponse,
  FloodArchiveEvent,
  FloodIncident,
  HotspotStatus,
  InAppNotificationItem,
  IncidentStatus,
  NotificationDeliveryAuditResponse,
  RiskCategory,
  RiskGridResponse,
  ScenarioCompareResponse,
  SimulatedCorrelation,
  SimulatedSensorReading,
  SystemHealthStatus,
  TelemetryCondition,
} from '@shared/types';
import {
  ApiError,
  clearSimulatedSensors,
  clearZoneAndBroadcastSafe,
  compareWhatIfScenario,
  createEmergencyZone,
  createIncident,
  fetchAdminReports,
  fetchAuditLog,
  fetchCivicPlaybook,
  fetchEvaluationMetrics,
  fetchExplain,
  fetchFloodArchive,
  fetchHotspots,
  fetchIncidents,
  fetchNotificationDeliveriesAudit,
  fetchOperatorSession,
  fetchRescueState,
  fetchRiskGrid,
  fetchSimulatedSensors,
  fetchSystemHealth,
  formatOperatorAuthError,
  ingestSimulatedSensor,
  loginOperator,
  logoutOperator,
  recordPlaybookAssessment,
  simulatePumpAllocation,
  transitionCitizenReport,
  type RescueStateResponse,
  transitionIncident,
  type PumpAllocationResult,
} from '@/lib/api';
import { humanizeInternalKey } from '@/lib/formatters';
import { MotionButton } from '@/components/ui/Button';
import { VirtualIoTSensorPanel } from '@/components/civic/VirtualIoTSensorPanel';
import { formatRelativeIstTime } from '@/lib/citizenStorage';
import { subscribeToLiveReports } from '@/lib/supabase';
import { useWorkspacePolling } from '@/lib/useWorkspacePolling';
import { useTabHistory } from '@/lib/useTabHistory';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';
import MapCanvas from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import OperatorShell, { type OperatorNavItem } from '@/components/operator/OperatorShell';
import type { SimSettings } from '@/components/StormSimulator';
import {
  ConfirmDialog,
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

type CivicTab =
  | 'overview'
  | 'triage'
  | 'verification'
  | 'playbooks'
  | 'rescue'
  | 'whatif'
  | 'memory'
  | 'audit';

const VALID_INCIDENT_NEXT: Record<IncidentStatus, Array<Exclude<IncidentStatus, 'new'>>> = {
  new: ['reviewing', 'acknowledged', 'rejected'],
  reviewing: ['acknowledged', 'assigned', 'rejected'],
  acknowledged: ['assigned', 'in_progress', 'resolved', 'rejected'],
  assigned: ['in_progress', 'resolved', 'rejected'],
  in_progress: ['resolved', 'rejected'],
  resolved: [],
  rejected: [],
};

const CIVIC_TABS: readonly CivicTab[] = ['overview', 'triage', 'verification', 'playbooks', 'whatif', 'rescue', 'memory', 'audit'];

export default function CivicWorkspace() {
  const [activeTab, setActiveTab] = useTabHistory<CivicTab>('overview', CIVIC_TABS);
  const [offlineMode, setOfflineMode] = useState(false);

  const [authenticated, setAuthenticated] = useState(false);
  const [sessionChecking, setSessionChecking] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [sessionExpiresAt, setSessionExpiresAt] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // Unified simulation state synced cleanly across What-If, Map, and ExplainPopup
  const [sim, setSim] = useState<SimSettings>({
    enabled: false,
    rainfallMmHr: 65,
    rainfallDurationHours: 3,
    tideHeightM: 4.35,
    drainageEfficiencyPct: 75,
    drainInterventionBoostPct: 0,
  });

  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [riskGrid, setRiskGrid] = useState<RiskGridResponse | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [simCorrelations, setSimCorrelations] = useState<SimulatedCorrelation[]>([]);
  const [sensors, setSensors] = useState<SimulatedSensorReading[]>([]);
  const [playbook, setPlaybook] = useState<CivicPlaybookResponse | null>(null);
  const [archiveEvents, setArchiveEvents] = useState<FloodArchiveEvent[]>([]);
  const [evaluation, setEvaluation] = useState<EvaluationMetricsResponse | null>(null);
  const [auditData, setAuditData] = useState<AuditLogResponse | null>(null);
  const [auditActionFilter, setAuditActionFilter] = useState<string>('all');
  const [pumpCount, setPumpCount] = useState<number>(3);
  const [pumpResult, setPumpResult] = useState<PumpAllocationResult | null>(null);
  const [pumpLoading, setPumpLoading] = useState<boolean>(false);
  const [pumpAutoNotice, setPumpAutoNotice] = useState<string | null>(null);
  const [notifyAudit, setNotifyAudit] = useState<NotificationDeliveryAuditResponse | null>(null);
  const [systemHealth, setSystemHealth] = useState<SystemHealthStatus | null>(null);
  const [rescueState, setRescueState] = useState<RescueStateResponse | null>(null);
  const [zoneForm, setZoneForm] = useState({
    name: 'Hindmata Hazard Zone',
    ward: 'F/S',
    centerLat: 19.0076,
    centerLng: 72.8424,
    radiusMeters: 800,
    severity: 'critical' as 'high' | 'critical' | 'moderate',
    instructions: 'Avoid low-lying corridors; Emergency Tactical Dispatch alerted.',
  });

  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; tone: 'info' | 'success' | 'error' } | null>(
    null
  );

  // Triage filters & selection
  const [triageSearch, setTriageSearch] = useState('');
  const [triageWardFilter, setTriageWardFilter] = useState('all');
  const [triageStatusFilter, setTriageStatusFilter] = useState('all');
  const [triageSort, setTriageSort] = useState<'newest' | 'severity'>('newest');
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [triageNote, setTriageNote] = useState('');
  const [triageTask, setTriageTask] = useState('');
  const [observedOutcome, setObservedOutcome] = useState(false);

  // Verification selection & mandatory reason for reject
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  const [verifyNote, setVerifyNote] = useState('');
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);

  // Playbook assessment notes
  const [playbookNotes, setPlaybookNotes] = useState<Record<string, string>>({});
  const [playbookWardFilter, setPlaybookWardFilter] = useState('all');

  // What-If comparison
  const [whatIfCompare, setWhatIfCompare] = useState<ScenarioCompareResponse | null>(null);
  const [whatIfBusy, setWhatIfBusy] = useState(false);

  // Synchronized ExplainPopup
  const [inspectTarget, setInspectTarget] = useState<{
    lat: number;
    lng: number;
    edgeId?: string;
  } | null>(null);
  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const explainSeqRef = useRef(0);
  const refreshSeqRef = useRef(0);

  const selectedReport = useMemo(
    () => (selectedReportId ? reports.find((r) => r.id === selectedReportId) : undefined) ?? reports[0] ?? null,
    [reports, selectedReportId]
  );

  const selectedIncident = useMemo(
    () => (selectedIncidentId ? incidents.find((i) => i.id === selectedIncidentId) ?? null : null),
    [incidents, selectedIncidentId]
  );

  const activeSimRainfall = sim.enabled ? sim.rainfallMmHr : undefined;
  const activeSimDuration = sim.enabled ? sim.rainfallDurationHours : undefined;
  const activeSimTide = sim.enabled ? sim.tideHeightM : undefined;
  const activeSimDrain = sim.enabled ? sim.drainageEfficiencyPct : undefined;
  const activeSimBoost = sim.enabled ? sim.drainInterventionBoostPct : undefined;

  const queryParams = useMemo(
    () => ({
      rainfallMmHr: activeSimRainfall,
      rainfallDurationHours: activeSimDuration,
      tideHeightM: activeSimTide,
      drainageEfficiencyPct: activeSimDrain,
      drainInterventionBoostPct: activeSimBoost,
      offlineMode,
      includeSimulated: sim.enabled,
    }),
    [
      activeSimRainfall,
      activeSimDuration,
      activeSimTide,
      activeSimDrain,
      activeSimBoost,
      offlineMode,
      sim.enabled,
    ]
  );

  const refreshWorld = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    setLoading(true);
    setBackendError(null);
    try {
      const [sessResult, healthRes] = await Promise.allSettled([
        fetchOperatorSession('civic'),
        fetchSystemHealth().catch(() => null),
      ]);
      if (refreshSeqRef.current !== seq) return;
      if (healthRes.status === 'fulfilled' && healthRes.value) {
        setSystemHealth(healthRes.value);
      }
      void fetchRescueState().then(setRescueState).catch(() => {});
      if (sessResult.status === 'rejected') {
        setBackendError(
          sessResult.reason instanceof Error
            ? sessResult.reason.message
            : 'Unable to reach Civic Operations API'
        );
        return;
      }
      const sess = sessResult.value;
      setAuthConfigured(sess.configured !== false);
      setSessionExpiresAt(sess.expiresAt || null);
      if (!sess.authenticated || !('role' in sess) || sess.role !== 'civic_operator') {
        setAuthenticated(false);
        return;
      }
      setAuthenticated(true);

      const [
        gridRes,
        spotsRes,
        incRes,
        adminReps,
        sensRes,
        playRes,
        archRes,
        evalRes,
        audRes,
        notifyAudRes,
        rState,
      ] = await Promise.all([
        fetchRiskGrid(queryParams).catch(() => null),
        fetchHotspots(queryParams).catch(() => null),
        fetchIncidents().catch(() => null),
        fetchAdminReports().catch(() => null),
        fetchSimulatedSensors().catch(() => ({
          sensors: [] as SimulatedSensorReading[],
          simulatedCorrelations: [] as SimulatedCorrelation[],
        })),
        fetchCivicPlaybook(queryParams).catch(() => null),
        fetchFloodArchive().catch(() => null),
        fetchEvaluationMetrics().catch(() => null),
        fetchAuditLog(80).catch(() => null),
        fetchNotificationDeliveriesAudit(50).catch(() => null),
        fetchRescueState().catch(() => null),
      ]);
      if (refreshSeqRef.current !== seq) return;

      if (!gridRes && !spotsRes) {
        setBackendError('Unable to reach Civic Operations API');
        return;
      }

      if (gridRes) {
        setRiskGrid(gridRes);
        setTelemetry(gridRes.telemetry);
      }
      if (spotsRes) setHotspots(spotsRes.hotspots);
      if (incRes) setIncidents(incRes);
      if (adminReps) {
        setReports(adminReps.reports);
        setSimCorrelations(adminReps.simulatedCorrelations);
      }
      setSensors(sensRes.sensors);
      if (playRes) setPlaybook(playRes);
      if (archRes) setArchiveEvents(archRes.events);
      if (evalRes) setEvaluation(evalRes);
      if (audRes) setAuditData(audRes);
      setNotifyAudit(notifyAudRes);
      if (rState) setRescueState(rState);

      if (gridRes && !queryParams.includeSimulated) {
        setSim((prev) => {
          const nextRain = gridRes.telemetry.rainfallMmHr ?? prev.rainfallMmHr;
          const nextTide = gridRes.telemetry.tideHeightM ?? prev.tideHeightM;
          const nextDrain = gridRes.telemetry.drainageEfficiencyPct;
          if (
            prev.rainfallMmHr === nextRain &&
            prev.tideHeightM === nextTide &&
            prev.drainageEfficiencyPct === nextDrain
          ) {
            return prev;
          }
          return {
            ...prev,
            rainfallMmHr: nextRain,
            tideHeightM: nextTide,
            drainageEfficiencyPct: nextDrain,
          };
        });
      }
    } catch (err) {
      if (refreshSeqRef.current !== seq) return;
      if (err instanceof ApiError && err.status === 401) {
        setAuthenticated(false);
      } else if (err instanceof ApiError && err.status === 403) {
        setBackendError('Access denied for restricted Civic Operations resource (HTTP 403).');
      } else {
        setBackendError(
          err instanceof Error ? err.message : 'Unable to reach Civic Operations API'
        );
      }
    } finally {
      if (refreshSeqRef.current === seq) {
        setLoading(false);
        setSessionChecking(false);
      }
    }
  }, [queryParams]);

  useEffect(() => {
    refreshWorld();
  }, [refreshWorld]);

  useWorkspacePolling({
    enabled: authenticated,
    intervalMs: 45000,
    onRefresh: refreshWorld,
  });

  useEffect(() => {
    if (!authenticated) return;
    const unsub = subscribeToLiveReports(() => {
      refreshWorld();
    });
    return unsub;
  }, [authenticated, refreshWorld]);

  // Synchronize ExplainPopup whenever scenario/sim or target changes
  useEffect(() => {
    if (!inspectTarget) return;
    const seq = ++explainSeqRef.current;
    const ctrl = new AbortController();
    fetchExplain(
      inspectTarget.lat,
      inspectTarget.lng,
      queryParams,
      inspectTarget.edgeId,
      ctrl.signal
    )
      .then((res) => {
        if (explainSeqRef.current === seq) setExplainData(res);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      });
    return () => ctrl.abort();
  }, [inspectTarget, queryParams]);

  const handleLogin = async (passcode: string) => {
    setAuthError(null);
    try {
      const res = await loginOperator(passcode, 'civic');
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
    setAuditData(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', window.location.pathname);
    }
  };

  const handleReportDecision = async (
    targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected'
  ) => {
    if (!selectedReport) return;
    if (targetStatus === 'rejected' && !verifyNote.trim()) {
      setToast({ msg: 'Please provide an operator reason before dismissing a report.', tone: 'error' });
      return;
    }
    try {
      const updated = await transitionCitizenReport(
        selectedReport.id,
        targetStatus,
        verifyNote.trim()
      );
      setReports((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      setSelectedReportId(updated.id);
      setVerifyNote('');
      setConfirmRejectOpen(false);
      setToast({
        msg: `Report updated cleanly (Evidence: ${updated.evidenceStatus.toUpperCase()} • Ops: ${updated.operationalStatus.toUpperCase()}).`,
        tone: 'success',
      });
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to persist evidence decision.',
        tone: 'error',
      });
    }
  };

  const handleIncidentTransition = async (
    incidentId: string,
    targetStatus: Exclude<IncidentStatus, 'new'>
  ) => {
    try {
      const updated = await transitionIncident(incidentId, {
        targetStatus,
        assignedTask: triageTask.trim() || undefined,
        operatorNotes: triageNote.trim() || undefined,
        observedFloodOutcome:
          targetStatus === 'resolved' || targetStatus === 'rejected'
            ? observedOutcome
            : null,
      });
      setIncidents((prev) => prev.map((i) => (i.id === updated.id ? updated : i)));
      setSelectedIncidentId(updated.id);
      setTriageNote('');
      setTriageTask('');
      setToast({ msg: `Incident ${updated.id} moved to ${targetStatus}.`, tone: 'success' });
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to update incident state.',
        tone: 'error',
      });
    }
  };

  const handleEscalateHotspot = async (spot: HotspotStatus) => {
    try {
      const inc = await createIncident({
        title: `Corridor Triage: ${spot.name}`,
        locationName: spot.name,
        ward: spot.ward,
        lat: spot.lat,
        lng: spot.lng,
        severity: spot.riskCategory,
        triggerReason: `Heuristic risk ${spot.riskScore.toFixed(0)}/100 • Quality: ${spot.dataQualityLevel}`,
        evidenceClassification:
          spot.evidenceStatus === 'verified' ||
          spot.evidenceStatus === 'corroborated' ||
          spot.evidenceStatus === 'reported'
            ? spot.evidenceStatus
            : 'predicted_risk',
        dataFreshness: telemetry?.provenance?.status || 'live',
      });
      setToast({ msg: `Incident ${inc.id} created from hotspot screening.`, tone: 'success' });
      setActiveTab('triage');
      setIncidents((prev) => [inc, ...prev.filter((i) => i.id !== inc.id)]);
      setSelectedIncidentId(inc.id);
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to create triage ticket.',
        tone: 'error',
      });
    }
  };

  const handleRunWhatIfCompare = async () => {
    setWhatIfBusy(true);
    try {
      const res = await compareWhatIfScenario({
        rainfallMmHr: sim.rainfallMmHr,
        rainfallDurationHours: sim.rainfallDurationHours,
        tideHeightM: sim.tideHeightM,
        drainageEfficiencyPct: sim.drainageEfficiencyPct,
        drainInterventionBoostPct: sim.drainInterventionBoostPct,
        offlineMode,
      });
      setWhatIfCompare(res);
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Scenario comparison failed.',
        tone: 'error',
      });
    } finally {
      setWhatIfBusy(false);
    }
  };

  const handleRecordPlaybookAssessment = async (
    act: CivicPlaybookAction,
    decision: 'reviewed' | 'simulated' | 'deferred'
  ) => {
    try {
      await recordPlaybookAssessment({
        actionId: act.id,
        ward: act.ward,
        targetLocation: act.targetLocation,
        decision,
        notes: playbookNotes[act.id] || `Operator marked recommendation ${decision}`,
      });
      setToast({
        msg: `Assessment recorded in audit log (${act.ward} • ${decision.toUpperCase()}).`,
        tone: 'success',
      });
      await refreshWorld();
    } catch (err) {
      setToast({
        msg: err instanceof Error ? err.message : 'Failed to save assessment.',
        tone: 'error',
      });
    }
  };

  const wardBreakdown = useMemo(() => {
    if (!riskGrid) return [];
    const byWard: Record<string, { sum: number; count: number; high: number }> = {};
    riskGrid.features.forEach((f) => {
      const w = f.properties.ward || 'Mumbai';
      byWard[w] ||= { sum: 0, count: 0, high: 0 };
      byWard[w].sum += f.properties.riskScore;
      byWard[w].count += 1;
      if (f.properties.riskScore >= 50) byWard[w].high += 1;
    });
    return Object.entries(byWard)
      .map(([ward, d]) => ({
        ward,
        avgRisk: d.sum / Math.max(1, d.count),
        segments: d.count,
        highSegments: d.high,
      }))
      .sort((a, b) => b.avgRisk - a.avgRisk);
  }, [riskGrid]);

  const filteredIncidents = useMemo(() => {
    const sevRank: Record<RiskCategory, number> = { severe: 4, high: 3, moderate: 2, low: 1 };
    const q = triageSearch.trim().toLowerCase();
    return incidents
      .filter((i) => (triageWardFilter === 'all' ? true : i.ward === triageWardFilter))
      .filter((i) => (triageStatusFilter === 'all' ? true : i.status === triageStatusFilter))
      .filter((i) =>
        !q
          ? true
          : i.title.toLowerCase().includes(q) ||
            i.locationName.toLowerCase().includes(q) ||
            i.ward.toLowerCase().includes(q)
      )
      .sort((a, b) =>
        triageSort === 'severity'
          ? sevRank[b.severity] - sevRank[a.severity]
          : b.updatedAt.localeCompare(a.updatedAt)
      );
  }, [incidents, triageWardFilter, triageStatusFilter, triageSearch, triageSort]);

  const navItems: OperatorNavItem[] = [
    { id: 'overview', label: 'City Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    {
      id: 'triage',
      label: 'Triage',
      icon: <ClipboardList className="w-4 h-4" />,
      badge: incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)).length,
    },
    {
      id: 'verification',
      label: 'Verification',
      icon: <CheckCircle2 className="w-4 h-4" />,
      badge: reports.filter((r) => r.evidenceStatus === 'reported' || r.evidenceStatus === 'corroborated').length,
    },
    { id: 'playbooks', label: 'Action Plans', icon: <Building2 className="w-4 h-4" /> },
    { id: 'whatif', label: 'What-If', icon: <FlaskConical className="w-4 h-4" /> },
    { id: 'rescue', label: 'Hazard Zones & Oversight', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'memory', label: 'Flood Memory', icon: <History className="w-4 h-4" /> },
    { id: 'audit', label: 'Audit & Access', icon: <ShieldCheck className="w-4 h-4" /> },
  ];

  const wardsInData = Array.from(new Set([...incidents.map((i) => i.ward), ...hotspots.map((h) => h.ward)]));

  return (
    <OperatorShell
      workspaceTitle="Civic & Hydro-Met Command"
      workspaceSubtitle="BMC / IMD Operations · Hydrology, IoT Sumps & Hazard Zone Oversight"
      navItems={navItems}
      activeTab={activeTab}
      onSelectTab={(id) => setActiveTab(id as CivicTab)}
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
      workspaceNotificationScope="civic"
      onNavigateNotification={(item: InAppNotificationItem) => {
        if (item.incidentId) {
          setSelectedIncidentId(item.incidentId);
          setActiveTab('triage');
        } else if (item.reportId) {
          setSelectedReportId(item.reportId);
          setActiveTab('verification');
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
          {/* 1. CITY OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              <SectionHeader
                title="Greater Mumbai Civic Screening Overview"
                subtitle="Arterial-backbone coverage only (1,183 nodes / 1,968 edges). Local stormwater drain capacity is unmapped."
              />

              <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />

              <div className="rounded-xl border border-[#DCE4E9] bg-white p-3.5 text-xs text-[#627586]">
                <strong className="text-[#102A43]">Geographic Coverage Disclosure:</strong> Mapped arterial corridors only ({riskGrid?.summary.uncertainDrainageSegments ?? 1968} corridors with unknown underground drainage capacity). Metrics reflect screened arterial segments, not citywide residential lane saturation.
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <MetricCard
                  label="Mean Arterial Risk"
                  value={riskGrid ? `${riskGrid.summary.avgRiskScore}/100` : '—'}
                  subtext={`${riskGrid?.summary.observedOrCorroboratedSegments ?? 0} observed corridors`}
                  tone="teal"
                />
                <MetricCard
                  label="Citizen Reports Pending Review"
                  value={`${reports.filter((r) => r.evidenceStatus !== 'verified').length}`}
                  subtext={`${reports.filter((r) => r.evidenceStatus === 'corroborated').length} multi-report corroborated`}
                  tone="amber"
                />
                <MetricCard
                  label="Active Triage Tickets"
                  value={`${incidents.filter((i) => !['resolved', 'rejected'].includes(i.status)).length}`}
                  subtext="Manually promoted / reported incidents"
                  tone="coral"
                />
                <MetricCard
                  label="Historical Reference Records"
                  value={`${archiveEvents.length}`}
                  subtext="Unverified literature/reference log"
                />
              </div>

              {/* Real-Time Emergency Response Summary (Macro Oversight Only) */}
              {(() => {
                const zones = rescueState?.emergencyZones ?? [];
                const activeZonesCount =
                  rescueState?.tacticalSummary?.activeZonesCount ??
                  zones.filter((z) => z.status === 'ACTIVE').length;
                const unitsDeployedCount =
                  rescueState?.tacticalSummary?.unitsDeployedCount ??
                  (rescueState?.volunteers ?? []).filter((v) => v.status === 'ASSIGNED').length;
                const rescuesCompleted =
                  rescueState?.tacticalSummary?.rescuedSafeCount ??
                  (rescueState?.sosRequests ?? []).filter((s) => s.status === 'RESCUED_SAFE').length;
                const inboundByWard = rescueState?.tacticalSummary?.inboundByWard ?? {};
                const wardSummaryText =
                  Object.keys(inboundByWard).length > 0
                    ? Object.entries(inboundByWard)
                        .map(([w, c]) => `${w}: ${c}`)
                        .join(' · ')
                    : 'No inbound SOS tickets';
                const topSpike =
                  sensors.length > 0 ? [...sensors].sort((a, b) => b.depthCm - a.depthCm)[0] : null;

                return (
                  <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#102A43]">
                          Emergency Response Summary (Read-Only Macro Awareness)
                        </h3>
                        <p className="text-[11px] text-[#627586]">
                          Live tactical life-safety telemetry synced from Emergency Tactical Dispatch. Unit assignment is restricted to Emergency Dispatch.
                        </p>
                      </div>
                      {topSpike && (
                        <button
                          type="button"
                          onClick={async () => {
                            await createEmergencyZone({
                              name: `${topSpike.locationName} Hazard Zone`,
                              ward: 'F/S',
                              centerLat: topSpike.lat,
                              centerLng: topSpike.lng,
                              radiusMeters: 800,
                              severity: topSpike.depthCm >= 50 ? 'critical' : 'high',
                              depthCm: Math.round(topSpike.depthCm),
                              source: 'iot_sensor_spike',
                              instructions: `Active Waterlogging Zone (${Math.round(topSpike.depthCm)} cm) declared from IoT sump spike.`,
                            });
                            const next = await fetchRescueState();
                            setRescueState(next);
                            setToast({
                              msg: `Hazard Zone declared from ${topSpike.locationName} (${Math.round(topSpike.depthCm)} cm).`,
                              tone: 'success',
                            });
                          }}
                          className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Declare Hazard Zone from Sensor Spike ({Math.round(topSpike.depthCm)} cm)
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                        <div className="text-[11px] text-rose-700 font-semibold">Total Active Zones</div>
                        <div className="text-lg font-bold text-rose-900 font-mono">{activeZonesCount}</div>
                      </div>
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                        <div className="text-[11px] text-amber-800 font-semibold">Inbound SOS Volume by Ward</div>
                        <div className="text-xs font-bold text-amber-950 mt-0.5">{wardSummaryText}</div>
                      </div>
                      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-3">
                        <div className="text-[11px] text-blue-700 font-semibold">Active Field Deployments</div>
                        <div className="text-lg font-bold text-blue-900 font-mono">{unitsDeployedCount}</div>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                        <div className="text-[11px] text-emerald-800 font-semibold">Rescues Completed</div>
                        <div className="text-lg font-bold text-emerald-900 font-mono">{rescuesCompleted}</div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-6 rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
                  <h3 className="text-base font-semibold text-[#102A43]">
                    Ward-Level Arterial Screening Summary
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#DCE4E9] text-[#627586] uppercase">
                        <tr>
                          <th className="py-2 pr-3">Ward</th>
                          <th className="py-2 pr-3">Mean Risk Index</th>
                          <th className="py-2 pr-3">High Risk (≥50)</th>
                          <th className="py-2">Segments</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE4E9]">
                        {wardBreakdown.slice(0, 10).map((w) => (
                          <tr key={w.ward}>
                            <td className="py-2 pr-3 font-semibold text-[#102A43]">Ward {w.ward}</td>
                            <td className="py-2 pr-3 font-mono tabular-nums">
                              {w.avgRisk.toFixed(1)}/100
                            </td>
                            <td className="py-2 pr-3 font-mono tabular-nums">{w.highSegments}</td>
                            <td className="py-2 font-mono tabular-nums text-[#627586]">
                              {w.segments}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="lg:col-span-6 rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-base font-semibold text-[#102A43]">
                      Elevated Screening Corridors (Promote Manually)
                    </h3>
                    <StatusBadge tone="modelled" label="FORECAST ONLY" />
                  </div>
                  <div className="space-y-2">
                    {hotspots.slice(0, 5).map((spot) => (
                      <div
                        key={spot.id}
                        className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="text-sm font-semibold text-[#102A43]">{spot.name}</div>
                          <div className="text-xs text-[#627586] font-mono tabular-nums">
                            Ward {spot.ward} • Risk {spot.riskScore.toFixed(0)}/100 • Quality{' '}
                            {spot.dataQualityLevel.toUpperCase()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleEscalateHotspot(spot)}
                          className="shrink-0 rounded-lg border border-[#102A43] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#102A43] hover:bg-[#102A43] hover:text-white"
                        >
                          Promote Triage
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. TRIAGE */}
          {activeTab === 'triage' && (
            <div className="space-y-4">
              <SectionHeader
                title="Civic Incident Triage Queue"
                subtitle="Review incoming corroborated conditions, assign investigations, and persist transitions without overwriting forecast predictions."
              />

              <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm flex flex-wrap gap-3 items-center">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-4 h-4 text-[#627586] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={triageSearch}
                    onChange={(e) => setTriageSearch(e.target.value)}
                    placeholder="Search corridor, ward, or incident title..."
                    className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] pl-9 pr-3 py-2 text-sm outline-none focus:border-[#176B70]"
                  />
                </div>
                <select
                  value={triageWardFilter}
                  onChange={(e) => setTriageWardFilter(e.target.value)}
                  className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-xs font-semibold"
                >
                  <option value="all">All Wards</option>
                  {wardsInData.map((w) => (
                    <option key={w} value={w}>
                      Ward {w}
                    </option>
                  ))}
                </select>
                <select
                  value={triageStatusFilter}
                  onChange={(e) => setTriageStatusFilter(e.target.value)}
                  className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-xs font-semibold"
                >
                  <option value="all">All Workflow States</option>
                  {(['new', 'reviewing', 'acknowledged', 'assigned', 'in_progress', 'resolved', 'rejected'] as IncidentStatus[]).map((st) => (
                    <option key={st} value={st}>
                      {st.replace('_', ' ')}
                    </option>
                  ))}
                </select>
                <select
                  value={triageSort}
                  onChange={(e) => setTriageSort(e.target.value as 'newest' | 'severity')}
                  className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-xs font-semibold"
                >
                  <option value="newest">Sort: Newest Updated</option>
                  <option value="severity">Sort: Highest Severity</option>
                </select>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-6 space-y-2.5">
                  {filteredIncidents.length === 0 ? (
                    <EmptyState
                      title="No incidents in current filter"
                      description="Use Overview to manually promote elevated hotspots or inspect citizen submissions in Verification."
                    />
                  ) : (
                    filteredIncidents.map((inc) => (
                      <button
                        key={inc.id}
                        type="button"
                        onClick={() => setSelectedIncidentId(inc.id)}
                        className={`w-full text-left rounded-2xl border bg-white p-4 shadow-sm space-y-2 ${
                          selectedIncident?.id === inc.id
                            ? 'border-[#176B70] ring-1 ring-[#176B70]'
                            : 'border-[#DCE4E9]'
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
                      </button>
                    ))
                  )}
                </div>

                <div className="lg:col-span-6">
                  {selectedIncident ? (
                    <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-4">
                      <div className="flex justify-between items-start gap-2 border-b border-[#DCE4E9] pb-3">
                        <div>
                          <div className="text-xs font-mono text-[#627586]">
                            {selectedIncident.id} • Ward {selectedIncident.ward}
                          </div>
                          <h3 className="text-lg font-bold text-[#102A43]">
                            {selectedIncident.title}
                          </h3>
                        </div>
                        <StatusBadge
                          tone={evidenceToBadgeTone(selectedIncident.evidenceClassification)}
                        />
                      </div>

                      <div className="text-sm text-[#172B3A]">
                        <strong>Reason:</strong> {selectedIncident.triggerReason}
                      </div>

                      {VALID_INCIDENT_NEXT[selectedIncident.status].length > 0 && (
                        <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-4 space-y-3">
                          <div className="text-xs font-semibold text-[#102A43]">
                            Triage Transition
                          </div>
                          <input
                            type="text"
                            placeholder="Investigation task / field note..."
                            value={triageTask}
                            onChange={(e) => setTriageTask(e.target.value)}
                            className="w-full rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs"
                          />
                          <textarea
                            rows={2}
                            placeholder="Operator reasoning / audit note..."
                            value={triageNote}
                            onChange={(e) => setTriageNote(e.target.value)}
                            className="w-full rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs"
                          />
                          <label className="inline-flex items-center gap-2 text-xs text-[#172B3A]">
                            <input
                              type="checkbox"
                              checked={observedOutcome}
                              onChange={(e) => setObservedOutcome(e.target.checked)}
                            />
                            <span>Record confirmed flood occurred (if resolving/closing)</span>
                          </label>
                    <div className="flex flex-wrap gap-2">
                            {VALID_INCIDENT_NEXT[selectedIncident.status].map((st) => (
                              <button
                                key={st}
                                type="button"
                                onClick={() => handleIncidentTransition(selectedIncident.id, st)}
                                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize text-white ${
                                  st === 'rejected'
                                    ? 'bg-[#C65B50]'
                                    : st === 'resolved'
                                    ? 'bg-[#176B70]'
                                    : 'bg-[#102A43]'
                                }`}
                              >
                                {st.replace('_', ' ')}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="space-y-1.5 border-t border-[#DCE4E9] pt-3">
                        <div className="text-xs font-semibold text-[#627586] uppercase">
                          Status Timeline
                        </div>
                        {selectedIncident.statusHistory.map((h, idx) => (
                          <div key={idx} className="text-xs rounded-lg bg-[#F8FAFB] p-2 border border-[#DCE4E9]">
                            <span className="font-mono font-bold uppercase text-[#102A43]">{h.status}</span>
                            {' • '}
                            <span className="text-[#627586]">{formatRelativeIstTime(h.timestamp)}</span>
                            {h.notes && <div className="text-[#627586] mt-0.5">{h.notes}</div>}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      title="Select an incident to triage"
                      description="Select an item from the queue to inspect status history and apply backend-validated workflow actions."
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 3. VERIFICATION WORKSPACE */}
          {activeTab === 'verification' && (
            <div className="space-y-5">
              <SectionHeader
                title="Evidence Review & Verification"
                subtitle="Evidence truth (Reported → Corroborated → Operator Verified / Dismissed) is kept strictly distinct from Operational Status (Active / Resolved)."
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 space-y-2.5">
                  {reports.length === 0 ? (
                    <EmptyState
                      title="No citizen reports to verify"
                      description="Active resident submissions will appear here for independent corroboration or operator verification."
                    />
                  ) : (
                    reports.map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setSelectedReportId(r.id)}
                        className={`w-full text-left rounded-2xl border bg-white p-3.5 shadow-sm space-y-1.5 ${
                          selectedReport?.id === r.id
                            ? 'border-[#176B70] ring-1 ring-[#176B70]'
                            : 'border-[#DCE4E9]'
                        }`}
                      >
                        <div className="flex justify-between items-start gap-2">
                          <span className="text-sm font-semibold text-[#102A43]">
                            {r.locationName}
                          </span>
                          <StatusBadge tone={evidenceToBadgeTone(r.evidenceStatus)} />
                        </div>
                        <div className="text-xs text-[#627586] font-mono tabular-nums">
                          Ward {r.ward} •{' '}
                          {r.depthUnknown || r.reportedDepthCm === null
                            ? 'Depth unknown'
                            : `~${r.reportedDepthCm} cm (citizen est.)`}{' '}
                          • {formatRelativeIstTime(r.createdAt)}
                        </div>
                      </button>
                    ))
                  )}
                </div>

                <div className="lg:col-span-7 space-y-4">
                  {selectedReport ? (
                    <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#DCE4E9] pb-3">
                        <div>
                          <div className="text-xs font-mono text-[#627586]">
                            Report {selectedReport.id.slice(0, 10)} • Ward {selectedReport.ward} ({selectedReport.lat.toFixed(4)}, {selectedReport.lng.toFixed(4)}) • {selectedReport.reporterName || 'Anonymous Citizen'}
                          </div>
                          <h3 className="text-lg font-bold text-[#102A43]">
                            {selectedReport.locationName}
                          </h3>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <StatusBadge tone={evidenceToBadgeTone(selectedReport.evidenceStatus)} />
                          <StatusBadge
                            tone={selectedReport.operationalStatus === 'resolved' ? 'resolved' : 'modelled'}
                            label={`OPS: ${selectedReport.operationalStatus.toUpperCase()}`}
                          />
                        </div>
                      </div>

                      <p className="text-sm text-[#172B3A] leading-relaxed">
                        {selectedReport.description}
                      </p>

                      {selectedReport.photoUrl && (
                        <div className="space-y-1">
                          <div className="text-xs font-semibold text-[#627586]">
                            Submitted Photo (EXIF metadata stripped server-side)
                          </div>
                          <img
                            src={selectedReport.photoUrl}
                            alt="Citizen evidence attachment"
                            className="w-full max-h-52 object-cover rounded-xl border border-[#DCE4E9]"
                          />
                        </div>
                      )}

                      {selectedReport.corroborationReason && (
                        <div className="rounded-xl border border-[#D97706]/35 bg-[#FEF3C7]/70 p-3 text-xs text-[#92400E]">
                          <strong>Corroboration Basis:</strong> {selectedReport.corroborationReason}
                        </div>
                      )}

                      {(() => {
                        const breakdown = selectedReport.trustBreakdown ?? {
                          zoneConsensusPts: selectedReport.evidenceStatus === 'verified' ? 26 : 8,
                          photoIntegrityPts: 10,
                          crossSignalPts: 10,
                        };
                        const flags = selectedReport.trustFlags ?? [];
                        const FLAG_LABELS: Record<string, string> = {
                          DUPLICATE_PHOTO_DETECTED: 'Duplicate Photo Blocked',
                          DRY_WEATHER_MISMATCH: 'Dry Weather Mismatch',
                          CROWD_CORROBORATED: 'Crowd Corroborated',
                          LIVE_CAMERA_CAPTURE: 'Live Camera Capture',
                          AI_GENERATED_SUSPECTED: 'Suspected AI Image',
                        };
                        const forensics = selectedReport.aiForensics;
                        return (
                          <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#102A43]">
                                Multi-Signal Trust Breakdown
                              </span>
                              <span className="font-mono font-bold text-[#0D9488]">
                                Score {selectedReport.trustScore ?? 28}/100
                              </span>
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

                      <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-4 space-y-3">
                        <label className="block text-xs font-semibold text-[#102A43]">
                          Operator Verification Reason / Audit Note (Mandatory to Dismiss)
                        </label>
                        <textarea
                          rows={2}
                          value={verifyNote}
                          onChange={(e) => setVerifyNote(e.target.value)}
                          placeholder="e.g. Confirmed via traffic patrol / Duplicate false pin / Cleared at outfall..."
                          className="w-full rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs outline-none focus:border-[#176B70]"
                        />
                    <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleReportDecision('verified')}
                            className="rounded-lg bg-[#C65B50] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#A8483E]"
                          >
                            Verify Observation
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReportDecision('corroborated')}
                            className="rounded-lg bg-[#D69A35] px-3.5 py-2 text-xs font-semibold text-[#102A43]"
                          >
                            Mark Corroborated
                          </button>
                          <button
                            type="button"
                            onClick={() => handleReportDecision('resolved')}
                            className="rounded-lg bg-[#176B70] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#115256]"
                          >
                            Mark Corridor Resolved
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRejectOpen(true)}
                            className="rounded-lg border border-[#C65B50] bg-white px-3.5 py-2 text-xs font-semibold text-[#8A2E25] hover:bg-[#FCEBE9]"
                          >
                            Reject With Reason
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <EmptyState
                      title="Select a citizen submission"
                      description="Choose a report on the left to inspect depth claims, photos, corroboration context, and make a persisted verification decision."
                    />
                  )}

                  {/* Isolated Simulated Virtual Sensor Sandbox */}
                  <div className="rounded-2xl border border-[var(--fg-info)]/35 bg-[var(--fg-info-tint)] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-[#4C1D95] flex items-center gap-2">
                        <Radio className="w-4 h-4" />
                        <span>Simulated Virtual Sensor Testbed (Quarantined)</span>
                      </div>
                      <StatusBadge tone="simulated" label="SIMULATED ONLY" />
                    </div>
                    <p className="text-xs text-[#5B21B6]">
                      Simulated gauges create temporary SIMULATED_SCENARIO_CORRELATION overlays only. They never promote citizen evidence states.
                    </p>
                    <VirtualIoTSensorPanel
                      activeSensors={sensors}
                      onTriggerReading={async (reading) => {
                        await ingestSimulatedSensor({
                          deviceId: reading.deviceId,
                          locationName: reading.locationName,
                          lat: reading.lat,
                          lng: reading.lng,
                          depthCm: reading.depthCm,
                          thresholdCm: 25,
                        });
                        await refreshWorld();
                      }}
                      onClearAll={async () => {
                        await clearSimulatedSensors();
                        setSensors([]);
                        setSimCorrelations([]);
                        setToast({
                          msg: 'Cleared all simulated IoT readings',
                          tone: 'info',
                        });
                        await refreshWorld();
                      }}
                    />
                    {simCorrelations.length > 0 && (
                      <div className="text-xs text-[#4C1D95] space-y-1">
                        {simCorrelations.map((c, idx) => (
                          <div key={idx} className="rounded bg-white/80 px-2.5 py-1.5 border border-[var(--fg-info)]/25">
                            <strong>{c.classification}:</strong> {c.note}
                          </div>
                        ))}
                      </div>
                    )}
                    {sensors.length > 0 && (() => {
                      const topSpike = [...sensors].sort((a, b) => b.depthCm - a.depthCm)[0];
                      return (
                        <button
                          type="button"
                          onClick={async () => {
                            await createEmergencyZone({
                              name: `${topSpike.locationName} Hazard Zone`,
                              ward: 'F/S',
                              centerLat: topSpike.lat,
                              centerLng: topSpike.lng,
                              radiusMeters: 800,
                              severity: topSpike.depthCm >= 50 ? 'critical' : 'high',
                              depthCm: Math.round(topSpike.depthCm),
                              source: 'iot_sensor_spike',
                              instructions: `Active Waterlogging Zone (${Math.round(topSpike.depthCm)} cm) declared from IoT sump spike.`,
                            });
                            const next = await fetchRescueState();
                            setRescueState(next);
                            setToast({
                              msg: `Shared Danger Zone declared from ${topSpike.locationName} (${Math.round(topSpike.depthCm)} cm).`,
                              tone: 'success',
                            });
                          }}
                          className="rounded-lg bg-rose-600 hover:bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Declare Hazard Zone from Sensor Spike ({topSpike.locationName} · {Math.round(topSpike.depthCm)} cm)
                        </button>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. ACTION PLANS */}
          {activeTab === 'playbooks' && (
            <div className="space-y-5">
              <SectionHeader
                title="Civic Action Plan Recommendations"
                subtitle="Decision-support suggestions only — labelled RECOMMENDED — SIMULATED. Does not control pumps, traffic gates, or field teams."
              />

              {playbook ? (
                <>
                  <div className="rounded-xl border border-[var(--fg-info)]/35 bg-[var(--fg-info-tint)] px-4 py-3 text-xs text-[var(--fg-info-ink)] font-medium">
                    {playbook.disclaimer}
                  </div>

                  <div className="flex flex-wrap gap-2 items-center">
                    <span className="text-xs font-semibold text-[#627586]">Filter Ward:</span>
                    <button
                      type="button"
                      onClick={() => setPlaybookWardFilter('all')}
                      className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                        playbookWardFilter === 'all'
                          ? 'bg-[#102A43] text-white border-[#102A43]'
                          : 'bg-white text-[#627586] border-[#DCE4E9]'
                      }`}
                    >
                      All Wards
                    </button>
                    {Array.from(new Set(playbook.actions.map((a) => a.ward))).map((w) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => setPlaybookWardFilter(w)}
                        className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                          playbookWardFilter === w
                            ? 'bg-[#102A43] text-white border-[#102A43]'
                            : 'bg-white text-[#627586] border-[#DCE4E9]'
                        }`}
                      >
                        Ward {w}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-3">
                    {playbook.actions
                      .filter((a) => (playbookWardFilter === 'all' ? true : a.ward === playbookWardFilter))
                      .map((act) => (
                        <div
                          key={act.id}
                          className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="rounded bg-[#102A43] px-2 py-0.5 font-mono text-xs font-bold text-white">
                                  {act.priority} • Ward {act.ward}
                                </span>
                                <StatusBadge tone="simulated" label="RECOMMENDED — SIMULATED" />
                              </div>
                              <h3 className="text-base font-semibold text-[#102A43] mt-1">
                                {act.title}
                              </h3>
                              <div className="text-xs text-[#627586]">{act.targetLocation}</div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-[#F8FAFB] rounded-xl p-3 border border-[#DCE4E9]">
                            <div>
                              <strong className="text-[#102A43]">Trigger Rule:</strong> {act.triggerRule}
                            </div>
                            <div>
                              <strong className="text-[#102A43]">Supporting Evidence:</strong>{' '}
                              {act.supportingEvidence}
                            </div>
                            <div>
                              <strong className="text-[#102A43]">Suggested Option:</strong>{' '}
                              {act.recommendedUnits}
                            </div>
                            <div>
                              <strong className="text-[#102A43]">Metric Context:</strong>{' '}
                              {act.triggerMetric}
                            </div>
                          </div>

                          <div className="flex flex-wrap gap-2 items-center">
                            <input
                              type="text"
                              value={playbookNotes[act.id] || ''}
                              onChange={(e) =>
                                setPlaybookNotes((p) => ({ ...p, [act.id]: e.target.value }))
                              }
                              placeholder="Record operator assessment note..."
                              className="flex-1 min-w-[200px] rounded-lg border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-1.5 text-xs outline-none focus:border-[#176B70]"
                            />
                            <button
                              type="button"
                              onClick={() => handleRecordPlaybookAssessment(act, 'reviewed')}
                              className="rounded-lg bg-[#176B70] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#115256]"
                            >
                              Record Operator Assessment
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveTab('whatif')}
                              className="rounded-lg border border-[var(--fg-info)]/40 bg-[var(--fg-info-tint)] px-3 py-1.5 text-xs font-semibold text-[var(--fg-info-ink)]"
                            >
                              Simulate Response in What-If
                            </button>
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

          {/* 5. WHAT-IF SIMULATOR */}
          {activeTab === 'whatif' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[var(--fg-info)]/40 bg-[var(--fg-info-tint)] px-4 py-3 text-sm font-semibold text-[var(--fg-info-ink)] flex flex-wrap items-center justify-between gap-2">
                <span>SIMULATED SCENARIO — NOT A LIVE OBSERVATION</span>
                <span className="text-xs font-normal">
                  All parameters below synchronize across scenario comparison, map corridors, and ExplainPopup.
                </span>
              </div>

              <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 space-y-4">
                  {/* Prescriptive Dewatering Pump Allocator */}
                  <div className="rounded-2xl border border-indigo-200 bg-white p-4 shadow-sm space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#102A43]">
                        Prescriptive Dewatering Pump Allocator
                      </h3>
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[10px] font-bold text-indigo-700 border border-indigo-200">
                        RECOMMENDED · SIMULATED OPTIMISATION
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#475569]">
                        Simulated Mobile Pumps:
                      </span>
                      <div className="flex gap-1">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => setPumpCount(n)}
                            className={`min-h-[36px] min-w-[36px] rounded-lg text-xs font-mono font-bold border ${
                              pumpCount === n
                                ? 'bg-indigo-600 text-white border-indigo-600'
                                : 'bg-[#F8FAFB] text-[#334155] border-[#DCE4E9]'
                            }`}
                          >
                            {n}
                          </button>
                        ))}
                      </div>
                    </div>

                    <MotionButton
                      type="button"
                      variant="primary"
                      loading={pumpLoading}
                      trailingArrow
                      onClick={async () => {
                        setPumpLoading(true);
                        let timeoutId: number | undefined;
                        let rain = sim.rainfallMmHr;
                        let tide = sim.tideHeightM;
                        try {
                          if (rain < 15) {
                            rain = 65;
                            tide = 4.25;
                            setSim((s) => ({
                              ...s,
                              enabled: true,
                              rainfallMmHr: 65,
                              tideHeightM: 4.25,
                            }));
                            setPumpAutoNotice(
                              'Live rain is < 15 mm/hr — auto-applied 65 mm/hr Heavy Monsoon + 4.25 m tide stress-test'
                            );
                            compareWhatIfScenario({
                              rainfallMmHr: rain,
                              rainfallDurationHours: sim.rainfallDurationHours,
                              tideHeightM: tide,
                              drainageEfficiencyPct: sim.drainageEfficiencyPct,
                              drainInterventionBoostPct: sim.drainInterventionBoostPct,
                              offlineMode,
                            })
                              .then(setWhatIfCompare)
                              .catch(() => {});
                          } else {
                            setPumpAutoNotice(null);
                          }

                          const timeoutPromise = new Promise<never>((_, reject) => {
                            timeoutId = window.setTimeout(
                              () => reject(new Error('Pump optimizer request timed out after 12s')),
                              12000
                            );
                          });

                          const res = await Promise.race([
                            simulatePumpAllocation({
                              pumpCount,
                              rainfallIntensityMmHr: rain,
                              durationHours: sim.rainfallDurationHours,
                              tideMeters: tide,
                              drainageEfficiencyPct: sim.drainageEfficiencyPct,
                            }),
                            timeoutPromise,
                          ]);
                          setPumpResult(res);
                        } catch {
                          const sorted = [...hotspots]
                            .sort((a, b) => b.riskScore - a.riskScore)
                            .slice(0, pumpCount);
                          const recommendedJunctions = sorted.map((h) => {
                            const currentRisk = Math.min(98, Math.max(Math.round(h.riskScore), Math.round(rain * 0.72 + (tide >= 4.2 ? 18 : 6))));
                            const riskDropPts = Math.max(12, Math.min(34, Math.round(currentRisk * 0.34)));
                            const projectedRisk = Math.max(8, currentRisk - riskDropPts);
                            return {
                              name: h.name,
                              ward: h.ward,
                              lat: h.lat,
                              lon: h.lng,
                              currentRisk,
                              projectedRisk,
                              riskDropPts,
                              nearbyHospitalsCount: 1,
                            };
                          });
                          const meanRiskDropPts =
                            recommendedJunctions.length > 0
                              ? Math.round(
                                  recommendedJunctions.reduce((acc, j) => acc + j.riskDropPts, 0) /
                                    recommendedJunctions.length
                                )
                              : 0;
                          setPumpResult({
                            isSimulated: true,
                            label: 'Client-Side Top-K Fallback (Simulated)',
                            pumpCount,
                            recommendedJunctions,
                            segmentsRelieved: recommendedJunctions.length * 3,
                            meanRiskDropPts,
                            hospitalApproachesImproved: recommendedJunctions.reduce(
                              (acc, j) => acc + (j.nearbyHospitalsCount > 0 ? 1 : 0),
                              0
                            ),
                          } as PumpAllocationResult);
                          setToast({
                            msg: 'Pump optimizer API timed out/unavailable — showing deterministic Top-K fallback.',
                            tone: 'info',
                          });
                        } finally {
                          window.clearTimeout(timeoutId);
                          setPumpLoading(false);
                        }
                      }}
                      className="w-full"
                    >
                      Run Pump Optimizer
                    </MotionButton>

                    {pumpAutoNotice && (
                      <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-[11px] font-medium text-indigo-800">
                        {pumpAutoNotice}
                      </div>
                    )}

                    {pumpResult && (
                      <div className="space-y-3 pt-2 border-t border-[#DCE4E9]">
                        <div className="grid grid-cols-3 gap-2 text-center">
                          <div className="rounded-xl bg-indigo-50/70 p-2">
                            <div className="font-mono text-base font-bold text-indigo-900">
                              {pumpResult.segmentsRelieved}
                            </div>
                            <div className="text-[10px] text-indigo-700">Segments Relieved</div>
                          </div>
                          <div className="rounded-xl bg-indigo-50/70 p-2">
                            <div className="font-mono text-base font-bold text-indigo-900">
                              -{pumpResult.meanRiskDropPts}
                            </div>
                            <div className="text-[10px] text-indigo-700">Mean Risk Drop</div>
                          </div>
                          <div className="rounded-xl bg-indigo-50/70 p-2">
                            <div className="font-mono text-base font-bold text-indigo-900">
                              {pumpResult.hospitalApproachesImproved}
                            </div>
                            <div className="text-[10px] text-indigo-700">Hospitals Helped</div>
                          </div>
                        </div>

                        <div className="space-y-2">
                          {pumpResult.recommendedJunctions.map((j, idx) => (
                            <div
                              key={`${j.name}-${j.ward}`}
                              className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2.5 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#102A43] truncate">
                                    <span className="font-mono text-indigo-700 mr-1.5">P{idx + 1}</span>
                                    {j.name}
                                  </div>
                                  <div className="text-[11px] text-[#627586]">
                                    Ward {j.ward} · {j.nearbyHospitalsCount} nearby hospital(s)
                                  </div>
                                </div>
                                <div className="text-right font-mono shrink-0">
                                  <div className="font-bold text-[#059669]">-{j.riskDropPts} pts</div>
                                  <div className="text-[10px] text-[#627586]">
                                    {j.currentRisk} → {j.projectedRisk}
                                  </div>
                                </div>
                              </div>
                              <div className="space-y-1">
                                <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                  <div
                                    className="h-full bg-red-400"
                                    style={{ width: `${Math.min(100, j.currentRisk)}%` }}
                                  />
                                </div>
                                <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                                  <div
                                    className="h-full bg-teal-600 transition-all duration-300"
                                    style={{ width: `${Math.min(100, j.projectedRisk)}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3.5">
                    <div className="flex justify-between items-center">
                      <h3 className="text-base font-semibold text-[#102A43]">
                        Hypothetical Storm Controls
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setSim((s) => ({
                            ...s,
                            enabled: false,
                            drainInterventionBoostPct: 0,
                          }));
                          setWhatIfCompare(null);
                        }}
                        className="text-xs font-semibold text-[#176B70] hover:underline"
                      >
                        Reset to Live/Baseline
                      </button>
                    </div>

                    {/* 3 One-Click Storm Presets */}
                    <div className="flex flex-wrap gap-1.5">
                      {[
                        { label: 'Moderate (35 mm/h)', rain: 35, tide: 3.2 },
                        { label: 'Heavy Monsoon (65 mm/h)', rain: 65, tide: 3.6 },
                        { label: 'Extreme Cloudburst (125 mm/h · 4.4m Tide)', rain: 125, tide: 4.4 },
                      ].map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            setSim((s) => ({
                              ...s,
                              enabled: true,
                              rainfallMmHr: preset.rain,
                              tideHeightM: preset.tide,
                            }))
                          }
                          className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-100 transition-colors"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <div className="flex justify-between font-medium">
                          <span>Rainfall Intensity</span>
                          <span className="font-mono font-bold tabular-nums">
                            {sim.rainfallMmHr} mm/hr
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={200}
                          step={5}
                          value={sim.rainfallMmHr}
                          onChange={(e) =>
                            setSim({ ...sim, enabled: true, rainfallMmHr: Number(e.target.value) })
                          }
                          className="w-full urban-slider mt-1"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between font-medium">
                          <span>Scenario Duration Window</span>
                          <span className="font-mono font-bold tabular-nums">
                            {sim.rainfallDurationHours} hrs
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={12}
                          step={0.5}
                          value={sim.rainfallDurationHours}
                          onChange={(e) =>
                            setSim({
                              ...sim,
                              enabled: true,
                              rainfallDurationHours: Number(e.target.value),
                            })
                          }
                          className="w-full urban-slider mt-1"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between font-medium">
                          <span>Coastal Sea-Level Context (Hypothetical Scenario Parameter)</span>
                          <span className="font-mono font-bold tabular-nums">
                            {sim.tideHeightM.toFixed(2)} m
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1.0}
                          max={5.2}
                          step={0.05}
                          value={sim.tideHeightM}
                          onChange={(e) =>
                            setSim({ ...sim, enabled: true, tideHeightM: Number(e.target.value) })
                          }
                          className="w-full urban-slider mt-1"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between font-medium">
                          <span>Drainage Efficiency Baseline</span>
                          <span className="font-mono font-bold tabular-nums">
                            {sim.drainageEfficiencyPct}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={30}
                          max={100}
                          step={5}
                          value={sim.drainageEfficiencyPct}
                          onChange={(e) =>
                            setSim({
                              ...sim,
                              enabled: true,
                              drainageEfficiencyPct: Number(e.target.value),
                            })
                          }
                          className="w-full urban-slider mt-1"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between font-medium text-[#5B21B6]">
                          <span>Hypothetical Intervention Boost (Simulated)</span>
                          <span className="font-mono font-bold tabular-nums">
                            +{sim.drainInterventionBoostPct}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={40}
                          step={5}
                          value={sim.drainInterventionBoostPct}
                          onChange={(e) =>
                            setSim({
                              ...sim,
                              enabled: true,
                              drainInterventionBoostPct: Number(e.target.value),
                            })
                          }
                          className="w-full urban-slider mt-1"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={whatIfBusy}
                      onClick={handleRunWhatIfCompare}
                      className="w-full rounded-xl bg-[var(--fg-info)] py-2.5 text-sm font-semibold text-white hover:bg-[#5B21B6] inline-flex items-center justify-center gap-2"
                    >
                      <GitCompareArrows className="w-4 h-4" />
                      <span>
                        {whatIfBusy ? 'Running Baseline vs Scenario...' : 'Compare Baseline vs Scenario'}
                      </span>
                    </button>
                  </div>

                  {whatIfCompare && (
                    <div className="rounded-2xl border border-[#6D28D9]/35 bg-white p-4 shadow-sm space-y-3 text-xs">
                      <div className="font-semibold text-[#4C1D95]">
                        Baseline vs Scenario Delta (Simulated Output)
                      </div>
                      <div className="grid grid-cols-2 gap-2 font-mono tabular-nums">
                        <div className="rounded-xl bg-[#F8FAFB] p-2.5 border border-[#DCE4E9]">
                          <div className="text-[#627586]">Avg Risk Delta</div>
                          <div className="text-base font-bold text-[#102A43]">
                            {whatIfCompare.delta.avgRiskDelta > 0 ? '+' : ''}
                            {whatIfCompare.delta.avgRiskDelta} pts
                          </div>
                        </div>
                        <div className="rounded-xl bg-[#F8FAFB] p-2.5 border border-[#DCE4E9]">
                          <div className="text-[#627586]">Elevated Segs Delta</div>
                          <div className="text-base font-bold text-[#102A43]">
                            {whatIfCompare.delta.highRiskSegmentsDelta > 0 ? '+' : ''}
                            {whatIfCompare.delta.highRiskSegmentsDelta}
                          </div>
                        </div>
                      </div>
                      <ul className="space-y-1 text-[#627586]">
                        {whatIfCompare.variablesChanged.map((v, i) => (
                          <li key={i}>• {v}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="lg:col-span-7 space-y-3">
                  <div className="h-[460px]">
                    <MapCanvas
                      theme="light"
                      role="civic"
                      riskGrid={riskGrid}
                      hotspots={hotspots}
                      routeResult={null}
                      isolation={null}
                      reports={reports}
                      sensors={sensors}
                      emergencyZones={rescueState?.emergencyZones ?? []}
                      pumpMarkers={pumpResult?.recommendedJunctions || []}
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
                  <MapLegendPanel showSimulated />
                </div>
              </div>
            </div>
          )}

          {/* 6. DANGER ZONES & MACRO OVERSIGHT */}
          {activeTab === 'rescue' && (
            <div className="space-y-5">
              <SectionHeader
                title="Civic Danger Zones & Macro Rescue Oversight"
                subtitle="Declare hydrological Danger Zones from sensor spikes, monitor aggregated SOS & rescue progress across wards, and normalize sectors once rescues complete. Tactical field unit dispatch is handled by Emergency Tactical Dispatch."
              />

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left: Read-Only Macro SOS & Ward Oversight */}
                <div className="lg:col-span-5 rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#102A43]">
                      Ward SOS Volume &amp; Rescue Tally ({rescueState?.sosRequests.length ?? 0})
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
                    <p className="text-xs text-[#64748B]">No active citizen SOS requests.</p>
                  ) : (
                    <div className="space-y-2">
                      {(rescueState?.sosRequests ?? []).map((sos) => (
                        <div key={sos.id} className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-[#102A43]">
                              Ticket #{sos.id} · Ward {sos.ward}
                            </span>
                            <div className="flex items-center gap-1">
                              {sos.needsMedical && (
                                <span className="rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-[10px] font-bold">
                                  MEDICAL
                                </span>
                              )}
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  sos.status === 'RESCUED_SAFE'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {sos.status}
                              </span>
                            </div>
                          </div>
                          <div className="text-[#475569]">
                            {sos.peopleCount} person(s) · {sos.hazardSeverity || `${sos.waterDepthCm} cm`}
                            {sos.landmark ? ` · ${sos.landmark}` : ''}
                          </div>
                          {sos.assignedVolunteerName && (
                            <div className="text-[11px] font-semibold text-emerald-700">
                              Emergency Unit Assigned: {sos.assignedVolunteerName} ({sos.assignedVolunteerStatus || sos.status})
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setZoneForm((f) => ({
                                ...f,
                                name: `${sos.ward} Hazard Zone`,
                                ward: sos.ward,
                                centerLat: sos.lat,
                                centerLng: sos.lng,
                              }))
                            }
                            className="text-[11px] font-semibold text-[#0D9488] hover:underline"
                          >
                            Pre-fill Hazard Zone →
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Right: Declare Hazard Zone + Normalize Sector */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3">
                    <h3 className="text-sm font-bold text-[#102A43]">Declare Hydrological Danger / Hazard Zone</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <input
                        type="text"
                        value={zoneForm.name}
                        onChange={(e) => setZoneForm((f) => ({ ...f, name: e.target.value }))}
                        placeholder="Hazard Zone Name"
                        className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                      />
                      <input
                        type="text"
                        value={zoneForm.ward}
                        onChange={(e) => setZoneForm((f) => ({ ...f, ward: e.target.value }))}
                        placeholder="Ward"
                        className="rounded-lg border border-[#DCE4E9] px-3 py-2"
                      />
                    </div>
                    <MotionButton
                      size="sm"
                      variant="primary"
                      onClick={async () => {
                        await createEmergencyZone({ ...zoneForm, source: 'civic' });
                        const next = await fetchRescueState();
                        setRescueState(next);
                        setToast({ msg: 'Synchronized Danger Zone declared across all portals.', tone: 'success' });
                      }}
                    >
                      Declare Hazard Zone
                    </MotionButton>
                  </div>

                  {(rescueState?.emergencyZones ?? []).map((zone) => {
                    const pct =
                      zone.strandedCitizensCount > 0
                        ? Math.round((zone.rescuedCitizensCount / zone.strandedCitizensCount) * 100)
                        : 0;
                    return (
                      <div key={zone.id} className="rounded-2xl border border-[#DCE4E9] bg-white p-4 space-y-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-bold text-sm text-[#102A43]">{zone.name}</div>
                            <div className="text-[#64748B]">
                              Ward {zone.ward} · {zone.severity.toUpperCase()}
                              {zone.depthCm ? ` · ${Math.round(zone.depthCm)} cm` : ''}
                            </div>
                          </div>
                          <span
                            className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                              zone.status === 'CLEARED_SAFE'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {zone.status}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between font-mono text-[11px]">
                            <span>Aggregate Rescue Progress</span>
                            <span>
                              {zone.rescuedCitizensCount} / {zone.strandedCitizensCount} Citizens Rescued
                            </span>
                          </div>
                          <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div className="h-full bg-emerald-600 transition-all" style={{ width: `${pct}%` }} />
                          </div>
                        </div>

                        {zone.status === 'ACTIVE' && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await clearZoneAndBroadcastSafe(zone.id);
                                const next = await fetchRescueState();
                                setRescueState(next);
                                setToast({
                                  msg: 'Sector normalized to green baseline & All-Safe broadcast sent.',
                                  tone: 'success',
                                });
                              }}
                              className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700"
                            >
                              Normalize Sector / Clear Hazard
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 6. FLOOD MEMORY */}
          {activeTab === 'memory' && (
            <div className="space-y-5">
              <SectionHeader
                title="Flood Memory & Honest Evaluation"
                subtitle="Historical archive references remain strictly separated from real verified outcomes and simulated runs."
              />

              {evaluation && (
                <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-base font-semibold text-[#102A43]">
                      Descriptive Outcome Evaluation Status
                    </h3>
                    <span className="font-mono text-xs px-2.5 py-1 rounded-full bg-[#F3F6F8] border border-[#DCE4E9] tabular-nums">
                      {evaluation.realOutcomesCount}/{evaluation.minimumRequiredOutcomes} real labelled outcomes
                    </span>
                  </div>

                  {evaluation.evaluationStatus === 'insufficient_data' ? (
                    <div className="rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] p-4 text-sm text-[#85580A] space-y-1">
                      <div className="font-semibold">
                        Insufficient verified data for meaningful evaluation
                      </div>
                      <p className="text-xs leading-relaxed">{evaluation.explanation}</p>
                      <div className="text-xs font-mono pt-1">
                        Excluded simulated runs: {evaluation.excludedSimulatedCount} • Paired snapshots:{' '}
                        {evaluation.pairedSnapshotOutcomesCount}
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <MetricCard
                        label="Precision"
                        value={evaluation.precision !== null ? `${(evaluation.precision * 100).toFixed(0)}%` : '—'}
                      />
                      <MetricCard
                        label="Recall"
                        value={evaluation.recall !== null ? `${(evaluation.recall * 100).toFixed(0)}%` : '—'}
                      />
                      <MetricCard
                        label="F1 Score"
                        value={evaluation.f1Score !== null ? `${(evaluation.f1Score * 100).toFixed(0)}%` : '—'}
                      />
                      <MetricCard
                        label="Accuracy"
                        value={evaluation.accuracy !== null ? `${(evaluation.accuracy * 100).toFixed(0)}%` : '—'}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-3">
                <h3 className="text-base font-semibold text-[#102A43]">
                  Mumbai Historical Reference Timeline ({archiveEvents.length})
                </h3>
                <div className="relative pl-6 border-l-2 border-[#DCE4E9] space-y-5">
                  {archiveEvents.map((ev) => (
                    <div key={ev.id} className="relative">
                      <span className="absolute -left-[31px] top-1.5 h-3.5 w-3.5 rounded-full bg-amber-500 ring-4 ring-white" />
                      <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3.5 text-xs space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-[#102A43]">
                            <span className="font-mono text-amber-700 mr-2">{ev.eventDate}</span>
                            {ev.corridorName} (Ward {ev.ward})
                          </span>
                          <span className="rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800">
                            {humanizeInternalKey(ev.verificationStatus)}
                          </span>
                        </div>
                        <p className="text-[#172B3A] leading-relaxed">{ev.causeSummary}</p>
                        <details className="text-[#627586] pt-1">
                          <summary className="cursor-pointer font-semibold text-[#102A43] hover:text-[#0D9488]">
                            Attribution &amp; Limitations
                          </summary>
                          <div className="mt-1.5 space-y-1 pl-2 border-l border-[#DCE4E9]">
                            <div>
                              <strong>Attribution:</strong> {ev.sourceAttribution}
                            </div>
                            <div>
                              <strong>Limitations:</strong> {ev.limitations}
                            </div>
                          </div>
                        </details>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* 7. AUDIT & ACCESS */}
          {activeTab === 'audit' && (
            <div className="space-y-5">
              <SectionHeader
                title="Security, Access & Immutable Audit Trail"
                subtitle="Live backend session state, persistence health, and read-only audit records (no private credentials displayed)."
              />

              {auditData && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <MetricCard
                    label="App Environment"
                    value={auditData.securitySummary.appEnv.toUpperCase()}
                    subtext="Session cookie security policy"
                  />
                  <MetricCard
                    label="Operator Auth"
                    value={auditData.securitySummary.operatorAuthConfigured ? 'CONFIGURED' : 'DISABLED'}
                    tone={auditData.securitySummary.operatorAuthConfigured ? 'teal' : 'amber'}
                  />
                  <MetricCard
                    label="Rate Limit / Worker"
                    value={`${auditData.securitySummary.reportRateLimitPerMin}/min`}
                    subtext={`Configured workers: ${auditData.securitySummary.expectedWorkers}`}
                  />
                  {(() => {
                    const p = auditData.securitySummary.persistence;
                    const supaActive =
                      Boolean(p.supabaseConfigured) || p.mode === 'supabase_postgres';
                    const value = p.degraded
                      ? 'DEGRADED'
                      : supaActive
                      ? 'SUPABASE PG'
                      : 'LOCAL FALLBACK';
                    const tone = p.degraded ? 'coral' : supaActive ? 'teal' : 'amber';
                    const subtext = p.degraded
                      ? `DB errors: ${p.dbWriteFailures} write / ${p.dbReadFailures} read (${p.lastError || p.lastErrorOperation || 'check backend logs'})`
                      : supaActive
                      ? 'Supabase PostgreSQL persistent store'
                      : 'Local ephemeral JSON fallback (not Supabase)';
                    return (
                      <MetricCard
                        label="Database Persistence"
                        value={value}
                        tone={tone}
                        subtext={subtext}
                      />
                    );
                  })()}
                </div>
              )}

              <div className="rounded-2xl border border-[#DCE4E9] bg-white shadow-sm overflow-x-auto">
                <div className="px-4 py-3 border-b border-[#DCE4E9] flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[#102A43]">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#176B70]" />
                    <span>Operator Audit Log ({auditData?.entries.length ?? 0})</span>
                  </div>
                  <select
                    aria-label="Filter audit actions"
                    value={auditActionFilter}
                    onChange={(e) => setAuditActionFilter(e.target.value)}
                    className="min-h-[36px] rounded-lg border border-[#DCE4E9] bg-[#F8FAFB] px-2.5 text-xs font-medium text-[#102A43]"
                  >
                    <option value="all">All Actions</option>
                    <option value="operator_login_succeeded">Login Succeeded</option>
                    <option value="operator_logout">Logout</option>
                    <option value="simulated_sensor_ingest">Simulated Spike</option>
                  </select>
                </div>
                {!auditData || auditData.entries.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#627586]">No audit events recorded yet.</div>
                ) : (
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F8FAFB] border-b border-[#DCE4E9] text-[#627586] uppercase">
                      <tr>
                        <th className="px-4 py-2.5">When</th>
                        <th className="px-4 py-2.5">Action</th>
                        <th className="px-4 py-2.5">Target</th>
                        <th className="px-4 py-2.5">Actor</th>
                        <th className="px-4 py-2.5">Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE4E9]">
                      {auditData.entries
                        .filter((e) => auditActionFilter === 'all' || e.action === auditActionFilter)
                        .map((entry) => {
                          const actionLabel = humanizeInternalKey(entry.action);
                          const pillClass =
                            entry.action === 'operator_login_succeeded'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : entry.action === 'operator_logout'
                              ? 'bg-slate-100 text-slate-700 border-slate-200'
                              : entry.action === 'simulated_sensor_ingest'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : entry.action.includes('failed')
                              ? 'bg-red-50 text-red-700 border-red-200'
                              : 'bg-teal-50 text-teal-700 border-teal-200';
                          return (
                            <tr key={entry.id} className="hover:bg-[#F8FAFB]">
                              <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-[#627586]">
                                {formatRelativeIstTime(entry.createdAt)}
                              </td>
                              <td className="px-4 py-2.5 whitespace-nowrap">
                                <span
                                  title={entry.action}
                                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${pillClass}`}
                                >
                                  {actionLabel}
                                </span>
                              </td>
                              <td className="px-4 py-2.5 font-mono text-[#176B70] whitespace-nowrap">
                                {entry.targetId ? humanizeInternalKey(entry.targetId) : '—'}
                              </td>
                              <td className="px-4 py-2.5 text-[#334155] font-medium whitespace-nowrap">
                                {humanizeInternalKey(entry.operatorRole)}
                              </td>
                              <td className="px-4 py-2.5 text-[#172B3A]">{entry.notes || '—'}</td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                )}
                </div>

                {/* Notification & Expo Push Delivery Audit */}
                <div className="rounded-2xl border border-[#DCE4E9] bg-white shadow-sm overflow-x-auto">
                  <div className="px-4 py-3 border-b border-[#DCE4E9] flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[#102A43]">
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-[#176B70]" />
                      <span>
                        Notification &amp; Expo Push Delivery Audit ({notifyAudit?.deliveries.length ?? 0})
                      </span>
                    </div>
                    {notifyAudit?.deliverySummary && (
                      <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                        {Object.entries(notifyAudit.deliverySummary).map(([statusKey, countVal]) => (
                          <span
                            key={statusKey}
                            className="rounded bg-[#F1F5F9] px-2 py-0.5 text-[#334155]"
                          >
                            {statusKey}: {countVal}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {!notifyAudit || notifyAudit.deliveries.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#627586]">
                      No notification or push delivery records yet.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F8FAFB] border-b border-[#DCE4E9] text-[#627586] uppercase">
                        <tr>
                          <th className="px-4 py-2.5">Updated</th>
                          <th className="px-4 py-2.5">Channel</th>
                          <th className="px-4 py-2.5">Recipient Scope</th>
                          <th className="px-4 py-2.5">Status</th>
                          <th className="px-4 py-2.5">Attempts</th>
                          <th className="px-4 py-2.5">Ticket / Error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DCE4E9]">
                        {notifyAudit.deliveries.slice(0, 25).map((deliv) => (
                          <tr key={deliv.id} className="hover:bg-[#F8FAFB]">
                            <td className="px-4 py-2.5 font-mono tabular-nums whitespace-nowrap text-[#627586]">
                              {formatRelativeIstTime(deliv.delivered_at || deliv.last_attempt_at || deliv.created_at)}
                            </td>
                            <td className="px-4 py-2.5 font-mono font-semibold text-[#102A43]">
                              {deliv.channel}
                            </td>
                            <td className="px-4 py-2.5 text-[#627586]">
                              {deliv.expo_receipt_id ? `receipt ${deliv.expo_receipt_id.slice(0, 10)}` : 'n/a'}
                            </td>
                            <td className="px-4 py-2.5 font-mono font-semibold text-[#176B70]">
                              {deliv.delivery_status}
                            </td>
                            <td className="px-4 py-2.5 font-mono">{deliv.attempt_count}</td>
                            <td className="px-4 py-2.5 font-mono text-[#172B3A]">
                              {deliv.expo_ticket_id || deliv.last_error || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={confirmRejectOpen}
        title="Dismiss citizen report?"
        message="This marks the evidence record as dismissed ('rejected') and hides it from active public feeds while retaining the audit entry."
        confirmLabel="Confirm Dismiss"
        destructive
        onCancel={() => setConfirmRejectOpen(false)}
        onConfirm={() => handleReportDecision('rejected')}
      />
    </OperatorShell>
  );
}
