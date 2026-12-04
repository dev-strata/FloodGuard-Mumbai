import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { AlertTriangle, Compass, HelpCircle, Navigation, Users } from 'lucide-react-native';
import type {
  CitizenFloodReport,
  HotspotStatus,
  TelemetryCondition,
} from '../../../shared/types';
import {
  MUMBAI_NEIGHBOURHOODS,
  SEVERITY_COLORS,
  URBAN_PALETTE,
} from '../lib/constants';
import OfflineBanner from '../components/OfflineBanner';
import type { QueuedFloodReport, ReconciledReportEntry } from '../lib/offlineCache';

interface HomeScreenProps {
  selectedAreaIdx: number;
  onSelectAreaIdx: (idx: number) => void;
  offlineMode: boolean;
  onToggleOffline: () => void;
  telemetry: TelemetryCondition | null;
  hotspots: HotspotStatus[];
  reports: CitizenFloodReport[];
  cachedAt: string | null;
  queuedReports: QueuedFloodReport[];
  reconciledReports: ReconciledReportEntry[];
  onRetrySync: () => Promise<void>;
  onNavigateTab: (tab: 'travel' | 'community' | 'alerts' | 'help') => void;
  onOpenReportModal: () => void;
}

export default function HomeScreen({
  selectedAreaIdx,
  onSelectAreaIdx,
  offlineMode,
  onToggleOffline,
  telemetry,
  hotspots,
  reports,
  cachedAt,
  queuedReports,
  reconciledReports,
  onRetrySync,
  onNavigateTab,
  onOpenReportModal,
}: HomeScreenProps) {
  const area = MUMBAI_NEIGHBOURHOODS[selectedAreaIdx] || MUMBAI_NEIGHBOURHOODS[0];
  const topSpot = hotspots[0];
  const sevStyle = topSpot ? SEVERITY_COLORS[topSpot.severity] : SEVERITY_COLORS.caution;

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <OfflineBanner
        offlineMode={offlineMode}
        onToggleOffline={onToggleOffline}
        sourceLabel={telemetry?.source}
        cachedAt={cachedAt}
        queuedCount={queuedReports.length}
        onRetrySync={onRetrySync}
      />

      {/* Selected Neighbourhood Card */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.eyebrow}>SELECTED AREA • WARD {area.ward}</Text>
          <TouchableOpacity
            onPress={() => onSelectAreaIdx((selectedAreaIdx + 1) % MUMBAI_NEIGHBOURHOODS.length)}
            style={styles.switchBtn}
          >
            <Compass size={14} color={URBAN_PALETTE.teal} />
            <Text style={styles.switchText}>Change Area</Text>
          </TouchableOpacity>
        </View>
        <Text style={styles.areaTitle}>{area.name}</Text>

        {topSpot ? (
          <View style={[styles.riskPill, { backgroundColor: sevStyle.lightBg, borderColor: sevStyle.border }]}>
            <Text style={[styles.riskText, { color: sevStyle.lightText }]}>
              Top Corridor ({topSpot.name}): {topSpot.riskCategory.toUpperCase()} ({topSpot.riskScore.toFixed(0)}/100 heuristic)
            </Text>
          </View>
        ) : null}

        <Text style={styles.caption}>
          Heuristic risk screening only — not flood probability or water depth. Mumbai ref. weather:{' '}
          {(telemetry?.provenance?.status || 'unavailable').toUpperCase()} ({telemetry?.source || 'unavailable'}).
        </Text>

        {telemetry && (
          <View style={styles.metricRow}>
            <View style={styles.metricBox}>
              <Text style={styles.metricLabel}>Mumbai Ref. Rain (1h / +6h NWP)</Text>
              <Text style={styles.metricVal}>
                {telemetry.rainfallAvailable && telemetry.rainfall1hMm !== null
                  ? `${telemetry.rainfall1hMm.toFixed(1)} / +${(telemetry.forecastNext6hMm ?? 0).toFixed(0)} mm`
                  : 'Unavailable'}
              </Text>
            </View>
            <View style={styles.metricBox}>
              <Text style={styles.metricLabel}>Sea-Level Context (Prov.)</Text>
              <Text style={styles.metricVal}>
                {telemetry.marineAvailable && telemetry.tideHeightM !== null
                  ? `${telemetry.tideHeightM.toFixed(2)} m`
                  : 'Unavailable'}
              </Text>
            </View>
          </View>
        )}
      </View>

      {/* Quick Actions */}
      <View style={styles.actionsGrid}>
        <TouchableOpacity onPress={onOpenReportModal} style={[styles.actionBtn, styles.reportBtn]}>
          <AlertTriangle size={18} color="#85580A" />
          <Text style={[styles.actionText, { color: '#85580A' }]}>Report Waterlogging</Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => onNavigateTab('travel')} style={[styles.actionBtn, styles.travelBtn]}>
          <Navigation size={18} color="#FFFFFF" />
          <Text style={[styles.actionText, { color: '#FFFFFF' }]}>Plan a Journey</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.actionsGrid}>
        <TouchableOpacity onPress={() => onNavigateTab('community')} style={styles.secondaryAction}>
          <Users size={16} color={URBAN_PALETTE.navy} />
          <Text style={styles.secondaryActionText}>Community ({reports.length})</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => onNavigateTab('help')} style={styles.secondaryAction}>
          <HelpCircle size={16} color={URBAN_PALETTE.teal} />
          <Text style={styles.secondaryActionText}>Safety &amp; Help</Text>
        </TouchableOpacity>
      </View>

      {/* Personal Queue & Sync Reconciliation Tracking */}
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>My Report Tracking</Text>
        {queuedReports.length === 0 && reconciledReports.length === 0 ? (
          <Text style={styles.muted}>
            No recent device submissions. Offline submissions appear here as Waiting to Sync until acknowledged by the server.
          </Text>
        ) : (
          <View style={{ gap: 8 }}>
            {queuedReports.map((q) => (
              <View key={q.clientReportId} style={styles.trackRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.trackTitle}>{q.payload.locationName}</Text>
                  <Text style={styles.trackSub}>ID {q.clientReportId.slice(0, 8)} • Saved on device</Text>
                </View>
                <Text style={styles.queuedBadge}>WAITING TO SYNC</Text>
              </View>
            ))}
            {reconciledReports.slice(0, 4).map((r) => (
              <View key={r.clientReportId} style={styles.trackRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.trackTitle}>Report {r.serverId.slice(0, 8)}</Text>
                  <Text style={styles.trackSub}>Ops: {r.operationalStatus.toUpperCase()}</Text>
                </View>
                <Text style={styles.syncedBadge}>{r.evidenceStatus.toUpperCase()}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  content: { padding: 14, paddingBottom: 28, gap: 12 },
  card: {
    backgroundColor: URBAN_PALETTE.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    padding: 16,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eyebrow: { fontSize: 11, fontWeight: '700', color: URBAN_PALETTE.teal },
  switchBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E6F4F4',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  switchText: { fontSize: 12, fontWeight: '700', color: URBAN_PALETTE.teal },
  areaTitle: { fontSize: 20, fontWeight: '800', color: URBAN_PALETTE.navy },
  riskPill: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 10, borderWidth: 1 },
  riskText: { fontSize: 13, fontWeight: '700' },
  caption: { fontSize: 12, color: URBAN_PALETTE.textSecondary, lineHeight: 18 },
  metricRow: { flexDirection: 'row', gap: 10 },
  metricBox: {
    flex: 1,
    backgroundColor: URBAN_PALETTE.mist,
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
  },
  metricLabel: { fontSize: 11, color: URBAN_PALETTE.textSecondary },
  metricVal: {
    fontSize: 15,
    fontWeight: '700',
    color: URBAN_PALETTE.navy,
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  actionsGrid: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1,
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  reportBtn: { backgroundColor: '#FDF5E6', borderWidth: 1, borderColor: '#D69A35' },
  travelBtn: { backgroundColor: URBAN_PALETTE.teal },
  actionText: { fontSize: 14, fontWeight: '700' },
  secondaryAction: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryActionText: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: URBAN_PALETTE.navy },
  muted: { fontSize: 13, color: URBAN_PALETTE.textSecondary, lineHeight: 19 },
  trackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: URBAN_PALETTE.mist,
    borderRadius: 10,
    padding: 10,
  },
  trackTitle: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy },
  trackSub: { fontSize: 11, color: URBAN_PALETTE.textSecondary, fontVariant: ['tabular-nums'] },
  queuedBadge: { fontSize: 10, fontWeight: '800', color: '#85580A' },
  syncedBadge: { fontSize: 10, fontWeight: '800', color: URBAN_PALETTE.teal },
});
