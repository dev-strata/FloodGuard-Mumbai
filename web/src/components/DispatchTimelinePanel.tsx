'use client';

import React from 'react';
import { Clock, MapPin } from 'lucide-react';
import type { FloodIncident } from '@shared/types';

interface DispatchTimelinePanelProps {
  theme: 'dark' | 'light';
  incidents: FloodIncident[];
  onFocusPoint: (lat: number, lng: number) => void;
}

export default function DispatchTimelinePanel({
  theme,
  incidents,
  onFocusPoint,
}: DispatchTimelinePanelProps) {
  const isDark = theme === 'dark';

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl space-y-2 ${
        isDark
          ? 'bg-slate-950/80 border-slate-800/80 text-slate-100'
          : 'bg-white/88 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Clock className="w-4 h-4 text-sky-400" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Active Incident Timeline ({incidents.length})
          </span>
        </div>
        <span className="font-mono text-[9px] opacity-65">READ-ONLY</span>
      </div>

      <div className="max-h-48 overflow-y-auto glass-scroll space-y-2 pr-1">
        {incidents.length === 0 ? (
          <div className="text-xs opacity-65 py-3 text-center">
            No active dispatch incident tickets logged yet.
          </div>
        ) : (
          incidents.slice(0, 6).map((inc) => (
            <button
              key={inc.id}
              type="button"
              onClick={() => onFocusPoint(inc.lat, inc.lng)}
              className={`w-full text-left p-2 rounded-xl border transition-colors ${
                isDark
                  ? 'bg-slate-900/75 border-slate-800 hover:border-sky-500/40'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold flex items-center gap-1 truncate">
                  <MapPin className="w-3 h-3 text-sky-400 shrink-0" />
                  {inc.title}
                </span>
                <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 uppercase shrink-0">
                  {inc.status.replace('_', ' ')}
                </span>
              </div>
              <div className="text-[10px] opacity-75 mt-0.5">
                Ward {inc.ward} • {inc.evidenceClassification} • {inc.triggerReason}
              </div>
              {inc.statusHistory.length > 0 && (
                <div className="text-[9px] font-mono opacity-60 mt-1">
                  Latest:{' '}
                  {inc.statusHistory[inc.statusHistory.length - 1].notes ||
                    inc.statusHistory[inc.statusHistory.length - 1].status}
                </div>
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
}
