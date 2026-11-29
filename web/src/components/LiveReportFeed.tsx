'use client';

import React from 'react';
import { MessageSquareWarning, ThumbsUp, PlusCircle } from 'lucide-react';
import { SEVERITY_COLORS } from '@shared/constants';
import type { CitizenFloodReport } from '@shared/types';

interface LiveReportFeedProps {
  theme: 'dark' | 'light';
  reports: CitizenFloodReport[];
  onFocusPoint: (lat: number, lng: number) => void;
  onUpvote: (reportId: string) => Promise<void>;
  onOpenReportModal?: () => void;
}

export default function LiveReportFeed({
  theme,
  reports,
  onFocusPoint,
  onUpvote,
  onOpenReportModal,
}: LiveReportFeedProps) {
  const isDark = theme === 'dark';

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl transition-colors ${
        isDark
          ? 'bg-slate-950/78 border-slate-800/80 text-slate-100'
          : 'bg-white/85 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          <MessageSquareWarning className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Citizen Hazard Reports ({reports.length})
          </span>
        </div>
        {onOpenReportModal && (
          <button
            type="button"
            onClick={onOpenReportModal}
            className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500 text-slate-950 hover:bg-amber-400 transition-colors"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>Report Flood</span>
          </button>
        )}
      </div>

      <div className="max-h-56 overflow-y-auto glass-scroll space-y-2 pr-1">
        {reports.length === 0 ? (
          <div className="text-xs opacity-65 py-4 text-center">
            No active citizen flood reports in the last 3 hours.
          </div>
        ) : (
          reports.map((r) => {
            const sev = SEVERITY_COLORS[r.severity] || SEVERITY_COLORS.caution;
            return (
              <div
                key={r.id}
                onClick={() => onFocusPoint(r.lat, r.lng)}
                className={`cursor-pointer p-2.5 rounded-xl border transition-colors ${
                  isDark
                    ? 'bg-slate-900/70 border-slate-800/80 hover:border-slate-700'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold leading-snug">{r.locationName}</div>
                  <span
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0"
                    style={{ backgroundColor: sev.bg, color: sev.text }}
                  >
                    {r.reportedDepthCm.toFixed(0)} cm
                  </span>
                </div>
                <p className="text-[11px] opacity-75 mt-1 line-clamp-2">{r.description}</p>
                <div className="flex items-center justify-between mt-1.5 text-[10px] opacity-70">
                  <div className="flex items-center gap-1.5 font-mono">
                    <span>Ward {r.ward}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded uppercase ${
                        r.evidenceStatus === 'verified'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : r.evidenceStatus === 'corroborated'
                          ? 'bg-orange-500/20 text-orange-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {r.evidenceStatus || (r.verified ? 'verified' : 'reported')}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      onUpvote(r.id);
                    }}
                    className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800/60 hover:bg-sky-500/20 text-sky-300"
                  >
                    <ThumbsUp className="w-2.5 h-2.5" />
                    <span className="font-mono">{r.upvotes}</span>
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
