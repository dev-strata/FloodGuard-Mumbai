'use client';

import React, { useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Crosshair, RotateCcw } from 'lucide-react';
import { MUMBAI_CENTER, SEVERITY_COLORS, URBAN_PALETTE } from '@shared/constants';
import type {
  CitizenFloodReport,
  HotspotStatus,
  MedicalIsolationResponse,
  PublicIncidentSummary,
  RiskGridResponse,
  RouteResponse,
  SimulatedSensorReading,
  UserRole,
} from '@shared/types';
import type { RescueZoneItem } from '@/lib/api';

const DARK_STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE_DARK ||
  'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT_STYLE =
  process.env.NEXT_PUBLIC_MAP_STYLE_LIGHT ||
  'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

export interface MapLayerVisibility {
  modelledRisk: boolean;
  reports: boolean;
  corroborated: boolean;
  verifiedIncidents: boolean;
  unknownCoverage: boolean;
  facilities: boolean;
  routes: boolean;
  simulated: boolean;
}

export const DEFAULT_LAYER_VISIBILITY: MapLayerVisibility = {
  modelledRisk: true,
  reports: true,
  corroborated: true,
  verifiedIncidents: true,
  unknownCoverage: false,
  facilities: true,
  routes: true,
  simulated: true,
};

interface MapCanvasProps {
  theme?: 'dark' | 'light';
  role: UserRole;
  riskGrid: RiskGridResponse | null;
  hotspots: HotspotStatus[];
  routeResult: RouteResponse | null;
  isolation: MedicalIsolationResponse | null;
  reports: CitizenFloodReport[];
  publicIncidents?: PublicIncidentSummary[];
  sensors?: SimulatedSensorReading[];
  pickMode: 'origin' | 'dest' | 'report' | null;
  originCoord: { lat: number; lng: number } | null;
  destCoord: { lat: number; lng: number } | null;
  userLocation?: { lat: number; lng: number } | null;
  selectedEdgeId?: string | null;
  visibleLayers?: Partial<MapLayerVisibility>;
  onMapClick: (lat: number, lng: number, edgeId?: string) => void;
  focusTarget?: { lat: number; lng: number; zoom?: number } | null;
  initialCenter?: { lat: number; lng: number; zoom?: number };
  onLocateMe?: () => void;
  showQuickControls?: boolean;
  emergencyZones?: RescueZoneItem[];
  highlightedSensor?: { lat: number; lng: number; name: string; depthCm: number; ward?: string } | null;
  pumpMarkers?: Array<{
    lat?: number;
    lon?: number;
    name: string;
    ward: string;
    currentRisk: number;
    projectedRisk: number;
    riskDropPts: number;
  }>;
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
  theme = 'light',
  role,
  riskGrid,
  hotspots,
  routeResult,
  isolation,
  reports,
  publicIncidents = [],
  sensors = [],
  pickMode,
  originCoord,
  destCoord,
  userLocation = null,
  selectedEdgeId = null,
  visibleLayers,
  onMapClick,
  focusTarget,
  initialCenter,
  onLocateMe,
  showQuickControls = true,
  emergencyZones = [],
  highlightedSensor = null,
  pumpMarkers = [],
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const styleLoadedRef = useRef(false);
  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  const layersCfg: MapLayerVisibility = {
    ...DEFAULT_LAYER_VISIBILITY,
    ...visibleLayers,
  };

  const latestDataRef = useRef({
    riskGrid,
    hotspots,
    routeResult,
    isolation,
    reports,
    publicIncidents,
    sensors,
    role,
    originCoord,
    destCoord,
    userLocation,
    selectedEdgeId,
    layersCfg,
    emergencyZones,
    highlightedSensor,
  });
  latestDataRef.current = {
    riskGrid,
    hotspots,
    routeResult,
    isolation,
    reports,
    publicIncidents,
    sensors,
    role,
    originCoord,
    destCoord,
    userLocation,
    selectedEdgeId,
    layersCfg,
    emergencyZones,
    highlightedSensor,
  };

