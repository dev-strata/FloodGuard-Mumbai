'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import MapCanvas from '@/components/MapCanvas';
import type { VehicleType } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  RiskGridResponse,
  RouteResponse,
} from '@shared/types';
import {
  calculateSafeRoute,
  fetchHotspots,
  fetchReports,
  fetchRiskGrid,
} from '@/lib/api';

function MobileMapInner() {
  const sp = useSearchParams();
  const theme = sp.get('theme') === 'dark' ? 'dark' : 'light';
  const offlineMode = sp.get('offline') === 'true';
  const vehicle = (sp.get('vehicle') as VehicleType) || 'sedan';
  const oLat = Number(sp.get('oLat') || 0);
  const oLng = Number(sp.get('oLng') || 0);
  const dLat = Number(sp.get('dLat') || 0);
  const dLng = Number(sp.get('dLng') || 0);

  const [riskGrid, setRiskGrid] = useState<RiskGridResponse | null>(null);
  const [hotspots, setHotspots] = useState<HotspotStatus[]>([]);
  const [reports, setReports] = useState<CitizenFloodReport[]>([]);
  const [routeResult, setRouteResult] = useState<RouteResponse | null>(null);

  useEffect(() => {
    const load = async () => {
      try {
        const [grid, spots, reps] = await Promise.all([
          fetchRiskGrid({ offlineMode }),
          fetchHotspots({ offlineMode }),
          fetchReports(),
        ]);
        setRiskGrid(grid);
        setHotspots(spots.hotspots);
        setReports(reps);

        if (oLat && oLng && dLat && dLng) {
          const r = await calculateSafeRoute({
            originLat: oLat,
            originLng: oLng,
            destLat: dLat,
            destLng: dLng,
            vehicleType: vehicle,
            offlineMode,
            allowSimulated: false,
          });
          setRouteResult(r);
        }
      } catch {
        // Offline webview graceful fallback
      }
    };
    load();
  }, [offlineMode, vehicle, oLat, oLng, dLat, dLng]);

  return (
    <div className="w-screen h-screen overflow-hidden bg-[#F3F6F8]">
      <MapCanvas
        theme={theme}
        role="citizen"
        riskGrid={riskGrid}
        hotspots={hotspots}
        routeResult={routeResult}
        isolation={null}
        reports={reports}
        pickMode={null}
        originCoord={oLat && oLng ? { lat: oLat, lng: oLng } : null}
        destCoord={dLat && dLng ? { lat: dLat, lng: dLng } : null}
        showQuickControls={false}
        onMapClick={() => {}}
      />
    </div>
  );
}

export default function MobileMapPage() {
  return (
    <Suspense fallback={<div className="w-screen h-screen bg-[#F3F6F8]" />}>
      <MobileMapInner />
    </Suspense>
  );
}
