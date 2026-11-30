import type {
  CitizenFloodReport,
  CreateReportPayload,
  EvidenceStatus,
  OperationalStatus,
} from '../../../shared/types';

export interface StorageLike {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export interface QueuedFloodReport {
  clientReportId: string;
  payload: CreateReportPayload;
  queuedAt: string;
  attempts: number;
  nextRetryAtMs?: number;
  lastError?: string;
}

export interface ReconciledReportEntry {
  clientReportId: string;
  serverId: string;
  trackingToken?: string;
  evidenceStatus: EvidenceStatus;
  operationalStatus: OperationalStatus;
  deduplicated: boolean;
  syncedAt: string;
}

export interface SubmitReportSyncResult {
  report: CitizenFloodReport;
  trackingToken?: string;
  deduplicated?: boolean;
}

export interface SyncQueueOutcome {
  syncedCount: number;
  remainingCount: number;
  lastError?: string;
  reconciled: ReconciledReportEntry[];
}

export interface OfflineReportQueueManager {
  loadQueue(): Promise<QueuedFloodReport[]>;
  persistQueue(items: QueuedFloodReport[]): Promise<void>;
  loadReconciled(): Promise<ReconciledReportEntry[]>;
  enqueue(payload: CreateReportPayload): Promise<QueuedFloodReport[]>;
  remove(clientReportId: string): Promise<QueuedFloodReport[]>;
  sync(
    submitFn: (
      payload: CreateReportPayload
    ) => Promise<SubmitReportSyncResult | CitizenFloodReport>,
    opts?: { force?: boolean }
  ): Promise<SyncQueueOutcome>;
}

export const REPORT_QUEUE_KEY: string;
export const RECONCILED_REPORTS_KEY: string;

export function generateClientReportId(): string;
export function computeBackoffMs(attempts: number, baseMs?: number, maxMs?: number): number;
export function createOfflineReportQueueManager(
  storage: StorageLike,
  options?: { now?: () => number; baseBackoffMs?: number; maxBackoffMs?: number }
): OfflineReportQueueManager;