  const syncMapSourcesAndLayers = (map: maplibregl.Map) => {
    const d = latestDataRef.current;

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
      // Selected segment outline highlight
      map.addLayer({
        id: 'risk-grid-selected-highlight',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'edgeId'], d.selectedEdgeId || '__none__'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': URBAN_PALETTE.navy,
          'line-width': 9,
          'line-opacity': 0.55,
        },
      });
      // Unknown drainage capacity overlay
      map.addLayer({
        id: 'risk-grid-unknown-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'drainageCapacityKnown'], false],
        layout: {
          'line-cap': 'butt',
          'line-join': 'round',
          visibility: d.layersCfg.unknownCoverage ? 'visible' : 'none',
        },
        paint: {
          'line-color': URBAN_PALETTE.unknown,
          'line-width': 4,
          'line-dasharray': [1.5, 1.5],
          'line-opacity': 0.72,
        },
      });
      // Modelled Risk corridors: clearly dashed translucent lines
      map.addLayer({
        id: 'risk-grid-predicted-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'evidenceStatus'], 'predicted_risk'],
        layout: {
          'line-cap': 'butt',
          'line-join': 'round',
          visibility: d.layersCfg.modelledRisk ? 'visible' : 'none',
        },
        paint: {
          'line-color': lineColorExpr,
          'line-width': ['match', ['get', 'severity'], 'critical', 4.0, 'deep', 3.4, 'caution', 2.8, 2.2],
          'line-dasharray': [2.2, 1.4],
          'line-opacity': 0.76,
        },
      });
      // Unverified Reported corridors: longer dash
      map.addLayer({
        id: 'risk-grid-reported-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'evidenceStatus'], 'reported'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
          visibility: d.layersCfg.reports ? 'visible' : 'none',
        },
        paint: {
          'line-color': lineColorExpr,
          'line-width': 4.6,
          'line-dasharray': [4.0, 1.2],
          'line-opacity': 0.9,
        },
      });
      // Corroborated & Operator-verified corridors: crisp solid stroke
      map.addLayer({
        id: 'risk-grid-observed-lines',
        type: 'line',
        source: 'risk-grid',
        filter: [
          'all',
          ['in', ['get', 'evidenceStatus'], ['literal', ['corroborated', 'verified']]],
          ['!=', ['get', 'isHardBlocked'], true],
        ],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
          visibility: d.layersCfg.corroborated || d.layersCfg.verifiedIncidents ? 'visible' : 'none',
        },
        paint: {
          'line-color': lineColorExpr,
          'line-width': 5.6,
          'line-opacity': 0.95,
        },
      });
      // Operator-verified hard road closures / blocking incidents
      map.addLayer({
        id: 'risk-grid-blocked-lines',
        type: 'line',
        source: 'risk-grid',
        filter: ['==', ['get', 'isHardBlocked'], true],
        layout: {
          'line-cap': 'butt',
          'line-join': 'round',
          visibility: d.layersCfg.verifiedIncidents ? 'visible' : 'none',
        },
        paint: {
          'line-color': '#991B1B',
          'line-width': 7.0,
          'line-dasharray': [1.5, 1.0],
          'line-opacity': 0.98,
        },
      });
    } else {
      (map.getSource('risk-grid') as maplibregl.GeoJSONSource).setData(riskGeoJson);
      map.setFilter('risk-grid-selected-highlight', ['==', ['get', 'edgeId'], d.selectedEdgeId || '__none__']);
      map.setLayoutProperty(
        'risk-grid-unknown-lines',
        'visibility',
        d.layersCfg.unknownCoverage ? 'visible' : 'none'
      );
      map.setLayoutProperty(
        'risk-grid-predicted-lines',
        'visibility',
        d.layersCfg.modelledRisk ? 'visible' : 'none'
      );
      map.setLayoutProperty(
        'risk-grid-reported-lines',
        'visibility',
        d.layersCfg.reports ? 'visible' : 'none'
      );
      map.setLayoutProperty(
        'risk-grid-observed-lines',
        'visibility',
        d.layersCfg.corroborated || d.layersCfg.verifiedIncidents ? 'visible' : 'none'
      );
      if (map.getLayer('risk-grid-blocked-lines')) {
        map.setLayoutProperty(
          'risk-grid-blocked-lines',
          'visibility',
          d.layersCfg.verifiedIncidents ? 'visible' : 'none'
        );
      }
    }

    // 2. Facility screening delay zones (Emergency/Civic)
    const isoFeatures: GeoJSON.Feature[] =
      d.isolation && (d.role === 'emergency' || d.role === 'civic') && d.layersCfg.facilities
        ? d.isolation.isolationZones.map((z) => ({
            type: 'Feature',
            geometry: {
              type: 'Polygon',
              coordinates: [makeCirclePolygon(z.centerLat, z.centerLng, z.radiusM)],
            },
            properties: { status: z.status, name: z.name },
          }))
        : [];
    const isoGeoJson: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: isoFeatures };
    if (!map.getSource('isolation-zones')) {
      map.addSource('isolation-zones', { type: 'geojson', data: isoGeoJson });
      map.addLayer({
        id: 'isolation-zones-fill',
        type: 'fill',
        source: 'isolation-zones',
        paint: {
          'fill-color': ['match', ['get', 'status'], 'isolated', URBAN_PALETTE.coral, URBAN_PALETTE.amber],
          'fill-opacity': 0.14,
        },
      });
      map.addLayer({
        id: 'isolation-zones-outline',
        type: 'line',
        source: 'isolation-zones',
        paint: {
          'line-color': URBAN_PALETTE.coral,
          'line-width': 1.5,
          'line-dasharray': [3, 2],
          'line-opacity': 0.75,
        },
      });
    } else {
      (map.getSource('isolation-zones') as maplibregl.GeoJSONSource).setData(isoGeoJson);
    }

    // 2b. Synchronized Civic/Emergency Danger Zones across all panels
    const dzFeatures: GeoJSON.Feature[] = (d.emergencyZones || []).map((z) => ({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [makeCirclePolygon(z.centerLat, z.centerLng, z.radiusMeters || 800)],
      },
      properties: {
        status: z.status,
        severity: z.severity,
        name: z.name,
        ward: z.ward,
        depthCm: z.depthCm ?? 0,
      },
    }));
    const dzGeoJson: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: dzFeatures };
    if (!map.getSource('danger-zones')) {
      map.addSource('danger-zones', { type: 'geojson', data: dzGeoJson });
      map.addLayer({
        id: 'danger-zones-fill',
        type: 'fill',
        source: 'danger-zones',
        paint: {
          'fill-color': [
            'case',
            ['==', ['get', 'status'], 'CLEARED_SAFE'],
            '#059669',
            ['==', ['get', 'severity'], 'critical'],
            '#E11D48',
            '#F59E0B',
          ],
          'fill-opacity': ['case', ['==', ['get', 'status'], 'CLEARED_SAFE'], 0.08, 0.22],
        },
      });
      map.addLayer({
        id: 'danger-zones-outline',
        type: 'line',
        source: 'danger-zones',
        paint: {
          'line-color': [
            'case',
            ['==', ['get', 'status'], 'CLEARED_SAFE'],
            '#059669',
            ['==', ['get', 'severity'], 'critical'],
            '#BE123C',
            '#D97706',
          ],
          'line-width': 2.5,
          'line-opacity': 0.9,
        },
      });
    } else {
      (map.getSource('danger-zones') as maplibregl.GeoJSONSource).setData(dzGeoJson);
    }

    // 3. Fastest candidate route (muted navy dashed)
    const stdGeoJson: GeoJSON.FeatureCollection =
      d.layersCfg.routes && d.routeResult?.standardRoute?.found
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: d.routeResult.standardRoute.geometry, properties: {} },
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
          'line-color': '#64748B',
          'line-width': 4,
          'line-dasharray': [2, 2],
          'line-opacity': 0.85,
        },
      });
    } else {
      (map.getSource('standard-route') as maplibregl.GeoJSONSource).setData(stdGeoJson);
    }

    // 4. Lower Estimated Exposure candidate route (primary teal solid with subtle navy casing)
    const safeGeoJson: GeoJSON.FeatureCollection =
      d.layersCfg.routes && d.routeResult?.safeRoute?.found
        ? {
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', geometry: d.routeResult.safeRoute.geometry, properties: {} },
            ],
          }
        : { type: 'FeatureCollection', features: [] };

    if (!map.getSource('safe-route')) {
      map.addSource('safe-route', { type: 'geojson', data: safeGeoJson });
      map.addLayer({
        id: 'safe-route-casing',
        type: 'line',
        source: 'safe-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#FFFFFF',
          'line-width': 8.5,
          'line-opacity': 0.85,
        },
      });
      map.addLayer({
        id: 'safe-route-line',
        type: 'line',
        source: 'safe-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': URBAN_PALETTE.teal,
          'line-width': 5.2,
          'line-opacity': 0.96,
        },
      });
    } else {
      (map.getSource('safe-route') as maplibregl.GeoJSONSource).setData(safeGeoJson);
    }

    // 5. Crisp accessible markers
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (d.layersCfg.modelledRisk) {
      d.hotspots.forEach((spot) => {
        if (spot.riskScore < 35) return;
        const el = document.createElement('button');
        el.type = 'button';
        el.setAttribute('aria-label', `${spot.name} modelled risk ${spot.riskScore.toFixed(0)} of 100`);
        el.title = `${spot.name} • Modelled Risk ${spot.riskScore.toFixed(0)}/100 (Quality: ${spot.dataQualityLevel})`;
        const col = SEVERITY_COLORS[spot.severity]?.hex || URBAN_PALETTE.amber;
        el.innerHTML = `<span style="background:${col};border-color:#FFFFFF;" class="w-3.5 h-3.5 rounded-full border-2 shadow-sm block cursor-pointer hover:scale-110 transition-transform"></span>`;
        el.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onMapClickRef.current(spot.lat, spot.lng);
        });
        markersRef.current.push(
          new maplibregl.Marker({ element: el }).setLngLat([spot.lng, spot.lat]).addTo(map)
        );
      });
    }

    if (d.isolation && d.layersCfg.facilities) {
      d.isolation.hospitals.forEach((h) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = `${h.name} — Graph Access Screening: ${h.isolationSeverity.toUpperCase()}`;
        const ringColor =
          h.isolationSeverity === 'isolated'
            ? URBAN_PALETTE.coral
            : h.isolationSeverity === 'restricted'
            ? URBAN_PALETTE.amber
            : URBAN_PALETTE.teal;
        el.innerHTML = `
          <div style="border-color:${ringColor};" class="px-2 py-0.5 rounded-md bg-white border-2 text-[11px] font-semibold text-[#102A43] shadow-sm flex items-center gap-1 cursor-pointer">
            <span style="color:${ringColor};font-weight:800;">H</span>
            <span class="hidden sm:inline max-w-[96px] truncate">${h.name.replace(' Hospital', '')}</span>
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

      if ((d.role === 'emergency' || d.role === 'civic') && d.layersCfg.simulated) {
        d.isolation.standbyPins.forEach((pin) => {
          const el = document.createElement('div');
          el.title = `${pin.label} (${pin.callsign}): ${pin.reason}`;
          el.innerHTML = `
            <div class="px-1.5 py-0.5 rounded-full bg-[#6D28D9] text-white text-[10px] font-mono font-bold shadow-sm border border-white">
              SIM STG
            </div>
          `;
          markersRef.current.push(
            new maplibregl.Marker({ element: el }).setLngLat([pin.lng, pin.lat]).addTo(map)
          );
        });
      }
    }

    d.reports.forEach((r) => {
      const evState = r.evidenceStatus || (r.verified ? 'verified' : 'reported');
      if (evState === 'reported' && !d.layersCfg.reports) return;
      if (evState === 'corroborated' && !d.layersCfg.corroborated) return;
      if (evState === 'verified' && !d.layersCfg.verifiedIncidents) return;
      if (evState === 'rejected') return;

      const el = document.createElement('button');
      el.type = 'button';
      const depthLabel =
        r.depthUnknown || r.reportedDepthCm === null ? 'depth unknown' : `~${r.reportedDepthCm}cm est.`;
      el.title = `Citizen Report (${evState.toUpperCase()}): ${r.locationName} (${depthLabel})`;
      if (evState === 'verified') {
        el.innerHTML = `<div class="w-6 h-6 rounded-md bg-[#C65B50] text-white text-[11px] font-bold flex items-center justify-center border-2 border-white shadow cursor-pointer">V</div>`;
      } else if (evState === 'corroborated') {
        el.innerHTML = `<div class="w-6 h-6 rounded-full bg-[#D97706] text-white text-[10px] font-bold flex items-center justify-center border-2 border-white shadow cursor-pointer">2+</div>`;
      } else {
        el.innerHTML = `<div class="w-5 h-5 rounded-full bg-white text-[#9A670F] text-[11px] font-bold flex items-center justify-center border-2 border-[#D69A35] shadow cursor-pointer">R</div>`;
      }
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(r.lat, r.lng);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([r.lng, r.lat]).addTo(map)
      );
    });

    if (d.layersCfg.verifiedIncidents && d.publicIncidents.length > 0) {
      d.publicIncidents
        .filter((inc) => inc.evidenceClassification === 'verified' || inc.status === 'in_progress')
        .forEach((inc) => {
          const el = document.createElement('button');
          el.type = 'button';
          el.title = `Reviewed Incident (${inc.status.toUpperCase()}): ${inc.title}`;
          el.innerHTML = `<div class="px-1.5 py-0.5 rounded bg-[#102A43] text-white text-[10px] font-semibold border border-white shadow cursor-pointer">INC</div>`;
          el.addEventListener('click', (ev) => {
            ev.stopPropagation();
            onMapClickRef.current(inc.lat, inc.lng);
          });
          markersRef.current.push(
            new maplibregl.Marker({ element: el }).setLngLat([inc.lng, inc.lat]).addTo(map)
          );
        });
    }

    pumpMarkers.forEach((p, idx) => {
      if (typeof p.lat !== 'number' || typeof p.lon !== 'number') return;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `Pump P${idx + 1}: ${p.name} (-${p.riskDropPts} pts)`;
      el.innerHTML = `<div class="relative flex items-center justify-center"><span class="animate-ping absolute inline-flex h-6 w-6 rounded-full bg-cyan-400 opacity-50"></span><span class="relative px-1.5 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-mono font-bold border border-white shadow">P${idx + 1}</span></div>`;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(p.lat!, p.lon!);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map)
      );
    });

    if (d.layersCfg.simulated) {
      d.sensors.forEach((s) => {
        const el = document.createElement('button');
        el.type = 'button';
        el.title = `SIMULATED Virtual Sensor (${s.deviceId}): ${s.locationName} • ${s.depthCm.toFixed(0)} cm (Demo Only)`;
        el.innerHTML = `
          <div class="px-1.5 py-0.5 rounded bg-[#6D28D9] text-white text-[10px] font-mono font-bold border border-white shadow cursor-pointer">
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
    }

    if (d.highlightedSensor) {
      const hs = d.highlightedSensor;
      const el = document.createElement('button');
      el.type = 'button';
      el.title = `Active Sensor Surge: ${hs.name} (${Math.round(hs.depthCm)} cm)`;
      el.innerHTML = `
        <div class="relative flex items-center justify-center">
          <span class="animate-ping absolute inline-flex h-10 w-10 rounded-full bg-rose-500 opacity-60"></span>
          <span class="relative px-2 py-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold border-2 border-white shadow-lg">
            SURGE ${Math.round(hs.depthCm)}cm
          </span>
        </div>
      `;
      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        onMapClickRef.current(hs.lat, hs.lng);
      });
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([hs.lng, hs.lat]).addTo(map)
      );
    }

    if (d.userLocation) {
      const el = document.createElement('div');
      el.title = 'Your granted device location';
      el.innerHTML = `<div class="w-4 h-4 rounded-full bg-[#176B70] border-2 border-white ring-4 ring-[#176B70]/25 shadow"></div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([d.userLocation.lng, d.userLocation.lat])
          .addTo(map)
      );
    }

    if (d.originCoord) {
      const el = document.createElement('div');
      el.innerHTML = `<div class="px-2 py-0.5 rounded-full bg-[#102A43] text-white text-[10px] font-bold border-2 border-white shadow">START</div>`;
      markersRef.current.push(
        new maplibregl.Marker({ element: el })
          .setLngLat([d.originCoord.lng, d.originCoord.lat])
          .addTo(map)
      );
    }
    if (d.destCoord) {
      const el = document.createElement('div');
      el.innerHTML = `<div class="px-2 py-0.5 rounded-full bg-[#176B70] text-white text-[10px] font-bold border-2 border-white shadow">DEST</div>`;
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
      center: [
        initialCenter?.lng ?? MUMBAI_CENTER.lng,
        initialCenter?.lat ?? MUMBAI_CENTER.lat,
      ],
      zoom: initialCenter?.zoom ?? MUMBAI_CENTER.zoom,
      pitch: 10,
      attributionControl: false,
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right');

    map.on('load', () => {
      styleLoadedRef.current = true;
      syncMapSourcesAndLayers(map);
    });

    map.on('click', (e) => {
      let clickedEdgeId: string | undefined;
      try {
        const queryLayers = [
          'risk-grid-observed-lines',
          'risk-grid-reported-lines',
          'risk-grid-predicted-lines',
        ].filter((lid) => Boolean(map.getLayer(lid)));
        if (queryLayers.length > 0) {
          const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - 8, e.point.y - 8],
            [e.point.x + 8, e.point.y + 8],
          ];
          const feats = map.queryRenderedFeatures(bbox, { layers: queryLayers });
          if (feats.length > 0 && feats[0].properties?.edgeId) {
            clickedEdgeId = String(feats[0].properties.edgeId);
          }
        }
      } catch {
        // Fallback to UTM 43N polyline nearest lookup on backend
      }
      onMapClickRef.current(e.lngLat.lat, e.lngLat.lng, clickedEdgeId);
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
  }, [
    riskGrid,
    hotspots,
    routeResult,
    isolation,
    reports,
    publicIncidents,
    sensors,
    role,
    originCoord,
    destCoord,
    userLocation,
    selectedEdgeId,
    layersCfg.modelledRisk,
    layersCfg.reports,
    layersCfg.corroborated,
    layersCfg.verifiedIncidents,
    layersCfg.unknownCoverage,
    layersCfg.facilities,
    layersCfg.routes,
    layersCfg.simulated,
    emergencyZones,
    highlightedSensor,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focusTarget) return;
    map.flyTo({
      center: [focusTarget.lng, focusTarget.lat],
      zoom: focusTarget.zoom ?? 13.8,
      duration: 700,
    });
  }, [focusTarget]);

  const handleResetView = () => {
    mapRef.current?.flyTo({
      center: [MUMBAI_CENTER.lng, MUMBAI_CENTER.lat],
      zoom: MUMBAI_CENTER.zoom,
      duration: 600,
    });
  };

  return (
    <div className="relative w-full h-full min-h-[260px] rounded-xl overflow-hidden border border-[#DCE4E9] bg-[#E2E8F0]">
      <div
        ref={containerRef}
        className={`w-full h-full ${pickMode ? 'cursor-crosshair' : ''}`}
      />
      {showQuickControls && (
        <div className="absolute top-3 left-3 z-20 flex flex-wrap gap-1.5">
          {onLocateMe && (
            <button
              type="button"
              onClick={onLocateMe}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4E9] bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-[#102A43] shadow-sm hover:bg-white min-h-[34px]"
            >
              <Crosshair className="w-3.5 h-3.5 text-[#176B70]" />
              <span>Locate Me</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#DCE4E9] bg-white/95 px-2.5 py-1.5 text-xs font-semibold text-[#102A43] shadow-sm hover:bg-white min-h-[34px]"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#627586]" />
            <span>Reset Mumbai</span>
          </button>
        </div>
      )}
      {pickMode && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 px-4 py-1.5 rounded-full bg-[#102A43] text-white text-xs font-semibold shadow-lg">
          Tap map to place{' '}
          {pickMode === 'origin'
            ? 'Origin Pin'
            : pickMode === 'dest'
            ? 'Destination Pin'
            : 'Waterlogging Pin'}
        </div>
      )}
    </div>
  );
}
