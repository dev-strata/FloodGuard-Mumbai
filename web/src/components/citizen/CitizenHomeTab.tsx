'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CloudRain,
  Compass,
  Layers,
  MapPin,
  MessageSquareWarning,
  Navigation,
  RefreshCw,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import { MUMBAI_NEIGHBOURHOODS } from '@shared/constants';
import type {
  CitizenFloodReport,
  ExplainResponse,
  HotspotStatus,
  PublicIncidentSummary,
  RiskGridResponse,
  TelemetryCondition,
} from '@shared/types';
import MapCanvas, {
  DEFAULT_LAYER_VISIBILITY,
  type MapLayerVisibility,
} from '@/components/MapCanvas';
import ExplainPopup from '@/components/ExplainPopup';
import WeatherSummaryCard from '@/components/weather/WeatherSummaryCard';
import {
  EmptyState,
  MapLegendPanel,
  MetricCard,
  RiskIndicator,
  SectionHeader,
  StatusBadge,
  evidenceToBadgeTone,
  telemetryToBadgeTone,
} from '@/components/ui/Primitives';
import {
  formatRelativeIstTime,
  haversineDistanceKm,
  type QueuedWebReport,
  type SubmittedReportRecord,
} from '@/lib/citizenStorage';

export type CitizenSection = 'home' | 'travel' | 'community' | 'alerts' | 'help';

interface CitizenHomeTabProps {
  selectedArea: { id: string; name: string; area: string; lat: number; lng: number; ward: string };
  userLocation: { lat: number; lng: number } | null;
  telemetry: TelemetryCondition | null;
  offlineMode: boolean;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  publicIncidents: PublicIncidentSummary[];
  submittedHistory: SubmittedReportRecord[];
  offlineQueue: QueuedWebReport[];
  explainData: ExplainResponse | null;
  selectedEdgeId: string | null;
  onSelectNeighbourhood: (id: string) => void;
  onLocateMe: () => void;
  onNavigateTab: (tab: CitizenSection) => void;
  onOpenReportModal: () => void;
  onMapInspect: (lat: number, lng: number, edgeId?: string) => void;
  onCloseExplain: () => void;
  onSyncOfflineQueue: () => void;
  onOpenReportDetail: (rep: CitizenFloodReport) => void;
}

