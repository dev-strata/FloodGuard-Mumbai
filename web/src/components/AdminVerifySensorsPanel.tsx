'use client';

import React, { useState } from 'react';
import { Radio, Trash2, Zap } from 'lucide-react';
import type { CitizenFloodReport, SimulatedSensorReading } from '@shared/types';
import LiveReportFeed from '@/components/LiveReportFeed';

interface AdminVerifySensorsPanelProps {
  theme: 'dark' | 'light';
  reports: CitizenFloodReport[];
  sensors: SimulatedSensorReading[];
  onFocusPoint: (lat: number, lng: number) => void;
  onUpvote: (reportId: string) => Promise<void>;
  onTransitionReport: (
    reportId: string,
    targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected',
    notes: string
  ) => Promise<void>;
  onIngestDemoSensor: () => Promise<void>;
  onClearSensors: () => Promise<void>;
}

export default function AdminVerifySensorsPanel({
  theme,
  reports,
  sensors,
  onFocusPoint,
  onUpvote,
  onTransitionReport,
  onIngestDemoSensor,
  onClearSensors,
}: AdminVerifySensorsPanelProps) {
  const isDark = theme === 'dark';
  const [busy, setBusy] = useState(false);

  const handleIngest = async () => {
    setBusy(true);
    try {
      await onIngestDemoSensor();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    setBusy(true);
    try {
      await onClearSensors();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <LiveReportFeed
        theme={theme}
        reports={reports}
        onFocusPoint={onFocusPoint}
        onUpvote={onUpvote}
        operatorMode
        onTransitionReport={onTransitionReport}
      />

      {/* Simulated Virtual Sensor Stream */}
      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl space-y-2.5 ${
          isDark
            ? 'bg-slate-950/85 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Radio className="w-4 h-4 text-violet-400" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              Simulated Sensors ({sensors.length})
            </span>
          </div>
          <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40">
            VIRTUAL / DEMO
          </span>
        </div>

        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleIngest}
            className="flex-1 py-1.5 px-2 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-500/40 text-violet-200 text-[10px] font-semibold flex items-center justify-center gap-1 disabled:opacity-50"
          >
            <Zap className="w-3 h-3" />
            <span>Trigger Simulated Spike (Hindmata)</span>
          </button>
          {sensors.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleClear}
              title="Clear Simulated Sensors"
              className="p-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="max-h-36 overflow-y-auto glass-scroll space-y-1.5 pr-1">
          {sensors.length === 0 ? (
            <div className="text-[11px] opacity-65 py-2 text-center">
              No active virtual sensor spikes. Simulated streams are strictly tagged isSimulated=true.
            </div>
          ) : (
            sensors.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onFocusPoint(s.lat, s.lng)}
                className={`w-full text-left p-2 rounded-xl border transition-colors ${
                  isDark
                    ? 'bg-violet-950/25 border-violet-500/30 hover:border-violet-400'
                    : 'bg-violet-50 border-violet-200'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="truncate">{s.locationName}</span>
                  <span className="font-mono text-[10px] text-violet-300 shrink-0">
                    {s.depthCm.toFixed(0)} cm
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono opacity-75 mt-0.5">
                  <span>
                    {s.deviceId} • Ward {s.ward}
                  </span>
                  <span className="text-violet-300">Simulated Sensor</span>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
