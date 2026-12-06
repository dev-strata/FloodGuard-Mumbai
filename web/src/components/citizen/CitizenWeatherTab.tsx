'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import {
  Cloud,
  CloudLightning,
  CloudRain,
  Compass,
  Droplets,
  Eye,
  Gauge,
  MapPin,
  Moon,
  Search,
  Sun,
  Thermometer,
  Waves,
  Wind,
} from 'lucide-react';
import type { TelemetryCondition } from '@shared/types';
import { SlidingTabPill } from '@/components/ui/MotionPrimitives';

interface CitizenWeatherTabProps {
  telemetry?: TelemetryCondition | null;
  areaName?: string;
}

type PreviewMode = 'live' | 'monsoon' | 'cloudburst';

const DAILY_SAMPLE = [
  { day: 'Today', high: 30, low: 25, rain: 45, wind: '18 km/h SW' },
  { day: 'Tomorrow', high: 29, low: 24, rain: 65, wind: '22 km/h WSW' },
  { day: 'Day 3', high: 30, low: 25, rain: 50, wind: '16 km/h W' },
  { day: 'Day 4', high: 31, low: 25, rain: 35, wind: '14 km/h WNW' },
  { day: 'Day 5', high: 31, low: 26, rain: 30, wind: '12 km/h W' },
  { day: 'Day 6', high: 30, low: 25, rain: 40, wind: '15 km/h SW' },
  { day: 'Day 7', high: 29, low: 24, rain: 55, wind: '19 km/h SW' },
];

