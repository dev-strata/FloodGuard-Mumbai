import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { RefreshCw, ThumbsUp, Users } from 'lucide-react-native';
import type { CitizenFloodReport } from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';

interface CommunityScreenProps {
  reports: CitizenFloodReport[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onConfirmReport: (id: string) => Promise<void>;
  onOpenReportModal: () => void;
}

export default function CommunityScreen({
  reports,
  loading,
  onRefresh,
  onConfirmReport,
  onOpenReportModal,
}: CommunityScreenProps) {
  const [filter, setFilter] = useState<'all' | 'waterlogging' | 'subway_flood' | 'corroborated'>('all');
  const [limit, setLimit] = useState(10);
  const [confirmedLocal, setConfirmedLocal] = useState<string[]>([]);

  const filtered = reports.filter((r) => {
    if (filter === 'corroborated') return r.evidenceStatus === 'corroborated';
    if (filter !== 'all') return r.hazardType === filter;
    return true;
  });

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Community Watch</Text>
          <Text style={styles.subtitle}>Public active citizen observations</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TouchableOpacity onPress={onRefresh} style={styles.iconBtn}>
            <RefreshCw size={16} color={URBAN_PALETTE.navy} />
          </TouchableOpacity>
          <TouchableOpacity onPress={onOpenReportModal} style={styles.addBtn}>
            <Text style={styles.addBtnText}>+ Report</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
        {(
          [
            ['all', 'All'],
            ['waterlogging', 'Waterlogging'],
            ['subway_flood', 'Subway / Underpass'],
            ['corroborated', 'Corroborated'],
          ] as const
        ).map(([id, lbl]) => (
          <TouchableOpacity
            key={id}
            onPress={() => setFilter(id)}
            style={[
              styles.chip,
              filter === id && { backgroundColor: URBAN_PALETTE.teal, borderColor: URBAN_PALETTE.teal },
            ]}
          >
            <Text style={[styles.chipText, filter === id && { color: '#FFFFFF' }]}>{lbl}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {loading && reports.length === 0 ? (
        <Text style={styles.empty}>Loading community observations...</Text>
      ) : filtered.length === 0 ? (
        <View style={styles.emptyCard}>
          <Users size={22} color={URBAN_PALETTE.textSecondary} />
          <Text style={styles.empty}>No matching citizen observations right now.</Text>
        </View>
      ) : (
        filtered.slice(0, limit).map((r) => {
          const already = confirmedLocal.includes(r.id);
          return (
            <View key={r.id} style={styles.card}>
              <View style={styles.headerRow}>
                <Text style={styles.cardTitle}>{r.locationName}</Text>
                <Text style={styles.badge}>{r.evidenceStatus.toUpperCase()}</Text>
              </View>
              <Text style={styles.desc}>{r.description}</Text>
              <View style={styles.footer}>
                <Text style={styles.meta}>
                  Ward {r.ward} • {r.depthUnknown || r.reportedDepthCm === null ? 'Depth unknown' : `~${r.reportedDepthCm}cm est.`}
                </Text>
                <TouchableOpacity
                  disabled={already}
                  onPress={async () => {
                    await onConfirmReport(r.id);
                    setConfirmedLocal((p) => [...p, r.id]);
                  }}
                  style={[styles.confirmBtn, already && { opacity: 0.5 }]}
                >
                  <ThumbsUp size={13} color={URBAN_PALETTE.teal} />
                  <Text style={styles.confirmText}>
                    {already ? `Confirmed (${r.upvotes})` : `Confirm (${r.upvotes})`}
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          );
        })
      )}

      {filtered.length > limit && (
        <TouchableOpacity onPress={() => setLimit((p) => p + 10)} style={styles.moreBtn}>
          <Text style={styles.moreText}>Load More Reports</Text>
        </TouchableOpacity>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  content: { padding: 14, paddingBottom: 28, gap: 10 },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  title: { fontSize: 20, fontWeight: '800', color: URBAN_PALETTE.navy },
  subtitle: { fontSize: 12, color: URBAN_PALETTE.textSecondary },
  iconBtn: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
  },
  addBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#FDF5E6',
    borderWidth: 1,
    borderColor: '#D69A35',
  },
  addBtnText: { fontSize: 12, fontWeight: '800', color: '#85580A' },
  chipsRow: { gap: 8, paddingVertical: 4 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: '#FFFFFF',
  },
  chipText: { fontSize: 12, fontWeight: '700', color: URBAN_PALETTE.textSecondary },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    padding: 14,
    gap: 8,
  },
  cardTitle: { fontSize: 15, fontWeight: '700', color: URBAN_PALETTE.navy, flex: 1 },
  badge: {
    fontSize: 10,
    fontWeight: '800',
    color: '#85580A',
    backgroundColor: '#FDF5E6',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  desc: { fontSize: 13, color: URBAN_PALETTE.textMain, lineHeight: 19 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  meta: { fontSize: 11, color: URBAN_PALETTE.textSecondary, fontVariant: ['tabular-nums'] },
  confirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#E6F4F4',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  confirmText: { fontSize: 12, fontWeight: '700', color: URBAN_PALETTE.teal },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
  },
  empty: { fontSize: 13, color: URBAN_PALETTE.textSecondary, textAlign: 'center' },
  moreBtn: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: '#FFFFFF',
    paddingVertical: 12,
    alignItems: 'center',
  },
  moreText: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy },
});
