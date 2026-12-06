'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  Bell,
  Check,
  CheckCheck,
  ExternalLink,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  InAppNotificationItem,
  NotificationPriority,
  NotificationWorkspace,
} from '@shared/types';
import {
  archiveCitizenNotification,
  archiveOperatorNotification,
  fetchCitizenInbox,
  fetchOperatorNotifications,
  initNotificationSession,
  markAllCitizenNotificationsRead,
  markAllOperatorNotificationsRead,
  markCitizenNotificationRead,
  markOperatorNotificationRead,
} from '@/lib/api';
import {
  LOCAL_ALERTS_EVENT,
  archiveLocalCitizenAlert,
  formatRelativeIstTime,
  loadLocalCitizenAlerts,
  markAllLocalCitizenAlertsRead,
  markLocalCitizenAlertRead,
  type LocalCitizenAlertRecord,
} from '@/lib/citizenStorage';

export function formatNotificationBadgeCount(unreadCount: number): string {
  if (!Number.isFinite(unreadCount) || unreadCount <= 0) return '';
  return unreadCount > 99 ? '99+' : String(unreadCount);
}

export function getPriorityBadgeStyle(priority: NotificationPriority | string): {
  label: string;
  classes: string;
} {
  switch (priority) {
    case 'urgent':
      return {
        label: 'URGENT',
        classes: 'bg-[#FCEBE9] text-[#8A2E25] border-[#C65B50]/45',
      };
    case 'high':
      return {
        label: 'HIGH',
        classes: 'bg-[#FEF3C7] text-[#92400E] border-[#F59E0B]/45',
      };
    case 'normal':
      return {
        label: 'NORMAL',
        classes: 'bg-[#E6F4F4] text-[#115256] border-[#176B70]/40',
      };
    default:
      return {
        label: 'INFO',
        classes: 'bg-[#F1F5F9] text-[#475569] border-[#CBD5E1]',
      };
  }
}

export function getCategoryLabel(category: string): string {
  const labels: Record<string, string> = {
    citizen_report: 'Citizen Report',
    verification: 'Verification Update',
    road_closure: 'Road Closure',
    incident: 'Dispatch Incident',
    weather: 'Weather Snapshot',
  };
  return labels[category] || category.replace(/_/g, ' ');
}

export interface NotificationBellProps {
  workspace: NotificationWorkspace;
  variant?: 'light' | 'dark';
  enabled?: boolean;
  offlineMode?: boolean;
  onNavigateNotification?: (item: InAppNotificationItem) => void;
  onOpenPreferences?: () => void;
  externalRefreshKey?: number;
}

