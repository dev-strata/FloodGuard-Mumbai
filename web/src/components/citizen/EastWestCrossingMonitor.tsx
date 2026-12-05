'use client';

import React from 'react';
import { ArrowUpRight, GitFork, MapPin } from 'lucide-react';
import type { CrossingComparisonItem } from '@shared/types';
import { AnimatedButton, MotionButton } from '@/components/ui/Button';
import { ProvenanceBadge, RiskIndicator } from '@/components/ui/Primitives';
import { getLabelEntry } from '@/lib/labels';

interface EastWestCrossingMonitorProps {
  crossings: CrossingComparisonItem[];
  loading?: boolean;
  offlineMode?: boolean;
  onInspectOnMap: (lat: number, lng: number, edgeId?: string) => void;
  onRouteViaAlternate?: (
    origin: { lat: number; lng: number; name: string },
    dest: { lat: number; lng: number; name: string }
  ) => void;
}

const FALLBACK_CROSSINGS: CrossingComparisonItem[] = [
  {
    id: 'hindmata-rob',
    name: 'Hindmata Junction (Dr Ambedkar Rd)',
    ward: 'F/S',
    lat: 19.0076,
    lng: 72.8424,
    riskScore: 34,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Hindmata Flyover (Elevated)',
      edgeId: 'hindmata-flyover',
      lat: 19.0084,
      lng: 72.8428,
      riskScore: 12,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 140,
    },
  },
  {
    id: 'andheri-subway',
    name: 'Andheri Subway',
    ward: 'K/W',
    lat: 19.1197,
    lng: 72.8464,
    riskScore: 42,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Gokhale Bridge (Elevated ROB)',
      edgeId: 'gokhale-bridge',
      lat: 19.1208,
      lng: 72.8471,
      riskScore: 14,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 220,
    },
  },
  {
    id: 'milan-subway',
    name: 'Milan Subway',
    ward: 'H/W',
    lat: 19.0912,
    lng: 72.8419,
    riskScore: 38,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Milan Flyover (Elevated ROB)',
      edgeId: 'milan-flyover',
      lat: 19.092,
      lng: 72.8425,
      riskScore: 11,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 180,
    },
  },
  {
    id: 'khar-subway',
    name: 'Khar Subway',
    ward: 'H/W',
    lat: 19.0706,
    lng: 72.8369,
    riskScore: 32,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Khar ROB (Elevated)',
      edgeId: 'khar-rob',
      lat: 19.0715,
      lng: 72.8376,
      riskScore: 13,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 210,
    },
  },
  {
    id: 'malad-subway',
    name: 'Malad Subway',
    ward: 'P/N',
    lat: 19.1867,
    lng: 72.8482,
    riskScore: 36,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Malad ROB (Elevated)',
      edgeId: 'malad-rob',
      lat: 19.1875,
      lng: 72.8489,
      riskScore: 15,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 250,
    },
  },
  {
    id: 'sion-circle',
    name: 'Sion Circle Underpass',
    ward: 'F/N',
    lat: 19.0434,
    lng: 72.8634,
    riskScore: 29,
    riskCategory: 'moderate',
    evidenceStatus: 'reported',
    dataFreshness: 'cached',
    alternativeAvailableInGraph: true,
    alternativeNote: 'Elevated ROB / flyover bypasses low-lying subway dip.',
    alternativeConnector: {
      name: 'Sion Flyover (Elevated)',
      edgeId: 'sion-flyover',
      lat: 19.0442,
      lng: 72.864,
      riskScore: 10,
      riskCategory: 'low',
      structureClass: 'bridge_deck',
      distanceM: 190,
    },
  },
];

