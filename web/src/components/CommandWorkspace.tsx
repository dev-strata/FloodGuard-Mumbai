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
  ExplainResponse,
  HotspotStatus,
  MedicalIsolationResponse,
  RiskGridResponse,
  RouteResponse,
  TelemetryCondition,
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
import {
  ApiError,
  DEMO_OPERATOR_PASSCODE,
  calculateSafeRoute,
  fetchCivicPlaybook,
  fetchExplain,
  fetchHotspots,
  fetchMedicalIsolation,
  fetchReports,
  fetchRiskGrid,
  getOperatorToken,
  submitCitizenReport,
  upvoteCitizenReport,
  verifyOperatorPasscode,
} from '@/lib/api';
import { subscribeToLiveReports } from '@/lib/supabase';

interface CommandWorkspaceProps {
  persona: WorkspacePersona;
}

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

  // Operator Auth state (for /admin)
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
      const [gridRes, spotsRes, repRes] = await Promise.all([
        fetchRiskGrid(queryParams),
        fetchHotspots(queryParams),
        fetchReports(),
      ]);
      setRiskGrid(gridRes);
      setTelemetry(gridRes.telemetry);
      setHotspots(spotsRes.hotspots);
      setReports(repRes);

      if (!sim.enabled) {
        setSim((prev) => ({
          ...prev,
          rainfallMmHr: gridRes.telemetry.rainfallMmHr,
          tideHeightM: gridRes.telemetry.tideHeightM,
          drainageEfficiencyPct: gridRes.telemetry.drainageEfficiencyPct,
        }));
      }

      if (persona === 'dispatch') {
        const isoRes = await fetchMedicalIsolation(queryParams);
        setIsolation(isoRes);
      } else if (persona === 'admin') {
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

  const isDark = theme === 'dark';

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
        <div className="w-[340px] sm:w-[375px] max-h-full overflow-y-auto glass-scroll space-y-3 pr-1 pb-2">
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
              {operatorAuthRequired ? (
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
                    BMC Civic Command endpoints require an operator passcode header. Use your
                    operator passcode or 1-click demo access below.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={passcodeInput}
                      onChange={(e) => setPasscodeInput(e.target.value)}
                      placeholder="Enter operator passcode"
                      className={`flex-1 px-3 py-2 rounded-xl text-xs border outline-none ${
                        isDark
                          ? 'bg-slate-900 border-slate-800 text-white'
                          : 'bg-slate-50 border-slate-200 text-slate-900'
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
              ) : (
                <CivicPlaybookPanel
                  theme={theme}
                  playbook={playbook}
                  onFocusPoint={(lat, lng) => setFocusTarget({ lat, lng, zoom: 14 })}
                />
              )}
              <StormSimulator
                sim={sim}
                onChange={setSim}
                onResetLive={() => setSim((s) => ({ ...s, enabled: false }))}
                theme={theme}
              />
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

      {/* Right Floating Inspector + Citizen Reports (Dispatch/Admin) */}
      <div className="pointer-events-none hidden lg:flex flex-col items-end gap-3 absolute top-20 right-3 bottom-14 z-20 max-w-sm">
        {explainData && (
          <ExplainPopup
            data={explainData}
            onClose={() => setExplainData(null)}
            theme={theme}
          />
        )}

        {(persona === 'dispatch' || persona === 'admin') && (
          <div className="w-80">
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

      {/* Bottom Floating Legend Strip */}
      <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 hidden md:flex">
        <div
          className={`pointer-events-auto flex items-center gap-4 px-4 py-2 rounded-full border backdrop-blur-xl text-[11px] shadow-xl ${
            isDark
              ? 'bg-slate-950/78 border-slate-800/80 text-slate-200'
              : 'bg-white/85 border-slate-200 text-slate-800'
          }`}
        >
          <span className="flex items-center gap-1.5 font-medium opacity-75">
            <Layers className="w-3.5 h-3.5 text-sky-400" />
            Click any road or pin to inspect
          </span>
          <div className="h-3 w-px bg-slate-700/50" />
          {(['safe', 'caution', 'deep', 'critical'] as const).map((lvl) => (
            <span key={lvl} className="flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full"
                style={{ backgroundColor: SEVERITY_COLORS[lvl].hex }}
              />
              <span className="font-medium">{SEVERITY_COLORS[lvl].label}</span>
              <span className="font-mono opacity-60">{SEVERITY_COLORS[lvl].range}</span>
            </span>
          ))}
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
