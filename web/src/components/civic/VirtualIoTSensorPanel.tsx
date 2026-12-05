'use client';

import React, { useEffect, useState } from 'react';
import { Activity, Play, Radio, Square, Trash2, Zap } from 'lucide-react';
import type { SimulatedSensorReading } from '@shared/types';
import { MotionButton } from '@/components/ui/Button';

const BOTTLENECKS = [
  { id: 'SIM-HINDMATA-01', name: 'Hindmata Sump', lat: 19.0076, lng: 72.8424, ward: 'F/S' },
  { id: 'SIM-ANDHERI-02', name: 'Andheri Subway', lat: 19.1197, lng: 72.8464, ward: 'K/W' },
  { id: 'SIM-MILAN-03', name: 'Milan Subway', lat: 19.0912, lng: 72.8419, ward: 'H/W' },
  { id: 'SIM-SION-04', name: 'Sion Circle', lat: 19.0434, lng: 72.8634, ward: 'F/N' },
];

export function VirtualIoTSensorPanel({
  onTriggerReading,
  activeSensors = [],
  onClearAll,
}: {
  onTriggerReading: (payload: {
    deviceId: string;
    locationName: string;
    lat: number;
    lng: number;
    depthCm: number;
  }) => Promise<void>;
  activeSensors?: SimulatedSensorReading[];
  onClearAll?: () => Promise<void>;
}) {
  const [selectedId, setSelectedId] = useState(BOTTLENECKS[0].id);
  const [depthCm, setDepthCm] = useState(24);
  const [streaming, setStreaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<number[]>([12, 16, 19, 24]);

  const selected = BOTTLENECKS.find((b) => b.id === selectedId) || BOTTLENECKS[0];

  useEffect(() => {
    if (!streaming) return;
    const timer = setInterval(() => {
      setDepthCm((prev) => {
        const next = prev >= 58 ? 14 : Math.min(62, prev + 6);
        setHistory((h) => [...h.slice(-11), next]);
        void onTriggerReading({
          deviceId: selected.id,
          locationName: selected.name,
          lat: selected.lat,
          lng: selected.lng,
          depthCm: next,
        });
        return next;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [streaming, selected, onTriggerReading]);

  const statusLabel =
    depthCm > 35
      ? 'Subway Flood Alert (>35 cm)'
      : depthCm >= 15
      ? 'Watch (15–30 cm)'
      : 'Normal (<15 cm)';

  return (
    <div className="rounded-2xl border-2 border-dashed border-indigo-300 bg-indigo-50/40 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-indigo-600" />
          <span className="text-xs font-bold text-indigo-950">
            Live Virtual IoT Drain Sensor Streamer
          </span>
        </div>
        <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-[10px] font-bold text-indigo-800 border border-indigo-200">
          VIRTUAL IOT TELEMETRY STREAM · SIMULATED
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="min-h-[40px] rounded-xl border border-indigo-200 bg-white px-3 text-xs font-semibold text-[#102A43]"
        >
          {BOTTLENECKS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name} (Ward {b.ward})
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <input
            type="range"
            min={0}
            max={65}
            value={depthCm}
            onChange={(e) => {
              const v = Number(e.target.value);
              setDepthCm(v);
              setHistory((h) => [...h.slice(-11), v]);
            }}
            className="urban-slider flex-1"
          />
          <span className="font-mono text-xs font-bold text-indigo-900 w-14 text-right">
            {depthCm} cm
          </span>
        </div>
      </div>

      {/* Live SVG Waveform Sparkline */}
      <div className="rounded-xl bg-white border border-indigo-100 p-2.5 flex items-center justify-between gap-3">
        <svg viewBox="0 0 160 36" className="w-40 h-9">
          <polyline
            fill="none"
            stroke="#4F46E5"
            strokeWidth="2"
            points={history
              .map((val, idx) => {
                const x = (idx / Math.max(1, history.length - 1)) * 150 + 5;
                const y = 32 - (val / 65) * 28;
                return `${x},${y}`;
              })
              .join(' ')}
          />
        </svg>
        <div className="text-right text-[11px]">
          <div className="font-bold text-indigo-900 inline-flex items-center gap-1">
            <Activity className="w-3.5 h-3.5 text-indigo-600" />
            {statusLabel}
          </div>
          <div className="text-[10px] text-[#64748B]">
            Plug-and-play ingestion API ready for LoRa/ultrasonic hardware
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <MotionButton
          type="button"
          variant={streaming ? 'danger' : 'primary'}
          size="sm"
          leftIcon={streaming ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          onClick={() => setStreaming((v) => !v)}
          className="flex-1 min-w-[160px]"
        >
          {streaming ? 'Stop Live Stream' : 'Start Live Stream'}
        </MotionButton>

        <MotionButton
          type="button"
          variant="secondary"
          size="sm"
          disabled={busy}
          leftIcon={<Zap className="w-3.5 h-3.5 text-amber-600" />}
          onClick={async () => {
            setBusy(true);
            try {
              setDepthCm(45);
              setHistory((h) => [...h.slice(-11), 45]);
              await onTriggerReading({
                deviceId: selected.id,
                locationName: selected.name,
                lat: selected.lat,
                lng: selected.lng,
                depthCm: 45,
              });
            } finally {
              setBusy(false);
            }
          }}
        >
          Instant 45 cm Flood Spike
        </MotionButton>

        {onClearAll && (
          <MotionButton
            type="button"
            variant="danger"
            size="sm"
            disabled={busy}
            leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            onClick={async () => {
              setStreaming(false);
              setBusy(true);
              try {
                await onClearAll();
                setDepthCm(0);
                setHistory([0, 0, 0, 0]);
              } finally {
                setBusy(false);
              }
            }}
          >
            Clear All ({activeSensors.length})
          </MotionButton>
        )}
      </div>

      {activeSensors.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-900">
            Active Simulated Readings
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeSensors.map((s) => {
              const badgeLabel =
                s.depthCm > 35
                  ? 'Subway Flood Alert'
                  : s.depthCm >= 15
                  ? 'Watch'
                  : 'Normal';
              return (
                <span
                  key={s.id}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    s.depthCm > 35
                      ? 'border-red-300 bg-red-50 text-red-800'
                      : 'border-amber-300 bg-amber-50 text-amber-800'
                  }`}
                >
                  <span>
                    {s.locationName} · {Math.round(s.depthCm)} cm · {badgeLabel}
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
