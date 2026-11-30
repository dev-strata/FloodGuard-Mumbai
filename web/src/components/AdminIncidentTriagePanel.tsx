'use client';

import React, { useState } from 'react';
import { ClipboardList, Plus, Clock, CheckCircle2, XCircle, MapPin } from 'lucide-react';
import type {
  CitizenFloodReport,
  FloodIncident,
  HotspotStatus,
  IncidentStatus,
  RiskCategory,
  TelemetryStatus,
} from '@shared/types';

interface AdminIncidentTriagePanelProps {
  theme: 'dark' | 'light';
  incidents: FloodIncident[];
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  dataFreshness: TelemetryStatus;
  onFocusPoint: (lat: number, lng: number) => void;
  onCreateIncident: (payload: {
    title: string;
    locationName: string;
    ward: string;
    lat: number;
    lng: number;
    severity: RiskCategory;
    triggerReason: string;
    evidenceClassification: 'predicted_risk' | 'reported' | 'corroborated' | 'verified';
    dataFreshness: TelemetryStatus;
    linkedReportIds?: string[];
  }) => Promise<void>;
  onTransitionIncident: (
    incidentId: string,
    payload: {
      targetStatus: Exclude<IncidentStatus, 'new'>;
      assignedTask?: string;
      assignedTeam?: string;
      operatorNotes?: string;
      observedFloodOutcome?: boolean | null;
    }
  ) => Promise<void>;
}

const VALID_NEXT: Record<IncidentStatus, Array<Exclude<IncidentStatus, 'new'>>> = {
  new: ['reviewing', 'acknowledged', 'rejected'],
  reviewing: ['acknowledged', 'assigned', 'rejected'],
  acknowledged: ['assigned', 'in_progress', 'resolved', 'rejected'],
  assigned: ['in_progress', 'resolved', 'rejected'],
  in_progress: ['resolved', 'rejected'],
  resolved: [],
  rejected: [],
};

const ACTION_LABELS: Record<Exclude<IncidentStatus, 'new'>, string> = {
  reviewing: 'Review',
  acknowledged: 'Acknowledge',
  assigned: 'Assign',
  in_progress: 'In Progress',
  resolved: 'Resolve',
  rejected: 'Reject',
};

const STATUS_BADGE: Record<IncidentStatus, string> = {
  new: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  reviewing: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40',
  acknowledged: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  assigned: 'bg-orange-500/20 text-orange-300 border-orange-500/40',
  in_progress: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  resolved: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  rejected: 'bg-red-500/15 text-red-300 border-red-500/35',
};

