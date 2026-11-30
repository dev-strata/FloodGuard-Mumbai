'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  MapPin,
  PlusCircle,
  Search,
  ThumbsUp,
  Users,
  X,
} from 'lucide-react';
import type {
  CitizenFloodReport,
  HazardType,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  TelemetryCondition,
} from '@shared/types';
import MapCanvas from '@/components/MapCanvas';
import {
  EmptyState,
  MapLegendPanel,
  MetricCard,
  SectionHeader,
  StatusBadge,
  evidenceToBadgeTone,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';
import {
  formatRelativeIstTime,
  haversineDistanceKm,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';

interface CitizenCommunityTabProps {
  selectedArea: { id: string; name: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  confirmedReportIds: string[];
  submittedHistory: SubmittedReportRecord[];
  selectedReport: CitizenFloodReport | null;
  onSelectReport: (rep: CitizenFloodReport | null) => void;
  onConfirmObservation: (reportId: string) => Promise<void>;
  onOpenReportModal: () => void;
}

type CommunityFilter =
  | 'all'
  | HazardType
  | 'corroborated'
  | 'verified';

const FILTER_OPTIONS: Array<{ id: CommunityFilter; label: string }> = [
  { id: 'all', label: 'All Reports' },
  { id: 'waterlogging', label: 'Waterlogging' },
  { id: 'subway_flood', label: 'Subway / Underpass' },
  { id: 'drain_overflow', label: 'Drain Overflow' },
  { id: 'road_closure', label: 'Road Obstruction' },
  { id: 'corroborated', label: 'Corroborated' },
  { id: 'verified', label: 'Operator Verified' },
];

const HAZARD_LABELS: Record<HazardType, string> = {
  waterlogging: 'Waterlogged Road',
  subway_flood: 'Underpass / Subway',
  drain_overflow: 'Drain Overflow',
  road_closure: 'Road Obstruction',
};

export default function CitizenCommunityTab({
  selectedArea,
  userLocation,
  telemetry,
  offlineMode,
  riskGrid,
  hotspots,
  reports,
  publicIncidents,
  confirmedReportIds,
  submittedHistory,
  selectedReport,
  onSelectReport,
  onConfirmObservation,
  onOpenReportModal,
}: CitizenCommunityTabProps) {
  const [filter, setFilter] = useState<CommunityFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [confirmBusyId, setConfirmBusyId] = useState<string | null>(null);
  const [pageLimit, setPageLimit] = useState(12);

  const refLat = userLocation?.lat ?? selectedArea.lat;
  const refLng = userLocation?.lng ?? selectedArea.lng;

  const ownServerIds = useMemo(
    () => new Set(submittedHistory.map((h) => h.serverId).filter(Boolean) as string[]),
    [submittedHistory]
  );

  const corroboratedCount = reports.filter((r) => r.evidenceStatus === 'corroborated').length;
  const verifiedCount =
    reports.filter((r) => r.evidenceStatus === 'verified').length +
    publicIncidents.filter((i) => i.evidenceClassification === 'verified').length;

  const filteredReports = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return reports
      .filter((r) => {
        if (filter === 'corroborated') return r.evidenceStatus === 'corroborated';
        if (filter === 'verified') return r.evidenceStatus === 'verified';
        if (filter !== 'all') return r.hazardType === filter;
        return true;
      })
      .filter((r) =>
        !q
          ? true
          : r.locationName.toLowerCase().includes(q) ||
            r.ward.toLowerCase().includes(q) ||
            r.description.toLowerCase().includes(q)
      )
      .map((r) => ({
        report: r,
        distKm: haversineDistanceKm(refLat, refLng, r.lat, r.lng),
      }))
      .sort((a, b) => a.distKm - b.distKm);
  }, [reports, filter, searchTerm, refLat, refLng]);

  const handleConfirm = async (reportId: string) => {
    if (confirmBusyId) return;
    setConfirmBusyId(reportId);
    try {
      await onConfirmObservation(reportId);
    } finally {
      setConfirmBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Community Flood Watch"
        subtitle={`Real public citizen observations near ${selectedArea.name} (Ward ${selectedArea.ward}) and Greater Mumbai.`}
        action={
          <button
            type="button"
            onClick={onOpenReportModal}
            className="inline-flex items-center gap-2 rounded-xl bg-[#176B70] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#115256] min-h-[42px]"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Report Waterlogging</span>
          </button>
        }
      />

      {/* A. Community Overview Strip (real API counts only) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricCard
          label="Active Public Reports"
          value={`${reports.length}`}
          subtext="Last 3-hour active reporting window"
          icon={<Users className="w-4 h-4 text-[#176B70]" />}
        />
        <MetricCard
          label="Multi-Report Corroborated"
          value={`${corroboratedCount}`}
          subtext="2+ separate submissions within 600m"
          tone="amber"
        />
        <MetricCard
          label="Operator-Verified Items"
          value={`${verifiedCount}`}
          subtext="Reports & reviewed public incidents"
          tone="coral"
        />
        <div className="rounded-xl border border-[#DCE4E9] bg-white p-4 flex flex-col justify-between">
          <span className="text-xs font-medium text-[#627586]">Feed Provenance</span>
          <div className="mt-1">
            <StatusBadge tone={telemetryToBadgeTone(telemetry?.provenance?.status, offlineMode)} />
          </div>
          <span className="mt-1 text-xs text-[#627586]">
            Corroboration ≠ official verification
          </span>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#627586] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search street, landmark, or ward (e.g. Hindmata, K/W)..."
              aria-label="Filter community reports by keyword"
              className="w-full rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] pl-9 pr-3 py-2 text-sm text-[#172B3A] placeholder:text-[#7C8995] focus:border-[#176B70] focus:bg-white outline-none"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilter(opt.id)}
              className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                filter === opt.id
                  ? 'border-[#176B70] bg-[#176B70] text-white'
                  : 'border-[#DCE4E9] bg-[#F8FAFB] text-[#627586] hover:text-[#102A43]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Split Map + Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Report Feed */}
        <div className="lg:col-span-7 space-y-3">
          {filteredReports.length === 0 ? (
            <EmptyState
              title="No matching community reports"
              description="Try clearing your search or category filter, or submit a new observation if you encounter waterlogging."
              action={
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearchTerm('');
                  }}
                  className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-4 py-2 text-xs font-semibold text-[#102A43]"
                >
                  Reset Filters
                </button>
              }
            />
          ) : (
            <>
              <div className="space-y-3">
                {filteredReports.slice(0, pageLimit).map(({ report: r, distKm }) => {
                  const alreadyConfirmed = confirmedReportIds.includes(r.id);
                  const isOwnReport = ownServerIds.has(r.id);
                  return (
                    <article
                      key={r.id}
                      className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm hover:border-[#176B70]/60 transition-colors space-y-2.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onSelectReport(r)}
                          className="text-left group"
                        >
                          <div className="text-xs font-semibold uppercase tracking-wide text-[#176B70]">
                            {HAZARD_LABELS[r.hazardType] || r.hazardType} • Ward {r.ward}
                          </div>
                          <h3 className="text-base font-semibold text-[#102A43] group-hover:underline mt-0.5">
                            {r.locationName}
                          </h3>
                        </button>
                        <StatusBadge tone={evidenceToBadgeTone(r.evidenceStatus)} />
                      </div>

                      <p className="text-sm text-[#172B3A] leading-relaxed">{r.description}</p>

                      {r.corroborationReason && (
                        <div className="rounded-lg border border-[#D97706]/30 bg-[#FEF3C7]/60 px-3 py-1.5 text-xs text-[#92400E]">
                          {r.corroborationReason}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE4E9]">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#627586] font-mono tabular-nums">
                          <span>~{distKm.toFixed(1)} km</span>
                          <span>•</span>
                          <span>{formatRelativeIstTime(r.createdAt)}</span>
                          <span>•</span>
                          <span>
                            {r.depthUnknown || r.reportedDepthCm === null
                              ? 'Depth unknown (user skipped)'
                              : `~${r.reportedDepthCm.toFixed(0)} cm (user estimate)`}
                          </span>
                          {r.hasPhoto && (
                            <span className="inline-flex items-center gap-1 text-[#176B70]">
                              <Camera className="w-3.5 h-3.5" /> Photo attached
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectReport(r)}
                            className="rounded-lg border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-1.5 text-xs font-semibold text-[#102A43] hover:bg-[#F1F5F9]"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            disabled={alreadyConfirmed || isOwnReport || confirmBusyId === r.id}
                            onClick={() => handleConfirm(r.id)}
                            title={
                              isOwnReport
                                ? 'Cannot confirm your own submission'
                                : alreadyConfirmed
                                ? 'Already confirmed from this browser'
                                : 'Confirm you also observe this condition'
                            }
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors min-h-[34px] ${
                              alreadyConfirmed || isOwnReport
                                ? 'border-[#DCE4E9] bg-[#F3F6F8] text-[#627586] cursor-not-allowed'
                                : 'border-[#176B70]/35 bg-[#E6F4F4] text-[#115256] hover:bg-[#D5ECEC]'
                            }`}
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                            <span>
                              {isOwnReport
                                ? `Own Report (${r.upvotes})`
                                : alreadyConfirmed
                                ? `Confirmed (${r.upvotes})`
                                : `I can confirm (${r.upvotes})`}
                            </span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {filteredReports.length > pageLimit && (
                <button
                  type="button"
                  onClick={() => setPageLimit((p) => p + 12)}
                  className="w-full rounded-xl border border-[#DCE4E9] bg-white py-2.5 text-sm font-semibold text-[#102A43] hover:bg-[#F3F6F8]"
                >
                  Show More ({filteredReports.length - pageLimit} remaining)
                </button>
              )}
            </>
          )}
        </div>

        {/* Community Map */}
        <div className="lg:col-span-5 space-y-3">
          <div className="h-[380px] lg:h-[520px]">
            <MapCanvas
              theme="light"
              role="citizen"
              riskGrid={riskGrid}
              hotspots={hotspots}
              routeResult={null}
              isolation={null}
              reports={filteredReports.map((x) => x.report)}
              publicIncidents={publicIncidents}
              pickMode={null}
              originCoord={null}
              destCoord={null}
              userLocation={userLocation}
              onMapClick={(lat, lng) => {
                // Find nearest matching public report within 350m cleanly
                const closest = filteredReports.find(
                  ({ report }) => haversineDistanceKm(lat, lng, report.lat, report.lng) <= 0.35
                );
                if (closest) onSelectReport(closest.report);
              }}
              initialCenter={{ lat: refLat, lng: refLng, zoom: 12.2 }}
            />
          </div>
          <MapLegendPanel />
        </div>
      </div>

      {/* Report Detail Modal */}
      {selectedReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102A43]/45 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="community-report-detail-title"
            className="w-full max-w-lg rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto urban-scroll"
          >
            <div className="flex items-start justify-between gap-2 border-b border-[#DCE4E9] pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={evidenceToBadgeTone(selectedReport.evidenceStatus)} />
                  <span className="text-xs font-mono text-[#627586]">
                    Ward {selectedReport.ward}
                  </span>
                </div>
                <h3
                  id="community-report-detail-title"
                  className="text-lg font-semibold text-[#102A43] mt-1"
                >
                  {selectedReport.locationName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => onSelectReport(null)}
                aria-label="Close report detail"
                className="p-2 rounded-lg text-[#627586] hover:bg-[#F3F6F8]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-sm text-[#172B3A]">
              <p className="leading-relaxed">{selectedReport.description}</p>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
                  <div className="text-[#627586]">Category</div>
                  <div className="font-semibold text-[#102A43] mt-0.5">
                    {HAZARD_LABELS[selectedReport.hazardType]}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
                  <div className="text-[#627586]">User-Submitted Water Depth</div>
                  <div className="font-semibold text-[#102A43] mt-0.5">
                    {selectedReport.depthUnknown || selectedReport.reportedDepthCm === null
                      ? 'Not estimated ("I don’t know")'
                      : `~${selectedReport.reportedDepthCm} cm (Unverified user estimate)`}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
                  <div className="text-[#627586]">Reported</div>
                  <div className="font-mono font-semibold text-[#102A43] mt-0.5 tabular-nums">
                    {formatRelativeIstTime(selectedReport.createdAt)}
                  </div>
                </div>
                <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3">
                  <div className="text-[#627586]">Vehicles Stalled</div>
                  <div className="font-semibold text-[#102A43] mt-0.5">
                    {selectedReport.vehicleStuck ? 'Yes (reported)' : 'No / Unspecified'}
                  </div>
                </div>
              </div>

              {selectedReport.corroborationReason && (
                <div className="rounded-xl border border-[#D97706]/35 bg-[#FEF3C7]/65 p-3 text-xs text-[#92400E]">
                  <strong>Corroboration Basis:</strong> {selectedReport.corroborationReason}
                </div>
              )}

              <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs text-[#627586] space-y-1">
                <div className="font-semibold text-[#102A43] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#176B70]" />
                  <span>Privacy &amp; Verification Notice</span>
                </div>
                <p>
                  Public detail views omit reporter identity and raw upload blobs. Community confirmations raise observation support counts cleanly; official operator verification is marked separately as OPERATOR VERIFIED.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#DCE4E9]">
              <button
                type="button"
                disabled={
                  confirmedReportIds.includes(selectedReport.id) ||
                  ownServerIds.has(selectedReport.id) ||
                  confirmBusyId === selectedReport.id
                }
                onClick={() => handleConfirm(selectedReport.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#176B70] px-4 py-2 text-xs font-semibold text-white hover:bg-[#115256] disabled:opacity-50"
              >
                <ThumbsUp className="w-3.5 h-3.5" />
                <span>
                  {ownServerIds.has(selectedReport.id)
                    ? 'Own Submission'
                    : confirmedReportIds.includes(selectedReport.id)
                    ? `Confirmed (${selectedReport.upvotes})`
                    : `I can confirm this (${selectedReport.upvotes})`}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onSelectReport(null)}
                className="rounded-xl border border-[#DCE4E9] px-4 py-2 text-xs font-semibold text-[#102A43] hover:bg-[#F3F6F8]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
