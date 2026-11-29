'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Layers, Activity, Lock, KeyRound, AlertTriangle } from 'lucide-react';
import {
  MUMBAI_HOSPITALS_META,
  MUMBAI_QUICK_ORIGINS,
  SEVERITY_COLORS,
  type VehicleType,
} from '@shared/constants';
import type {
  CitizenFloodReport,
  CivicPlaybookResponse,
  CreateReportPayload,
  EvaluationMetricsResponse,
  ExplainResponse,
  FloodArchiveEvent,
  FloodIncident,
  HotspotStatus,
  IncidentStatus,
  MedicalIsolationResponse,
  RiskCategory,
  RiskGridResponse,
  RouteResponse,
  SimulatedSensorReading,
  TelemetryCondition,
  TelemetryStatus,
  UserRole,
} from '@shared/types';
import MapCanvas from '@/components/MapCanvas';
import RoleSwitcher, { type WorkspacePersona } from '@/components/RoleSwitcher';
import StormSimulator, { type SimSettings } from '@/components/StormSimulator';
import RoutePlannerPanel from '@/components/RoutePlannerPanel';
import EmergencyPanel from '@/components/EmergencyPanel';
import CivicPlaybookPanel from '@/components/CivicPlaybookPanel';
import ExplainPopup from '@/components/ExplainPopup';
import LiveReportFeed from '@/components/LiveReportFeed';
import ReportFloodModal from '@/components/ReportFloodModal';
import AdminIncidentTriagePanel from '@/components/AdminIncidentTriagePanel';
import AdminVerifySensorsPanel from '@/components/AdminVerifySensorsPanel';
import AdminWhatIfComparePanel from '@/components/AdminWhatIfComparePanel';
import AdminMemoryEvaluationPanel from '@/components/AdminMemoryEvaluationPanel';
import DispatchTimelinePanel from '@/components/DispatchTimelinePanel';
import {
  ApiError,
  DEMO_OPERATOR_PASSCODE,
  calculateSafeRoute,
  clearSimulatedSensors,
  createIncident,
  fetchCivicPlaybook,
  fetchEvaluationMetrics,
  fetchExplain,
  fetchFloodArchive,
  fetchHotspots,
  fetchIncidents,
  fetchMedicalIsolation,
  fetchReports,
  fetchRiskGrid,
  fetchSimulatedSensors,
  getOperatorToken,
  ingestSimulatedSensor,
  submitCitizenReport,
  transitionCitizenReport,
  transitionIncident,
  upvoteCitizenReport,
  verifyOperatorPasscode,
} from '@/lib/api';
import { subscribeToLiveReports } from '@/lib/supabase';

interface CommandWorkspaceProps {
  persona: WorkspacePersona;
}

type AdminTab = 'triage' | 'verify' | 'playbook' | 'whatif' | 'memory';

const ADMIN_TABS: Array<{ id: AdminTab; label: string }> = [
  { id: 'triage', label: 'Triage' },
  { id: 'verify', label: 'Verify' },
  { id: 'playbook', label: 'Playbooks' },
  { id: 'whatif', label: 'What-If' },
  { id: 'memory', label: 'Memory' },
];

const PERSONA_TO_MAP_ROLE: Record<WorkspacePersona, UserRole> = {
  citizen: 'citizen',
  dispatch: 'emergency',
  admin: 'civic',
};

