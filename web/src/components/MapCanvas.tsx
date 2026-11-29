'use client';

import React, { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MUMBAI_CENTER, SEVERITY_COLORS } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  MedicalIsolationResponse,
  RiskGridResponse,
  RouteResponse,
  SimulatedSensorReading,
  UserRole,
} from '@shared/types';

const DARK_STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE_DARK ||
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT_STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE_LIGHT ||
  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

interface MapCanvasProps {
  theme: 'dark' | 'light';
  role: UserRole;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  routeResult: RouteResponse | null;
  isolation: MedicalIsolationResponse | null;
  reports: CitizenFloodReport[];
  sensors?: SimulatedSensorReading[];
  pickMode: 'origin' | 'dest' | 'report' | null;
  originCoord: { lat: number; lng: number } | null;
  destCoord: { lat: number; lng: number } | null;
  onMapClick: (lat: number, lng: number) => void;
  focusTarget?: { lat: number; lng: number; zoom?: number } | null;
}

function makeCirclePolygon(lat: number, lng: number, radiusM: number, steps = 32): number[][] {
  const coords: number[][] = [];
  const earthR = 6371000;
  const latRad = (lat * Math.PI) / 180;
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dLat = (radiusM * Math.cos(angle)) / earthR;
    const dLng = (radiusM * Math.sin(angle)) / (earthR * Math.cos(latRad));
    coords.push([lng + (dLng * 180) / Math.PI, lat + (dLat * 180) / Math.PI]);
  }
  return coords;
}

