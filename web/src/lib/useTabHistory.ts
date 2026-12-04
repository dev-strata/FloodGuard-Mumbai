'use client';

import { useCallback, useEffect, useState } from 'react';

export function useTabHistory<T extends string>(
  defaultTab: T,
  validTabs: readonly T[]
): [T, (next: T) => void] {
  const [activeTab, setActiveTabState] = useState<T>(() => {
    if (typeof window === 'undefined') return defaultTab;
    try {
      const param = new URLSearchParams(window.location.search).get('tab') as T | null;
      if (param && validTabs.includes(param)) return param;
    } catch {
      // ignore malformed URL
    }
    return defaultTab;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      try {
        const param = new URLSearchParams(window.location.search).get('tab') as T | null;
        if (param && validTabs.includes(param)) {
          setActiveTabState(param);
        } else {
          setActiveTabState(defaultTab);
        }
      } catch {
        setActiveTabState(defaultTab);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [defaultTab, validTabs]);

  const setTab = useCallback(
    (next: T) => {
      setActiveTabState(next);
      if (typeof window === 'undefined') return;
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.get('tab') === next) return;
        url.searchParams.set('tab', next);
        window.history.pushState({ tab: next }, '', url.pathname + url.search);
      } catch {
        // ignore in non-browser test harnesses
      }
    },
    []
  );

  return [activeTab, setTab];
}
