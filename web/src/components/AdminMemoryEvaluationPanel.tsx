'use client';

import React from 'react';
import { History, BarChart3, ShieldAlert } from 'lucide-react';
import type { EvaluationMetricsResponse, FloodArchiveEvent } from '@shared/types';

interface AdminMemoryEvaluationPanelProps {
  theme: 'dark' | 'light';
  archiveEvents: FloodArchiveEvent[];
  topRecurringWards: Array<{ ward: string; eventsCount: number }>;
  evaluation: EvaluationMetricsResponse | null;
}

export default function AdminMemoryEvaluationPanel({
  theme,
  archiveEvents,
  topRecurringWards,
  evaluation,
}: AdminMemoryEvaluationPanelProps) {
  const isDark = theme === 'dark';

  return (
    <div className="space-y-3">
      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl space-y-2.5 ${
          isDark
            ? 'bg-slate-950/85 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <BarChart3 className="w-4 h-4 text-sky-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider">
              Honest Model Evaluation
            </h3>
          </div>
          {evaluation && (
            <span className="font-mono text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
              {evaluation.realOutcomesCount}/{evaluation.minimumRequiredOutcomes} real outcomes
            </span>
          )}
        </div>

        {!evaluation ? (
          <div className="text-xs opacity-65">Loading evaluation summary...</div>
        ) : evaluation.evaluationStatus === 'insufficient_data' ? (
          <div className="p-2.5 rounded-xl bg-amber-500/12 border border-amber-500/35 space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                Insufficient labelled outcomes ({evaluation.realOutcomesCount} /{' '}
                {evaluation.minimumRequiredOutcomes} required)
              </span>
            </div>
            <p className="text-[11px] opacity-85 leading-snug">{evaluation.explanation}</p>
            <div className="text-[10px] font-mono text-violet-300 flex justify-between">
              <span>Paired snapshots: {evaluation.pairedSnapshotOutcomesCount}</span>
              <span>Excluded sim: {evaluation.excludedSimulatedCount}</span>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-4 gap-1.5 text-center">
              {[
                { label: 'Precision', val: evaluation.precision },
                { label: 'Recall', val: evaluation.recall },
                { label: 'F1', val: evaluation.f1Score },
                { label: 'Accuracy', val: evaluation.accuracy },
              ].map((m) => (
                <div
                  key={m.label}
                  className="p-2 rounded-xl bg-slate-900/75 border border-slate-800"
                >
                  <div className="text-[9px] uppercase opacity-65">{m.label}</div>
                  <div className="font-mono text-xs font-bold text-emerald-400 mt-0.5">
                    {m.val !== null ? `${(m.val * 100).toFixed(0)}%` : '—'}
                  </div>
                </div>
              ))}
            </div>
            {evaluation.confusionMatrix && (
              <div className="text-[10px] font-mono opacity-80 flex justify-between px-1">
                <span>TP:{evaluation.confusionMatrix.tp}</span>
                <span>FP:{evaluation.confusionMatrix.fp}</span>
                <span>TN:{evaluation.confusionMatrix.tn}</span>
                <span>FN:{evaluation.confusionMatrix.fn}</span>
                <span className="text-violet-300">
                  Excl.Sim:{evaluation.excludedSimulatedCount}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <div
        className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-3.5 shadow-2xl space-y-2.5 ${
          isDark
            ? 'bg-slate-950/85 border-slate-800/80 text-slate-100'
            : 'bg-white/92 border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <History className="w-4 h-4 text-amber-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider">
              Mumbai Flood Archive ({archiveEvents.length})
            </h3>
          </div>
          <span className="font-mono text-[9px] opacity-70">Unverified Ref + Outcomes</span>
        </div>

        {topRecurringWards.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {topRecurringWards.slice(0, 5).map((w) => (
              <span
                key={w.ward}
                className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-900/80 border border-slate-800"
              >
                Ward {w.ward}: {w.eventsCount}
              </span>
            ))}
          </div>
        )}

        <div className="max-h-56 overflow-y-auto glass-scroll space-y-2 pr-1">
          {archiveEvents.map((ev) => (
            <div
              key={ev.id}
              className={`p-2.5 rounded-xl border ${
                isDark ? 'bg-slate-900/75 border-slate-800' : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-amber-300 font-semibold">
                  {ev.eventDate} • Ward {ev.ward}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 uppercase">
                  {ev.verificationStatus === 'unverified_historical_reference'
                    ? 'Unverified Ref'
                    : 'Recorded Outcome'}
                </span>
              </div>
              <div className="text-xs font-semibold mt-0.5">{ev.corridorName}</div>
              <div className="text-[11px] opacity-75 mt-0.5 leading-snug">{ev.causeSummary}</div>
              <div className="text-[9px] font-mono opacity-60 mt-1">
                {ev.sourceOrganization} • Coords verified: {ev.coordinatesVerified ? 'Yes' : 'No (Textual only)'}
              </div>
              <div className="text-[9px] opacity-55 mt-0.5">{ev.limitations}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
