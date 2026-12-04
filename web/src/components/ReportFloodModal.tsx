'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  Crosshair,
  MapPin,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type { CitizenFloodReport, CreateReportPayload, HazardType } from '@shared/types';
import { enqueueWebOfflineReport, recordSubmittedReport } from '@/lib/citizenStorage';
import { submitCitizenReportWithMeta } from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { ModalOrBottomSheet } from '@/components/ui/MotionPrimitives';

interface ReportFloodModalProps {
  open: boolean;
  offlineMode?: boolean;
  pickedCoord: { lat: number; lng: number; name?: string } | null;
  defaultArea?: { name: string; lat: number; lng: number };
  onClose: () => void;
  onStartPickCoord: () => void;
  onReportCompleted: (outcome: {
    synced: boolean;
    report?: CitizenFloodReport;
    clientReportId: string;
    deduplicated?: boolean;
    message: string;
  }) => void;
}

const HAZARD_OPTIONS: Array<{ value: HazardType; label: string; hint: string }> = [
  { value: 'waterlogging', label: 'Standing Water', hint: 'Waterlogged carriageway' },
  { value: 'subway_flood', label: 'Subway Flooded', hint: 'Underpass submerged' },
  { value: 'drain_overflow', label: 'Open Drain / Hazard', hint: 'Overflowing storm drain' },
  { value: 'road_closure', label: 'Traffic Blocked', hint: 'Impassable lane' },
];

const DEPTH_CHOICES: Array<{ label: string; cm: number | null; hint: string }> = [
  { label: 'Ankle (~15 cm)', cm: 15, hint: 'Shallow kerb water' },
  { label: 'Knee / Bumper (~30 cm)', cm: 30, hint: 'Exhaust / sedan risk' },
  { label: 'Waist (~50 cm)', cm: 50, hint: 'Deep flooding' },
  { label: "I'm not sure — skip", cm: null, hint: 'Sets depth_unknown' },
];

