'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  MapPin,
  Send,
  ShieldCheck,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type { CitizenFloodReport, CreateReportPayload, HazardType } from '@shared/types';
import { enqueueWebOfflineReport, recordSubmittedReport } from '@/lib/citizenStorage';
import { submitCitizenReportWithMeta } from '@/lib/api';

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
  { value: 'waterlogging', label: 'Waterlogged Road', hint: 'Standing surface water across carriageways' },
  { value: 'subway_flood', label: 'Flooded Underpass / Subway', hint: 'Rail or road underpass submerged' },
  { value: 'drain_overflow', label: 'Drainage Overflow', hint: 'Open outfall or storm drain surcharge' },
  { value: 'road_closure', label: 'Road Obstruction / Closed', hint: 'Impassable carriageway or blocked lane' },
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
  const fallbackCoord = pickedCoord || defaultArea || MUMBAI_NEIGHBOURHOODS[1];
  const [lat, setLat] = useState(fallbackCoord.lat);
  const [lng, setLng] = useState(fallbackCoord.lng);
  const [locationAccuracyMsg, setLocationAccuracyMsg] = useState<string>('Using selected neighbourhood reference pin');
  const [locationName, setLocationName] = useState('');
  const [hazardType, setHazardType] = useState<HazardType>('waterlogging');
  const [depthUnknown, setDepthUnknown] = useState(false);
  const [depthCm, setDepthCm] = useState<number | null>(null);
  const [description, setDescription] = useState('');
  const [vehicleStuck, setVehicleStuck] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitStatusText, setSubmitStatusText] = useState<string | null>(null);
  const [locatingGps, setLocatingGps] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (pickedCoord) {
      setLat(pickedCoord.lat);
      setLng(pickedCoord.lng);
      setLocationAccuracyMsg(
        `Map pin set at ${pickedCoord.lat.toFixed(4)}, ${pickedCoord.lng.toFixed(4)}`
      );
      if (pickedCoord.name && !locationName.trim()) {
        setLocationName(pickedCoord.name);
      }
    } else if (defaultArea && open) {
      setLat(defaultArea.lat);
      setLng(defaultArea.lng);
      setLocationAccuracyMsg(`Near ${defaultArea.name} (adjust with GPS or Map Pin)`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickedCoord, open]);

  if (!open) return null;

  const generateClientId = () =>
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `fg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setErrorMsg('Browser GPS unavailable; please choose a neighbourhood or pin the map.');
      return;
    }
    setLocatingGps(true);
    setErrorMsg(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude);
        setLng(pos.coords.longitude);
        setLocationAccuracyMsg(
          `GPS fixed (±${Math.round(pos.coords.accuracy)}m accuracy)`
        );
        setLocatingGps(false);
      },
      () => {
        setErrorMsg('Location permission declined or timed out. Use Pin on Map instead.');
        setLocatingGps(false);
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type)) {
      setErrorMsg('Only JPEG or PNG street photographs are accepted.');
      return;
    }
    if (file.size > 290 * 1024) {
      setErrorMsg('Please select a JPEG/PNG image under 290 KB.');
      return;
    }
    setErrorMsg(null);
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : null;
      setPhotoPreview(result);
      setPhotoBase64(result);
    };
    reader.readAsDataURL(file);
  };

  const clearPhoto = () => {
    setPhotoPreview(null);
    setPhotoBase64(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    const loc = locationName.trim();
    if (loc.length < 2) {
      setErrorMsg('Please enter a street, subway, or junction name (minimum 2 characters).');
      return;
    }
    const isDepthOmitted = depthUnknown || depthCm === null;
    if (!isDepthOmitted && (depthCm < 0 || depthCm > 250)) {
      setErrorMsg('Estimated water depth must be between 0 and 250 cm.');
      return;
    }
    setErrorMsg(null);
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitStatusText(photoBase64 ? 'Uploading photo & verifying report...' : 'Submitting anonymous report...');
    const clientReportId = generateClientId();
    const payload: CreateReportPayload = {
      clientReportId,
      lat,
      lng,
      locationName: loc,
      hazardType,
      reportedDepthCm: isDepthOmitted ? undefined : depthCm,
      depthUnknown: isDepthOmitted,
      description: description.trim() || 'Citizen-reported waterlogging condition.',
      vehicleStuck,
      photoBase64,
    };

    try {
      if (offlineMode) {
        throw new Error('Offline mode active');
      }
      const res = await submitCitizenReportWithMeta(payload);
      recordSubmittedReport({
        clientReportId,
        serverId: res.report.id,
        trackingToken: res.trackingToken,
        locationName: res.report.locationName,
        ward: res.report.ward,
        hazardType: res.report.hazardType,
        submittedAt: res.report.createdAt,
        synced: true,
        deduplicated: res.deduplicated,
        evidenceStatus: res.report.evidenceStatus,
        operationalStatus: res.report.operationalStatus,
        reportedDepthCm: res.report.reportedDepthCm,
        depthUnknown: res.report.depthUnknown,
      });
      setLocationName('');
      setDescription('');
      setVehicleStuck(false);
      setDepthUnknown(false);
      setDepthCm(null);
      clearPhoto();
      onReportCompleted({
        synced: true,
        report: res.report,
        clientReportId,
        deduplicated: res.deduplicated,
        message: res.deduplicated
          ? `Existing report matched (${res.report.id.slice(0, 8)}). Current status: ${res.report.evidenceStatus.toUpperCase()}.`
          : `Report received by FloodGuard (${res.report.id.slice(0, 8)}). Recorded as REPORTED (unverified until corroborated).`,
      });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Validation (422) or duplicate warning (409) must stay interactive cleanly instead of faking offline queueing
      if (msg.includes('API 422') || msg.includes('API 409')) {
        setErrorMsg(
          msg.includes('API 409')
            ? 'A similar active report was already submitted nearby in the last 5 minutes. You can confirm it in Community instead.'
            : 'Coordinates must lie inside Greater Mumbai and description/image fields must be valid.'
        );
        return;
      }

      enqueueWebOfflineReport(payload);
      setLocationName('');
      setDescription('');
      setVehicleStuck(false);
      setDepthUnknown(false);
      setDepthCm(null);
      clearPhoto();
      onReportCompleted({
        synced: false,
        clientReportId,
        message: `Saved on this device — waiting to sync (Local ID ${clientReportId.slice(0, 8)}).`,
      });
      onClose();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setSubmitStatusText(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#102A43]/50 p-0 sm:p-4 overflow-y-auto">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-flood-modal-title"
        className="w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-2xl max-h-[92vh] overflow-y-auto urban-scroll"
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#DCE4E9]">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-[#FDF5E6] text-[#9A670F] border border-[#D69A35]/40">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 id="report-flood-modal-title" className="text-base font-semibold text-[#102A43]">
                Report Waterlogging
              </h2>
              <p className="text-xs text-[#627586] mt-0.5">
                Anonymous submission • Enters as Reported (unverified until corroborated or reviewed)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close report form"
            className="p-2 rounded-lg text-[#627586] hover:bg-[#F3F6F8] hover:text-[#102A43]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="flex items-start gap-2 rounded-xl border border-[#176B70]/25 bg-[#E6F4F4] px-3 py-2.5 text-xs text-[#115256]">
            <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              No name, phone number, account ID, or photo EXIF location metadata is stored publicly. Uploaded photos have EXIF stripped on receipt.
            </span>
          </div>

          {offlineMode && (
            <div className="flex items-center gap-2 rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] px-3 py-2 text-xs text-[#85580A]">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>Offline mode active — submission will save on this device and sync on reconnect.</span>
            </div>
          )}

          {/* Location Selection */}
          <div className="space-y-2">
            <label htmlFor="report-location-name" className="block text-xs font-semibold text-[#102A43]">
              1. Street / Junction / Landmark *
            </label>
            <input
              id="report-location-name"
              type="text"
              required
              placeholder="e.g. Milan Subway West Approach"
              value={locationName}
              onChange={(e) => setLocationName(e.target.value)}
              className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2.5 text-sm text-[#172B3A] placeholder:text-[#7C8995] focus:border-[#176B70] focus:bg-white outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleUseGps}
                disabled={locatingGps}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4E9] bg-white px-3 py-2 text-xs font-semibold text-[#102A43] hover:bg-[#F3F6F8] min-h-[36px]"
              >
                <Crosshair className="w-3.5 h-3.5 text-[#176B70]" />
                <span>{locatingGps ? 'Locating...' : 'Use Current Location'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onStartPickCoord();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#176B70]/35 bg-[#E6F4F4] px-3 py-2 text-xs font-semibold text-[#115256] hover:bg-[#D5ECEC] min-h-[36px]"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>Pin on Map</span>
              </button>
            </div>
            <p className="text-xs text-[#627586] font-mono tabular-nums">{locationAccuracyMsg}</p>
          </div>

          {/* Category */}
          <div className="space-y-1.5">
            <label htmlFor="report-hazard-type" className="block text-xs font-semibold text-[#102A43]">
              2. Condition Category
            </label>
            <select
              id="report-hazard-type"
              value={hazardType}
              onChange={(e) => setHazardType(e.target.value as HazardType)}
              className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2.5 text-sm text-[#172B3A] focus:border-[#176B70] focus:bg-white outline-none"
            >
              {HAZARD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </div>

          {/* Optional Water Depth Estimate (No misleading default selected) */}
          <div className="space-y-2 rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#102A43]">
                3. Water Depth Estimate (Optional — User Estimate Only)
              </span>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-[#172B3A] cursor-pointer">
                <input
                  type="checkbox"
                  checked={depthUnknown}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setDepthUnknown(checked);
                    if (checked) setDepthCm(null);
                  }}
                  className="rounded border-[#DCE4E9] text-[#176B70]"
                />
                <span>I don’t know depth</span>
              </label>
            </div>
            {depthUnknown ? (
              <p className="text-xs text-[#627586]">
                Depth estimate disabled and recorded as unestimated (never converted to 0 cm).
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#627586]">
                  <span>
                    {depthCm === null
                      ? 'Optional: choose a visual depth preset or slider if safe to estimate'
                      : 'Visual street-level guess (not sensor-measured)'}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-[#102A43]">
                    {depthCm === null ? 'Not specified' : `${depthCm} cm`}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { label: 'Ankle (~15 cm)', cm: 15 },
                    { label: 'Knee / Bumper (~30 cm)', cm: 30 },
                    { label: 'Waist (~50 cm)', cm: 50 },
                  ].map((p) => {
                    const active = depthCm === p.cm;
                    return (
                      <button
                        key={p.cm}
                        type="button"
                        onClick={() => setDepthCm(active ? null : p.cm)}
                        className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                          active
                            ? 'border-[#176B70] bg-[#E6F4F4] text-[#115256]'
                            : 'border-[#DCE4E9] bg-white text-[#627586] hover:text-[#102A43]'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                  {depthCm !== null && (
                    <button
                      type="button"
                      onClick={() => setDepthCm(null)}
                      className="rounded-lg border border-[#DCE4E9] bg-white px-2.5 py-1 text-xs font-medium text-[#627586] hover:text-[#102A43]"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {depthCm !== null && (
                  <input
                    type="range"
                    aria-label="Estimated water depth in cm"
                    min={5}
                    max={150}
                    step={5}
                    value={depthCm}
                    onChange={(e) => setDepthCm(Number(e.target.value))}
                    className="w-full urban-slider"
                  />
                )}
              </div>
            )}
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <div className="flex justify-between">
              <label htmlFor="report-description" className="text-xs font-semibold text-[#102A43]">
                4. What do you see?
              </label>
              <span className="text-[11px] font-mono tabular-nums text-[#627586]">
                {description.length}/500
              </span>
            </div>
            <textarea
              id="report-description"
              maxLength={500}
              rows={2}
              placeholder="e.g. Ankle-deep standing water near north subway ramp; left lane blocked."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-sm text-[#172B3A] placeholder:text-[#7C8995] focus:border-[#176B70] focus:bg-white outline-none"
            />
          </div>

          {/* Optional Photo */}
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-[#102A43]">
              5. Optional Photograph (JPEG/PNG ≤ 290 KB)
            </span>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png"
              onChange={handlePhotoChange}
              className="hidden"
            />
            {photoPreview ? (
              <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-2 space-y-2">
                <img
                  src={photoPreview}
                  alt="Selected street waterlogging preview"
                  className="w-full h-36 object-cover rounded-lg"
                />
                <div className="flex justify-between items-center text-xs">
                  <span className="text-[#176B70] font-medium flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Ready (EXIF stripped on upload)
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="text-xs font-semibold text-[#102A43] hover:underline"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      onClick={clearPhoto}
                      className="text-xs font-semibold text-[#C65B50] flex items-center gap-1 hover:underline"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8FAFB] px-4 py-2.5 text-xs font-semibold text-[#102A43] hover:bg-[#F1F5F9]"
              >
                <Camera className="w-4 h-4 text-[#176B70]" />
                <span>Attach Street Photo</span>
              </button>
            )}
          </div>

          <label className="flex items-center gap-2 text-sm text-[#172B3A] cursor-pointer">
            <input
              type="checkbox"
              checked={vehicleStuck}
              onChange={(e) => setVehicleStuck(e.target.checked)}
              className="rounded border-[#DCE4E9]"
            />
            <span>Vehicles appear stalled or road lanes are obstructed</span>
          </label>

          {submitStatusText && !errorMsg && (
            <div className="rounded-xl border border-[#176B70]/30 bg-[#E6F4F4] px-3 py-2 text-xs text-[#115256]">
              {submitStatusText}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="rounded-xl border border-[#C65B50]/40 bg-[#FCEBE9] px-3 py-2 text-xs text-[#8A2E25]"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#DCE4E9]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#DCE4E9] bg-white px-4 py-2.5 text-sm font-medium text-[#172B3A] hover:bg-[#F3F6F8] min-h-[42px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-xl bg-[#176B70] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#115256] disabled:opacity-60 min-h-[42px]"
            >
              <Send className="w-4 h-4" />
              <span>{submitting ? 'Submitting...' : 'Submit Report'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