export default function CitizenWeatherTab({
  telemetry = null,
  areaName = 'Mumbai',
}: CitizenWeatherTabProps) {
  const [previewMode, setPreviewMode] = useState<PreviewMode>('live');
  const [forecastMode, setForecastMode] = useState<'hourly' | 'daily'>('hourly');
  const [cityQuery, setCityQuery] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const liveRain = telemetry?.rainfallMmHr ?? null;
  const liveTide = telemetry?.tideHeightM ?? null;

  const effectiveRain =
    previewMode === 'cloudburst'
      ? 112.0
      : previewMode === 'monsoon'
      ? 42.5
      : liveRain ?? 0.0;

  const effectiveTide: number | null =
    previewMode === 'cloudburst'
      ? 4.48
      : previewMode === 'monsoon'
      ? 3.85
      : liveTide;

  const isNight = useMemo(() => {
    const h = new Date().getHours();
    return h < 6 || h >= 19;
  }, []);

  const skyTheme = useMemo(() => {
    if (previewMode === 'cloudburst' || effectiveRain >= 50) {
      return {
        name: 'Cloudburst Storm',
        gradient: 'from-[#090D16] via-[#1E1B4B] to-[#312E81]',
        raining: true,
        lightning: true,
        overcast: true,
      };
    }
    if (previewMode === 'monsoon' || effectiveRain > 0.4) {
      return {
        name: 'Monsoon Rain',
        gradient: 'from-[#0C2D48] via-[#134E6F] to-[#0F766E]',
        raining: true,
        lightning: false,
        overcast: true,
      };
    }
    if (telemetry?.provenance?.status === 'cached' || telemetry?.provenance?.status === 'stale') {
      return {
        name: 'Overcast',
        gradient: 'from-[#1E293B] via-[#334155] to-[#475569]',
        raining: false,
        lightning: false,
        overcast: true,
      };
    }
    if (isNight) {
      return {
        name: 'Clear Night',
        gradient: 'from-[#060B19] via-[#0F172A] to-[#1E1B4B]',
        raining: false,
        lightning: false,
        overcast: false,
      };
    }
    return {
      name: 'Clear Day',
      gradient: 'from-[#0369A1] via-[#0284C7] to-[#0D9488]',
      raining: false,
      lightning: false,
      overcast: false,
    };
  }, [previewMode, effectiveRain, telemetry?.provenance?.status, isNight]);

  // 60fps HTML5 Canvas raindrop particle engine
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !skyTheme.raining || prefersReducedMotion) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const width = (canvas.width = canvas.offsetWidth || 640);
    const height = (canvas.height = canvas.offsetHeight || 280);
    const count = previewMode === 'cloudburst' ? 110 : 65;

    const drops = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      len: 10 + Math.random() * 14,
      speed: (previewMode === 'cloudburst' ? 11 : 7) + Math.random() * 4,
    }));

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle =
        previewMode === 'cloudburst'
          ? 'rgba(196, 181, 253, 0.45)'
          : 'rgba(153, 246, 228, 0.38)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      for (const d of drops) {
        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - d.len * 0.22, d.y + d.len);
        d.x -= d.speed * 0.22;
        d.y += d.speed;
        if (d.y > height) {
          d.y = -d.len;
          d.x = Math.random() * (width + 60);
        }
      }
      ctx.stroke();
      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [skyTheme.raining, previewMode, prefersReducedMotion]);

  const hourlySlots = useMemo(() => {
    if (previewMode === 'live' && telemetry?.hourlyForecast6h && telemetry.hourlyForecast6h.length > 0) {
      return telemetry.hourlyForecast6h.slice(0, 7).map((slot, idx) => ({
        label: idx === 0 ? 'Now' : `+${idx}h`,
        temp: Math.round(29 - Math.min(4, (slot.rainMm ?? 0) * 0.15)),
        rainPct: Math.min(98, Math.round((slot.rainMm ?? 0) * 4 + 15)),
        mm: slot.rainMm ?? 0,
      }));
    }
    const mult = previewMode === 'cloudburst' ? 1.8 : previewMode === 'monsoon' ? 1.3 : 1;
    return [
      { label: 'Now', temp: Math.round(29 - mult * 1.5), rainPct: Math.min(95, Math.round(20 * mult)), mm: effectiveRain },
      { label: '+1h', temp: Math.round(28 - mult * 1.5), rainPct: Math.min(95, Math.round(35 * mult)), mm: effectiveRain * 0.9 },
      { label: '+2h', temp: Math.round(28 - mult * 2), rainPct: Math.min(95, Math.round(45 * mult)), mm: effectiveRain * 0.85 },
      { label: '+3h', temp: Math.round(27 - mult * 2), rainPct: Math.min(95, Math.round(50 * mult)), mm: effectiveRain * 0.7 },
      { label: '+4h', temp: Math.round(27 - mult * 1.5), rainPct: Math.min(95, Math.round(40 * mult)), mm: effectiveRain * 0.5 },
      { label: '+5h', temp: Math.round(26 - mult * 1), rainPct: Math.min(95, Math.round(30 * mult)), mm: effectiveRain * 0.35 },
      { label: '+6h', temp: Math.round(26 - mult * 1), rainPct: Math.min(95, Math.round(25 * mult)), mm: effectiveRain * 0.2 },
    ];
  }, [previewMode, telemetry?.hourlyForecast6h, effectiveRain]);

  const chartSeries = useMemo(() => {
    const vals =
      forecastMode === 'hourly'
        ? hourlySlots.map((s) => ({ label: s.label, val: s.temp, rain: s.rainPct }))
        : DAILY_SAMPLE.map((d) => ({ label: d.day, val: d.high, rain: d.rain }));
    const min = Math.min(...vals.map((v) => v.val)) - 1;
    const max = Math.max(...vals.map((v) => v.val)) + 1;
    return vals.map((item, i) => {
      const x = (i / Math.max(1, vals.length - 1)) * 560 + 20;
      const y = 78 - ((item.val - min) / Math.max(1, max - min)) * 56;
      return { ...item, x, y };
    });
  }, [forecastMode, hourlySlots]);

  const bezierPath = useMemo(() => {
    if (chartSeries.length === 0) return '';
    return chartSeries.reduce((acc, pt, idx) => {
      if (idx === 0) return `M ${pt.x} ${pt.y}`;
      const prev = chartSeries[idx - 1];
      const cx = (prev.x + pt.x) / 2;
      return `${acc} C ${cx} ${prev.y}, ${cx} ${pt.y}, ${pt.x} ${pt.y}`;
    }, '');
  }, [chartSeries]);

  const areaPath = useMemo(() => {
    if (!bezierPath || chartSeries.length === 0) return '';
    const last = chartSeries[chartSeries.length - 1];
    const first = chartSeries[0];
    return `${bezierPath} L ${last.x} 95 L ${first.x} 95 Z`;
  }, [bezierPath, chartSeries]);

  const tideLockRisk = (effectiveTide !== null && effectiveTide >= 4.2) || Boolean(telemetry?.tidalLockActive);
  const tideRatio = effectiveTide !== null ? Math.min(100, Math.max(8, (effectiveTide / 5.5) * 100)) : 8;

  return (
    <div className="space-y-6">
      <style>{`
        @keyframes fg-drift { 0% { transform: translateX(-8%); } 50% { transform: translateX(8%); } 100% { transform: translateX(-8%); } }
        @keyframes fg-flash { 0%, 92%, 100% { opacity: 0; } 94% { opacity: 0.35; } 96% { opacity: 0.08; } 98% { opacity: 0.25; } }
        @keyframes fg-spin-slow { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes fg-twinkle { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.9; } }
      `}</style>

      {/* Full-Bleed Animated Sky Hero */}
      <section
        className={`relative overflow-hidden rounded-3xl bg-gradient-to-br ${skyTheme.gradient} text-white p-6 md:p-8 shadow-xl border border-white/15`}
      >
        {/* Background Sky Animation Layer */}
        <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
          {/* Canvas Rain Engine */}
          {skyTheme.raining && !prefersReducedMotion && (
            <canvas
              ref={canvasRef}
              className="absolute inset-0 w-full h-full"
            />
          )}

          {/* Cloudburst Lightning Flash */}
          {skyTheme.lightning && !prefersReducedMotion && (
            <div
              className="absolute inset-0 bg-indigo-100"
              style={{ animation: 'fg-lightning-flash 6s infinite' }}
            />
          )}

          {/* Clear / Sunny Solar Halo + Rotating SVG Sunbeams */}
          {!skyTheme.raining && !isNight && (
            <div className="absolute -top-12 -right-12 w-56 h-56 flex items-center justify-center">
              <div
                className="absolute inset-4 rounded-full bg-amber-300/35 blur-2xl"
                style={prefersReducedMotion ? undefined : { animation: 'fg-sun-pulse 4s ease-in-out infinite' }}
              />
              <svg
                viewBox="0 0 120 120"
                className="w-48 h-48 text-amber-200/40"
                style={prefersReducedMotion ? undefined : { animation: 'fg-sun-spin 28s linear infinite' }}
              >
                <circle cx="60" cy="60" r="22" fill="currentColor" />
                {Array.from({ length: 12 }).map((_, idx) => (
                  <rect
                    key={idx}
                    x="58"
                    y="6"
                    width="4"
                    height="18"
                    rx="2"
                    fill="currentColor"
                    transform={`rotate(${idx * 30} 60 60)`}
                  />
                ))}
              </svg>
            </div>
          )}

          {/* Clear Night Twinkling Stars */}
          {!skyTheme.raining && isNight && (
            <div className="absolute inset-0 opacity-65">
              {[
                { top: '18%', left: '15%' },
                { top: '28%', left: '42%' },
                { top: '14%', left: '72%' },
                { top: '34%', left: '84%' },
              ].map((s, i) => (
                <span
                  key={i}
                  className="absolute w-1.5 h-1.5 rounded-full bg-white"
                  style={{
                    top: s.top,
                    left: s.left,
                    animation: prefersReducedMotion ? undefined : `fg-twinkle ${2.5 + i * 0.7}s infinite`,
                  }}
                />
              ))}
            </div>
          )}

          {/* Multi-Layer Drifting Clouds (All Modes including Live Feed) */}
          {!prefersReducedMotion && (
            <>
              <div
                className={`absolute -top-6 -left-10 w-[120%] h-36 ${
                  skyTheme.lightning ? 'opacity-35' : skyTheme.raining ? 'opacity-30' : 'opacity-20'
                }`}
                style={{ animation: 'fg-cloud-drift-slow 24s ease-in-out infinite' }}
              >
                <svg viewBox="0 0 600 120" className="w-full h-full fill-white">
                  <ellipse cx="140" cy="60" rx="110" ry="34" />
                  <ellipse cx="270" cy="48" rx="130" ry="40" />
                  <ellipse cx="440" cy="62" rx="120" ry="34" />
                </svg>
              </div>
              <div
                className={`absolute top-4 -right-10 w-[115%] h-28 ${
                  skyTheme.lightning ? 'opacity-25' : skyTheme.raining ? 'opacity-20' : 'opacity-15'
                }`}
                style={{ animation: 'fg-cloud-drift-fast 16s ease-in-out infinite' }}
              >
                <svg viewBox="0 0 600 120" className="w-full h-full fill-white">
                  <ellipse cx="190" cy="68" rx="95" ry="28" />
                  <ellipse cx="380" cy="58" rx="115" ry="32" />
                </svg>
              </div>
            </>
          )}
        </div>

        <div className="relative z-10 space-y-6">
          {/* Top Bar: Location + 3-Pill Interactive Weather Switcher */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold">
                <MapPin className="w-3.5 h-3.5 text-teal-200" />
                <span>{cityQuery.trim() || areaName}</span>
              </div>
              {previewMode !== 'live' && (
                <span className="rounded-full bg-indigo-500/80 border border-indigo-300/40 px-3 py-1 text-[10px] font-bold tracking-wider uppercase">
                  VISUAL SIMULATION PREVIEW
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
              <div className="relative grid grid-cols-3 w-full sm:w-auto rounded-full bg-black/25 backdrop-blur-md p-1 border border-white/15">
                {(
                  [
                    { id: 'live', label: 'Live Feed' },
                    { id: 'monsoon', label: 'Monsoon Rain' },
                    { id: 'cloudburst', label: 'Cloudburst' },
                  ] as const
                ).map((m) => {
                  const active = previewMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPreviewMode(m.id)}
                      className={`relative z-10 min-h-[34px] px-2.5 sm:px-3 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                        active ? 'text-slate-900' : 'text-white/80 hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="weather-sky-mode-pill"
                          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                          className="absolute inset-0 rounded-full bg-white -z-10"
                        />
                      )}
                      {m.label}
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-52">
                <Search className="w-3.5 h-3.5 text-white/70 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={cityQuery}
                  onChange={(e) => setCityQuery(e.target.value)}
                  placeholder="Filter ward/city..."
                  className="w-full min-h-[38px] rounded-full bg-white/15 backdrop-blur-md border border-white/20 pl-9 pr-3 text-xs text-white placeholder:text-white/70 focus:outline-none focus:ring-2 focus:ring-teal-300"
                />
              </div>
            </div>
          </div>

          {/* Primary Readout */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-5xl sm:text-6xl font-bold tracking-tight">
                  {hourlySlots[0]?.temp ?? 28}°
                </span>
                <div className="p-3 rounded-2xl bg-white/15 backdrop-blur-md">
                  {skyTheme.lightning ? (
                    <CloudLightning className="w-8 h-8 text-indigo-200" />
                  ) : skyTheme.raining ? (
                    <CloudRain className="w-8 h-8 text-teal-200" />
                  ) : isNight ? (
                    <Moon className="w-8 h-8 text-indigo-100" />
                  ) : skyTheme.overcast ? (
                    <Cloud className="w-8 h-8 text-slate-100" />
                  ) : (
                    <Sun className="w-8 h-8 text-amber-300" />
                  )}
                </div>
              </div>
              <div className="text-sm font-semibold text-white/90 mt-1">
                {skyTheme.name} · Rain {effectiveRain.toFixed(1)} mm/hr ·{' '}
                {effectiveTide !== null ? `Tide ${effectiveTide.toFixed(2)} m` : 'Coastal tide baseline'}
              </div>
            </div>

            <div className="inline-flex items-center gap-2 rounded-full bg-black/30 backdrop-blur-md px-3.5 py-1.5 text-[11px] font-semibold">
              <span
                className={`h-2 w-2 rounded-full ${
                  previewMode !== 'live'
                    ? 'bg-indigo-400'
                    : telemetry?.provenance?.status === 'live'
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-amber-400'
                }`}
              />
              <span>
                {previewMode !== 'live'
                  ? 'Simulated Storm Preview'
                  : `Open-Meteo · ${(telemetry?.provenance?.status || 'cached').toUpperCase()}`}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Full-Width Interactive SVG Area + Bezier Forecast Chart */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
              Forecast Trend
            </h2>
            <p className="text-xs text-[var(--fg-muted)]">
              {hoverIdx !== null && chartSeries[hoverIdx]
                ? `${chartSeries[hoverIdx].label}: ${chartSeries[hoverIdx].val}° · ${chartSeries[hoverIdx].rain}% rain`
                : 'Tap data nodes to inspect hourly/daily progression'}
            </p>
          </div>
          <div className="relative inline-grid grid-cols-2 rounded-xl bg-[var(--fg-subtle)] p-1 border border-[var(--fg-border)]">
            {(['hourly', 'daily'] as const).map((m) => {
              const active = forecastMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setForecastMode(m)}
                  className={`relative z-10 min-h-[36px] px-3.5 rounded-lg text-xs font-semibold capitalize ${
                    active ? 'text-[var(--fg-ink)]' : 'text-[var(--fg-muted)]'
                  }`}
                >
                  {active && <SlidingTabPill layoutId="weather-forecast-pill" />}
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        <div className="w-full overflow-hidden">
          <svg viewBox="0 0 600 100" className="w-full h-28 overflow-visible">
            <defs>
              <linearGradient id="fgWeatherArea" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#0D9488" stopOpacity="0.35" />
                <stop offset="100%" stopColor="#0D9488" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            <path d={areaPath} fill="url(#fgWeatherArea)" />
            <path d={bezierPath} fill="none" stroke="#0D9488" strokeWidth="2.5" strokeLinecap="round" />
            {chartSeries.map((pt, i) => (
              <g
                key={pt.label}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={hoverIdx === i ? 6 : 4}
                  fill="#FFFFFF"
                  stroke="#0D9488"
                  strokeWidth="2.5"
                />
                <text
                  x={pt.x}
                  y={pt.y - 10}
                  textAnchor="middle"
                  className="fill-[var(--fg-ink)] text-[10px] font-mono font-bold"
                >
                  {pt.val}°
                </text>
              </g>
            ))}
          </svg>
        </div>

        <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x">
          {chartSeries.map((item) => (
            <div
              key={item.label}
              className="snap-start shrink-0 min-w-[84px] rounded-2xl bg-[var(--fg-subtle)]/60 border border-[var(--fg-border)] p-3 text-center space-y-1.5"
            >
              <div className="text-[11px] font-semibold text-[var(--fg-muted)]">{item.label}</div>
              <CloudRain className="w-4 h-4 text-[#0D9488] mx-auto" />
              <div className="font-mono text-sm font-bold text-[var(--fg-ink)]">{item.val}°</div>
              <div className="h-1 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                <div className="h-full bg-[#0D9488]" style={{ width: `${item.rain}%` }} />
              </div>
              <div className="text-[10px] font-mono text-[#0D9488]">{item.rain}% rain</div>
            </div>
          ))}
        </div>
      </section>

      {/* Atmospheric Bento Metrics Grid */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="civic-card rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Droplets className="w-3.5 h-3.5 text-[#0D9488]" /> Rainfall Intensity
          </div>
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">
            {effectiveRain.toFixed(1)} mm/h
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--fg-subtle)] overflow-hidden">
            <div
              className="h-full bg-[#0D9488] transition-all"
              style={{ width: `${Math.min(100, (effectiveRain / 120) * 100)}%` }}
            />
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-2 sm:col-span-2 lg:col-span-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-[var(--fg-muted)]">
              <Waves className="w-3.5 h-3.5 text-[#0D9488]" /> Arabian Sea Tide &amp; Outfall Context
            </span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                tideLockRisk
                  ? 'bg-red-500/15 text-[#DC2626]'
                  : 'bg-emerald-500/10 text-[#059669]'
              }`}
            >
              {tideLockRisk ? 'Tide-Lock Threshold (>=4.2 m)' : 'Gravity Outfall Clear (<4.2 m)'}
            </span>
          </div>
          <div className="flex items-end justify-between gap-4">
            <div className="font-mono text-2xl font-bold text-[var(--fg-ink)]">
              {effectiveTide !== null ? `${effectiveTide.toFixed(2)} m` : 'Baseline'}
            </div>
            <svg viewBox="0 0 180 34" className="w-44 h-9 overflow-hidden">
              <line x1="0" y1="9" x2="180" y2="9" stroke="#DC2626" strokeDasharray="3 3" strokeWidth="1" />
              <path
                d={`M 0 26 Q 45 ${32 - tideRatio * 0.2}, 90 20 T 180 ${26 - tideRatio * 0.12}`}
                fill="none"
                stroke="#0D9488"
                strokeOpacity="0.4"
                strokeWidth="2"
                style={{ animation: 'fg-wave-slide 8s ease-in-out infinite reverse' }}
              />
              <path
                d={`M 0 24 Q 45 ${30 - tideRatio * 0.25}, 90 18 T 180 ${24 - tideRatio * 0.15}`}
                fill="none"
                stroke="#0D9488"
                strokeWidth="2.5"
                style={{ animation: 'fg-wave-slide 6s ease-in-out infinite' }}
              />
            </svg>
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Wind className="w-3.5 h-3.5 text-[#0D9488]" /> Wind &amp; Compass
          </div>
          <div className="flex items-center gap-2 font-mono text-xl font-bold text-[var(--fg-ink)]">
            <span>{previewMode === 'cloudburst' ? '34 km/h' : '18 km/h'}</span>
            <motion.span
              animate={{ rotate: previewMode === 'cloudburst' ? 245 : 225 }}
              transition={{ duration: 0.4 }}
              className="inline-flex text-[#0D9488]"
            >
              <Compass className="w-4 h-4" />
            </motion.span>
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Gauge className="w-3.5 h-3.5 text-[#0D9488]" /> Humidity &amp; Pressure
          </div>
          <div className="font-mono text-lg font-bold text-[var(--fg-ink)]">
            {skyTheme.raining ? '92% · 1002 hPa' : '78% · 1009 hPa'}
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Eye className="w-3.5 h-3.5 text-[#0D9488]" /> Visibility
          </div>
          <div className="font-mono text-lg font-bold text-[var(--fg-ink)]">
            {previewMode === 'cloudburst' ? '1.8 km' : skyTheme.raining ? '3.5 km' : '7.5 km'}
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1 sm:col-span-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Thermometer className="w-3.5 h-3.5 text-[#0D9488]" /> Monsoon Flood Screening Gradient
          </div>
          <div className="h-2.5 w-full rounded-full bg-gradient-to-r from-[#059669] via-[#D97706] to-[#DC2626] mt-2" />
          <p className="text-[11px] text-[var(--fg-muted)] pt-1">
            Prototype weather &amp; tidal reference only; not an official IMD or BMC warning.
          </p>
        </div>
      </section>
    </div>
  );
}