export default function CitizenHomeTab({
  selectedArea,
  userLocation,
  telemetry,
  offlineMode,
  riskGrid,
  hotspots,
  reports,
  publicIncidents,
  submittedHistory,
  offlineQueue,
  explainData,
  selectedEdgeId,
  onSelectNeighbourhood,
  onLocateMe,
  onNavigateTab,
  onOpenReportModal,
  onMapInspect,
  onCloseExplain,
  onSyncOfflineQueue,
  onOpenReportDetail,
}: CitizenHomeTabProps) {
  const [layers, setLayers] = useState<MapLayerVisibility>(DEFAULT_LAYER_VISIBILITY);

  const refLat = userLocation?.lat ?? selectedArea.lat;
  const refLng = userLocation?.lng ?? selectedArea.lng;

  // Nearest hotspot or ward match as neighbourhood summary context
  const nearestHotspot = hotspots
    .map((h) => ({
      spot: h,
      distKm: haversineDistanceKm(refLat, refLng, h.lat, h.lng),
    }))
    .sort((a, b) => a.distKm - b.distKm)[0];

  const nearbyReports = reports
    .map((r) => ({
      report: r,
      distKm: haversineDistanceKm(refLat, refLng, r.lat, r.lng),
    }))
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, 5);

  const nearbyPublicIncidents = publicIncidents
    .map((inc) => ({
      inc,
      distKm: haversineDistanceKm(refLat, refLng, inc.lat, inc.lng),
    }))
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, 3);

  const freshnessTone = telemetryToBadgeTone(telemetry?.provenance?.status, offlineMode);
  const obsTime = telemetry?.provenance?.dataTimestamp || telemetry?.updatedAt || null;

  return (
    <div className="space-y-6">
      {/* B. Local Situation Summary */}
      <section
        aria-label="Local flood overview"
        className="citizen-overview rounded-2xl border border-[#DCE4E9] bg-white p-5 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-[#1677D2]">
                Selected Neighbourhood • Ward {selectedArea.ward}
              </span>
              <StatusBadge tone={freshnessTone} />
            </div>
            <h1 className="text-2xl font-bold text-[#102A43] tracking-tight">
              Your local flood overview
            </h1>
            <p className="text-sm text-[#627586] max-w-2xl leading-relaxed">
              {nearestHotspot
                ? `For ${selectedArea.name}: the closest monitored arterial corridor is ${nearestHotspot.spot.name}, ${nearestHotspot.distKm.toFixed(1)} km away. Its current modelled screening is ${nearestHotspot.spot.riskCategory} risk; this is an estimate, not a measured flood condition.`
                : `Select a Mumbai neighbourhood or inspect the map to review current flood screening for ${selectedArea.name}.`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="citizen-area-select" className="sr-only">
              Select Mumbai neighbourhood
            </label>
            <select
              id="citizen-area-select"
              value={selectedArea.id}
              onChange={(e) => onSelectNeighbourhood(e.target.value)}
              className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3 py-2 text-sm font-medium text-[#102A43] outline-none focus:border-[#176B70] min-h-[42px]"
            >
              {MUMBAI_NEIGHBOURHOODS.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.name} (Ward {n.ward})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onLocateMe}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DCE4E9] bg-white px-3.5 py-2 text-sm font-medium text-[#102A43] hover:bg-[#F3F6F8] min-h-[42px]"
            >
              <Compass className="w-4 h-4 text-[#176B70]" />
              <span>Use GPS</span>
            </button>
          </div>
        </div>

        {/* Metrics + Honest Explanation */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-4 flex flex-col justify-between gap-2">
            <span className="text-xs font-medium text-[#627586]">
              Nearest Arterial Modelled Risk
            </span>
            {nearestHotspot ? (
              <RiskIndicator
                score={nearestHotspot.spot.riskScore}
                category={nearestHotspot.spot.riskCategory}
                severity={nearestHotspot.spot.severity}
              />
            ) : (
              <StatusBadge tone="unavailable" />
            )}
            <span className="text-xs text-[#627586]">
              Heuristic score, NOT flood probability or measured depth
            </span>
          </div>

          <MetricCard
            label="Mumbai Ref. Rainfall & +6h"
            value={
              telemetry?.rainfallAvailable && telemetry?.rainfall1hMm !== null && telemetry?.rainfall1hMm !== undefined
                ? `${telemetry.rainfall1hMm.toFixed(1)} mm/hr`
                : 'Unavailable'
            }
            subtext={
              telemetry?.rainfallAvailable &&
              telemetry?.rainfall6hMm !== null &&
              telemetry?.rainfall6hMm !== undefined &&
              telemetry?.forecastNext6hMm !== null &&
              telemetry?.forecastNext6hMm !== undefined
                ? `6h ${telemetry.rainfall6hMm.toFixed(0)} mm • Next 6h +${telemetry.forecastNext6hMm.toFixed(0)} mm`
                : telemetry?.weather?.error || 'Live/cached rainfall unavailable'
            }
            icon={<CloudRain className="w-4 h-4 text-[#176B70]" />}
          />

          <MetricCard
            label="Active Citizen Reports"
            value={`${reports.length}`}
            subtext={`${reports.filter((r) => r.evidenceStatus === 'corroborated').length} corroborated • ${reports.filter((r) => r.evidenceStatus === 'verified').length} operator verified`}
            tone="amber"
            icon={<MessageSquareWarning className="w-4 h-4 text-[#D69A35]" />}
          />

          <MetricCard
            label="Update Freshness & Quality"
            value={obsTime ? formatRelativeIstTime(obsTime) : 'Baseline'}
            subtext={
              nearestHotspot
                ? `Quality: ${nearestHotspot.spot.dataQualityLevel.toUpperCase()} • ${nearestHotspot.spot.missingInputs.length} unmeasured inputs`
                : 'Source provenance tracked'
            }
            icon={<Waves className="w-4 h-4 text-[#627586]" />}
          />
        </div>

        {/* Missing Inputs Transparency Callout */}
        {nearestHotspot && nearestHotspot.spot.missingInputs.length > 0 && (
          <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] px-3.5 py-2.5 text-xs text-[#627586] flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 break-words">
              <strong className="text-[#102A43]">What remains uncertain:</strong>{' '}
              {nearestHotspot.spot.missingInputs
                .slice(0, 3)
                .map((s) =>
                  ({
                    imperviousness_10m_lulc_raster: 'fine 10m impervious surface map',
                    true_dem_flow_accumulation_hand: 'micro-scale DEM flow paths',
                    local_swd_drainage_capacity: 'underground SWD drain capacity',
                    live_tidal_gauge: 'official tide-station reading',
                    live_imd_rain_gauge: 'physical rain-gauge reading',
                    live_weather_precipitation_unavailable: 'live Open-Meteo rainfall feed',
                    coastal_sea_level_estimate_unavailable: 'coastal sea-level model feed',
                    official_imd_rain_gauge_and_colaba_tide_gauge: 'IMD rain gauge & Colaba tide gauge',
                    official_imd_rain_gauge: 'IMD physical rain gauge',
                    official_colaba_apollo_bunder_tide_gauge: 'Colaba tide gauge',
                  }[s] || s.replaceAll('_', ' '))
                )
                .join(' · ')}{' '}
              ({telemetry?.provenance?.sourceType?.replaceAll('_', ' ') || 'NWP forecast'} — not an IMD physical rain gauge).
            </span>
            <button
              type="button"
              onClick={() => onNavigateTab('help')}
              className="font-semibold text-[#176B70] hover:underline shrink-0"
            >
              How scoring works
            </button>
          </div>
        )}
      </section>

      <WeatherSummaryCard telemetry={telemetry} offlineMode={offlineMode} compact showTide />

      {(() => {
        const verifiedClosures = reports.filter(
          (r) =>
            r.evidenceStatus === 'verified' &&
            r.operationalStatus === 'active' &&
            (r.hazardType === 'road_closure' || r.hazardType === 'subway_flood')
        );
        if (verifiedClosures.length === 0) return null;
        return (
          <section className="rounded-2xl border border-[#C65B50]/45 bg-[#FCEBE9] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-sm font-bold text-[#8A2E25] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>Active Operator-Verified Closures / Subway Hazards ({verifiedClosures.length})</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('travel')}
                className="text-xs font-semibold text-[#8A2E25] underline"
              >
                Check safe routes →
              </button>
            </div>
            <div className="flex flex-wrap gap-2 text-xs text-[#8A2E25]">
              {verifiedClosures.slice(0, 4).map((vc) => (
                <button
                  key={vc.id}
                  type="button"
                  onClick={() => onMapInspect(vc.lat, vc.lng)}
                  className="rounded-lg border border-[#C65B50]/35 bg-white px-2.5 py-1 font-medium hover:bg-[#FFF5F4]"
                >
                  {vc.locationName} (Ward {vc.ward})
                </button>
              ))}
            </div>
          </section>
        );
      })()}

      {/* E. Quick Actions */}
      <section aria-label="Quick actions" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => onNavigateTab('travel')}
          className="flex items-center gap-3 rounded-xl border border-[#176B70]/25 bg-white p-4 text-left hover:border-[#176B70] hover:bg-[#F8FAFB] transition-colors shadow-sm"
        >
          <div className="p-2.5 rounded-xl bg-[#E6F4F4] text-[#176B70]">
            <Navigation className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[#102A43]">Plan a Journey</div>
            <div className="text-xs text-[#627586]">Compare route exposure</div>
          </div>
        </button>

        <button
          type="button"
          onClick={onOpenReportModal}
          className="flex items-center gap-3 rounded-xl border border-[#D69A35]/40 bg-[#FDF5E6] p-4 text-left hover:border-[#D69A35] transition-colors shadow-sm"
        >
          <div className="p-2.5 rounded-xl bg-white text-[#9A670F] border border-[#D69A35]/30">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[#102A43]">Report Waterlogging</div>
            <div className="text-xs text-[#85580A]">Share anonymous condition</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('community')}
          className="flex items-center gap-3 rounded-xl border border-[#DCE4E9] bg-white p-4 text-left hover:border-[#176B70] hover:bg-[#F8FAFB] transition-colors shadow-sm"
        >
          <div className="p-2.5 rounded-xl bg-[#F3F6F8] text-[#102A43]">
            <MessageSquareWarning className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[#102A43]">View Nearby Reports</div>
            <div className="text-xs text-[#627586]">{reports.length} community observations</div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('help')}
          className="flex items-center gap-3 rounded-xl border border-[#DCE4E9] bg-white p-4 text-left hover:border-[#176B70] hover:bg-[#F8FAFB] transition-colors shadow-sm"
        >
          <div className="p-2.5 rounded-xl bg-[#F3F6F8] text-[#176B70]">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-semibold text-[#102A43]">Safety &amp; Help</div>
            <div className="text-xs text-[#627586]">Guidance &amp; Mumbai helplines</div>
          </div>
        </button>
      </section>

      {/* F. Neighbourhood Map Preview & Nearby Situation Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 min-w-0 space-y-3">
          <SectionHeader
            title="Neighbourhood Flood Map"
            subtitle="Dashed lines show modelled risk estimates. Solid pins show submitted or verified observations."
          />

          {/* Compact Layer Toggle Strip */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 font-semibold text-[#627586] mr-1">
              <Layers className="w-3.5 h-3.5" /> Layers:
            </span>
            {(
              [
                ['modelledRisk', 'Modelled Risk'],
                ['reports', 'Citizen Reports'],
                ['corroborated', 'Corroborated'],
                ['verifiedIncidents', 'Verified Incidents'],
                ['unknownCoverage', 'Unknown Drainage'],
              ] as Array<[keyof MapLayerVisibility, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setLayers((prev) => ({ ...prev, [k]: !prev[k] }))}
                className={`rounded-full border px-2.5 py-1 font-medium transition-colors ${
                  layers[k]
                    ? 'border-[#176B70] bg-[#E6F4F4] text-[#115256]'
                    : 'border-[#DCE4E9] bg-white text-[#627586]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div
            className="citizen-map h-[360px] md:h-[420px]"
            role="region"
            aria-label="Interactive neighbourhood flood map"
          >
            <MapCanvas
              theme="light"
              role="citizen"
              riskGrid={riskGrid}
              hotspots={hotspots}
              routeResult={null}
              isolation={null}
              reports={reports}
              publicIncidents={publicIncidents}
              pickMode={null}
              originCoord={null}
              destCoord={null}
              userLocation={userLocation}
              selectedEdgeId={selectedEdgeId}
              visibleLayers={layers}
              onMapClick={onMapInspect}
              onLocateMe={onLocateMe}
              initialCenter={{ lat: selectedArea.lat, lng: selectedArea.lng, zoom: 12.6 }}
            />
          </div>

          {explainData && <ExplainPopup data={explainData} onClose={onCloseExplain} />}

          <MapLegendPanel />
        </div>

        {/* D + G + H: Nearby Situation, Advisories & My Report Tracking */}
        <div className="lg:col-span-5 min-w-0 space-y-5">
          {/* D. Nearby Situation */}
          <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#102A43]">Nearby Observations</h3>
              <button
                type="button"
                onClick={() => onNavigateTab('community')}
                className="text-xs font-semibold text-[#176B70] hover:underline"
              >
                All reports →
              </button>
            </div>

            {nearbyReports.length === 0 ? (
              <EmptyState
                title="No active citizen reports nearby"
                description="No active observations in the current 3-hour window. Unknown street conditions should still be approached cautiously."
              />
            ) : (
              <div className="space-y-2.5">
                {nearbyReports.map(({ report: r, distKm }) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onOpenReportDetail(r)}
                    className="w-full text-left rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 hover:border-[#176B70] transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-sm font-semibold text-[#102A43]">{r.locationName}</span>
                      <StatusBadge tone={evidenceToBadgeTone(r.evidenceStatus)} />
                    </div>
                    <p className="mt-1 text-xs text-[#627586] line-clamp-2">{r.description}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#627586] font-mono tabular-nums">
                      <span>~{distKm.toFixed(1)} km away</span>
                      <span>•</span>
                      <span>{formatRelativeIstTime(r.createdAt)}</span>
                      <span>•</span>
                      <span>
                        {r.depthUnknown || r.reportedDepthCm === null
                          ? 'Depth not estimated'
                          : `~${r.reportedDepthCm.toFixed(0)} cm (user est.)`}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* G. Advisories Summary */}
          <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#102A43]">Local Advisories</h3>
              <button
                type="button"
                onClick={() => onNavigateTab('alerts')}
                className="text-xs font-semibold text-[#176B70] hover:underline"
              >
                Alert centre →
              </button>
            </div>

            <div className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 text-xs text-[#627586]">
              <strong className="text-[#102A43]">Official Alerts:</strong> No live statutory BMC/IMD warning feed is connected. Verify official advisories via BMC 1916.
            </div>

            {nearbyPublicIncidents.length > 0 && (
              <div className="space-y-2">
                {nearbyPublicIncidents.map(({ inc, distKm }) => (
                  <div
                    key={inc.id}
                    className="rounded-xl border border-[#DCE4E9] bg-white p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#102A43] flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-[#C65B50]" />
                        {inc.title}
                      </span>
                      <StatusBadge
                        tone={evidenceToBadgeTone(inc.evidenceClassification)}
                        label={inc.status.replace('_', ' ').toUpperCase()}
                      />
                    </div>
                    <div className="text-xs text-[#627586]">
                      Operator-reviewed record • Ward {inc.ward} • ~{distKm.toFixed(1)} km away
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* H. Personal Report Tracking */}
          <div className="rounded-2xl border border-[#DCE4E9] bg-white p-4 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-[#102A43]">My Report Tracking</h3>
              {offlineQueue.length > 0 && (
                <button
                  type="button"
                  onClick={onSyncOfflineQueue}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#176B70] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#115256]"
                >
                  <RefreshCw className="w-3 h-3" /> Sync ({offlineQueue.length})
                </button>
              )}
            </div>

            {submittedHistory.length === 0 ? (
              <EmptyState
                icon={<MapPin className="w-5 h-5" />}
                title="No reports submitted from this browser yet"
                description="When you report waterlogging, your submission status (queued, reported, corroborated, verified, dismissed, or resolved) appears here."
              />
            ) : (
              <div className="space-y-2">
                {submittedHistory.slice(0, 5).map((item) => (
                  <div
                    key={item.clientReportId}
                    className="rounded-xl border border-[#DCE4E9] bg-[#F8FAFB] p-3 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#102A43]">
                          {item.locationName}
                        </div>
                        <div className="text-xs font-mono tabular-nums text-[#627586]">
                          ID {item.serverId ? item.serverId.slice(0, 8) : item.clientReportId.slice(0, 8)} •{' '}
                          {formatRelativeIstTime(item.submittedAt)}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        {!item.synced ? (
                          <StatusBadge tone="offline" label="SAVED ON DEVICE" />
                        ) : (
                          <StatusBadge
                            tone={evidenceToBadgeTone(
                              item.evidenceStatus === 'queued_offline'
                                ? 'reported'
                                : item.evidenceStatus
                            )}
                          />
                        )}
                        {item.operationalStatus === 'resolved' && (
                          <StatusBadge tone="resolved" label="CORRIDOR RESOLVED" />
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
