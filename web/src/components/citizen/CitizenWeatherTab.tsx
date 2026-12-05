'use client';

import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Cloud,
  CloudRain,
  Compass,
  Droplets,
  Eye,
  Gauge,
  MapPin,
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

const HOURLY_SAMPLE = [
  { time: 'Now', temp: 28, rain: 40 },
  { time: '+1h', temp: 28, rain: 55 },
  { time: '+2h', temp: 27, rain: 65 },
  { time: '+3h', temp: 27, rain: 70 },
  { time: '+4h', temp: 26, rain: 60 },
  { time: '+5h', temp: 26, rain: 45 },
  { time: '+6h', temp: 25, rain: 35 },
];

const DAILY_SAMPLE = [
  { day: 'Today', high: 30, low: 25, rain: 65, wind: '18 km/h SW' },
  { day: 'Tomorrow', high: 29, low: 24, rain: 75, wind: '22 km/h WSW' },
  { day: 'Day 3', high: 30, low: 25, rain: 50, wind: '16 km/h W' },
  { day: 'Day 4', high: 31, low: 25, rain: 35, wind: '14 km/h WNW' },
  { day: 'Day 5', high: 31, low: 26, rain: 30, wind: '12 km/h W' },
  { day: 'Day 6', high: 30, low: 25, rain: 45, wind: '15 km/h SW' },
  { day: 'Day 7', high: 29, low: 24, rain: 60, wind: '19 km/h SW' },
];

