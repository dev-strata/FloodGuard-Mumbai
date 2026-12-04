import { Platform } from 'react-native';
import {
  ensureMobileNotifySession,
  registerMobilePushDevice,
  revokeMobilePushDevice,
  updateMobileNotificationPreferences,
} from './api';
import {
  disableExpoPushFlow,
  enableExpoPushWithAdapter,
  parseNotificationNavigationPayload,
  shouldShowForegroundBanner,
} from './pushCore.mjs';
import type {
  EnablePushResult,
  ExpoPushAdapter,
  NotificationTapRoute,
} from './pushCore';

export { parseNotificationNavigationPayload, shouldShowForegroundBanner, type EnablePushResult, type NotificationTapRoute };

type NotificationsModule = {
  setNotificationHandler?: (handler: {
    handleNotification: () => Promise<{
      shouldShowAlert: boolean;
      shouldPlaySound: boolean;
      shouldSetBadge: boolean;
    }>;
  }) => void;
  setNotificationChannelAsync?: (channelId: string, config: Record<string, unknown>) => Promise<void>;
  getPermissionsAsync: () => Promise<{ status: string }>;
  requestPermissionsAsync: () => Promise<{ status: string }>;
  getExpoPushTokenAsync: (opts: { projectId: string }) => Promise<{ data?: string }>;
  addPushTokenListener?: (listener: (event: { data?: string }) => void) => { remove: () => void };
  addNotificationReceivedListener?: (
    listener: (event: { request?: { content?: { data?: unknown } } }) => void
  ) => { remove: () => void };
  addNotificationResponseReceivedListener?: (
    listener: (response: { notification?: { request?: { content?: { data?: unknown } } } }) => void
  ) => { remove: () => void };
  getLastNotificationResponseAsync?: () => Promise<{
    notification?: { request?: { content?: { data?: unknown } } };
  } | null>;
  AndroidImportance?: { MAX?: number };
};

function loadExpoModules(): {
  Notifications: NotificationsModule | null;
  isPhysicalDevice: boolean;
  projectId: string | null;
  appId: string;
  appVersion: string;
} {
  let Notifications: NotificationsModule | null = null;
  let isPhysicalDevice = true;
  let projectId: string | null = process.env.EXPO_PUBLIC_EAS_PROJECT_ID || null;
  let appId = 'in.floodguard.mumbai';
  let appVersion = '1.0.0';

  try {
    // Dynamic require preserves compatibility before `npx expo install` is run offline.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    Notifications = require('expo-notifications') as NotificationsModule;
  } catch {
    Notifications = null;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Device = require('expo-device') as { isDevice?: boolean };
    if (typeof Device?.isDevice === 'boolean') {
      isPhysicalDevice = Device.isDevice;
    }
  } catch {
    isPhysicalDevice = true;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Constants = require('expo-constants') as {
      default?: {
        expoConfig?: { version?: string; extra?: { eas?: { projectId?: string } }; ios?: { bundleIdentifier?: string }; android?: { package?: string } };
        easConfig?: { projectId?: string };
      };
      expoConfig?: { version?: string; extra?: { eas?: { projectId?: string } }; ios?: { bundleIdentifier?: string }; android?: { package?: string } };
      easConfig?: { projectId?: string };
    };
    const c = Constants?.default || Constants;
    projectId =
      projectId ||
      c?.easConfig?.projectId ||
      c?.expoConfig?.extra?.eas?.projectId ||
      null;
    appVersion = c?.expoConfig?.version || appVersion;
    appId =
      Platform.OS === 'ios'
        ? c?.expoConfig?.ios?.bundleIdentifier || appId
        : c?.expoConfig?.android?.package || appId;
  } catch {
    // fallback to app.json defaults
  }

  return { Notifications, isPhysicalDevice, projectId, appId, appVersion };
}

export function configureForegroundPushHandler(isInboxOpen: () => boolean): void {
  const { Notifications } = loadExpoModules();
  if (!Notifications?.setNotificationHandler) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => {
      const show = !isInboxOpen();
      return {
        shouldShowAlert: show,
        shouldPlaySound: show,
        shouldSetBadge: true,
      };
    },
  });
}

export async function enableMobilePushNotifications(subscribedWards?: string[]): Promise<EnablePushResult> {
  const { Notifications, isPhysicalDevice, projectId, appId, appVersion } = loadExpoModules();
  const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';

  const adapter: ExpoPushAdapter | null = Notifications
    ? {
        isPhysicalDevice,
        androidImportanceMax: Notifications.AndroidImportance?.MAX ?? 5,
        setNotificationChannelAsync: Notifications.setNotificationChannelAsync
          ? (channelId: string, cfg: Record<string, unknown>) =>
              Notifications.setNotificationChannelAsync!(channelId, cfg)
          : undefined,
        getPermissionsAsync: () => Notifications.getPermissionsAsync(),
        requestPermissionsAsync: () => Notifications.requestPermissionsAsync(),
        getExpoPushTokenAsync: (opts: { projectId: string }) =>
          Notifications.getExpoPushTokenAsync(opts),
      }
    : null;

  const result = await enableExpoPushWithAdapter({
    adapter,
    platform,
    appId,
    appVersion,
    projectId,
    ensureSessionFn: ensureMobileNotifySession,
    registerDeviceFn: registerMobilePushDevice,
    updatePrefsFn: updateMobileNotificationPreferences,
    subscribedWards,
  });
  return result as EnablePushResult;
}

export async function disableMobilePushNotifications(
  subscribedWards?: string[]
): Promise<{ status: string; revokedCount: number }> {
  return disableExpoPushFlow({
    revokeDeviceFn: revokeMobilePushDevice,
    updatePrefsFn: updateMobileNotificationPreferences,
    subscribedWards,
  });
}

export function attachMobileNotificationListeners(opts: {
  onTapRoute: (route: NotificationTapRoute) => void;
  onRefreshInbox: () => void;
}): () => void {
  const { Notifications, appId, appVersion } = loadExpoModules();
  if (!Notifications) return () => {};
  const platform: 'android' | 'ios' = Platform.OS === 'ios' ? 'ios' : 'android';

  const unsubscribers: Array<{ remove: () => void }> = [];

  if (Notifications.addPushTokenListener) {
    unsubscribers.push(
      Notifications.addPushTokenListener((event) => {
        const token = event?.data;
        if (typeof token === 'string' && token.startsWith('ExponentPushToken[')) {
          void registerMobilePushDevice({
            expoPushToken: token,
            platform,
            appId,
            appVersion,
          }).catch(() => {});
        }
      })
    );
  }

  if (Notifications.addNotificationReceivedListener) {
    unsubscribers.push(
      Notifications.addNotificationReceivedListener(() => {
        opts.onRefreshInbox();
      })
    );
  }

  if (Notifications.addNotificationResponseReceivedListener) {
    unsubscribers.push(
      Notifications.addNotificationResponseReceivedListener((response) => {
        const data = response?.notification?.request?.content?.data;
        opts.onTapRoute(parseNotificationNavigationPayload(data) as NotificationTapRoute);
      })
    );
  }

  if (Notifications.getLastNotificationResponseAsync) {
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response?.notification?.request?.content?.data) {
          opts.onTapRoute(
            parseNotificationNavigationPayload(response.notification.request.content.data) as NotificationTapRoute
          );
        }
      })
      .catch(() => {});
  }

  return () => {
    for (const sub of unsubscribers) {
      try {
        sub.remove();
      } catch {
        // ignore listener cleanup errors
      }
    }
  };
}
