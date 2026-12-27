import {
  computeBackoffDelayMs,
  createMemoryQueueStorage,
  enqueueGhostNode,
  flushGhostNodeQueue,
} from '../ghostNodeQueue';

describe('ghostNodeQueue', () => {
  it('persists offline captures in FIFO order and flushes cleanly when network restores', async () => {
    const storage = createMemoryQueueStorage();
    await enqueueGhostNode(storage, {
      id: 'n1',
      latitude: 39.1,
      longitude: -84.5,
      capturedAtIso: '2026-12-27T08:00:00.000Z',
      sha256Hash: 'a'.repeat(64),
    });
    await enqueueGhostNode(storage, {
      id: 'n2',
      latitude: 39.11,
      longitude: -84.51,
      capturedAtIso: '2026-12-27T08:01:00.000Z',
      sha256Hash: 'b'.repeat(64),
    });

    const callOrder: string[] = [];
    const fetchMock = jest.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/v1/uploads/presign')) {
        const body = JSON.parse(String(init?.body));
        callOrder.push(`presign:${body.sha256_hash[0]}`);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            upload_id: `u-${body.sha256_hash[0]}`,
            presigned_url: `https://r2.test/put/${body.sha256_hash[0]}`,
            object_key: `ports/u-${body.sha256_hash[0]}.jpg`,
          }),
        } as unknown as Response;
      }
      if (url.includes('r2.test/put/')) {
        return { ok: true, status: 200 } as unknown as Response;
      }
      if (url.includes('/api/v1/nodes/commit')) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response;
      }
      return { ok: false, status: 404 } as unknown as Response;
    }) as unknown as typeof fetch;

    const result = await flushGhostNodeQueue({
      apiBase: 'https://patchwork-api.sunshade.icu',
      storage,
      authToken: 'jwt-token',
      fetchFn: fetchMock,
      nowMs: () => 10_000,
    });

    expect(result.synced).toEqual(['n1', 'n2']);
    expect(result.retained).toHaveLength(0);
    expect(callOrder).toEqual(['presign:a', 'presign:b']);
    expect(await storage.load()).toHaveLength(0);
  });

  it('retains items with exponential backoff on HTTP 500 without dropping them', async () => {
    const storage = createMemoryQueueStorage();
    await enqueueGhostNode(storage, {
      id: 'retry-node',
      latitude: 39.1,
      longitude: -84.5,
      capturedAtIso: '2026-12-27T08:00:00.000Z',
      sha256Hash: 'c'.repeat(64),
    });

    const fetch500 = jest.fn(async () => ({ ok: false, status: 500 } as unknown as Response));

    const firstAttempt = await flushGhostNodeQueue({
      apiBase: 'https://patchwork-api.sunshade.icu',
      storage,
      fetchFn: fetch500,
      nowMs: () => 1000,
      baseBackoffMs: 1000,
    });

    expect(firstAttempt.synced).toEqual([]);
    expect(firstAttempt.retained).toHaveLength(1);
    expect(firstAttempt.retained[0].attempts).toBe(1);
    expect(firstAttempt.retained[0].nextRetryAt).toBe(2000);
    expect(firstAttempt.failedAttempts[0].status).toBe(500);

    // Calling before nextRetryAt skips network request and keeps item intact
    const skipped = await flushGhostNodeQueue({
      apiBase: 'https://patchwork-api.sunshade.icu',
      storage,
      fetchFn: fetch500,
      nowMs: () => 1500,
    });
    expect(fetch500).toHaveBeenCalledTimes(1);
    expect(skipped.retained).toHaveLength(1);

    // Verify exponential backoff growth
    expect(computeBackoffDelayMs(1, 1000)).toBe(1000);
    expect(computeBackoffDelayMs(2, 1000)).toBe(2000);
    expect(computeBackoffDelayMs(3, 1000)).toBe(4000);
  });
});