export function EastWestCrossingMonitor({
  crossings,
  loading = false,
  offlineMode = false,
  onInspectOnMap,
  onRouteViaAlternate,
}: EastWestCrossingMonitorProps) {
  const displayCrossings = crossings.length > 0 ? crossings : FALLBACK_CROSSINGS;
  return (
    <section
      aria-label="East-West Crossing Monitor"
      className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <GitFork className="w-4 h-4 text-[var(--fg-teal)]" />
          <h3 className="font-heading text-base font-bold text-[var(--fg-ink)]">
            East-West Crossing Monitor
          </h3>
        </div>
        <p className="text-xs text-[var(--fg-secondary)]">
          Compares low-lying railway subways against graph-verified elevated connectors.
        </p>
      </div>

      {loading && crossings.length === 0 ? (
        <div className="text-xs text-[var(--fg-secondary)] py-3">Checking mapped road graph connectors...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {displayCrossings.map((item) => {
            const evidenceLabel = getLabelEntry(item.evidenceStatus).label;
            return (
              <div
                key={item.id}
                className="rounded-md bg-[var(--fg-subtle)] p-3.5 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm text-[var(--fg-ink)]">{item.name}</div>
                      <div className="text-[11px] font-mono text-[var(--fg-secondary)]">
                        Ward {item.ward} • {evidenceLabel}
                      </div>
                    </div>
                    <ProvenanceBadge status={item.dataFreshness} offlineMode={offlineMode} />
                  </div>

                  <RiskIndicator
                    score={item.riskScore}
                    category={item.riskCategory}
                    severity={
                      item.riskCategory === 'high'
                        ? 'critical'
                        : item.riskCategory === 'moderate'
                          ? 'caution'
                          : 'safe'
                    }
                  />

                  {item.alternativeAvailableInGraph && item.alternativeConnector ? (
                    <div className="rounded-md bg-[var(--fg-surface)] p-2.5 text-xs space-y-1">
                      <div className="font-semibold text-[var(--fg-teal)]">
                        Alternative Elevated Connector
                      </div>
                      <div className="text-[var(--fg-ink)] font-medium">
                        {item.alternativeConnector.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--fg-secondary)]">
                        <span>Lower estimated exposure candidate</span>
                        <span>•</span>
                        <span>Score {Math.round(item.alternativeConnector.riskScore)}/100</span>
                        <span>•</span>
                        <span>{item.alternativeConnector.distanceM} m away</span>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md bg-[var(--fg-surface)] p-2.5 text-[11px] text-[var(--fg-secondary)]">
                      Alternative connection unavailable in mapped graph.
                    </div>
                  )}
                </div>

                <div className="space-y-2 pt-1 sm:flex sm:flex-wrap sm:items-center sm:gap-2 sm:space-y-0">
                  <div className="grid grid-cols-2 gap-2 sm:contents">
                    <AnimatedButton
                      size="sm"
                      variant="secondary"
                      className="w-full justify-center sm:w-auto"
                      leftIcon={<MapPin className="w-3.5 h-3.5" />}
                      onClick={() => onInspectOnMap(item.lat, item.lng)}
                    >
                      Inspect on map
                    </AnimatedButton>
                    {item.alternativeAvailableInGraph && item.alternativeConnector && (
                      <AnimatedButton
                        size="sm"
                        variant="ghost"
                        className="w-full justify-center sm:w-auto"
                        leftIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                        onClick={() =>
                          onInspectOnMap(
                            item.alternativeConnector!.lat,
                            item.alternativeConnector!.lng,
                            item.alternativeConnector!.edgeId
                          )
                        }
                      >
                        Inspect elevated
                      </AnimatedButton>
                    )}
                  </div>
                  {item.alternativeAvailableInGraph &&
                    item.alternativeConnector &&
                    onRouteViaAlternate && (
                      <MotionButton
                        size="sm"
                        variant="primary"
                        className="w-full justify-center sm:w-auto"
                        trailingArrow
                        onClick={() =>
                          onRouteViaAlternate(
                            { lat: item.lat, lng: item.lng, name: item.name },
                            {
                              lat: item.alternativeConnector!.lat,
                              lng: item.alternativeConnector!.lng,
                              name: item.alternativeConnector!.name,
                            }
                          )
                        }
                      >
                        Route via Elevated Alternate
                      </MotionButton>
                    )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
