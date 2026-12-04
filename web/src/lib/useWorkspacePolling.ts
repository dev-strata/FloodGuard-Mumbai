'use client';

import { useEffect, useRef } from 'react';

interface UseWorkspacePollingOptions {
  enabled?: boolean;
  intervalMs?: number;
  onRefresh: () => Promise<void> | void;
}

/**
 * Shared single-timer polling hook across Citizen, Civic, and Emergency workspaces.
 * - Pauses interval firing while tab is hidden
 * - Immediately triggers a single refresh when tab returns visible (after >= 5s cooldown)
 * - Guarantees zero duplicate intervals on re-renders
 */
export function useWorkspacePolling({
  enabled = true,
  intervalMs = 45000,
  onRefresh,
}: UseWorkspacePollingOptions) {
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const lastRunRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled) return;

    const run = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      lastRunRef.current = Date.now();
      void refreshRef.current();
    };

    const timer = window.setInterval(run, intervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        if (Date.now() - lastRunRef.current >= 5000) {
          run();
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }

    return () => {
      window.clearInterval(timer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [enabled, intervalMs]);
}
