'use client';

import React, { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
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
import { loadCitizenProfile } from '@/components/citizen/CitizenProfileDrawer';
import { Button } from '@/components/ui/Button';
import { DepthCalibratorCards } from '@/components/citizen/DepthCalibratorCards';
import { ModalOrBottomSheet } from '@/components/ui/MotionPrimitives';

interface ReportFloodModalProps {
  open: boolean;
  offlineMode?: boolean;
  pickedCoord: { lat: number; lng: number; name?: string } | null;
  defaultArea?: { name: string; lat: number; lng: number };
  reporterEmail?: string | null;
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
  { label: 'Footpath Curb / Ankle (~15 cm)', cm: 15, hint: 'Shallow kerb water' },
  { label: 'Auto-Rickshaw Tyre / Bumper (~30 cm)', cm: 30, hint: 'Exhaust / sedan risk' },
  { label: 'BEST Bus Step / Waist (~50 cm+)', cm: 50, hint: 'Deep flooding' },
  { label: "I'm not sure — skip", cm: null, hint: 'Sets depth_unknown' },
];

export default function ReportFloodModal({
  open,
  offlineMode = false,
  pickedCoord,
  defaultArea,
  reporterEmail,
  onClose,
  onStartPickCoord,
  onReportCompleted,
}: ReportFloodModalProps) {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [lat, setLat] = useState<number>(defaultArea?.lat ?? 19.0076);
  const [lng, setLng] = useState<number>(defaultArea?.lng ?? 72.8424);
  const [locationName, setLocationName] = useState<string>(defaultArea?.name ?? 'Hindmata / Dadar');
  const [hazardType, setHazardType] = useState<HazardType>('waterlogging');
  const [depthCm, setDepthCm] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoName, setPhotoName] = useState<string | null>(null);
  const [captureSource, setCaptureSource] = useState<'live_camera' | 'gallery' | 'none'>('none');
  const [capturedAt, setCapturedAt] = useState<string | null>(null);
  const [imageMetadata, setImageMetadata] = useState<{
    originalWidth: number;
    originalHeight: number;
    originalFileName: string;
    hasExif: boolean;
    aiMarkers: string[];
  } | null>(null);
  const [submittedReport, setSubmittedReport] = useState<CitizenFloodReport | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [shareWithProfile, setShareWithProfile] = useState(true);
  const [displayName, setDisplayName] = useState<string>(() => loadCitizenProfile(reporterEmail).displayName);
  const [submitState, setSubmitState] = useState<'idle' | 'syncing' | 'submitted' | 'queued' | 'failed'>('idle');
  const [error, setError] = useState<string | null>(null);
  const clientReportIdRef = useRef<string>('');
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    if (open) {
      setStep(1);
      setSubmitState('idle');
      setError(null);
      setSubmittedReport(null);
      setCaptureSource('none');
      setCapturedAt(null);
      setImageMetadata(null);
      setDisplayName(loadCitizenProfile(reporterEmail).displayName);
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

  const inspectRawImageFile = async (
    file: File
  ): Promise<{ hasExif: boolean; aiMarkers: string[] }> => {
    try {
      const buf = await file.slice(0, 65536).arrayBuffer();
      const text = new TextDecoder('latin1').decode(new Uint8Array(buf));
      const lower = text.toLowerCase();
      const candidates = [
        'c2pa',
        'midjourney',
        'dall-e',
        'stable diffusion',
        'firefly',
        'synthid',
        'imagen',
        'comfyui',
        'openai',
        'chatgpt',
        'gemini',
      ];
      const aiMarkers = candidates.filter((m) => lower.includes(m));
      const hasExif = text.includes('Exif');
      return { hasExif, aiMarkers };
    } catch {
      return { hasExif: false, aiMarkers: [] };
    }
  };

  const compressImageToDataUrl = (
    file: File
  ): Promise<{ dataUrl: string; width: number; height: number }> =>
    new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const origW = img.width || 1;
          const origH = img.height || 1;
          const encodeAt = (maxEdge: number, quality: number): string => {
            const scale = Math.min(1, maxEdge / Math.max(origW, origH));
            const w = Math.max(1, Math.round(origW * scale));
            const h = Math.max(1, Math.round(origH * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              throw new Error('Unable to initialize image compression canvas.');
            }
            ctx.drawImage(img, 0, 0, w, h);
            return canvas.toDataURL('image/jpeg', quality);
          };

          let out = encodeAt(960, 0.72);
          if (out.length > 380_000) {
            out = encodeAt(720, 0.5);
          }
          resolve({ dataUrl: out, width: origW, height: origH });
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not read selected image. Please try another photo.'));
      };
      img.src = objectUrl;
    });

  const formatSubmitError = (err: unknown): string => {
    const raw = err instanceof Error ? err.message : 'Unable to submit report. Please retry.';
    if (/string_too_long|422|photoBase64/i.test(raw)) {
      return 'Photo is too large — please retake or choose a smaller image.';
    }
    const cleaned = raw.replace(/data:image\/[^;\s]+;base64,[A-Za-z0-9+/=]+/g, '[image]');
    return cleaned.length > 180 ? `${cleaned.slice(0, 177)}...` : cleaned;
  };

  const handlePhotoChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    source: 'live_camera' | 'gallery'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setPhotoName(file.name);
    setCaptureSource(source);
    setCapturedAt(new Date().toISOString());
    try {
      const [rawScan, compressed] = await Promise.all([
        inspectRawImageFile(file),
        compressImageToDataUrl(file),
      ]);
      setPhotoPreview(compressed.dataUrl);
      setImageMetadata({
        originalWidth: compressed.width,
        originalHeight: compressed.height,
        originalFileName: file.name,
        hasExif: rawScan.hasExif,
        aiMarkers: rawScan.aiMarkers,
      });
    } catch (err) {
      setPhotoPreview(null);
      setPhotoName(null);
      setCaptureSource('none');
      setCapturedAt(null);
      setImageMetadata(null);
      setError(err instanceof Error ? err.message : 'Could not process selected photo.');
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setSubmitState('syncing');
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
      photoBase64: photoPreview || undefined,
      captureSource,
      capturedAt: capturedAt || undefined,
      imageMetadata: imageMetadata || undefined,
      anonymous: !shareWithProfile,
      reporterName: shareWithProfile
        ? displayName.trim() || reporterEmail?.split('@')[0] || 'Citizen Reporter'
        : 'Anonymous Citizen',
    };

    try {
      if (offlineMode) {
        enqueueWebOfflineReport(payload);
        setSubmitState('queued');
        onReportCompleted({
          synced: false,
          clientReportId,
          message: 'Saved on this device waiting to sync.',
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
      setSubmittedReport(res.report);
      setSubmitState('submitted');
      onReportCompleted({
        synced: true,
        report: res.report,
        clientReportId,
        deduplicated: res.deduplicated,
        message: 'Submitted and confirmed on server.',
      });
    } catch (err) {
      setSubmitState('failed');
      setError(formatSubmitError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const progressPct =
    submitState === 'submitted' || submitState === 'queued'
      ? 100
      : step === 1
        ? 25
        : step === 2
          ? 50
          : step === 3
            ? 75
            : 100;

  return (
    <ModalOrBottomSheet
      open={open}
      onClose={onClose}
      title={
        submitState === 'submitted'
          ? 'Submitted'
          : submitState === 'queued'
            ? 'Saved on this device waiting to sync'
            : 'Report Waterlogging'
      }
    >
      {submitState === 'submitted' || submitState === 'queued' ? (
        <div className="space-y-4 text-center py-4">
          <div
            className={`mx-auto w-12 h-12 rounded-md flex items-center justify-center ${
              submitState === 'submitted'
                ? 'bg-[var(--fg-safe-tint)] text-[var(--fg-safe-ink)]'
                : 'bg-[var(--fg-amber-tint)] text-[var(--fg-amber-ink)]'
            }`}
          >
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-[var(--fg-ink)]">
              {submitState === 'submitted'
                ? 'Submitted (server confirmed)'
                : 'Saved on this device waiting to sync'}
            </h3>
            <p className="text-xs text-[var(--fg-secondary)]">
              {submitState === 'submitted'
                ? 'Your anonymous observation has been persisted and added to community observations.'
                : 'Your observation is queued locally and will sync automatically when connectivity returns.'}
            </p>
          </div>
          {submitState === 'submitted' && submittedReport?.trustScore !== undefined && (
            <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/60 p-3 text-xs space-y-1.5">
              <div className="flex items-center justify-center gap-2">
                <span className="font-semibold text-[var(--fg-ink)]">
                  Trust Score: <span className="font-mono">{submittedReport.trustScore}/100</span>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                    submittedReport.verificationTier === 'VERIFIED'
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : submittedReport.verificationTier === 'PENDING_AUDIT'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                  }`}
                >
                  {submittedReport.verificationTier === 'VERIFIED'
                    ? 'Verified'
                    : submittedReport.verificationTier === 'PENDING_AUDIT'
                    ? 'Pending Audit'
                    : 'Unverified'}
                </span>
              </div>
              {submittedReport.aiForensics && submittedReport.aiForensics.aiVerdict !== 'NO_PHOTO' && (
                <div className="flex items-center justify-center gap-2 pt-1">
                  <span className="text-[11px] text-[var(--fg-secondary)]">AI Authenticity Check:</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                      submittedReport.aiForensics.aiVerdict === 'AUTHENTIC_CAMERA'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : submittedReport.aiForensics.aiVerdict === 'METADATA_STRIPPED'
                        ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'bg-red-500/15 text-red-700 dark:text-red-300'
                    }`}
                  >
                    {submittedReport.aiForensics.aiVerdict === 'AUTHENTIC_CAMERA'
                      ? 'Camera Verified'
                      : submittedReport.aiForensics.aiVerdict === 'METADATA_STRIPPED'
                      ? 'Metadata Stripped'
                      : 'Suspected AI Image — Quarantined'}
                  </span>
                </div>
              )}
            </div>
          )}
          <Button variant="primary" onClick={onClose} className="w-full">
            Done
          </Button>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--fg-muted)]">
              <span>Step {Math.min(step, 4)} of 4</span>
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
            <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-[#DC2626] flex items-start gap-2 break-words overflow-hidden">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="min-w-0 break-words">{error}</span>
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
                {/* Animated Mumbai Water-Level Gauge */}
              <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 p-3 flex items-center gap-4">
                <div className="relative w-12 h-16 rounded-lg border border-sky-300/60 bg-sky-950/10 overflow-hidden shrink-0">
                  <motion.div
                    initial={false}
                    animate={{
                      height:
                        depthCm === 50
                          ? '85%'
                          : depthCm === 30
                          ? '55%'
                          : depthCm === 15
                          ? '28%'
                          : '0%',
                    }}
                    transition={prefersReducedMotion ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 24 }}
                    className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-teal-600 to-cyan-400/80"
                  />
                </div>
                <div className="text-xs">
                  <div className="font-bold text-[var(--fg-ink)]">
                    {depthCm === null ? 'Depth Unknown (Default)' : `Selected: ~${depthCm} cm`}
                  </div>
                  <div className="text-[11px] text-[var(--fg-muted)]">
                    {depthCm === null
                      ? 'Preserves depth_unknown=true without guessing.'
                      : 'Visual Mumbai landmark reference.'}
                  </div>
                </div>
              </div>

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

              <DepthCalibratorCards value={depthCm} onChange={setDepthCm} />

              <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/70 p-3 text-[11px] text-[var(--fg-secondary)] leading-relaxed">
                Reports are cross-checked against ward consensus, rainfall, and live traffic/rail feeds. Rate limits apply and borderline reports go to operator audit before affecting dispatch.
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
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)] text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setShareWithProfile(true)}
                  className={`min-h-[38px] rounded-lg px-2.5 transition-colors ${
                    shareWithProfile
                      ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm'
                      : 'text-[var(--fg-muted)]'
                  }`}
                >
                  Share with my Profile
                </button>
                <button
                  type="button"
                  onClick={() => setShareWithProfile(false)}
                  className={`min-h-[38px] rounded-lg px-2.5 transition-colors ${
                    !shareWithProfile
                      ? 'bg-[var(--fg-surface)] text-[var(--fg-ink)] shadow-sm'
                      : 'text-[var(--fg-muted)]'
                  }`}
                >
                  Submit Anonymously
                </button>
              </div>
              {shareWithProfile && (
                <div>
                  <label className="block text-xs font-bold text-[var(--fg-ink)] mb-1">
                    Display Name on Report
                  </label>
                  <input
                    type="text"
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name shown to community & operators"
                    className="w-full rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/50 px-3 py-2 text-xs text-[var(--fg-ink)]"
                  />
                </div>
              )}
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

              <div className="rounded-xl border border-dashed border-[var(--fg-border)] bg-[var(--fg-subtle)]/40 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 rounded-lg bg-[#0D9488] px-3 py-2 font-semibold text-white cursor-pointer hover:opacity-95">
                    <Camera className="w-4 h-4" />
                    <span>Take Live Photo (Camera)</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => handlePhotoChange(e, 'live_camera')}
                      className="hidden"
                    />
                  </label>

                  <label className="inline-flex items-center gap-1 font-semibold text-[var(--fg-teal)] hover:underline cursor-pointer">
                    <span>Upload from Gallery</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handlePhotoChange(e, 'gallery')}
                      className="hidden"
                    />
                  </label>
                </div>

                {photoPreview && (
                  <div className="flex items-center justify-between gap-2 text-xs pt-1">
                    <span className="truncate text-[var(--fg-ink)] font-medium">
                      {photoName} ·{' '}
                      <span className="text-[var(--fg-teal)]">
                        {captureSource === 'live_camera' ? 'Live Camera' : 'Gallery'}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoPreview(null);
                        setPhotoName(null);
                        setCaptureSource('none');
                        setCapturedAt(null);
                      }}
                      className="text-[#DC2626] inline-flex items-center gap-1 text-[11px] shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                )}

                <div className="inline-flex items-center gap-1.5 text-[11px] text-[#059669]">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  EXIF metadata auto-stripped for citizen privacy
                </div>
              </div>

              <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/70 p-3 text-[11px] text-[var(--fg-secondary)] leading-relaxed">
                Reports are cross-checked against ward consensus, rainfall, and live traffic/rail feeds. Rate limits apply and borderline reports go to operator audit before affecting dispatch.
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
                  trailingArrow
                  onClick={() => setStep(4)}
                  className="flex-1"
                >
                  Review and submit
                </Button>
              </div>
            </div>
          )}

          {/* Step 4: Review and submit */}
          {step === 4 && (
            <div className="space-y-4">
              <div className="rounded-md bg-[var(--fg-subtle)] p-3.5 space-y-2 text-xs">
                <div className="font-semibold text-[var(--fg-ink)]">Review your observation</div>
                <div>Location: {locationName.trim() || 'Mumbai Arterial'} ({lat.toFixed(4)}, {lng.toFixed(4)})</div>
                <div>Condition: {hazardType.replaceAll('_', ' ')}</div>
                <div>Depth: {depthCm === null ? 'Unknown (depth_unknown = true)' : `About ${depthCm} cm`}</div>
                <div>Notes: {description.trim() || 'None'}</div>
                <div>Photo: {photoName || 'None'}</div>
              </div>

              <div className="rounded-xl border border-[var(--fg-border)] bg-[var(--fg-subtle)]/70 p-3 text-[11px] text-[var(--fg-secondary)] leading-relaxed">
                Reports are cross-checked against ward consensus, rainfall, and live traffic/rail feeds. Rate limits apply and borderline reports go to operator audit before affecting dispatch.
              </div>

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setStep(3)}
                  leftIcon={<ChevronLeft className="w-4 h-4" />}
                >
                  Back
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={submitting}
                  success={false}
                  onClick={() => void handleSubmit()}
                  leftIcon={<Send className="w-4 h-4" />}
                  className="flex-1"
                >
                  {submitState === 'failed'
                    ? 'Retry'
                    : offlineMode
                      ? 'Save on this device'
                      : shareWithProfile
                        ? 'Submit Report'
                        : 'Submit Anonymous Report'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </ModalOrBottomSheet>
  );
}
