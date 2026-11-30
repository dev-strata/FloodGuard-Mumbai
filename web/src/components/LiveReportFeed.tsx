'use client';

import React, { useState } from 'react';
import { MessageSquareWarning, ThumbsUp, PlusCircle, CheckCircle2, ShieldAlert } from 'lucide-react';
import { SEVERITY_COLORS } from '@shared/constants';
import type { CitizenFloodReport } from '@shared/types';

interface LiveReportFeedProps {
  theme: 'dark' | 'light';
  reports: CitizenFloodReport[];
  onFocusPoint: (lat: number, lng: number) => void;
  onUpvote: (reportId: string) => Promise<void>;
  onOpenReportModal?: () => void;
  operatorMode?: boolean;
  onTransitionReport?: (
    reportId: string,
    targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected',
    notes: string
  ) => Promise<void>;
}

export default function LiveReportFeed({
  theme,
  reports,
  onFocusPoint,
  onUpvote,
  onOpenReportModal,
  operatorMode = false,
  onTransitionReport,
}: LiveReportFeedProps) {
  const isDark = theme === 'dark';
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});

  const triggerTransition = async (
    reportId: string,
    targetStatus: 'corroborated' | 'verified' | 'resolved' | 'rejected'
  ) => {
    if (!onTransitionReport) return;
    setBusyId(reportId);
    try {
      await onTransitionReport(reportId, targetStatus, notesById[reportId] || '');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl transition-colors ${
        isDark
          ? 'bg-slate-950/80 border-slate-800/80 text-slate-100'
          : 'bg-white/88 border-slate-200/90 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between mb-2.5">
        <div className="flex items-center gap-2">
          <MessageSquareWarning className="w-4 h-4 text-amber-400" />
          <span className="text-xs font-semibold uppercase tracking-wider">
            Citizen Reports ({reports.length})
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

      <div className={`${operatorMode ? 'max-h-72' : 'max-h-56'} overflow-y-auto glass-scroll space-y-2 pr-1`}>
        {reports.length === 0 ? (
          <div className="text-xs opacity-65 py-4 text-center">
            No active citizen flood reports in the last 3 hours.
          </div>
        ) : (
          reports.map((r) => {
            const sev = SEVERITY_COLORS[r.severity] || SEVERITY_COLORS.caution;
            const status = r.evidenceStatus || (r.verified ? 'verified' : 'reported');
            return (
              <div
                key={r.id}
                onClick={() => onFocusPoint(r.lat, r.lng)}
                className={`cursor-pointer p-2.5 rounded-xl border transition-colors ${
                  isDark
                    ? 'bg-slate-900/75 border-slate-800/80 hover:border-slate-700'
                    : 'bg-slate-50 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs font-semibold leading-snug">{r.locationName}</div>
                  <span
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded font-bold shrink-0"
                    style={{ backgroundColor: sev.bg, color: sev.text }}
                  >
                    {r.depthUnknown || r.reportedDepthCm === null ? 'Unknown' : `${r.reportedDepthCm.toFixed(0)} cm`}
                  </span>
                </div>
                <p className="text-[11px] opacity-75 mt-1 line-clamp-2">{r.description}</p>
                {r.corroborationReason && (
                  <div className="text-[10px] text-orange-300/90 mt-1 flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3 shrink-0" />
                    <span className="truncate">{r.corroborationReason}</span>
                  </div>
                )}

                <div className="flex items-center justify-between mt-1.5 text-[10px] opacity-80">
                  <div className="flex items-center gap-1.5 font-mono">
                    <span>Ward {r.ward}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded uppercase ${
                        status === 'verified'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : status === 'corroborated'
                          ? 'bg-orange-500/20 text-orange-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {status}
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

                {operatorMode && onTransitionReport && (
                  <div
                    onClick={(ev) => ev.stopPropagation()}
                    className="mt-2 pt-2 border-t border-slate-800/70 space-y-1.5"
                  >
                    <input
                      type="text"
                      value={notesById[r.id] || ''}
                      onChange={(e) =>
                        setNotesById((prev) => ({ ...prev, [r.id]: e.target.value }))
                      }
                      placeholder="Optional operator verification note..."
                      className={`w-full px-2 py-1 rounded-lg text-[10px] border outline-none ${
                        isDark
                          ? 'bg-slate-950/80 border-slate-800 text-slate-100'
                          : 'bg-white border-slate-200 text-slate-900'
                      }`}
                    />
                    <div className="flex flex-wrap gap-1">
                      {status === 'reported' && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => triggerTransition(r.id, 'corroborated')}
                          className="px-2 py-0.5 rounded bg-orange-500/20 hover:bg-orange-500/30 border border-orange-500/40 text-orange-300 text-[10px] font-semibold"
                        >
                          Corroborate
                        </button>
                      )}
                      {(status === 'reported' || status === 'corroborated') && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => triggerTransition(r.id, 'verified')}
                          className="px-2 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold flex items-center gap-1"
                        >
                          <CheckCircle2 className="w-2.5 h-2.5" />
                          Verify
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => triggerTransition(r.id, 'resolved')}
                        className="px-2 py-0.5 rounded bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/40 text-sky-300 text-[10px] font-semibold"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={() => triggerTransition(r.id, 'rejected')}
                        className="px-2 py-0.5 rounded bg-red-500/15 hover:bg-red-500/25 border border-red-500/35 text-red-300 text-[10px] font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
