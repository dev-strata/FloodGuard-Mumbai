import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  REPORT_QUEUE_KEY,
  computeBackoffMs,
  createOfflineReportQueueManager,
} from '../offlineQueueCore.mjs';

function createMemoryStorage() {
  const map = new Map();
  return {
    async getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    async setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

test('enqueue deduplicates clientReportId and survives simulated restart', async () => {
  const storage = createMemoryStorage();
  let now = 1_700_000_000_000;
  const manager1 = createOfflineReportQueueManager(storage, { now: () => now });

  const q1 = await manager1.enqueue({
    clientReportId: 'cid-abc-1',
    lat: 19.0076,
    lng: 72.8424,
    locationName: 'Hindmata Junction',
    reportedDepthCm: 35,
    description: 'Waterlogged lane',
    vehicleStuck: false,
  });
  assert.equal(q1.length, 1);

  const q2 = await manager1.enqueue({
    clientReportId: 'cid-abc-1',
    lat: 19.0076,
    lng: 72.8424,
    locationName: 'Hindmata Junction duplicate',
    reportedDepthCm: 35,
    description: 'Waterlogged lane',
    vehicleStuck: false,
  });
  assert.equal(q2.length, 1);

  // Simulate app restart with fresh manager bound to same persistent storage
  const manager2 = createOfflineReportQueueManager(storage, { now: () => now + 5000 });
  const loaded = await manager2.loadQueue();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].clientReportId, 'cid-abc-1');
  assert.ok(await storage.getItem(REPORT_QUEUE_KEY));
});

test('sync only removes confirmed items, applies exponential backoff on failures, and reconciles server IDs', async () => {
  const storage = createMemoryStorage();
  let now = 1_700_000_000_000;
  const manager = createOfflineReportQueueManager(storage, {
    now: () => now,
    baseBackoffMs: 1000,
    maxBackoffMs: 32000,
  });

  await manager.enqueue({
    clientReportId: 'cid-ok',
    lat: 19.0076,
    lng: 72.8424,
    locationName: 'Hindmata',
    reportedDepthCm: 30,
    description: 'Pass 1',
    vehicleStuck: false,
  });
  await manager.enqueue({
    clientReportId: 'cid-flaky',
    lat: 19.0837,
    lng: 72.8407,
    locationName: 'Milan Subway',
    reportedDepthCm: 45,
    description: 'Flaky connection',
    vehicleStuck: true,
  });

  let flakyCalls = 0;
  const res1 = await manager.sync(async (payload) => {
    if (payload.clientReportId === 'cid-ok') {
      return {
        deduplicated: false,
        report: {
          id: 'srv-001',
          evidenceStatus: 'reported',
          operationalStatus: 'active',
        },
      };
    }
    flakyCalls += 1;
    throw new Error('Network request failed');
  });

  assert.equal(res1.syncedCount, 1);
  assert.equal(res1.remainingCount, 1);
  assert.equal(res1.reconciled.length, 1);
  assert.equal(res1.reconciled[0].serverId, 'srv-001');
  assert.equal(res1.reconciled[0].evidenceStatus, 'reported');

  const afterFail = await manager.loadQueue();
  assert.equal(afterFail.length, 1);
  assert.equal(afterFail[0].attempts, 1);
  assert.equal(afterFail[0].nextRetryAtMs, now + computeBackoffMs(0, 1000, 32000));

  // Immediate auto-sync respects backoff and skips flaky item
  const resSkipped = await manager.sync(async () => {
    flakyCalls += 1;
    return { report: { id: 'should-not-run', evidenceStatus: 'reported' } };
  });
  assert.equal(flakyCalls, 1);
  assert.equal(resSkipped.remainingCount, 1);

  // Advance clock past backoff (or manual force sync) and verify server reconciliation
  now += 5000;
  const res2 = await manager.sync(async (payload) => ({
    deduplicated: false,
    report: {
      id: `srv-${payload.clientReportId}`,
      evidenceStatus: 'corroborated',
      operationalStatus: 'active',
    },
  }));
  assert.equal(res2.syncedCount, 1);
  assert.equal(res2.remainingCount, 0);
  assert.equal(res2.reconciled[0].evidenceStatus, 'corroborated');

  const log = await manager.loadReconciled();
  assert.equal(log.length, 2);
});

test('concurrent sync calls share in-flight lock and never double-submit', async () => {
  const storage = createMemoryStorage();
  const manager = createOfflineReportQueueManager(storage);
  await manager.enqueue({
    clientReportId: 'cid-lock',
    lat: 19.1197,
    lng: 72.8464,
    locationName: 'Andheri Subway',
    reportedDepthCm: 40,
    description: 'Deep underpass',
    vehicleStuck: true,
  });

  let callCount = 0;
  const submitSlow = async () => {
    callCount += 1;
    await new Promise((r) => setTimeout(r, 25));
    return {
      deduplicated: false,
      report: { id: 'srv-lock', evidenceStatus: 'reported', operationalStatus: 'active' },
    };
  };

  const [a, b] = await Promise.all([manager.sync(submitSlow), manager.sync(submitSlow)]);
  assert.equal(callCount, 1);
  assert.equal(a.syncedCount, 1);
  assert.equal(b.syncedCount, 1);
});

test('HTTP 409 duplicate conflict reconciles cleanly while 5xx retains queued report with error state', async () => {
  const storage = createMemoryStorage();
  const manager = createOfflineReportQueueManager(storage);
  await manager.enqueue({
    clientReportId: 'cid-dup-409',
    lat: 19.0434,
    lng: 72.8617,
    locationName: 'Sion Circle',
    reportedDepthCm: 25,
    description: 'Duplicate retry test',
    vehicleStuck: false,
  });
  await manager.enqueue({
    clientReportId: 'cid-fail-503',
    lat: 19.0076,
    lng: 72.8424,
    locationName: 'Hindmata',
    reportedDepthCm: 35,
    description: 'Server unavailable test',
    vehicleStuck: false,
  });

  const outcome = await manager.sync(async (payload) => {
    if (payload.clientReportId === 'cid-dup-409') {
      throw new Error('HTTP 409');
    }
    throw new Error('HTTP 503');
  });

  assert.equal(outcome.syncedCount, 1);
  assert.equal(outcome.remainingCount, 1);
  const rem = await manager.loadQueue();
  assert.equal(rem[0].clientReportId, 'cid-fail-503');
  assert.equal(rem[0].lastError, 'HTTP 503');
});
