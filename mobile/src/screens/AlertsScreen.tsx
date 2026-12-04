import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MUMBAI_NEIGHBOURHOODS } from '../../../shared/constants';
import type {
  HotspotStatus,
  InAppNotificationItem,
  NotificationStatusResponse,
  PublicIncidentSummary,
  TelemetryCondition,
} from '../../../shared/types';
import { URBAN_PALETTE } from '../lib/constants';
import type { EnablePushResult } from '../lib/pushNotifications';

interface AlertsScreenProps {
  telemetry: TelemetryCondition | null;
  hotspots: HotspotStatus[];
  publicIncidents: PublicIncidentSummary[];
  offlineMode: boolean;
  inboxItems: InAppNotificationItem[];
  unreadCount: number;
  inboxError: string | null;
  notifyStatus: NotificationStatusResponse | null;
  pushFeedback: string | null;
  pushBusy: boolean;
  onRefreshInbox: () => void;
  onMarkRead: (notificationId: string) => void;
  onMarkAllRead: () => void;
  onArchive: (notificationId: string) => void;
  onToggleNotificationsEnabled: (enabled: boolean) => void;
  onToggleWardWatch: (ward: string) => void;
  onEnablePush: () => Promise<EnablePushResult | void>;
  onDisablePush: () => Promise<void>;
  onNavigateFromNotification: (item: InAppNotificationItem) => void;
}

const WARDS = Array.from(new Set(MUMBAI_NEIGHBOURHOODS.map((n) => n.ward)));

