'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  Droplets,
  RotateCcw,
  Search,
  Sun,
  Wind,
} from 'lucide-react';
import {
  fetchWeatherForecast,
  searchWeatherLocations,
  type WeatherForecastResponse,
  type WeatherSearchResult,
} from '@/lib/api';
import { useWeatherLocation } from '@/lib/weatherLocationContext';
import { MumbaiHistoryPanel } from '@/components/citizen/MumbaiHistoryPanel';
import { AnimatedButton } from '@/components/ui/Button';
import { SegmentedTabs } from '@/components/ui/MotionPrimitives';
import {
  EmptyState,
  ErrorBanner,
  LoadingSkeleton,
  ProvenanceBadge,
  StatusBadge,
} from '@/components/ui/Primitives';

function mapWmoCode(code: number | null | undefined): { label: string; icon: React.ReactNode } {
  if (code === null || code === undefined) {
    return { label: 'Condition unavailable', icon: <Cloud className="w-4 h-4 text-[var(--fg-secondary)]" /> };
  }
  if (code === 0) return { label: 'Clear sky', icon: <Sun className="w-4 h-4 text-[var(--fg-amber)]" /> };
  if (code >= 1 && code <= 3) return { label: 'Partly cloudy', icon: <Cloud className="w-4 h-4 text-[var(--fg-secondary)]" /> };
  if (code === 45 || code === 48) return { label: 'Fog', icon: <CloudFog className="w-4 h-4 text-[var(--fg-secondary)]" /> };
  if (code >= 51 && code <= 57) return { label: 'Drizzle', icon: <CloudDrizzle className="w-4 h-4 text-[var(--fg-teal)]" /> };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) {
    return { label: 'Rain', icon: <CloudRain className="w-4 h-4 text-[var(--fg-teal)]" /> };
  }
  if (code >= 71 && code <= 77) return { label: 'Snow', icon: <CloudSnow className="w-4 h-4 text-[var(--fg-info)]" /> };
  if (code >= 95 && code <= 99) return { label: 'Thunderstorm', icon: <CloudLightning className="w-4 h-4 text-[var(--fg-amber)]" /> };
  return { label: 'Condition unavailable', icon: <Cloud className="w-4 h-4 text-[var(--fg-secondary)]" /> };
}