export default function CommandWorkspace({ persona }: CommandWorkspaceProps) {
  const mapRole = PERSONA_TO_MAP_ROLE[persona];
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [offlineMode, setOfflineMode] = useState(false);
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [adminTab, setAdminTab] = useState<AdminTab>('triage');

  // Operator Auth state (for protected /admin mutations & playbooks)
  const [operatorAuthRequired, setOperatorAuthRequired] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);

  const [sim, setSim] = useState<SimSettings>({
    enabled: false,
    rainfallMmHr: 65,
    tideHeightM: 4.35,
    drainageEfficiencyPct: 75,
  });

  const [telemetry, setTelemetry] = useState<TelemetryCondition | null>(null);
  const [riskGrid, setRiskGrid] = useState<RiskGridResponse | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [isolation, setIsolation] = useState<MedicalIsolationResponse | null>(null);
  const [playbook, setPlaybook] = useState<CivicPlaybookResponse | null>(null);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [sensors, setSensors] = useState<SimulatedSensorReading[]>([]);
  const [incidents, setIncidents] = useState<FloodIncident[]>([]);
  const [archiveEvents, setArchiveEvents] = useState<FloodArchiveEvent[]>([]);
  const [topRecurringWards, setTopRecurringWards] = useState<
    Array<{ ward: string; eventsCount: number }>
  >([]);
  const [evaluation, setEvaluation] = useState<EvaluationMetricsResponse | null>(null);

  const [explainData, setExplainData] = useState<ExplainResponse | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);

  const [vehicleType, setVehicleType] = useState<VehicleType>(
    persona === 'dispatch' ? 'ambulance' : 'sedan'
  );
  const [origin, setOrigin] = useState<{ name: string; lat: number; lng: number }>({
    name: MUMBAI_QUICK_ORIGINS[0].name,
    lat: MUMBAI_QUICK_ORIGINS[0].lat,
    lng: MUMBAI_QUICK_ORIGINS[0].lng,
  });
  const [dest, setDest] = useState<{ name: string; lat: number; lng: number }>({
    name: MUMBAI_HOSPITALS_META[6].name,
    lat: MUMBAI_HOSPITALS_META[6].lat,
    lng: MUMBAI_HOSPITALS_META[6].lng,
  });
  const [routeResult, setRouteResult] = useState<RouteResponse | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  const [pickMode, setPickMode] = useState<'origin' | 'dest' | 'report' | null>(null);
  const [pickedReportCoord, setPickedReportCoord] = useState<{ lat: number; lng: number } | null>(
    null
  );
  const [focusTarget, setFocusTarget] = useState<{
    lat: number;
    lng: number;
    zoom?: number;
  } | null>(null);

  const queryParams = useMemo(
    () => ({
      rainfallMmHr: sim.enabled ? sim.rainfallMmHr : undefined,
      tideHeightM: sim.enabled ? sim.tideHeightM : undefined,
      drainageEfficiencyPct: sim.enabled ? sim.drainageEfficiencyPct : undefined,
      offlineMode,
    }),
    [sim, offlineMode]
  );

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const refreshWorld = useCallback(async () => {
    try {
      setBackendError(null);
      const [gridRes, spotsRes, repRes, senRes] = await Promise.all([
        fetchRiskGrid(queryParams),
        fetchHotspots(queryParams),
        fetchReports(),
        fetchSimulatedSensors().catch(() => [] as SimulatedSensorReading[]),
      ]);
      setRiskGrid(gridRes);
      setTelemetry(gridRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setReports(repRes);
      setSensors(senRes);

      if (!sim.enabled) {
        setSim((prev) => ({
          ...prev,
          rainfallMmHr: gridRes.telemetry.rainfallMmHr,
          tideHeightM: gridRes.telemetry.tideHeightM,
          drainageEfficiencyPct: gridRes.telemetry.drainageEfficiencyPct,
        }));
      }

      if (persona === 'dispatch') {
        const [isoRes, incRes] = await Promise.all([
          fetchMedicalIsolation(queryParams),
          fetchIncidents().catch(() => [] as FloodIncident[]),
        ]);
        setIsolation(isoRes);
        setIncidents(incRes);
      } else if (persona === 'admin') {
        const [incRes, archRes, evalRes] = await Promise.all([
          fetchIncidents().catch(() => [] as FloodIncident[]),
          fetchFloodArchive().catch(() => ({
            events: [] as FloodArchiveEvent[],
            snapshotsCount: 0,
            topRecurringWards: [] as Array<{ ward: string; eventsCount: number }>,
          })),
          fetchEvaluationMetrics().catch(() => null),
        ]);
        setIncidents(incRes);
        setArchiveEvents(archRes.events);
        setTopRecurringWards(archRes.topRecurringWards);
        setEvaluation(evalRes);

        if (!getOperatorToken()) {
          setOperatorAuthRequired(true);
          return;
        }
        try {
          const playRes = await fetchCivicPlaybook(queryParams);
          setPlaybook(playRes);
          setOperatorAuthRequired(false);
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            setOperatorAuthRequired(true);
          } else {
            throw err;
          }
        }
      }
    } catch (err) {
      setBackendError(
        err instanceof Error ? err.message : 'Unable to reach FloodGuard Python engine'
      );
    }
  }, [queryParams, persona, sim.enabled]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      refreshWorld();
    }, 140);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [refreshWorld]);

  useEffect(() => {
    const unsub = subscribeToLiveReports(() => {
      refreshWorld();
    });
    return unsub;
  }, [refreshWorld]);

  const handleOperatorUnlock = async (passcode: string) => {
    setAuthError(null);
    try {
      await verifyOperatorPasscode(passcode);
      setOperatorAuthRequired(false);
      await refreshWorld();
    } catch {
      setAuthError('Invalid operator passcode.');
    }
  };

  const handleComputeRoute = useCallback(async () => {
    setRouteLoading(true);
    try {
      const res = await calculateSafeRoute({
        originLat: origin.lat,
        originLng: origin.lng,
        destLat: dest.lat,
        destLng: dest.lng,
        vehicleType,
        ...queryParams,
      });
      setRouteResult(res);
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : 'Route computation failed');
    } finally {
      setRouteLoading(false);
    }
  }, [origin, dest, vehicleType, queryParams]);

  useEffect(() => {
    if (routeResult) {
      handleComputeRoute();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleType, sim, offlineMode]);

  const handleMapClick = useCallback(
    async (lat: number, lng: number) => {
      if (pickMode === 'origin') {
        setOrigin({ name: `Map Pin (${lat.toFixed(3)}, ${lng.toFixed(3)})`, lat, lng });
        setPickMode(null);
        return;
      }
      if (pickMode === 'dest') {
        setDest({ name: `Map Pin (${lat.toFixed(3)}, ${lng.toFixed(3)})`, lat, lng });
        setPickMode(null);
        return;
      }
      if (pickMode === 'report') {
        setPickedReportCoord({ lat, lng });
        setPickMode(null);
        setReportModalOpen(true);
        return;
      }

      try {
        const exp = await fetchExplain(lat, lng, queryParams);
        setExplainData(exp);
      } catch {
        // ignore transient click errors
      }
    },
    [pickMode, queryParams]
  );

  const handleSubmitReport = async (payload: CreateReportPayload) => {
    await submitCitizenReport(payload);
    setPickedReportCoord(null);
    await refreshWorld();
  };

  const handleUpvote = async (reportId: string) => {
    await upvoteCitizenReport(reportId);
    await refreshWorld();
  };

  const handleTransitionReport = async (
    reportId: string,
    targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected',
    notes: string
  ) => {
    await transitionCitizenReport(reportId, targetStatus, notes);
    await refreshWorld();
  };

  const handleIngestDemoSensor = async () => {
    await ingestSimulatedSensor({
      deviceId: 'SIM-HMT-01',
      locationName: 'Hindmata Junction (Virtual Sensor)',
      lat: 19.0076,
      lng: 72.8424,
      depthCm: 48,
      thresholdCm: 25,
      ward: 'F/S',
    });
    await refreshWorld();
  };

  const handleClearSensors = async () => {
    await clearSimulatedSensors();
    await refreshWorld();
  };

  const handleCreateIncident = async (payload: {
    title: string;
    locationName: string;
    ward: string;
    lat: number;
    lng: number;
    severity: RiskCategory;
    triggerReason: string;
    evidenceClassification: 'predicted_risk' | 'reported' | 'corroborated' | 'verified';
    dataFreshness: TelemetryStatus;
    linkedReportIds?: string[];
  }) => {
    await createIncident(payload);
    await refreshWorld();
  };

  const handleTransitionIncident = async (
    incidentId: string,
    payload: {
      targetStatus: Exclude<IncidentStatus, 'new'>;
      assignedTask?: string;
      assignedTeam?: string;
      operatorNotes?: string;
      observedFloodOutcome?: boolean | null;
    }
  ) => {
    await transitionIncident(incidentId, payload);
    await refreshWorld();
  };

  const isDark = theme === 'dark';

  const renderOperatorGate = () => (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl space-y-3 ${
        isDark
          ? 'bg-slate-950/88 border-amber-500/40 text-slate-100'
          : 'bg-white/92 border-amber-400 text-slate-900'
      }`}
    >
      <div className="flex items-center gap-2 text-amber-400">
        <Lock className="w-4 h-4" />
        <h2 className="text-xs font-semibold uppercase tracking-wider">
          Operator Verification Required
        </h2>
      </div>
      <p className="text-xs opacity-75 leading-relaxed">
        BMC Civic Command write &amp; playbook endpoints require an operator passcode header. Use
        your passcode or 1-click demo access below.
      </p>
      <div className="flex gap-2">
        <input
          type="password"
          value={passcodeInput}
          onChange={(e) => setPasscodeInput(e.target.value)}
          placeholder="Enter operator passcode"
          className={`flex-1 px-3 py-2 rounded-xl text-xs border outline-none ${
            isDark ? 'bg-slate-900 border-slate-800 text-white' : 'bg-slate-50 border-slate-200 text-slate-900'
          }`}
        />
        <button
          type="button"
          onClick={() => handleOperatorUnlock(passcodeInput)}
          className="px-3 py-2 rounded-xl bg-amber-500 text-slate-950 text-xs font-semibold"
        >
          Unlock
        </button>
      </div>
      {authError && <div className="text-xs text-red-400">{authError}</div>}
      <button
        type="button"
        onClick={() => handleOperatorUnlock(DEMO_OPERATOR_PASSCODE)}
        className="w-full py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5"
      >
        <KeyRound className="w-3.5 h-3.5" />
        <span>Enter Demo Operator Session</span>
      </button>
    </div>
  );

  return (
    <main className="relative w-screen h-screen overflow-hidden select-none">
      <div className="absolute inset-0 z-0">
        <MapCanvas
          theme={theme}
          role={mapRole}
          riskGrid={riskGrid}
          hotspots={hotspots}
          routeResult={persona === 'admin' ? null : routeResult}
          isolation={persona === 'dispatch' ? isolation : null}
          reports={reports}
          sensors={sensors}
          pickMode={pickMode}
          originCoord={persona === 'citizen' ? origin : null}
          destCoord={persona === 'citizen' ? dest : null}
          onMapClick={handleMapClick}
          focusTarget={focusTarget}
        />
      </div>

      {/* Top Floating Persona Header Bar */}
      <div className="pointer-events-none absolute top-3 left-3 right-3 z-20">
        <RoleSwitcher
          persona={persona}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          offlineMode={offlineMode}
          onToggleOffline={() => setOfflineMode((o) => !o)}
          telemetry={telemetry}
          onOpenReportModal={persona === 'citizen' ? () => setReportModalOpen(true) : undefined}
        />
      </div>

      {/* Explicit Fallback / Stale Provenance Banner */}
      {telemetry?.provenance?.isFallback && !backendError && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-30">
          <div className="px-3.5 py-1.5 rounded-full bg-amber-500/90 text-slate-950 text-[11px] font-semibold shadow-xl flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{telemetry.provenance.note || 'Serving fallback weather snapshot (NOT live).'}</span>
          </div>
        </div>
      )}

      {backendError && (
        <div className="pointer-events-auto absolute top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-2 rounded-full bg-red-500/90 text-white text-xs font-medium shadow-xl">
          Hydrology Backend Disconnected ({backendError}) — Start FastAPI on port 8000
        </div>
      )}

      {/* Left Floating Persona Drawer */}
      <aside
        className={`pointer-events-none absolute top-20 bottom-3 left-3 z-20 flex items-start gap-2 transition-transform duration-300 ${
          drawerCollapsed ? '-translate-x-[calc(100%-2.25rem)]' : 'translate-x-0'
        }`}
      >
        <div
          className={`${
            persona === 'admin' ? 'w-[375px] sm:w-[415px]' : 'w-[340px] sm:w-[375px]'
          } max-h-full overflow-y-auto glass-scroll space-y-3 pr-1 pb-2`}
        >
          {persona === 'citizen' && (
            <RoutePlannerPanel
              theme={theme}
              vehicleType={vehicleType}
              onVehicleChange={setVehicleType}
              origin={origin}
              dest={dest}
              onSelectOrigin={setOrigin}
              onSelectDest={setDest}
              onStartPick={(m) => setPickMode(m)}
              onComputeRoute={handleComputeRoute}
              routeResult={routeResult}
              loading={routeLoading}
            />
          )}

          {persona === 'dispatch' && (
            <>
              <EmergencyPanel
                theme={theme}
                isolation={isolation}
                onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14 })}
              />
              <StormSimulator
                sim={sim}
                onChange={setSim}
                onResetLive={() => setSim((s) => ({ ...s, enabled: false }))}
                theme={theme}
              />
            </>
          )}

          {persona === 'admin' && (
            <>
              {/* Clean Tab Bar for Civic & Planner Workspace */}
              <div
                className={`pointer-events-auto grid grid-cols-5 gap-1 p-1 rounded-2xl border backdrop-blur-xl shadow-lg ${
                  isDark
                    ? 'bg-slate-950/85 border-slate-800/90'
                    : 'bg-white/90 border-slate-200'
                }`}
              >
                {ADMIN_TABS.map((t) => {
                  const active = adminTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setAdminTab(t.id)}
                      className={`py-1.5 px-1 rounded-xl text-[11px] font-semibold transition-all ${
                        active
                          ? 'bg-amber-500 text-slate-950 shadow-sm'
                          : isDark
                          ? 'text-slate-300 hover:bg-slate-900'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>

              {adminTab === 'triage' &&
                (operatorAuthRequired ? (
                  renderOperatorGate()
                ) : (
                  <AdminIncidentTriagePanel
                    theme={theme}
                    incidents={incidents}
                    hotspots={hotspots}
                    reports={reports}
                    dataFreshness={telemetry?.provenance?.status || 'live'}
                    onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14.2 })}
                    onCreateIncident={handleCreateIncident}
                    onTransitionIncident={handleTransitionIncident}
                  />
                ))}

              {adminTab === 'verify' &&
                (operatorAuthRequired ? (
                  renderOperatorGate()
                ) : (
                  <AdminVerifySensorsPanel
                    theme={theme}
                    reports={reports}
                    sensors={sensors}
                    onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14.5 })}
                    onUpvote={handleUpvote}
                    onTransitionReport={handleTransitionReport}
                    onIngestDemoSensor={handleIngestDemoSensor}
                    onClearSensors={handleClearSensors}
                  />
                ))}

              {adminTab === 'playbook' &&
                (operatorAuthRequired ? (
                  renderOperatorGate()
                ) : (
                  <CivicPlaybookPanel
                    theme={theme}
                    playbook={playbook}
                    onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14 })}
                  />
                ))}

              {adminTab === 'whatif' && (
                <AdminWhatIfComparePanel
                  theme={theme}
                  sim={sim}
                  offlineMode={offlineMode}
                  onChangeSim={setSim}
                  onResetLive={() => setSim((s) => ({ ...s, enabled: false }))}
                />
              )}

              {adminTab === 'memory' && (
                <AdminMemoryEvaluationPanel
                  theme={theme}
                  archiveEvents={archiveEvents}
                  topRecurringWards={topRecurringWards}
                  evaluation={evaluation}
                />
              )}
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setDrawerCollapsed((c) => !c)}
          aria-label="Toggle Control Drawer"
          className={`pointer-events-auto mt-2 p-1.5 rounded-xl border backdrop-blur-xl shadow-lg ${
            isDark
              ? 'bg-slate-950/80 border-slate-800 text-slate-300 hover:text-white'
              : 'bg-white/85 border-slate-200 text-slate-700'
          }`}
        >
          {drawerCollapsed ? (
            <ChevronRight className="w-4 h-4" />
          ) : (
            <ChevronLeft className="w-4 h-4" />
          )}
        </button>
      </aside>

      {/* Right Floating Inspector + Dispatch Incident Timeline */}
      <div className="pointer-events-none hidden lg:flex flex-col items-end gap-3 absolute top-20 right-3 bottom-14 z-20 max-w-sm">
        {explainData && (
          <ExplainPopup
            data={explainData}
            onClose={() => setExplainData(null)}
            theme={theme}
          />
        )}

        {persona === 'dispatch' && (
          <div className="w-80 space-y-3 overflow-y-auto glass-scroll pr-1">
            <DispatchTimelinePanel
              theme={theme}
              incidents={incidents}
              onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14.2 })}
            />
            <LiveReportFeed
              theme={theme}
              reports={reports}
              onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14.2 })}
              onUpvote={handleUpvote}
            />
          </div>
        )}
      </div>

      {/* Mobile Explain Popup Overlay */}
      {explainData && (
        <div className="lg:hidden pointer-events-none fixed bottom-16 left-3 right-3 z-30 flex justify-center">
          <ExplainPopup
            data={explainData}
            onClose={() => setExplainData(null)}
            theme={theme}
          />
        </div>
      )}

      {/* Non-PII Report Flood Modal */}
      <ReportFloodModal
        open={reportModalOpen}
        theme={theme}
        pickedCoord={pickedReportCoord}
        onClose={() => setReportModalOpen(false)}
        onStartPickCoord={() => setPickMode('report')}
        onSubmitReport={handleSubmitReport}
      />

      {/* High-Contrast Bottom Floating Legend Strip (Projector-Friendly at 1366x768) */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 hidden md:flex">
        <div
          className={`pointer-events-auto flex items-center gap-3 px-4 py-1.5 rounded-full border backdrop-blur-xl text-[11px] shadow-xl ${
            isDark
              ? 'bg-slate-950/86 border-slate-800/90 text-slate-200'
              : 'bg-white/92 border-slate-200 text-slate-800'
          }`}
        >
          <span className="flex items-center gap-1.5 font-medium opacity-85">
            <Layers className="w-3.5 h-3.5 text-sky-400" />
            Dashed: Forecast • Solid: Observed
          </span>
          <div className="h-3 w-px bg-slate-700/50" />
          {(['safe', 'caution', 'deep', 'critical'] as const).map((lvl) => (
            <span key={lvl} className="flex items-center gap-1">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: SEVERITY_COLORS[lvl].hex }}
              />
              <span className="font-medium">{SEVERITY_COLORS[lvl].label}</span>
            </span>
          ))}
          <div className="h-3 w-px bg-slate-700/50" />
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block" />
            <span>Reported</span>
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded bg-violet-500 inline-block" />
            <span>Sim.Sensor</span>
          </span>
          {riskGrid && (
            <>
              <div className="h-3 w-px bg-slate-700/50" />
              <span className="flex items-center gap-1 font-mono text-red-400 font-semibold">
                <Activity className="w-3.5 h-3.5" />
                {riskGrid.summary.criticalCount} Critical
              </span>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
