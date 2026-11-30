export const REPORT_QUEUE_KEY = 'floodguard:offline_report_queue_v1';
export const RECONCILED_REPORTS_KEY = 'floodguard:reconciled_reports_v1';

export function generateClientReportId() {
  const rand = (len) =>
    Array.from({ length: len }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${rand(8)}-${rand(4)}-4${rand(3)}-8${rand(3)}-${rand(12)}`;
}

export function computeBackoffMs(attempts, baseMs = 2000, maxMs = 300000) {
  const exp = Math.min(Math.max(0, Number(attempts) || 0), 8);
  return Math.min(maxMs, baseMs * 2 ** exp);
}

export function createOfflineReportQueueManager(storage, options = {}) {
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
  const baseBackoffMs = typeof options.baseBackoffMs === 'number' ? options.baseBackoffMs : 2000;
  const maxBackoffMs = typeof options.maxBackoffMs === 'number' ? options.maxBackoffMs : 300000;
  let activeSyncPromise = null;

  async function loadQueue() {
    try {
      const raw = await storage.getItem(REPORT_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function persistQueue(items) {
    try {
      await storage.setItem(REPORT_QUEUE_KEY, JSON.stringify(items));
    } catch {
      // ignore storage errors
    }
  }

  async function loadReconciled() {
    try {
      const raw = await storage.getItem(RECONCILED_REPORTS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  async function persistReconciled(items) {
    try {
      await storage.setItem(RECONCILED_REPORTS_KEY, JSON.stringify(items.slice(0, 20)));
    } catch {
      // ignore storage errors
    }
  }

  async function enqueue(payload) {
    const queue = await loadQueue();
    const clientReportId = payload.clientReportId || generateClientReportId();
    if (queue.some((q) => q.clientReportId === clientReportId)) {
      return queue;
    }
    const next = [
      ...queue,
      {
        clientReportId,
        payload: { ...payload, clientReportId },
        queuedAt: new Date(nowFn()).toISOString(),
        attempts: 0,
      },
    ];
    await persistQueue(next);
    return next;
  }

  async function remove(clientReportId) {
    const queue = await loadQueue();
    const next = queue.filter((q) => q.clientReportId !== clientReportId);
    await persistQueue(next);
    return next;
  }

  async function sync(submitFn, syncOpts = {}) {
    if (activeSyncPromise) {
      return activeSyncPromise;
    }

    const force = Boolean(syncOpts.force);
    activeSyncPromise = (async () => {
      const queue = await loadQueue();
      if (queue.length === 0) {
        return { syncedCount: 0, remainingCount: 0, reconciled: [] };
      }

      const reconciledLog = await loadReconciled();
      let syncedCount = 0;
      let lastError;
      const remaining = [];
      const newlyReconciled = [];
      const currentNow = nowFn();

      for (const item of queue) {
        if (!force && typeof item.nextRetryAtMs === 'number' && item.nextRetryAtMs > currentNow) {
          remaining.push(item);
          continue;
        }

        try {
          const rawResult = await submitFn({
            ...item.payload,
            clientReportId: item.clientReportId,
          });
          const reportObj = rawResult && rawResult.report ? rawResult.report : rawResult;
          if (!reportObj || typeof reportObj.id !== 'string' || reportObj.id.length === 0) {
            throw new Error('Server did not return a confirmed report ID');
          }
          const rec = {
            clientReportId: item.clientReportId,
            serverId: reportObj.id,
            ...(rawResult && typeof rawResult.trackingToken === 'string'
              ? { trackingToken: rawResult.trackingToken }
              : {}),
            evidenceStatus: reportObj.evidenceStatus || 'reported',
            operationalStatus: reportObj.operationalStatus || 'active',
            deduplicated: Boolean(rawResult && rawResult.deduplicated),
            syncedAt: new Date(nowFn()).toISOString(),
          };
          newlyReconciled.push(rec);
          syncedCount += 1;
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Sync error';
          if (msg.includes('HTTP 409')) {
            const rec = {
              clientReportId: item.clientReportId,
              serverId: `duplicate-${item.clientReportId}`,
              evidenceStatus: 'reported',
              operationalStatus: 'active',
              deduplicated: true,
              syncedAt: new Date(nowFn()).toISOString(),
            };
            newlyReconciled.push(rec);
            syncedCount += 1;
          } else {
            lastError = msg;
            const nextAttempts = (Number(item.attempts) || 0) + 1;
            const backoffMs = computeBackoffMs(nextAttempts - 1, baseBackoffMs, maxBackoffMs);
            remaining.push({
              ...item,
              attempts: nextAttempts,
              nextRetryAtMs: nowFn() + backoffMs,
              lastError: msg,
            });
          }
        }
      }

      await persistQueue(remaining);
      if (newlyReconciled.length > 0) {
        await persistReconciled([...newlyReconciled, ...reconciledLog]);
      }

      return {
        syncedCount,
        remainingCount: remaining.length,
        lastError,
        reconciled: newlyReconciled,
      };
    })();

    try {
      return await activeSyncPromise;
    } finally {
      activeSyncPromise = null;
    }
  }

  return {
    loadQueue,
    persistQueue,
    loadReconciled,
    enqueue,
    remove,
    sync,
  };
}