export default function AlertsScreen({
  telemetry,
  hotspots,
  publicIncidents,
  offlineMode,
  inboxItems,
  unreadCount,
  inboxError,
  notifyStatus,
  pushFeedback,
  pushBusy,
  onRefreshInbox,
  onMarkRead,
  onMarkAllRead,
  onArchive,
  onToggleNotificationsEnabled,
  onToggleWardWatch,
  onEnablePush,
  onDisablePush,
  onNavigateFromNotification,
}: AlertsScreenProps) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const highSpots = hotspots.filter((h) => h.riskScore >= 50);
  const wxStatus = (telemetry?.provenance?.status || 'unavailable').toUpperCase();
  const visibleInbox = unreadOnly ? inboxItems.filter((i) => !i.isRead) : inboxItems;
  const prefs = notifyStatus?.preferences;
  const subscribedSet = new Set(prefs?.subscribedWards || []);
  const activeDevice = notifyStatus?.devices?.find((d) => d.tokenStatus === 'active');

  return (
    <ScrollView style={styles.root} contentContainerStyle={styles.content}>
      <Text style={styles.title}>Alerts &amp; Notification Centre</Text>

      {/* Persisted In-App Notification Inbox */}
      <View style={styles.card}>
        <View style={styles.rowBetween}>
          <Text style={styles.catLabel}>
            IN-APP NOTIFICATION INBOX ({unreadCount} UNREAD)
          </Text>
          <View style={styles.actionRow}>
            <TouchableOpacity
              onPress={() => setUnreadOnly((u) => !u)}
              style={[styles.chipBtn, unreadOnly && styles.chipBtnActive]}
            >
              <Text style={[styles.chipText, unreadOnly && styles.chipTextActive]}>
                {unreadOnly ? 'Unread Only' : 'All'}
              </Text>
            </TouchableOpacity>
            {unreadCount > 0 && !offlineMode && (
              <TouchableOpacity onPress={onMarkAllRead} style={styles.chipBtn}>
                <Text style={styles.chipText}>Mark all read</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={onRefreshInbox} style={styles.chipBtn}>
              <Text style={styles.chipText}>Refresh</Text>
            </TouchableOpacity>
          </View>
        </View>

        {offlineMode && (
          <Text style={styles.warnText}>
            Offline simulation active — showing last loaded alerts only.
          </Text>
        )}

        {inboxError && <Text style={styles.errText}>{inboxError}</Text>}

        {visibleInbox.length === 0 ? (
          <Text style={styles.muted}>
            {unreadOnly
              ? 'No unread notifications right now.'
              : 'Submitted report updates and opted-in verified ward alerts will appear here.'}
          </Text>
        ) : (
          visibleInbox.slice(0, 12).map((item) => (
            <View
              key={item.id}
              style={[styles.row, !item.isRead && styles.rowUnread]}
            >
              <View style={styles.rowBetween}>
                <Text style={styles.sevBadge}>{item.priority.toUpperCase()}</Text>
                {item.ward && <Text style={styles.wardBadge}>Ward {item.ward}</Text>}
              </View>
              <Text style={styles.rowTitle}>{item.title}</Text>
              <Text style={styles.rowSub}>{item.message}</Text>
              <View style={styles.itemActions}>
                <TouchableOpacity
                  onPress={() => onNavigateFromNotification(item)}
                  style={styles.linkBtn}
                >
                  <Text style={styles.linkText}>Inspect</Text>
                </TouchableOpacity>
                {!item.isRead && (
                  <TouchableOpacity
                    onPress={() => onMarkRead(item.id)}
                    style={styles.chipBtn}
                  >
                    <Text style={styles.chipText}>Mark read</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => onArchive(item.id)}
                  style={styles.chipBtn}
                >
                  <Text style={styles.chipText}>Archive</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}
      </View>

      {/* Push & Opt-in Preferences */}
      <View style={styles.card}>
        <Text style={styles.catLabel}>MOBILE PUSH &amp; WARD SUBSCRIPTIONS (OPT-IN)</Text>
        <Text style={styles.muted}>
          Opt in to receive verified flood alerts for your selected Mumbai wards. We request OS notification permission only when you tap Enable Push.
        </Text>

        <View style={styles.prefToggleRow}>
          <TouchableOpacity
            disabled={offlineMode || pushBusy}
            onPress={() => onToggleNotificationsEnabled(!prefs?.notificationsEnabled)}
            style={[
              styles.chipBtn,
              prefs?.notificationsEnabled && styles.chipBtnActive,
            ]}
          >
            <Text
              style={[
                styles.chipText,
                prefs?.notificationsEnabled && styles.chipTextActive,
              ]}
            >
              {prefs?.notificationsEnabled
                ? 'In-App Ward Alerts: ON'
                : 'In-App Ward Alerts: OFF (Tap to Enable)'}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={styles.wardGrid}>
          {WARDS.map((ward) => {
            const active = subscribedSet.has(ward);
            return (
              <TouchableOpacity
                key={ward}
                disabled={offlineMode}
                onPress={() => onToggleWardWatch(ward)}
                style={[styles.chipBtn, active && styles.chipBtnActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  Ward {ward} {active ? '✓' : ''}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.pushBox}>
          <Text style={styles.rowTitle}>
            Device Push Status:{' '}
            {activeDevice
              ? `Registered (${activeDevice.platform.toUpperCase()} • ${activeDevice.tokenPreview})`
              : 'Not registered on this device'}
          </Text>
          {pushFeedback && <Text style={styles.rowSub}>{pushFeedback}</Text>}
          <View style={styles.actionRow}>
            <TouchableOpacity
              disabled={offlineMode || pushBusy}
              onPress={() => void onEnablePush()}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>
                {pushBusy
                  ? 'Updating...'
                  : activeDevice
                  ? 'Refresh Push Registration'
                  : 'Enable Mobile Push Alerts'}
              </Text>
            </TouchableOpacity>
            {activeDevice && (
              <TouchableOpacity
                disabled={offlineMode || pushBusy}
                onPress={() => void onDisablePush()}
                style={styles.revokeBtn}
              >
                <Text style={styles.revokeBtnText}>Disable &amp; Revoke</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>MUMBAI REFERENCE WEATHER ({wxStatus})</Text>
        <Text style={styles.muted}>
          {telemetry?.rainfallAvailable && telemetry.rainfall1hMm !== null
            ? `1h Est: ${telemetry.rainfall1hMm.toFixed(1)} mm/hr • +6h Forecast: ${(telemetry.forecastNext6hMm ?? 0).toFixed(0)} mm`
            : 'Rainfall feed currently unavailable — no synthetic values shown.'}{' '}
          {telemetry?.marineAvailable && telemetry.tideHeightM !== null
            ? `• Tide context: ${telemetry.tideHeightM.toFixed(2)} m (prov.)`
            : '• Tide unavailable'}
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>1. OFFICIAL ALERTS (UNAVAILABLE)</Text>
        <Text style={styles.muted}>
          No statutory BMC or IMD official warning API is connected in this prototype. Monitor BMC 1916 / IMD Mumbai directly for statutory warnings.
        </Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>2. OPERATOR-REVIEWED UPDATES ({publicIncidents.length})</Text>
        {publicIncidents.length === 0 ? (
          <Text style={styles.muted}>No active operator-reviewed public incidents.</Text>
        ) : (
          publicIncidents.slice(0, 6).map((inc) => (
            <View key={inc.id} style={styles.row}>
              <Text style={styles.rowTitle}>{inc.title}</Text>
              <Text style={styles.rowSub}>
                Ward {inc.ward} • {inc.evidenceClassification.toUpperCase()} • {inc.status.toUpperCase()}
              </Text>
            </View>
          ))
        )}
      </View>

      <View style={styles.card}>
        <Text style={styles.catLabel}>3. MODEL FORECAST ADVISORIES ({highSpots.length})</Text>
        {highSpots.length === 0 ? (
          <Text style={styles.muted}>No corridors exceed elevated heuristic risk right now.</Text>
        ) : (
          highSpots.slice(0, 6).map((h) => (
            <View key={h.id} style={styles.row}>
              <Text style={styles.rowTitle}>
                {h.name} (Risk {h.riskScore.toFixed(0)}/100)
              </Text>
              <Text style={styles.rowSub}>{h.recommendedAction}</Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: URBAN_PALETTE.mist },
  content: { padding: 14, paddingBottom: 28, gap: 12 },
  title: { fontSize: 20, fontWeight: '800', color: URBAN_PALETTE.navy },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    padding: 14,
    gap: 8,
  },
  catLabel: { fontSize: 11, fontWeight: '800', color: URBAN_PALETTE.teal },
  muted: { fontSize: 13, color: URBAN_PALETTE.textSecondary, lineHeight: 19 },
  warnText: { fontSize: 12, fontWeight: '600', color: '#85580A' },
  errText: { fontSize: 12, fontWeight: '600', color: '#8A2E25' },
  row: {
    backgroundColor: URBAN_PALETTE.mist,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    gap: 4,
  },
  rowUnread: {
    backgroundColor: '#F0F9FA',
    borderColor: URBAN_PALETTE.teal,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  actionRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  prefToggleRow: { flexDirection: 'row', flexWrap: 'wrap' },
  wardGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chipBtn: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipBtnActive: {
    borderColor: URBAN_PALETTE.teal,
    backgroundColor: '#E6F4F4',
  },
  chipText: { fontSize: 11, fontWeight: '700', color: URBAN_PALETTE.textSecondary },
  chipTextActive: { color: '#115256' },
  sevBadge: { fontSize: 10, fontWeight: '800', color: '#8A2E25' },
  wardBadge: { fontSize: 10, fontWeight: '700', color: '#334155' },
  rowTitle: { fontSize: 13, fontWeight: '700', color: URBAN_PALETTE.navy },
  rowSub: { fontSize: 12, color: URBAN_PALETTE.textSecondary, marginTop: 2 },
  itemActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  linkBtn: { paddingVertical: 4, paddingRight: 6 },
  linkText: { fontSize: 11, fontWeight: '700', color: URBAN_PALETTE.teal },
  pushBox: {
    backgroundColor: '#F8FAFB',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: URBAN_PALETTE.border,
    padding: 10,
    gap: 8,
    marginTop: 4,
  },
  primaryBtn: {
    backgroundColor: URBAN_PALETTE.navy,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  revokeBtn: {
    backgroundColor: '#FCEBE9',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#C65B50',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  revokeBtnText: { color: '#8A2E25', fontSize: 12, fontWeight: '700' },
});
