export const EXPO_PUSH_TOKEN_PATTERN = /^ExponentPushToken\[[A-Za-z0-9._-]{8,}\]$/;

export function parseNotificationNavigationPayload(data) {
  if (!data || typeof data !== 'object') {
    return { tab: 'alerts', reportId: null, incidentId: null, notificationId: null };
  }
  const category = typeof data.category === 'string' ? data.category : '';
  const reportId = typeof data.reportId === 'string' ? data.reportId : null;
  const incidentId = typeof data.incidentId === 'string' ? data.incidentId : null;
  const notificationId = typeof data.notificationId === 'string' ? data.notificationId : null;

  let tab = 'alerts';
  if (reportId && category !== 'road_closure') {
    tab = 'community';
  } else if (category === 'road_closure') {
    tab = 'travel';
  }

  return { tab, reportId, incidentId, notificationId };
}

export function shouldShowForegroundBanner({ inboxOpen, notificationId, seenNotificationIds }) {
  if (inboxOpen) return false;
  if (notificationId && seenNotificationIds && seenNotificationIds.has(notificationId)) {
    return false;
  }
  return true;
}

export async function enableExpoPushWithAdapter({
  adapter,
  platform,
  appId,
  appVersion,
  projectId,
  ensureSessionFn,
  registerDeviceFn,
  updatePrefsFn,
  subscribedWards,
}) {
  if (!adapter || typeof adapter.getPermissionsAsync !== 'function') {
    return {
      status: 'unavailable',
      registered: false,
      error:
        'Expo notification native modules (expo-notifications / expo-device) are not installed in this runtime.',
    };
  }

  if (adapter.isPhysicalDevice === false) {
    return {
      status: 'simulator_unsupported',
      registered: false,
      error:
        'Physical Android or iOS device required for real OS push notifications. Simulator/emulator tokens are unavailable.',
    };
  }

  if (platform === 'android' && typeof adapter.setNotificationChannelAsync === 'function') {
    const maxImportance =
      typeof adapter.androidImportanceMax === 'number' ? adapter.androidImportanceMax : 5;
    await adapter.setNotificationChannelAsync('flood_alerts', {
      name: 'FloodGuard Alerts',
      importance: maxImportance,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#C65B50',
    });
  }

  let perm = await adapter.getPermissionsAsync();
  if (perm?.status !== 'granted' && typeof adapter.requestPermissionsAsync === 'function') {
    perm = await adapter.requestPermissionsAsync();
  }

  if (perm?.status !== 'granted') {
    return {
      status: 'denied',
      registered: false,
      error: 'Notification permission denied in OS settings. In-app inbox updates remain active.',
    };
  }

  if (!projectId) {
    return {
      status: 'missing_project_id',
      registered: false,
      error:
        'EAS Project ID is not configured (set EXPO_PUBLIC_EAS_PROJECT_ID or run `eas init` in mobile/app.json).',
    };
  }

  const tokenResult = await adapter.getExpoPushTokenAsync({ projectId });
  const expoPushToken = tokenResult?.data;
  if (!expoPushToken || !EXPO_PUSH_TOKEN_PATTERN.test(String(expoPushToken))) {
    return {
      status: 'error',
      registered: false,
      error: 'Received invalid or empty Expo push token from native push service.',
    };
  }

  await ensureSessionFn();
  const registration = await registerDeviceFn({
    expoPushToken: String(expoPushToken),
    platform,
    appId,
    appVersion,
  });

  await updatePrefsFn({
    notificationsEnabled: true,
    pushEnabled: true,
    subscribedWards,
  });

  return {
    status: 'granted',
    registered: Boolean(registration?.registered ?? true),
    device: registration?.device ?? null,
    tokenPreview: String(expoPushToken).slice(0, 22) + '...',
  };
}

export async function disableExpoPushFlow({ revokeDeviceFn, updatePrefsFn, subscribedWards }) {
  const revoked = await revokeDeviceFn();
  await updatePrefsFn({
    pushEnabled: false,
    subscribedWards,
  });
  return {
    status: 'revoked',
    revokedCount: Number(revoked?.revokedCount ?? 0),
  };
}