export default function AdminIncidentTriagePanel({
  theme,
  incidents,
  hotspots,
  reports,
  dataFreshness,
  onFocusPoint,
  onCreateIncident,
  onTransitionIncident,
}: AdminIncidentTriagePanelProps) {
  const isDark = theme === 'dark';
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [locationName, setLocationName] = useState('');
  const [ward, setWard] = useState('F/S');
  const [severity, setSeverity] = useState<RiskCategory>('high');
  const [triggerReason, setTriggerReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [taskById, setTaskById] = useState<Record<string, string>>({});
  const [outcomeById, setOutcomeById] = useState<Record<string, boolean>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const promoteTopHotspot = async () => {
    const top = hotspots[0];
    if (!top) return;
    setBusyId('promote-spot');
    try {
      await onCreateIncident({
        title: `${top.name} Flood Triage`,
        locationName: top.name,
        ward: top.ward,
        lat: top.lat,
        lng: top.lng,
        severity: top.riskCategory,
        triggerReason: `Risk ${top.riskScore.toFixed(0)}/100 • ${top.evidenceStatus} (${top.confidence} confidence)`,
        evidenceClassification:
          top.evidenceStatus === 'verified' || top.evidenceStatus === 'corroborated' || top.evidenceStatus === 'reported'
            ? top.evidenceStatus
            : 'predicted_risk',
        dataFreshness,
      });
    } finally {
      setBusyId(null);
    }
  };

  const promoteCorroboratedReport = async () => {
    const rep =
      reports.find((r) => r.evidenceStatus === 'corroborated' || r.evidenceStatus === 'verified') ||
      reports[0];
    if (!rep) return;
    setBusyId('promote-rep');
    try {
      await onCreateIncident({
        title: `${rep.locationName} Field Report`,
        locationName: rep.locationName,
        ward: rep.ward,
        lat: rep.lat,
        lng: rep.lng,
        severity: (rep.reportedDepthCm ?? 0) >= 45 ? 'severe' : 'high',
        triggerReason:
          rep.corroborationReason ||
          (rep.reportedDepthCm !== null ? `Citizen depth ${rep.reportedDepthCm} cm` : 'Citizen report (depth unknown)'),
        evidenceClassification:
          rep.evidenceStatus === 'verified' || rep.evidenceStatus === 'corroborated'
            ? rep.evidenceStatus
            : 'reported',
        dataFreshness,
        linkedReportIds: [rep.id],
      });
    } finally {
      setBusyId(null);
    }
  };

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (title.trim().length < 3) return;
    setBusyId('manual-create');
    try {
      const spot = hotspots.find((h) => h.ward === ward) || hotspots[0];
      await onCreateIncident({
        title: title.trim(),
        locationName: locationName.trim() || spot?.name || 'Mumbai Corridor',
        ward,
        lat: spot?.lat ?? 19.0091,
        lng: spot?.lng ?? 72.8422,
        severity,
        triggerReason: triggerReason.trim() || 'Operator logged corridor incident',
        evidenceClassification: 'predicted_risk',
        dataFreshness,
      });
      setTitle('');
      setLocationName('');
      setTriggerReason('');
      setShowCreate(false);
    } finally {
      setBusyId(null);
    }
  };

  const handleTransition = async (inc: FloodIncident, nextStatus: Exclude<IncidentStatus, 'new'>) => {
    setBusyId(inc.id);
    try {
      const isTerminal = nextStatus === 'resolved' || nextStatus === 'rejected';
      await onTransitionIncident(inc.id, {
        targetStatus: nextStatus,
        assignedTask: taskById[inc.id] || undefined,
        operatorNotes: notesById[inc.id] || '',
        observedFloodOutcome: isTerminal ? (outcomeById[inc.id] ?? (nextStatus === 'resolved')) : null,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className={`pointer-events-auto rounded-2xl border backdrop-blur-xl p-4 shadow-2xl space-y-3 ${
        isDark
          ? 'bg-slate-950/85 border-slate-800/80 text-slate-100'
          : 'bg-white/92 border-slate-200 text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-amber-400" />
          <h2 className="text-xs font-semibold uppercase tracking-wider">
            Incident Triage Queue ({incidents.length})
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="px-2 py-1 rounded-lg bg-amber-500 text-slate-950 text-[10px] font-semibold flex items-center gap-1 hover:bg-amber-400"
        >
          <Plus className="w-3 h-3" />
          <span>New Ticket</span>
        </button>
      </div>

      {/* Quick Promote Helpers */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={busyId === 'promote-spot' || hotspots.length === 0}
          onClick={promoteTopHotspot}
          className="px-2 py-1 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 text-[10px] font-semibold disabled:opacity-50"
        >
          Promote Top Hotspot
        </button>
        {reports.length > 0 && (
          <button
            type="button"
            disabled={busyId === 'promote-rep'}
            onClick={promoteCorroboratedReport}
            className="px-2 py-1 rounded-lg border border-orange-500/40 bg-orange-500/15 hover:bg-orange-500/25 text-orange-300 text-[10px] font-semibold disabled:opacity-50"
          >
            Promote Latest Report
          </button>
        )}
      </div>

      {showCreate && (
        <form
          onSubmit={submitManual}
          className={`p-2.5 rounded-xl border space-y-2 ${
            isDark ? 'bg-slate-900/80 border-slate-800' : 'bg-slate-50 border-slate-200'
          }`}
        >
          <input
            type="text"
            required
            placeholder="Incident title (e.g. Sion Circle Pump Check)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg text-xs border bg-slate-950/70 border-slate-800 text-slate-100 outline-none"
          />
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              placeholder="Location name"
              value={locationName}
              onChange={(e) => setLocationName(e.target.value)}
              className="px-2 py-1 rounded-lg text-xs border bg-slate-950/70 border-slate-800 text-slate-100 outline-none"
            />
            <div className="flex gap-1">
              <input
                type="text"
                placeholder="Ward"
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                className="w-16 px-2 py-1 rounded-lg text-xs border bg-slate-950/70 border-slate-800 text-slate-100 outline-none"
              />
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as RiskCategory)}
                className="flex-1 px-1.5 py-1 rounded-lg text-xs border bg-slate-950/70 border-slate-800 text-slate-100 outline-none"
              >
                <option value="moderate">Moderate</option>
                <option value="high">High</option>
                <option value="severe">Severe</option>
              </select>
            </div>
          </div>
          <input
            type="text"
            placeholder="Trigger reason / sensor or rainfall observation"
            value={triggerReason}
            onChange={(e) => setTriggerReason(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg text-xs border bg-slate-950/70 border-slate-800 text-slate-100 outline-none"
          />
          <button
            type="submit"
            disabled={busyId === 'manual-create'}
            className="w-full py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-semibold"
          >
            Create Triage Ticket
          </button>
        </form>
      )}

      {/* Incident List */}
      <div className="max-h-[410px] overflow-y-auto glass-scroll space-y-2 pr-1">
        {incidents.length === 0 ? (
          <div className="text-xs opacity-65 py-6 text-center">
            No triage incidents open. Promote a hotspot or citizen report above.
          </div>
        ) : (
          incidents.map((inc) => {
            const nextStates = VALID_NEXT[inc.status] || [];
            const isExpanded = expandedId === inc.id;
            return (
              <div
                key={inc.id}
                className={`p-2.5 rounded-xl border space-y-1.5 ${
                  isDark ? 'bg-slate-900/75 border-slate-800' : 'bg-slate-50 border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onFocusPoint(inc.lat, inc.lng)}
                    className="text-left group"
                  >
                    <div className="text-xs font-semibold group-hover:text-sky-300 flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-sky-400 shrink-0" />
                      <span>{inc.title}</span>
                    </div>
                    <div className="text-[10px] opacity-70 font-mono">
                      Ward {inc.ward} • {inc.evidenceClassification} • {inc.dataFreshness}
                    </div>
                  </button>
                  <span
                    className={`font-mono text-[10px] px-1.5 py-0.5 rounded border uppercase shrink-0 ${STATUS_BADGE[inc.status]}`}
                  >
                    {inc.status.replace('_', ' ')}
                  </span>
                </div>

                <div className="text-[11px] opacity-80 leading-snug">{inc.triggerReason}</div>
                {inc.assignedTask && (
                  <div className="text-[10px] text-amber-300 font-medium">
                    Task: {inc.assignedTask} {inc.assignedTeam ? `(${inc.assignedTeam})` : ''}
                  </div>
                )}

                {nextStates.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-800/70 space-y-1.5">
                    <div className="grid grid-cols-2 gap-1">
                      <input
                        type="text"
                        placeholder="Response task..."
                        value={taskById[inc.id] ?? ''}
                        onChange={(e) =>
                          setTaskById((prev) => ({ ...prev, [inc.id]: e.target.value }))
                        }
                        className="px-2 py-1 rounded text-[10px] border bg-slate-950/75 border-slate-800 text-slate-100 outline-none"
                      />
                      <input
                        type="text"
                        placeholder="Operator notes..."
                        value={notesById[inc.id] ?? ''}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [inc.id]: e.target.value }))
                        }
                        className="px-2 py-1 rounded text-[10px] border bg-slate-950/75 border-slate-800 text-slate-100 outline-none"
                      />
                    </div>

                    {(nextStates.includes('resolved') || nextStates.includes('rejected')) && (
                      <label className="flex items-center gap-1.5 text-[10px] opacity-85 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={outcomeById[inc.id] ?? true}
                          onChange={(e) =>
                            setOutcomeById((prev) => ({ ...prev, [inc.id]: e.target.checked }))
                          }
                        />
                        <span>Observed Flood Occurred (records real outcome for evaluation)</span>
                      </label>
                    )}

                    <div className="flex flex-wrap gap-1">
                      {nextStates.map((st) => (
                        <button
                          key={st}
                          type="button"
                          disabled={busyId === inc.id}
                          onClick={() => handleTransition(inc, st)}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold border flex items-center gap-1 ${
                            st === 'resolved'
                              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                              : st === 'rejected'
                              ? 'bg-red-500/15 border-red-500/35 text-red-300'
                              : 'bg-sky-500/15 border-sky-500/35 text-sky-300 hover:bg-sky-500/25'
                          }`}
                        >
                          {st === 'resolved' && <CheckCircle2 className="w-2.5 h-2.5" />}
                          {st === 'rejected' && <XCircle className="w-2.5 h-2.5" />}
                          <span>{ACTION_LABELS[st]}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setExpandedId(isExpanded ? null : inc.id)}
                  className="text-[10px] opacity-65 hover:opacity-100 flex items-center gap-1 pt-0.5"
                >
                  <Clock className="w-2.5 h-2.5" />
                  <span>
                    {isExpanded ? 'Hide' : 'Show'} timeline ({inc.statusHistory.length})
                  </span>
                </button>

                {isExpanded && (
                  <div className="pl-2 border-l border-slate-700 space-y-1 text-[10px] opacity-80">
                    {inc.statusHistory.map((h, i) => (
                      <div key={i}>
                        <span className="font-mono uppercase text-sky-300">{h.status}</span> •{' '}
                        <span className="opacity-65">
                          {new Date(h.timestamp).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {h.notes ? ` — ${h.notes}` : ''}
                      </div>
                    ))}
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