export function NotificationBell({
  workspace,
  variant = 'light',
  enabled = true,
  offlineMode = false,
  onNavigateNotification,
  onOpenPreferences,
  externalRefreshKey = 0,
}: NotificationBellProps) {
  const isOperator = workspace !== 'citizen';
  const [open, setOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [items, setItems] = useState<InAppNotificationItem[]>([]);
  const [localAlerts, setLocalAlerts] = useState<LocalCitizenAlertRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notificationsOptedIn, setNotificationsOptedIn] = useState<boolean>(isOperator);

  const sessionReadyRef = useRef(isOperator);
  const seqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (!isOperator) {
      setLocalAlerts(loadLocalCitizenAlerts());
      const onLocalUpdate = () => setLocalAlerts(loadLocalCitizenAlerts());
      window.addEventListener(LOCAL_ALERTS_EVENT, onLocalUpdate);
      return () => {
        mountedRef.current = false;
        window.removeEventListener(LOCAL_ALERTS_EVENT, onLocalUpdate);
      };
    }
    return () => {
      mountedRef.current = false;
    };
  }, [isOperator]);

  const loadInbox = useCallback(
    async (opts?: { offset?: number; append?: boolean; unreadOnly?: boolean }) => {
      if (!enabled || offlineMode) return;
      const seq = ++seqRef.current;
      const append = Boolean(opts?.append);
      const offset = opts?.offset ?? 0;
      const unreadOnly = opts?.unreadOnly ?? filterMode === 'unread';

      setLoading(true);
      setError(null);
      try {
        if (!isOperator && !sessionReadyRef.current) {
          const status = await initNotificationSession();
          sessionReadyRef.current = true;
          if (mountedRef.current) {
            setNotificationsOptedIn(Boolean(status.preferences?.notificationsEnabled));
          }
        }
        const res = isOperator
          ? await fetchOperatorNotifications({
              workspace,
              unreadOnly,
              limit: 25,
              offset,
            })
          : await fetchCitizenInbox({
              unreadOnly,
              limit: 25,
              offset,
            });
        if (!mountedRef.current || seq !== seqRef.current) return;
        setUnreadCount(res.unreadCount);
        setTotal(res.total);
        setHasMore(res.hasMore);
        setItems((prev) => (append ? [...prev, ...res.items] : res.items));
      } catch (err) {
        if (!mountedRef.current || seq !== seqRef.current) return;
        const msg = err instanceof Error ? err.message : 'Unable to load notifications';
        if (msg.includes('401') || msg.includes('403')) {
          setError('Authorised session required before notification alerts can load.');
        } else {
          setError(msg);
        }
      } finally {
        if (mountedRef.current && seq === seqRef.current) {
          setLoading(false);
        }
      }
    },
    [enabled, offlineMode, filterMode, isOperator, workspace]
  );

  useEffect(() => {
    if (!enabled || offlineMode) return;
    void loadInbox({ offset: 0, append: false });
  }, [enabled, offlineMode, externalRefreshKey, loadInbox]);

  useEffect(() => {
    if (!enabled || offlineMode) return;
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void loadInbox({ offset: 0, append: false });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [enabled, offlineMode, loadInbox]);

  const handleMarkRead = async (item: InAppNotificationItem) => {
    if (item.isRead) return;
    if (item.id.startsWith('local-')) {
      setLocalAlerts(markLocalCitizenAlertRead(item.id));
      return;
    }
    setBusyId(item.id);
    try {
      if (isOperator) {
        await markOperatorNotificationRead(item.id, workspace);
      } else {
        await markCitizenNotificationRead(item.id);
      }
      setItems((prev) =>
        prev.map((x) =>
          x.id === item.id ? { ...x, isRead: true, readAt: new Date().toISOString() } : x
        )
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark notification read');
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    setBusyId('__all__');
    if (!isOperator) {
      setLocalAlerts(markAllLocalCitizenAlertsRead());
    }
    try {
      if (isOperator) {
        await markAllOperatorNotificationsRead(workspace);
      } else {
        await markAllCitizenNotificationsRead();
      }
      setItems((prev) =>
        filterMode === 'unread'
          ? []
          : prev.map((x) => ({ ...x, isRead: true, readAt: x.readAt || new Date().toISOString() }))
      );
      setUnreadCount(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not mark all notifications read');
    } finally {
      setBusyId(null);
    }
  };

  const handleArchive = async (item: InAppNotificationItem) => {
    if (item.id.startsWith('local-')) {
      setLocalAlerts(archiveLocalCitizenAlert(item.id));
      return;
    }
    setBusyId(item.id);
    try {
      if (isOperator) {
        await archiveOperatorNotification(item.id, workspace);
      } else {
        await archiveCitizenNotification(item.id);
      }
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setTotal((t) => Math.max(0, t - 1));
      if (!item.isRead) {
        setUnreadCount((c) => Math.max(0, c - 1));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not archive notification');
    } finally {
      setBusyId(null);
    }
  };

  const handleInspectItem = async (item: InAppNotificationItem) => {
    if (!item.isRead) {
      await handleMarkRead(item);
    }
    if (onNavigateNotification) {
      setOpen(false);
      onNavigateNotification(item);
    }
  };

  const localMapped: InAppNotificationItem[] = isOperator
    ? []
    : localAlerts
        .filter((a) => (filterMode === 'unread' ? !a.isRead : true))
        .map((a) => ({
          id: a.id,
          recipientRecordId: a.id,
          eventKey: a.dedupeKey || a.id,
          eventType: 'rescue.sos_status',
          targetWorkspace: 'citizen',
          title: a.title,
          message: a.message,
          priority: a.priority,
          category: a.category,
          ward: a.ward ?? null,
          sourceVerificationStatus: 'reported',
          createdAt: a.createdAt,
          isRead: a.isRead,
          readAt: a.readAt ?? null,
          isArchived: false,
        }));
  const mergedItems = [...localMapped, ...items];
  const localUnreadCount = isOperator ? 0 : localAlerts.filter((a) => !a.isRead).length;
  const totalUnread = unreadCount + localUnreadCount;
  const badgeLabel = formatNotificationBadgeCount(totalUnread);
  const triggerClasses =
    variant === 'dark'
      ? 'border-white/20 bg-white/10 text-white hover:bg-white/15'
      : 'border-[#DCE4E9] bg-[#F8FAFB] text-[#102A43] hover:bg-[#E6F4F4]';

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            void loadInbox({ offset: 0, append: false });
          }
        }}
        aria-label={`Open notifications (${totalUnread} unread)`}
        aria-expanded={open}
        className={`relative inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold min-h-[34px] transition-colors ${triggerClasses}`}
      >
        <Bell className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Inbox</span>
        {badgeLabel && (
          <span
            data-testid="notification-unread-badge"
            className="inline-flex items-center justify-center rounded-full bg-[#C65B50] px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
          >
            {badgeLabel}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="In-App Notification Centre"
          className="fixed sm:absolute right-2 sm:right-0 top-14 sm:top-full sm:mt-2 z-50 w-[calc(100vw-1rem)] sm:w-[410px] max-h-[80vh] flex flex-col rounded-2xl border border-[#DCE4E9] bg-white text-[#172B3A] shadow-2xl overflow-hidden"
        >
          <div className="bg-[#102A43] text-white px-4 py-3 flex items-center justify-between gap-2">
            <div>
              <div className="text-sm font-bold flex items-center gap-2">
                <span>Notification Centre</span>
                {totalUnread > 0 && (
                  <span className="rounded-full bg-[#C65B50] px-2 py-0.5 text-[10px] font-bold">
                    {totalUnread} unread
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-300">
                {isOperator
                  ? `Persistent alerts for ${workspace} operations`
                  : notificationsOptedIn
                  ? 'Opted in to persistent ward & report updates'
                  : 'Notifications paused • Enable in Alert Settings for report & ward updates'}
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void loadInbox({ offset: 0, append: false })}
                aria-label="Refresh notifications"
                className="p-1.5 rounded-lg text-slate-200 hover:bg-white/10"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close notifications"
                className="p-1.5 rounded-lg text-slate-200 hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="px-3 py-2 border-b border-[#DCE4E9] bg-[#F8FAFB] flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[#DCE4E9] bg-white p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  filterMode === 'all' ? 'bg-[#102A43] text-white' : 'text-[#627586]'
                }`}
              >
                All ({total + (isOperator ? 0 : localAlerts.length)})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`px-2.5 py-1 rounded-md font-semibold ${
                  filterMode === 'unread' ? 'bg-[#102A43] text-white' : 'text-[#627586]'
                }`}
              >
                Unread ({totalUnread})
              </button>
            </div>

            <div className="flex items-center gap-2">
              {!isOperator && onOpenPreferences && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenPreferences();
                  }}
                  className="text-[11px] font-semibold text-[#176B70] hover:underline"
                >
                  Alert Settings
                </button>
              )}
              <button
                type="button"
                disabled={totalUnread === 0 || busyId === '__all__'}
                onClick={handleMarkAllRead}
                className="inline-flex items-center gap-1 rounded-lg border border-[#DCE4E9] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#102A43] hover:bg-[#E6F4F4] disabled:opacity-45"
              >
                <CheckCheck className="w-3 h-3" />
                <span>Mark all read</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#DCE4E9] bg-white">
            {offlineMode && (
              <div className="p-4 text-xs text-[#85580A] bg-[#FDF5E6]">
                Simulated Offline Mode is enabled. Live notification syncing resumes when returning to Live Mode.
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 bg-[#FCEBE9] text-[#8A2E25] text-xs flex items-center justify-between gap-2"
              >
                <span className="flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void loadInbox({ offset: 0, append: false })}
                  className="font-semibold underline shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {loading && mergedItems.length === 0 ? (
              <div className="p-6 space-y-2">
                <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
                <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
              </div>
            ) : mergedItems.length === 0 ? (
              <div className="p-6 text-center space-y-2">
                <Bell className="w-7 h-7 mx-auto text-[#94A3B8]" />
                <div className="text-sm font-semibold text-[#102A43]">
                  {filterMode === 'unread' ? 'No unread notifications' : 'No notifications yet'}
                </div>
                <p className="text-xs text-[#627586] leading-relaxed">
                  {isOperator
                    ? 'Verified alerts, corroborated reports, and incident transitions appear here once persisted.'
                    : 'Enable In-App Alerts in Alert Settings to receive verified ward advisories and your own submitted report updates. Official IMD/BMC bulletins are not connected.'}
                </p>
              </div>
            ) : (
              mergedItems.map((item) => {
                const prio = getPriorityBadgeStyle(item.priority);
                return (
                  <div
                    key={item.id}
                    className={`p-3.5 transition-colors space-y-2 ${
                      item.isRead ? 'bg-white' : 'bg-[#F0F9FA]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${prio.classes}`}
                        >
                          {prio.label}
                        </span>
                        <span className="text-[11px] font-semibold text-[#176B70]">
                          {getCategoryLabel(item.category)}
                        </span>
                        {item.ward && (
                          <span className="rounded bg-[#E2E8F0] px-1.5 py-0.5 text-[10px] font-semibold text-[#334155]">
                            Ward {item.ward}
                          </span>
                        )}
                      </div>
                      {!item.isRead && (
                        <span
                          aria-label="Unread"
                          className="w-2 h-2 rounded-full bg-[#176B70] shrink-0 mt-1"
                        />
                      )}
                    </div>

                    <div>
                      <div className="text-xs font-bold text-[#102A43]">{item.title}</div>
                      <p className="text-xs text-[#475569] mt-0.5 leading-relaxed">{item.message}</p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[10px] font-mono text-[#627586] tabular-nums">
                        {formatRelativeIstTime(item.createdAt)}
                      </span>

                      <div className="flex items-center gap-2">
                        {onNavigateNotification && (item.reportId || item.incidentId) && (
                          <button
                            type="button"
                            onClick={() => void handleInspectItem(item)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#176B70] hover:underline"
                          >
                            <span>Inspect</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        )}

                        {!item.isRead && (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void handleMarkRead(item)}
                            aria-label={`Mark ${item.title} read`}
                            className="inline-flex items-center gap-1 rounded border border-[#DCE4E9] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#102A43] hover:bg-slate-50"
                          >
                            <Check className="w-3 h-3" />
                            <span>Read</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleArchive(item)}
                          aria-label={`Archive ${item.title}`}
                          className="inline-flex items-center rounded border border-[#DCE4E9] bg-white p-1 text-[#627586] hover:text-[#102A43]"
                        >
                          <Archive className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}

            {hasMore && (
              <div className="p-3 text-center">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadInbox({ offset: items.length, append: true })}
                  className="text-xs font-semibold text-[#176B70] hover:underline"
                >
                  {loading ? 'Loading...' : 'Load older notifications'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
