'use client';

import React, { useState } from 'react';
import { X, MapPin, Send, AlertTriangle, ShieldCheck } from 'lucide-react';
import type { CreateReportPayload, HazardType } from '@shared/types';

interface ReportFloodModalProps {
  open: boolean;
  theme: 'dark' | 'light';
  pickedCoord: { lat: number; lng: number } | null;
  onClose: () => void;
  onStartPickCoord: () => void;
  onSubmitReport: (payload: CreateReportPayload) => Promise<void>;
}

const HAZARD_OPTIONS: Array<{ value: HazardType; label: string }> = [
  { value: 'waterlogging', label: 'Street Waterlogging' },
  { value: 'subway_flood', label: 'Subway / Underpass Flood' },
  { value: 'drain_overflow', label: 'Storm Drain Overflow' },
  { value: 'road_closure', label: 'Road Impassable / Closed' },
];

export default function ReportFloodModal({
  open,
  theme,
  pickedCoord,
  onClose,
  onStartPickCoord,
  onSubmitReport,
}: ReportFloodModalProps) {
  const isDark = theme === 'dark';
  const [locationName, setLocationName] = useState('');
  const [hazardType, setHazardType] = useState<HazardType>('waterlogging');
  const [depthCm, setDepthCm] = useState(30);
  const [description, setDescription] = useState('');
  const [vehicleStuck, setVehicleStuck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const generateClientId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `fg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const loc = locationName.trim();
    if (loc.length < 2) {
      setErrorMsg('Please enter a street or junction name (at least 2 characters).');
      return;
    }
    setErrorMsg(null);
    setSubmitting(true);
    try {
      await onSubmitReport({
        clientReportId: generateClientId(),
        lat: pickedCoord?.lat ?? 19.0178,
        lng: pickedCoord?.lng ?? 72.8478,
        locationName: loc,
        hazardType,
        reportedDepthCm: depthCm,
        description: description.trim() || 'Live waterlogging reported from street level.',
        vehicleStuck,
      });
      setLocationName('');
      setHazardType('waterlogging');
      setDescription('');
      setVehicleStuck(false);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to submit flood report.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass = `w-full px-3 py-2 rounded-xl text-xs border outline-none transition-colors ${
    isDark
      ? 'bg-slate-900/90 border-slate-800 text-white placeholder:text-slate-500 focus:border-amber-500/60'
      : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-amber-500'
  }`;

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-flood-modal-title"
        className={`w-full max-w-md rounded-2xl border backdrop-blur-2xl p-5 shadow-2xl ${
          isDark
            ? 'bg-slate-950/92 border-slate-800 text-slate-100'
            : 'bg-white/95 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h2 id="report-flood-modal-title" className="text-sm font-semibold">
                Report Street Waterlogging
              </h2>
              <p className="text-[11px] opacity-65">
                Anonymous hazard submission • Marked unverified until corroborated
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Report Flood Modal"
            className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-slate-800/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Privacy Assurance Pill */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-[11px] text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Zero personal data collected (location, hazard type &amp; depth only).</span>
          </div>

          {/* Location + Map Pin */}
          <div>
            <label className="text-[11px] font-medium opacity-80 mb-1 block">
              Location / Junction
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                required
                placeholder="e.g. Milan Subway West Entry"
                value={locationName}
                onChange={(e) => setLocationName(e.target.value)}
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartPickCoord();
                }}
                className="shrink-0 px-3 py-2 rounded-xl bg-sky-500/20 text-sky-300 border border-sky-500/40 text-xs font-medium flex items-center gap-1.5 hover:bg-sky-500/30"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{pickedCoord ? 'Re-pin' : 'Pin Map'}</span>
              </button>
            </div>
            {pickedCoord && (
              <div className="mt-1 font-mono text-[10px] text-emerald-400">
                Pinned GPS: {pickedCoord.lat.toFixed(4)}, {pickedCoord.lng.toFixed(4)}
              </div>
            )}
          </div>

          {/* Hazard Type */}
          <div>
            <label className="text-[11px] font-medium opacity-80 mb-1 block">
              Hazard Type
            </label>
            <select
              value={hazardType}
              onChange={(e) => setHazardType(e.target.value as HazardType)}
              className={inputClass}
            >
              {HAZARD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Water Depth Slider */}
          <div>
            <div className="flex justify-between text-xs mb-1">
              <span className="opacity-80">Estimated Water Depth</span>
              <span className="font-mono font-bold text-amber-400">{depthCm} cm</span>
            </div>
            <input
              type="range"
              min={5}
              max={100}
              step={5}
              value={depthCm}
              onChange={(e) => setDepthCm(Number(e.target.value))}
              className="w-full hud-slider"
            />
          </div>

          {/* Brief Note */}
          <div>
            <label className="text-[11px] font-medium opacity-80 mb-1 block">
              Condition Notes
            </label>
            <input
              type="text"
              placeholder="e.g. Knee-deep water near underpass; sedans stalling"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputClass}
            />
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-xl bg-red-500/15 border border-red-500/35 text-red-300 text-xs">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-between pt-2 border-t border-slate-800/60">
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={vehicleStuck}
                onChange={(e) => setVehicleStuck(e.target.checked)}
                className="rounded"
              />
              <span>Vehicles stalled / Blocked</span>
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs flex items-center gap-1.5 shadow-lg shadow-amber-500/20 disabled:opacity-60"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{submitting ? 'Submitting...' : 'Submit Flood Report'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