export default function CitizenWeatherTab() {
  const { location, setLocation, resetToMumbai } = useWeatherLocation();
  const [subTab, setSubTab] = useState<'live' | 'history'>('live');
  const [forecast, setForecast] = useState<WeatherForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<WeatherSearchResult[]>([]);
  const [searching, setSearching] = useState(false);

  const loadForecast = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWeatherForecast(location.lat, location.lon, location.name);
      setForecast(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load weather forecast.');
    } finally {
      setLoading(false);
    }
  }, [location]);

  useEffect(() => {
    void loadForecast();
  }, [loadForecast]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchWeatherLocations(trimmed);
        setResults(res.results || []);
      } catch {
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  const isMumbai = location.name.toLowerCase() === 'mumbai';
  const currentWmo = mapWmoCode(forecast?.current?.weatherCode);

  return (
    <div className="space-y-5">
      {/* Header */}
      <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SegmentedTabs
            ariaLabel="Weather sections"
            layoutId="weather-subtabs"
            value={subTab}
            onChange={(v) => setSubTab(v as 'live' | 'history')}
            items={[
              { id: 'live', label: 'Live weather' },
              { id: 'history', label: 'Mumbai history' },
            ]}
          />
          <ProvenanceBadge status={forecast?.freshness ?? 'unavailable'} />
        </div>

        <div className="rounded-md bg-[var(--fg-subtle)] px-3.5 py-2.5 text-xs space-y-1">
          <div className="font-bold text-[var(--fg-ink)]">
            LIVE WEATHER: {location.name}{location.state ? `, ${location.state}` : ''}
          </div>
          {!isMumbai && (
            <div className="text-[var(--fg-secondary)]">
              This is not Mumbai. Mumbai flood intelligence is unchanged.
            </div>
          )}
        </div>

        {/* Location Switcher */}
        <div className="flex flex-wrap items-start gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[var(--fg-secondary)] absolute left-3 top-3.5" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any Indian city..."
              aria-label="Search Indian city for weather"
              className="w-full min-h-[44px] rounded-md border border-[var(--fg-border)] bg-[var(--fg-subtle)] pl-9 pr-3 text-xs text-[var(--fg-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg-teal)]"
            />
            {(results.length > 0 || searching) && (
              <div className="absolute left-0 right-0 mt-1 z-30 rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] shadow-md max-h-56 overflow-y-auto">
                {searching ? (
                  <div className="p-3 text-xs text-[var(--fg-secondary)]">Searching India...</div>
                ) : (
                  results.map((item) => (
                    <button
                      key={`${item.name}-${item.lat}-${item.lon}`}
                      type="button"
                      onClick={() => {
                        setLocation(item);
                        setQuery('');
                        setResults([]);
                      }}
                      className="w-full min-h-[44px] px-3 py-2 text-left text-xs text-[var(--fg-ink)] hover:bg-[var(--fg-subtle)] flex items-center justify-between"
                    >
                      <span className="font-semibold">{item.name}</span>
                      <span className="text-[var(--fg-secondary)]">{item.state}</span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>

          {!isMumbai && (
            <AnimatedButton
              size="sm"
              variant="secondary"
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={resetToMumbai}
            >
              Reset to Mumbai
            </AnimatedButton>
          )}
        </div>
      </section>

      {subTab === 'history' ? (
        <MumbaiHistoryPanel onBackToLive={() => setSubTab('live')} />
      ) : loading ? (
        <LoadingSkeleton rows={4} />
      ) : error ? (
        <div className="space-y-3">
          <ErrorBanner message={error} />
          <AnimatedButton variant="secondary" size="sm" onClick={() => void loadForecast()}>
            Retry
          </AnimatedButton>
        </div>
      ) : !forecast || !forecast.current ? (
        <EmptyState
          icon={<Cloud className="w-5 h-5" />}
          title="Weather forecast unavailable"
          description="Upstream provider did not return current conditions."
          action={
            <AnimatedButton variant="secondary" size="sm" onClick={() => void loadForecast()}>
              Retry
            </AnimatedButton>
          }
        />
      ) : (
        <>
          {/* A. Current Conditions */}
          <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {currentWmo.icon}
                <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                  {location.name} ({currentWmo.label})
                </h2>
              </div>
              <ProvenanceBadge status={forecast.freshness} />
            </div>

            <div className="rounded-md bg-[var(--fg-subtle)] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--fg-border)] text-xs">
              <div className="p-3">
                <div className="text-[var(--fg-secondary)]">Temperature</div>
                <div className="font-mono text-base font-bold text-[var(--fg-ink)]">
                  {forecast.current.temperature2m !== null ? `${forecast.current.temperature2m} C` : 'Unavailable'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[var(--fg-secondary)]">Rainfall</div>
                <div className="font-mono text-base font-bold text-[var(--fg-ink)]">
                  {forecast.current.precipitation !== null
                    ? `${forecast.current.precipitation} mm/h`
                    : 'Rainfall data unavailable'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[var(--fg-secondary)]">Humidity</div>
                <div className="font-mono text-base font-bold text-[var(--fg-ink)]">
                  {forecast.current.relativeHumidity2m !== null ? `${forecast.current.relativeHumidity2m}%` : 'Unavailable'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[var(--fg-secondary)] flex items-center gap-1">
                  <Wind className="w-3 h-3" /> Wind
                </div>
                <div className="font-mono text-base font-bold text-[var(--fg-ink)]">
                  {forecast.current.windSpeed10m !== null ? `${forecast.current.windSpeed10m} km/h` : 'Unavailable'}
                </div>
              </div>
              <div className="p-3">
                <div className="text-[var(--fg-secondary)]">Cloud cover</div>
                <div className="font-mono text-base font-bold text-[var(--fg-ink)]">
                  {forecast.current.cloudCover !== null ? `${forecast.current.cloudCover}%` : 'Unavailable'}
                </div>
              </div>
            </div>
          </section>

          {/* B. Hourly Strip (48h) */}
          {forecast.hourly && forecast.hourly.time.length > 0 && (
            <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                Hourly Forecast (48h)
              </h2>
              <div className="flex gap-2 overflow-x-auto pb-2">
                {forecast.hourly.time.slice(0, 24).map((ts, idx) => {
                  const wmo = mapWmoCode(forecast.hourly?.weatherCode?.[idx]);
                  const temp = forecast.hourly?.temperature2m?.[idx];
                  const rain = forecast.hourly?.precipitation?.[idx];
                  const prob = forecast.hourly?.precipitationProbability?.[idx];
                  return (
                    <div
                      key={ts}
                      className="min-w-[88px] shrink-0 rounded-md bg-[var(--fg-subtle)] p-2.5 text-xs space-y-1"
                    >
                      <div className="font-mono font-bold text-[var(--fg-ink)]">
                        {ts.split('T')[1]?.slice(0, 5) || ts}
                      </div>
                      <div>{wmo.icon}</div>
                      <div className="font-mono text-[var(--fg-ink)]">{temp !== null ? `${temp} C` : 'N/A'}</div>
                      <div className="font-mono text-[11px] text-[var(--fg-secondary)]">
                        {rain !== null ? `${rain} mm` : 'N/A'}
                      </div>
                      <div className="font-mono text-[11px] text-[var(--fg-secondary)]">
                        {prob !== null ? `${prob}%` : 'N/A'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* C. Seven-Day List */}
          {forecast.daily && forecast.daily.time.length > 0 && (
            <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 sm:p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[var(--fg-ink)]">
                7-Day Forecast
              </h2>
              <div className="divide-y divide-[var(--fg-border)] text-xs">
                {forecast.daily.time.map((day, idx) => {
                  const wmo = mapWmoCode(forecast.daily?.weatherCode?.[idx]);
                  const tMax = forecast.daily?.temperature2mMax?.[idx];
                  const tMin = forecast.daily?.temperature2mMin?.[idx];
                  const pSum = forecast.daily?.precipitationSum?.[idx];
                  const pProb = forecast.daily?.precipitationProbabilityMax?.[idx];
                  return (
                    <div key={day} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-[140px]">
                        {wmo.icon}
                        <span className="font-mono font-semibold text-[var(--fg-ink)]">{day}</span>
                      </div>
                      <span className="text-[var(--fg-secondary)]">{wmo.label}</span>
                      <span className="font-mono tabular-nums text-[var(--fg-ink)]">
                        {tMin !== null && tMax !== null ? `${tMin} / ${tMax} C` : 'N/A'}
                      </span>
                      <span className="font-mono tabular-nums text-[var(--fg-secondary)]">
                        {pSum !== null ? `${pSum} mm` : 'N/A'} ({pProb !== null ? `${pProb}%` : 'N/A'})
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--fg-secondary)]">
                Forecast rainfall is model output and can differ from what falls on the ground.
              </p>
            </section>
          )}

          {/* E & F. Alerts & Attribution */}
          <section className="rounded-md border border-[var(--fg-border)] bg-[var(--fg-surface)] p-4 text-xs text-[var(--fg-secondary)] space-y-1.5">
            <div className="font-semibold text-[var(--fg-ink)] flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 text-[var(--fg-teal)]" />
              <span>Official Alerts</span>
            </div>
            <p>No official alert feed is connected for this location.</p>
            <p>
              {forecast.provider} • {forecast.attribution} • Fetched {forecast.fetchedAt}
            </p>
          </section>
        </>
      )}
    </div>
  );
}