export default function MapCanvas({
  theme,
  role,
  riskGrid,
  hotspots,
  routeResult,
  isolation,
  reports,
  sensors = [],
  pickMode,
  originCoord,
  destCoord,
  onMapClick,
  focusTarget,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const styleLoadedRef = useRef(false);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  const latestDataRef = useRef({
    riskGrid,
    hotspots,
    routeResult,
    isolation,
    reports,
    sensors,
    role,
    originCoord,
    destCoord,
  });
  latestDataRef.current = {
    riskGrid,
    hotspots,
    routeResult,
    isolation,
    reports,
    sensors,
    role,
    originCoord,
    destCoord,
  };

  const syncMapSourcesAndLayers = (map: maplibregl.Map) => {
    const d = latestDataRef.current;

    // 1. Risk Grid Road Network: Visually separate Predicted Risk (dashed translucent) vs Observed/Corroborated/Verified (solid crisp)
    const riskGeoJson: GeoJSON.FeatureCollection = d.riskGrid
      ? {
          type: 'FeatureCollection',
          features: d.riskGrid.features as unknown as GeoJSON.Feature[],
        }
      : { type: 'FeatureCollection', features: [] };

    const lineColorExpr: maplibregl.ExpressionSpecification = [
      'match',
      ['get', 'severity'],
      'critical',
      SEVERITY_COLORS.critical.hex,
      'deep',
      SEVERITY_COLORS.deep.hex,
      'caution',
      SEVERITY_COLORS.caution.hex,
      SEVERITY_COLORS.safe.hex,
    ];

    if (!map.getSource('risk-grid')) {
      map.addSource('risk-grid', { type: 'geojson', data: riskGeoJson });
      // Subtle ambient highlight only on corroborated/verified severe roads (no noisy pulsing)
      map.addLayer({
        id: 'risk-grid-observed-glow',
        type: 'line',
        source: 'risk-grid',
        filter: ['!=', ['get', 'evidenceStatus'], 'predicted_risk'],
        paint: {
          'line-color': lineColorExpr,
          'line-width': 10,
          'line-opacity': 0.24,
          'line-blur': 3,
        },
      });
      // Forecast / Predicted Risk corridors: dashed & softer opacity
      map.addLayer({
        id: 'risk-grid-predicted-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'evidenceStatus'], 'predicted_risk'],
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': lineColorExpr,
          'line-width': [
            'match',
            ['get', 'severity'],
            'critical',
            4.2,
            'deep',
            3.6,
            'caution',
            3.0,
            2.4,
          ],
          'line-dasharray': [2.2, 1.4],
          'line-opacity': 0.72,
        },
      });
      // Observed / Corroborated / Verified corridors: solid high-contrast lines
      map.addLayer({
        id: 'risk-grid-observed-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['!=', ['get', 'evidenceStatus'], 'predicted_risk'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': lineColorExpr,
          'line-width': [
            'match',
            ['get', 'severity'],
            'critical',
            5.8,
            'deep',
            5.0,
            'caution',
            4.2,
            3.4,
          ],
          'line-opacity': 0.96,
        },
      });
    } else {
      (map.getSource('risk-grid') as maplibregl.GeoJSONSource).setData(riskGeoJson);
    }

    // 2. Medical Isolation Zones (visible in emergency/civic roles)
    const isoFeatures: GeoJSON.Feature[] =
      d.isolation && (d.role === 'emergency' || d.role === 'civic')
        ? d.isolation.isolationZones.map((z) => ({
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [makeCirclePolygon(z.centerLat, z.centerLng, z.radiusM)],
            },
            properties: { status: z.status, name: z.name },
          }))
        : [];
    const isoGeoJson: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: isoFeatures,
    };
    if (!map.getSource('isolation-zones')) {
      map.addSource('isolation-zones', { type: 'geojson', data: isoGeoJson });
      map.addLayer({
        id: 'isolation-zones-fill',
        type: 'fill',
        source: 'isolation-zones',
        paint: {
          'fill-color': ['match', ['get', 'status'], 'isolated', '#EF4444', '#F97316'],
          'fill-opacity': 0.16,
        },
      });
      map.addLayer({
        id: 'isolation-zones-outline',
        type: 'line',
        source: 'isolation-zones',
        paint: {
          'line-color': '#F87171',
          'line-width': 1.5,
          'line-dasharray': [3, 2],
          'line-opacity': 0.75,
        },
      });
    } else {
      (map.getSource('isolation-zones') as maplibregl.GeoJSONSource).setData(isoGeoJson);
    }

    // 3. Standard Route (dashed comparison)
    const stdGeoJson: GeoJSON.FeatureCollection =
      d.routeResult?.standardRoute?.found
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: d.routeResult.standardRoute.geometry,
                properties: {},
              },
            ],
          }
        : { type: 'FeatureCollection', features: [] };

    if (!map.getSource('standard-route')) {
      map.addSource('standard-route', { type: 'geojson', data: stdGeoJson });
      map.addLayer({
        id: 'standard-route-line',
        type: 'line',
        source: 'standard-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#94A3B8',
          'line-width': 4,
          'line-dasharray': [2, 2],
          'line-opacity': 0.78,
        },
      });
    } else {
      (map.getSource('standard-route') as maplibregl.GeoJSONSource).setData(stdGeoJson);
    }

    // 4. Lower-Exposure Safe Route
    const safeGeoJson: GeoJSON.FeatureCollection =
      d.routeResult?.safeRoute?.found
        ? {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: d.routeResult.safeRoute.geometry,
                properties: {},
              },
            ],
          }
        : { type: 'FeatureCollection', features: [] };

    if (!map.getSource('safe-route')) {
      map.addSource('safe-route', { type: 'geojson', data: safeGeoJson });
      map.addLayer({
        id: 'safe-route-glow',
        type: 'line',
        source: 'safe-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#38BDF8',
          'line-width': 12,
          'line-opacity': 0.25,
          'line-blur': 4,
        },
      });
      map.addLayer({
        id: 'safe-route-line',
        type: 'line',
        source: 'safe-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#22D3EE',
          'line-width': 5.5,
          'line-opacity': 0.96,
        },
      });
    } else {
      (map.getSource('safe-route') as maplibregl.GeoJSONSource).setData(safeGeoJson);
    }

    // 5. DOM Markers: Hotspots (clean non-flashing), Hospitals, Simulated Staging, Reports, Simulated Sensors
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    // Hotspot pins — steady, high-contrast pins without distracting flashing animations
    d.hotspots.forEach((spot) => {
      if (spot.riskScore < 35 && spot.depthCm < 12) return;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `Forecast Hotspot: ${spot.name} • Risk ${spot.riskScore.toFixed(0)}/100 (${spot.confidence} confidence)`;
      const col = SEVERITY_COLORS[spot.severity].hex;
      const isObserved = spot.evidenceStatus !== 'predicted_risk';
      el.className = 'group relative flex items-center justify-center cursor-pointer';
      el.innerHTML = isObserved
        ? `<span style="background:${col};border-color:#FFFFFF;" class="w-4 h-4 rounded-full border-2 shadow-lg block"></span>`
        : `<span style="background:${col};border-color:#0F172A;" class="w-3.5 h-3.5 rounded-full border-2 shadow-md opacity-90 block"></span>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(spot.lat, spot.lng);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([spot.lng, spot.lat]).addTo(map)
      );
    });

    // Hospitals & Candidate Staging Locations (Simulated) in Emergency/Civic Mode
    if (d.isolation && (d.role === 'emergency' || d.role === 'civic')) {
      d.isolation.hospitals.forEach((h) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = `${h.name} — Approach ${h.isolationSeverity.toUpperCase()}`;
        const ringColor =
          h.isolationSeverity === 'isolated'
            ? '#EF4444'
            : h.isolationSeverity === 'restricted'
            ? '#F59E0B'
            : '#10B981';
        el.innerHTML = `
          <div style="border-color:${ringColor};" class="px-1.5 py-0.5 rounded-md bg-slate-950/92 border-2 text-[10px] font-bold text-white shadow-lg flex items-center gap-1 cursor-pointer">
            <span style="color:${ringColor};">+</span>
            <span class="hidden sm:inline max-w-[90px] truncate">${h.name.replace(' Hospital', '')}</span>
          </div>
        `;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onMapClickRef.current(h.lat, h.lng);
        });
        markersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([h.lng, h.lat]).addTo(map)
        );
      });

      d.isolation.standbyPins.forEach((pin) => {
        const el = document.createElement('div');
        el.title = `${pin.label} (${pin.callsign}): ${pin.reason}`;
        el.innerHTML = `
          <div class="px-1.5 py-0.5 rounded-full bg-sky-500 text-slate-950 text-[9px] font-mono font-bold shadow-lg border border-white/80">
            SIM STG
          </div>
        `;
        markersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map)
        );
      });
    }

    // Citizen Report Pins — distinguish Reported vs Corroborated vs Verified
    d.reports.forEach((r) => {
      const el = document.createElement('button');
      el.type = 'button';
      const evState = r.evidenceStatus || (r.verified ? 'verified' : 'reported');
      el.title = `Citizen Report (${evState.toUpperCase()}): ${r.locationName} (${r.reportedDepthCm} cm)`;
      if (evState === 'verified') {
        el.innerHTML = `
          <div class="w-5 h-5 rounded-md bg-red-500 text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow-md cursor-pointer">
            ✓
          </div>
        `;
      } else if (evState === 'corroborated') {
        el.innerHTML = `
          <div class="w-5 h-5 rounded-md bg-orange-500 text-slate-950 text-[10px] font-extrabold flex items-center justify-center border-2 border-slate-950 shadow-md cursor-pointer">
            2+
          </div>
        `;
      } else {
        el.innerHTML = `
          <div class="w-5 h-5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-bold flex items-center justify-center border-2 border-slate-950 shadow-md cursor-pointer">
            !
          </div>
        `;
      }
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(r.lat, r.lng);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([r.lng, r.lat]).addTo(map)
      );
    });

    // Simulated Virtual Sensor Markers — clearly tagged violet SIM badge
    d.sensors.forEach((s) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `Simulated Sensor (${s.deviceId}): ${s.locationName} • ${s.depthCm.toFixed(0)} cm (Virtual Demo)`;
      el.innerHTML = `
        <div class="px-1.5 py-0.5 rounded bg-violet-600 text-white text-[9px] font-mono font-bold border border-white/90 shadow-md cursor-pointer">
          SIM ${s.depthCm.toFixed(0)}cm
        </div>
      `;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(s.lat, s.lng);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([s.lng, s.lat]).addTo(map)
      );
    });

    // Origin & Destination Route Pins
    if (d.originCoord) {
      const el = document.createElement('div');
      el.innerHTML = `<div class="px-2 py-0.5 rounded-full bg-emerald-400 text-slate-950 text-[10px] font-bold border-2 border-slate-950 shadow-xl">START</div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([d.originCoord.lng, d.originCoord.lat])
          .addTo(map)
      );
    }
    if (d.destCoord) {
      const el = document.createElement('div');
      el.innerHTML = `<div class="px-2 py-0.5 rounded-full bg-sky-400 text-slate-950 text-[10px] font-bold border-2 border-slate-950 shadow-xl">DEST</div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([d.destCoord.lng, d.destCoord.lat])
          .addTo(map)
      );
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: theme === 'dark' ? DARK_STYLE : LIGHT_STYLE,
      center: [MUMBAI_CENTER.lng, MUMBAI_CENTER.lat],
      zoom: MUMBAI_CENTER.zoom,
      pitch: 24,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');

    map.on('load', () => {
      styleLoadedRef.current = true;
      syncMapSourcesAndLayers(map);
    });

    map.on('click', (e) => {
      onMapClickRef.current(e.lngLat.lat, e.lngLat.lng);
    });

    mapRef.current = map;
    return () => {
      markersRef.current.forEach((m) => m.remove());
      map.remove();
      mapRef.current = null;
      styleLoadedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    styleLoadedRef.current = false;
    map.setStyle(theme === 'dark' ? DARK_STYLE : LIGHT_STYLE);
    map.once('styledata', () => {
      styleLoadedRef.current = true;
      syncMapSourcesAndLayers(map);
    });
  }, [theme]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoadedRef.current) return;
    syncMapSourcesAndLayers(map);
  }, [riskGrid, hotspots, routeResult, isolation, reports, sensors, role, originCoord, destCoord]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.flyTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: focusTarget.zoom ?? 13.8,
      duration: 900,
    });
  }, [focusTarget]);

  return (
    <div className="relative w-full h-full">
      <div
        ref={containerRef}
        className={`w-full h-full ${pickMode ? 'cursor-crosshair' : ''}`}
      />
      {pickMode && (
        <div className="pointer-events-none absolute top-20 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full bg-sky-500 text-slate-950 text-xs font-semibold shadow-xl">
          Click anywhere on the Mumbai map to set{' '}
          {pickMode === 'origin'
            ? 'Origin'
            : pickMode === 'dest'
            ? 'Destination'
            : 'Flood Report Pin'}
        </div>
      )}
    </div>
  );
}