export default function CitizenWeatherTab({ telemetry = null, areaName = 'Mumbai' }: CitizenWeatherTabProps) {
  const [forecastMode, setForecastMode] = useState<'hourly' | 'daily'>('hourly');
  const [cityQuery, setCityQuery] = useState('');

  const rainMmHr = telemetry?.rainfallMmHr ?? null;
  const tideM = telemetry?.tideHeightM ?? null;
  const isRaining = (rainMmHr ?? 0) > 0.5 || telemetry?.provenance?.status === 'simulated';

  const points = useMemo(() => {
    const arr = forecastMode === 'hourly' ? HOURLY_SAMPLE.map((h) => h.temp) : DAILY_SAMPLE.map((d) => d.high);
    const min = Math.min(...arr) - 1;
    const max = Math.max(...arr) + 1;
    return arr.map((v, i) => {
      const x = (i / Math.max(1, arr.length - 1)) * 280 + 10;
      const y = 55 - ((v - min) / Math.max(1, max - min)) * 40;
      return { x, y, v };
    });
  }, [forecastMode]);

  const pathD = useMemo(() => {
    if (points.length === 0) return '';
    return points.reduce((acc, pt, idx) => {
      if (idx === 0) return `M ${pt.x} ${pt.y}`;
      const prev = points[idx - 1];
      const cx = (prev.x + pt.x) / 2;
      return `${acc} C ${cx} ${prev.y}, ${cx} ${pt.y}, ${pt.x} ${pt.y}`;
    }, '');
  }, [points]);

  return (
    <div className="space-y-6">
      {/* Dynamic Animated Sky Hero Card */}
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0C2D48] via-[#134E6F] to-[#0D9488] text-white p-6 md:p-8 shadow-lg">
        {/* Subtle Animated Rain Streaks / Clouds */}
        {isRaining ? (
          <div className="pointer-events-none absolute inset-0 opacity-25 bg-[repeating-linear-gradient(105deg,transparent,transparent_18px,rgba(255,255,255,0.35)_18px,rgba(255,255,255,0.35)_19px)] animate-pulse" />
        ) : (
          <div className="pointer-events-none absolute -top-12 -right-12 w-48 h-48 rounded-full bg-amber-300/20 blur-2xl" />
        )}

        <div className="relative z-10 space-y-6">
          {/* Top Floating Pill Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/15 backdrop-blur-md px-3.5 py-1.5 text-xs font-semibold">
              <MapPin className="w-3.5 h-3.5 text-teal-200" />
              <span>{cityQuery.trim() || areaName}</span>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-white/70 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                placeholder="Search any Indian city..."
                className="w-full min-h-[40px] rounded-full bg-white/15 backdrop-blur-md border border-white/20 pl-9 pr-3 text-xs text-white placeholder:text-white/70 focus:outline-none focus:ring-2 focus:ring-teal-300"
              />
            </div>
          </div>

          {/* Oversized Temperature & Condition */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-5xl sm:text-6xl font-bold tracking-tight">
                  28.4°
                </span>
                <div className="p-2.5 rounded-2xl bg-white/15 backdrop-blur-sm">
                  {isRaining ? <CloudRain className="w-8 h-8 text-teal-200" /> : <Cloud className="w-8 h-8 text-teal-100" />}
                </div>
              </div>
              <div className="text-sm font-semibold text-teal-100 mt-1">
                {isRaining ? 'Monsoon Rain / Showers' : 'Humid Coastal Overcast'} · Feels like 31°
              </div>
            </div>

            <div className="inline-flex items-center gap-2 rounded-full bg-black/25 px-3 py-1.5 text-[11px] font-semibold">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span>
                Open-Meteo Model · {telemetry?.provenance?.status?.toUpperCase() || 'CACHED'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Hourly | Daily Forecast Card + SVG Bezier Curve */}
      <section className="civic-card rounded-2xl p-5 md:p-6 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
            Forecast Trend
          </h2>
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

        {/* Smooth SVG Bezier Curve */}
        <div className="w-full overflow-hidden">
          <svg viewBox="0 0 300 65" className="w-full h-20 overflow-visible">
            <path
              d={pathD}
              fill="none"
              stroke="#0D9488"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            {points.map((pt, i) => (
              <circle
                key={i}
                cx={pt.x}
                cy={pt.y}
                r="3.5"
                fill="#FFFFFF"
                stroke="#0D9488"
                strokeWidth="2"
              />
            ))}
          </svg>
        </div>

        {/* Horizontal Snap-Scroll Strip */}
        <div className="flex gap-2.5 overflow-x-auto pb-1 snap-x">
          {(forecastMode === 'hourly' ? HOURLY_SAMPLE : DAILY_SAMPLE).map((item, idx) => (
            <div
              key={idx}
              className="snap-start shrink-0 min-w-[84px] rounded-2xl bg-[var(--fg-subtle)]/60 border border-[var(--fg-border)] p-3 text-center space-y-1.5"
            >
              <div className="text-[11px] font-semibold text-[var(--fg-muted)]">
                {'time' in item ? item.time : item.day}
              </div>
              <CloudRain className="w-4 h-4 text-[#0D9488] mx-auto" />
              <div className="font-mono text-sm font-bold text-[var(--fg-ink)]">
                {'temp' in item ? `${item.temp}°` : `${item.high}°/${item.low}°`}
              </div>
              <div className="text-[10px] font-mono text-[#0D9488]">{item.rain}% rain</div>
            </div>
          ))}
        </div>
      </section>

      {/* 2-Column Current Details Bento Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Droplets className="w-3.5 h-3.5 text-[#0D9488]" /> Precipitation
          </div>
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">
            {rainMmHr !== null ? `${rainMmHr.toFixed(1)} mm/h` : 'Unavailable'}
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Waves className="w-3.5 h-3.5 text-[#0D9488]" /> Arabian Sea Tide
          </div>
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">
            {tideM !== null ? `${tideM.toFixed(2)} m` : 'Unavailable'}
          </div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Wind className="w-3.5 h-3.5 text-[#0D9488]" /> Wind &amp; Direction
          </div>
          <div className="flex items-center gap-2 font-mono text-xl font-bold text-[var(--fg-ink)]">
            <span>18 km/h</span>
            <motion.span
              animate={{ rotate: 225 }}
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
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">86% · 1006 hPa</div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Eye className="w-3.5 h-3.5 text-[#0D9488]" /> Visibility
          </div>
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">6.0 km</div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Sun className="w-3.5 h-3.5 text-[#D97706]" /> UV Index
          </div>
          <div className="font-mono text-xl font-bold text-[var(--fg-ink)]">3 · Moderate</div>
        </div>

        <div className="civic-card rounded-2xl p-4 space-y-1 col-span-2">
          <div className="flex items-center gap-1.5 text-xs text-[var(--fg-muted)]">
            <Thermometer className="w-3.5 h-3.5 text-[#0D9488]" /> Flood Screening Context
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
