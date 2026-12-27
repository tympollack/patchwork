/**
 * Offline-first Ghost Node Sync Queue.
 *
 * Persists captured hazard reports in FIFO order when offline and flushes them
 * to `/api/v1/uploads/presign` -> direct R2 PUT -> `/api/v1/nodes/commit` with
 * exponential backoff on transient 5xx/network errors without dropping items.
 */

export interface QueuedGhostNode {
  id: string;
  latitude: number;
  longitude: number;
  capturedAtIso: string;
  sha256Hash: string;
  category?: string;
  imageUri?: string;
  imageMimeType?: string;
  attempts: number;
  nextRetryAt: number;
  lastError?: string | null;
}

export interface GhostNodeQueueStorage {
  load(): Promise<QueuedGhostNode[]>;
  save(items: QueuedGhostNode[]): Promise<void>;
}

export function createMemoryQueueStorage(initial: QueuedGhostNode[] = []): GhostNodeQueueStorage {
  let state = initial.map((item) => ({ ...item }));
  return {
    async load() {
      return state.map((item) => ({ ...item }));
    },
    async save(items) {
      state = items.map((item) => ({ ...item }));
    },
  };
}

export interface FlushGhostNodeQueueOptions {
  apiBase: string;
  storage: GhostNodeQueueStorage;
  authToken?: string | null;
  fetchFn?: typeof fetch;
  readImageBlob?: (item: QueuedGhostNode) => Promise<Blob | Uint8Array>;
  nowMs?: () => number;
  baseBackoffMs?: number;
  maxAttempts?: number;
}

export interface FlushGhostNodeQueueResult {
  synced: string[];
  retained: QueuedGhostNode[];
  failedAttempts: Array<{ id: string; error: string; status?: number }>;
}

export function computeBackoffDelayMs(attempt: number, baseBackoffMs: number = 1000): number {
  const clamped = Math.max(0, attempt - 1);
  return Math.min(60_000, baseBackoffMs * Math.pow(2, clamped));
}

export async function enqueueGhostNode(
  storage: GhostNodeQueueStorage,
  entry: Omit<QueuedGhostNode, 'attempts' | 'nextRetryAt' | 'lastError'>
): Promise<QueuedGhostNode[]> {
  const current = await storage.load();
  const next: QueuedGhostNode[] = [
    ...current.filter((item) => item.id !== entry.id),
    {
      ...entry,
      attempts: 0,
      nextRetryAt: 0,
      lastError: null,
    },
  ];
  await storage.save(next);
  return next;
}

export async function flushGhostNodeQueue(
  options: FlushGhostNodeQueueOptions
): Promise<FlushGhostNodeQueueResult> {
  const {
    apiBase,
    storage,
    authToken,
    fetchFn = fetch,
    readImageBlob,
    nowMs = () => Date.now(),
    baseBackoffMs = 1000,
    maxAttempts = 8,
  } = options;

  const base = apiBase.trim().replace(/\/+$/, '');
  const items = await storage.load();
  const synced: string[] = [];
  const retained: QueuedGhostNode[] = [];
  const failedAttempts: Array<{ id: string; error: string; status?: number }> = [];

  for (const item of items) {
    const now = nowMs();
    if (item.nextRetryAt > now) {
      retained.push(item);
      continue;
    }

    const authHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    };

    try {
      const presignRes = await fetchFn(`${base}/api/v1/uploads/presign`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          latitude: item.latitude,
          longitude: item.longitude,
          sha256_hash: item.sha256Hash,
          category: item.category,
        }),
      });

      if (!presignRes.ok) {
        throw Object.assign(new Error(`Presign failed: HTTP ${presignRes.status}`), {
          status: presignRes.status,
        });
      }

      const presignData = (await presignRes.json()) as {
        upload_id: string;
        presigned_url: string;
        object_key: string;
        required_headers?: Record<string, string>;
      };

      const bodyData = readImageBlob ? await readImageBlob(item) : new Uint8Array([0xff, 0xd8, 0xff]);
      const putRes = await fetchFn(presignData.presigned_url, {
        method: 'PUT',
        headers: {
          'Content-Type': item.imageMimeType || 'image/jpeg',
          ...(presignData.required_headers || {}),
        },
        body: bodyData as any,
      });

      if (!putRes.ok) {
        throw Object.assign(new Error(`R2 upload failed: HTTP ${putRes.status}`), {
          status: putRes.status,
        });
      }

      const commitRes = await fetchFn(`${base}/api/v1/nodes/commit`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          upload_id: presignData.upload_id,
          object_key: presignData.object_key,
          sha256_hash: item.sha256Hash,
          latitude: item.latitude,
          longitude: item.longitude,
        }),
      });

      if (!commitRes.ok) {
        throw Object.assign(new Error(`Commit failed: HTTP ${commitRes.status}`), {
          status: commitRes.status,
        });
      }

      synced.push(item.id);
    } catch (err: any) {
      const nextAttempt = item.attempts + 1;
      const delayMs = computeBackoffDelayMs(nextAttempt, baseBackoffMs);
      const errorMsg = err instanceof Error ? err.message : String(err);
      const status = typeof err?.status === 'number' ? err.status : undefined;

      // Never drop items on transient/5xx failures — retain with exponential backoff
      const updatedItem: QueuedGhostNode = {
        ...item,
        attempts: Math.min(nextAttempt, maxAttempts),
        nextRetryAt: now + delayMs,
        lastError: errorMsg,
      };
      retained.push(updatedItem);
      failedAttempts.push({ id: item.id, error: errorMsg, status });
    }
  }

  await storage.save(retained);
  return { synced, retained, failedAttempts };
}
