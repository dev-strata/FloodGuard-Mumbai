import type { PushDeviceSummary } from '../../../shared/types';

export interface NotificationTapRoute {
  tab: 'home' | 'travel' | 'community' | 'alerts' | 'help';
  reportId: string | null;
  incidentId: string | null;
  notificationId: string | null;
}

export interface ExpoPushAdapter {
  isPhysicalDevice: boolean;
  androidImportanceMax?: number;
  setNotificationChannelAsync?: (channelId: string, config: Record<string, unknown>) => Promise<void>;
  getPermissionsAsync: () => Promise<{ status: string }>;
  requestPermissionsAsync: () => Promise<{ status: string }>;
  getExpoPushTokenAsync: (opts: { projectId: string }) => Promise<{ data?: string }>;
}

export interface EnablePushResult {
  status: 'granted' | 'denied' | 'simulator_unsupported' | 'missing_project_id' | 'unavailable' | 'error';
  registered: boolean;
  device?: PushDeviceSummary | null;
  tokenPreview?: string;
  error?: string;
}

export const EXPO_PUSH_TOKEN_PATTERN: RegExp;

export function parseNotificationNavigationPayload(data: unknown): NotificationTapRoute;

export function shouldShowForegroundBanner(opts: {
  inboxOpen: boolean;
  notificationId?: string | null;
  seenNotificationIds?: Set<string>;
}): boolean;

export function enableExpoPushWithAdapter(opts: {
  adapter: ExpoPushAdapter | null;
  platform: 'android' | 'ios';
  appId: string;
  appVersion?: string;
  projectId?: string | null;
  ensureSessionFn: () => Promise<unknown>;
  registerDeviceFn: (payload: {
    expoPushToken: string;
    platform: 'android' | 'ios';
    appId: string;
    appVersion?: string;
  }) => Promise<{ device: PushDeviceSummary; registered: boolean }>;
  updatePrefsFn: (patch: {
    notificationsEnabled?: boolean;
    pushEnabled?: boolean;
    subscribedWards?: string[];
  }) => Promise<unknown>;
  subscribedWards?: string[];
}): Promise<EnablePushResult>;

export function disableExpoPushFlow(opts: {
  revokeDeviceFn: (deviceId?: string) => Promise<{ revokedCount: number }>;
  updatePrefsFn: (patch: { pushEnabled?: boolean; subscribedWards?: string[] }) => Promise<unknown>;
  subscribedWards?: string[];
}): Promise<{ status: 'revoked'; revokedCount: number }>;