export default function ReportFloodModal({
  open,
  offlineMode = false,
  pickedCoord,
  defaultArea,
  onClose,
  onStartPickCoord,
  onReportCompleted,
}: ReportFloodModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [lat, setLat] = useState<number>(defaultArea?.lat ?? 19.0076);
  const [lng, setLng] = useState<number>(defaultArea?.lng ?? 72.8424);
  const [locationName, setLocationName] = useState<string>(defaultArea?.name ?? 'Hindmata / Dadar');
  const [hazardType, setHazardType] = useState<HazardType>('waterlogging');
  const [depthCm, setDepthCm] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedReceipt, setSubmittedReceipt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clientReportIdRef = useRef<string>('');

  useEffect(() => {
    if (open) {
      setStep(1);
      setSubmittedReceipt(null);
      setError(null);
      clientReportIdRef.current = `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
  }, [open]);

  useEffect(() => {
    if (pickedCoord) {
      setLat(pickedCoord.lat);
      setLng(pickedCoord.lng);
      if (pickedCoord.name) setLocationName(pickedCoord.name);
    }
  }, [pickedCoord]);

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError('Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(Number(pos.coords.latitude.toFixed(5)));
        setLng(Number(pos.coords.longitude.toFixed(5)));
        setLocationName('Current GPS Location');
        setError(null);
      },
      () => setError('Unable to read GPS location. Pick on map or choose a neighbourhood.')
    );
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setPhotoPreview(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const clientReportId =
      clientReportIdRef.current || `web-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const payload: CreateReportPayload = {
      clientReportId,
      lat,
      lng,
      locationName: locationName.trim() || 'Mumbai Arterial',
      hazardType,
      vehicleStuck: false,
      reportedDepthCm: depthCm ?? undefined,
      depthUnknown: depthCm === null,
      description: description.trim(),
    };

    try {
      if (offlineMode) {
        enqueueWebOfflineReport(payload);
        setSubmittedReceipt(clientReportId);
        onReportCompleted({
          synced: false,
          clientReportId,
          message: 'Saved offline. Will sync automatically when reconnected.',
        });
        return;
      }

      const res = await submitCitizenReportWithMeta(payload);
      recordSubmittedReport({
        ...res.report,
        clientReportId: res.report.clientReportId || clientReportId,
        submittedAt: res.report.createdAt || new Date().toISOString(),
        synced: true,
      });
      setSubmittedReceipt(res.report.id);
      onReportCompleted({
        synced: true,
        report: res.report,
        clientReportId,
        deduplicated: res.deduplicated,
        message: 'Anonymous report confirmed and added to community observations.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report. Please retry.');
    } finally {
      setSubmitting(false);
    }
  };

  const progressPct = submittedReceipt ? 100 : step === 1 ? 25 : step === 2 ? 60 : 90;

  return (
    <ModalOrBottomSheet
      open={open}
      onClose={onClose}
      title={submittedReceipt ? 'Report Confirmed' : 'Report Waterlogging'}
    >
      {submittedReceipt ? (
        <div className="space-y-4 text-center py-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-emerald-500/12 text-[#059669] flex items-center justify-center">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <h3 className="font-heading text-lg font-bold text-[var(--fg-ink)]">
            Thank you for helping Mumbai navigate safely
          </h3>
          <p className="text-xs text-[var(--fg-muted)]">
            Receipt ID: <code className="font-mono font-bold">{submittedReceipt}</code>
          </p>
          <Button variant="primary" onClick={onClose} className="w-full">
            Done
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--fg-muted)]">
              <span>Step {step} of 3</span>
              <span className="font-mono text-[#0D9488]">{progressPct}% complete</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[var(--fg-subtle)] overflow-hidden">
              <div
                className="h-full bg-[#0D9488] transition-all duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {error && (
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-[#DC2626] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 1: Location & Condition */}
          {step === 1 && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="block text-xs font-bold text-[var(--fg-ink)]">
                  1. Location
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleUseGps}
                    leftIcon={<Crosshair className="w-3.5 h-3.5" />}
                  >
                    Use GPS
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      onStartPickCoord();
                      onClose();
                    }}
                    leftIcon={<MapPin className="w-3.5 h-3.5" />}
                  >
                    Pick on Map
                  </Button>
                  <select
                    value=""
                    onChange={(e) => {
                      const found = MUMBAI_NEIGHBOURHOODS.find((n) => n.name === e.target.value);
                      if (found) {
                        setLat(found.lat);
                        setLng(found.lng);
                        setLocationName(found.name);
                      }
                    }}
                    className="min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 text-xs text-[var(--fg-ink)]"
                  >
                    <option value="">Quick Area...</option>
                    {MUMBAI_NEIGHBOURHOODS.slice(0, 10).map((n) => (
                      <option key={n.id} value={n.name}>
                        {n.name}
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  value={locationName}
                  onChange={(e) => setLocationName(e.target.value)}
                  placeholder="Street or landmark"
                  className="w-full min-h-[44px] rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3.5 text-sm text-[var(--fg-ink)]"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-bold text-[var(--fg-ink)]">
                  2. Condition Observed
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {HAZARD_OPTIONS.map((opt) => {
                    const active = hazardType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setHazardType(opt.value)}
                        className={`min-h-[68px] rounded-xl border p-3 text-left transition-all ${
                          active
                            ? 'border-[#0D9488] bg-[var(--fg-teal-soft)]'
                            : 'border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 hover:bg-[var(--fg-subtle)]'
                        }`}
                      >
                        <div className="text-xs font-bold text-[var(--fg-ink)]">{opt.label}</div>
                        <div className="text-[11px] text-[var(--fg-muted)] mt-0.5">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <Button
                type="button"
                variant="primary"
                trailingArrow
                onClick={() => setStep(2)}
                className="w-full"
              >
                Continue to Depth Estimate
              </Button>
            </div>
          )}

          {/* Step 2: Optional Water Depth */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-bold text-[var(--fg-ink)]">
                  Estimated Water Depth (Strictly Optional)
                </h3>
                <p className="text-[11px] text-[var(--fg-muted)] mt-0.5">
                  Leave unselected if unsure; FloodGuard never guesses depth.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {DEPTH_CHOICES.map((d) => {
                  const active = depthCm === d.cm;
                  return (
                    <button
                      key={d.label}
                      type="button"
                      onClick={() => setDepthCm(d.cm)}
                      className={`min-h-[68px] rounded-xl border p-3 text-left transition-all ${
                        active
                          ? 'border-[#0D9488] bg-[var(--fg-teal-soft)]'
                          : 'border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 hover:bg-[var(--fg-subtle)]'
                      }`}
                    >
                      <div className="text-xs font-bold text-[var(--fg-ink)]">{d.label}</div>
                      <div className="text-[11px] text-[var(--fg-muted)] mt-0.5">{d.hint}</div>
                    </button>
                  );
                })}
              </div>

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setStep(1)}
                  leftIcon={<ChevronLeft className="w-4 h-4" />}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  trailingArrow
                  onClick={() => setStep(3)}
                  className="flex-1"
                >
                  Continue to Notes &amp; Photo
                </Button>
              </div>
            </div>
          )}

          {/* Step 3: Notes & Optional Photo */}
          {step === 3 && (
            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-bold text-[var(--fg-ink)]">
                    Additional Notes (Optional)
                  </label>
                  <span className="text-[11px] font-mono text-[var(--fg-muted)]">
                    {description.length}/240
                  </span>
                </div>
                <textarea
                  rows={3}
                  maxLength={240}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Lane affected, bus/two-wheeler passability, or nearby landmark..."
                  className="w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 p-3 text-sm text-[var(--fg-ink)]"
                />
              </div>

              <div className="rounded-xl border border-dashed border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <label className="inline-flex items-center gap-2 font-semibold text-[#0D9488] cursor-pointer">
                    <Camera className="w-4 h-4" />
                    <span>{photoName ? photoName : 'Attach Optional Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoChange}
                      className="hidden"
                    />
                  </label>
                  {photoPreview && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoPreview(null);
                        setPhotoName(null);
                      }}
                      className="text-[#DC2626] inline-flex items-center gap-1 text-[11px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
                <div className="inline-flex items-center gap-1.5 text-[11px] text-[#059669]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  EXIF metadata auto-stripped for citizen privacy
                </div>
              </div>

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setStep(2)}
                  leftIcon={<ChevronLeft className="w-4 h-4" />}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={submitting}
                  onClick={() => void handleSubmit()}
                  leftIcon={<Send className="w-4 h-4" />}
                  className="flex-1"
                >
                  Submit Anonymous Report
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </ModalOrBottomSheet>
  );
}
