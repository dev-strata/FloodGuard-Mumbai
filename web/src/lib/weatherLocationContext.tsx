'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';

export interface WeatherLocation {
  name: string;
  state: string;
  lat: number;
  lon: number;
}

export const DEFAULT_MUMBAI_WEATHER_LOCATION: WeatherLocation = {
  name: 'Mumbai',
  state: 'Maharashtra',
  lat: 19.076,
  lon: 72.8777,
};

const STORAGE_KEY = 'fg_weather_location_v1';

interface WeatherLocationContextValue {
  location: WeatherLocation;
  setLocation: (next: WeatherLocation) => void;
  resetToMumbai: () => void;
}

const WeatherLocationContext = createContext<WeatherLocationContextValue>({
  location: DEFAULT_MUMBAI_WEATHER_LOCATION,
  setLocation: () => {},
  resetToMumbai: () => {},
});

export function WeatherLocationProvider({ children }: { children: React.ReactNode }) {
  const [location, setLocationState] = useState<WeatherLocation>(DEFAULT_MUMBAI_WEATHER_LOCATION);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as WeatherLocation;
        if (parsed && typeof parsed.lat === 'number' && typeof parsed.lon === 'number' && parsed.name) {
          setLocationState(parsed);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setLocation = (next: WeatherLocation) => {
    setLocationState(next);
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  };

  const resetToMumbai = () => setLocation(DEFAULT_MUMBAI_WEATHER_LOCATION);

  return (
    <WeatherLocationContext.Provider value={{ location, setLocation, resetToMumbai }}>
      {children}
    </WeatherLocationContext.Provider>
  );
}

export function useWeatherLocation() {
  return useContext(WeatherLocationContext);
}
