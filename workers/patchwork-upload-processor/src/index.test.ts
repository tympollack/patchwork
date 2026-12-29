/**
 * index.test.ts
 *
 * Comprehensive unit tests for the Unified Cloudflare Worker (PTW-11):
 * - HTTP Fetch Handler (health check, JWT auth, R2 S3-presigned PUT URL, cron webhooks)
 * - Cloudflare Queues Consumer (R2 staging fetch, SHA-256 hash, R2 prod copy, H3 index, Supabase upsert, staging cleanup)
 * - Cloudflare Scheduled Cron Triggers (bounty-trigger at 00:05 UTC, archive-nodes at 00:10 UTC)
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';

const mockGetSignedUrl = vi.fn();
vi.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: (...args: unknown[]) => mockGetSignedUrl(...args),
}));

vi.mock('@aws-sdk/client-s3', () => ({
  S3Client: vi.fn().mockImplementation(function () {
    return {};
  }),
  PutObjectCommand: vi.fn().mockImplementation(function (args: unknown) {
    return args;
  }),
}));

import worker, { executeBountyTrigger, executeArchiveNodes } from './index';

const UPLOAD_ID = 'e171a48f-847c-48fb-8103-8a11ee5c721f';
const KEY = `ports/${UPLOAD_ID}.jpg`;
const IMAGE_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

function makeEnv(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    R2_STAGING: {
      get: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    R2_PRODUCTION: {
      put: vi.fn().mockResolvedValue(undefined),
    },
    SUPABASE_URL: 'https://test.supabase.co',
    SUPABASE_SERVICE_KEY: 'test-service-key',
    R2_ACCOUNT_ID: 'test-account-id',
    R2_ACCESS_KEY_ID: 'test-access-key',
    R2_SECRET_ACCESS_KEY: 'test-secret',
    R2_BUCKET_NAME: 'patchwork-ports-stag',
    CRON_SECRET: 'test-cron-secret',
    WEBHOOK_URL: 'https://api.patchwork.org/webhook/critter-bounty',
    ALLOWED_ORIGINS: '*',
    ...overrides,
  };
}

function makeMessage(overrides: Record<string, unknown> = {}) {
  return {
    body: {
      action: 'PutObject',
      object: {
        key: KEY,
        size: IMAGE_BYTES.byteLength,
        etag: 'mock-etag-abc',
      },
      account: 'test-account',
      bucket: 'patchwork-ports-stag',
    },
    ack: vi.fn(),
    retry: vi.fn(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. HTTP Fetch Handler Tests (PTW-11)
// ---------------------------------------------------------------------------
describe('Worker HTTP Fetch Handler (worker.fetch)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('GET /health returns 200 with canonical @digitalcanopy/health payload and database check', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
    }));

    const req = new Request('https://worker.test/health');
    const env = makeEnv({ ENVIRONMENT: 'staging' });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('no-store');
    const body = (await res.json()) as any;
    expect(body.status).toBe('healthy');
    expect(body.appId).toBe('patchwork-upload-processor');
    expect(body.timestamp).toBeDefined();
    expect(body.build?.environment).toBe('staging');
    expect(body.checks?.database?.status).toBe('up');
    expect(body.dependencies?.digitalCanopy?.['@digitalcanopy/health']).toBeDefined();
  });

  it('GET /api/health returns canonical @digitalcanopy/health telemetry and degraded when Supabase is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')));

    const req = new Request('https://worker.test/api/health');
    const env = makeEnv({ ENVIRONMENT: 'production' });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.status).toBe('degraded');
    expect(body.appId).toBe('patchwork-upload-processor');
    expect(body.build?.environment).toBe('production');
    expect(body.checks?.database?.status).toBe('down');
  });

  it('OPTIONS returns 204 with CORS headers', async () => {
    const req = new Request('https://worker.test/api/ports/request-upload', { method: 'OPTIONS' });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('POST /api/ports/request-upload returns 401 when Authorization header is missing', async () => {
    const req = new Request('https://worker.test/api/ports/request-upload', { method: 'POST' });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(401);
    const body = (await res.json()) as any;
    expect(body.error).toContain('Authorization');
  });

  it('POST /api/ports/request-upload returns 401 when Supabase token verification fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'Invalid token' }),
    }));

    const req = new Request('https://worker.test/api/ports/request-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer invalid-token' },
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(401);
  });

  it('POST /api/ports/request-upload returns 200 with presigned PUT URL and upload payload', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'usr-123' }),
    }));

    mockGetSignedUrl.mockResolvedValue(
      'https://patchwork-ports-stag.test-account-id.r2.cloudflarestorage.com/ports/test.jpg?X-Amz-Signature=abc'
    );

    const req = new Request('https://worker.test/api/ports/request-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt-token' },
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);
    const body = (await res.json()) as any;

    expect(res.status).toBe(200);
    expect(body.upload_id).toBeDefined();
    expect(body.presigned_url).toContain('r2.cloudflarestorage.com');
    expect(body.method).toBe('PUT');
    expect(body.object_key).toMatch(/^ports\/[0-9a-f-]+\.jpg$/);
    expect(body.required_headers['Content-Type']).toBe('image/jpeg');
    expect(body.expires_in_seconds).toBe(900);
    expect(body.attestation_status).toBe('mock_success');
  });

  it('POST /api/ports/request-upload rejects with 403 when REQUIRE_HARDWARE_ATTESTATION is true and attestation header is missing or invalid', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'usr-123' }),
    }));

    const req = new Request('https://worker.test/api/ports/request-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt-token' },
    });
    const env = makeEnv({ REQUIRE_HARDWARE_ATTESTATION: 'true' });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(403);
    const body = (await res.json()) as any;
    expect(body.error).toContain('Hardware attestation');
  });

  it('POST /api/ports/request-upload accepts with verified attestation when token is provided', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'usr-123' }),
    }));

    mockGetSignedUrl.mockResolvedValue(
      'https://patchwork-ports-stag.test-account-id.r2.cloudflarestorage.com/ports/test.jpg?X-Amz-Signature=abc'
    );

    const req = new Request('https://worker.test/api/ports/request-upload', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer valid-jwt-token',
        'x-device-attestation': 'valid-device-proof-abc',
      },
    });
    const env = makeEnv({ REQUIRE_HARDWARE_ATTESTATION: 'true' });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.attestation_status).toBe('verified');
  });

  it('POST /api/cron/bounty-trigger rejects without Bearer CRON_SECRET', async () => {
    const req = new Request('https://worker.test/api/cron/bounty-trigger', { method: 'POST' });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);
    expect(res.status).toBe(401);
  });

  it('POST /api/cron/bounty-trigger executes successfully when authorized', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }));

    const req = new Request('https://worker.test/api/cron/bounty-trigger', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.job).toBe('bounty-trigger');
  });

  it('POST /api/cron/archive-nodes executes successfully when authorized', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: 'node-archived-1' }],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }));

    const req = new Request('https://worker.test/api/cron/archive-nodes', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.job).toBe('archive-nodes');
    expect(body.archived).toBe(1);
  });

  it('GET /api/nodes returns 400 when bounding box query parameters are missing or invalid', async () => {
    const req = new Request('https://worker.test/api/nodes?min_lat=abc', { method: 'GET' });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toMatch(/parameters|bounding box/i);
  });

  it('GET /api/nodes returns 200 with bounding box nodes from Supabase', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              node_id: 'node-box-1',
              latitude: 40.7128,
              longitude: -74.006,
              status: 'verified',
              sync_status: 'synced',
              image_key: 'ports/prod/box-1.jpg',
              h3_index: '8a2a1072b59ffff',
              created_at: '2026-09-25T00:00:00.000Z',
            },
          ],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }));

    const req = new Request('https://worker.test/api/nodes?min_lat=40.0&min_lng=-75.0&max_lat=41.0&max_lng=-73.0', { method: 'GET' });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.nodes).toHaveLength(1);
    expect(body.nodes[0].id).toBe('node-box-1');
    expect(body.nodes[0].latitude).toBe(40.7128);
  });

  it('POST /api/nodes returns 400 when coordinates are missing or non-numeric', async () => {
    const req = new Request('https://worker.test/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: 'bad-coord-node' }),
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error).toContain('Valid latitude and longitude');
  });

  it('POST /api/nodes successfully persists report and returns 201', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, opts?: any) => {
      if (url.includes('/rest/v1/nodes') && opts?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 201,
          json: async () => [{ node_id: 'mobile-report-101' }],
        });
      }
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const req = new Request('https://worker.test/api/nodes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: 'mobile-report-101',
        latitude: 39.0501,
        longitude: -84.1915,
        status: 'pending_sync',
      }),
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.success).toBe(true);
    expect(body.node_id).toBe('mobile-report-101');
    const postCall = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(JSON.parse(postCall![1].body).sync_status).toBe('synced');
    expect(postCall![1].headers.Prefer).toBe('resolution=ignore-duplicates');
  });

  it('POST /api/nodes rejects attempts to overwrite a report owned by another verifier', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/v1/user')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 'attacker-user' }),
        });
      }
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: 'victim-node-1', user_id: 'victim-user', status: 'awaiting_verification' }],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }));

    const req = new Request('https://worker.test/api/nodes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer attacker-jwt',
      },
      body: JSON.stringify({
        node_id: 'victim-node-1',
        latitude: 39.0501,
        longitude: -84.1915,
      }),
    });
    const res = await worker.fetch(req, makeEnv() as any);
    expect(res.status).toBe(403);
  });

  it('POST /api/storage/request-upload returns 200 with legacy response shape and Warning header', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: 'usr-123' }),
    }));

    mockGetSignedUrl.mockResolvedValue(
      'https://patchwork-ports-stag.test-account-id.r2.cloudflarestorage.com/ports/test.jpg?X-Amz-Signature=abc'
    );

    const req = new Request('https://worker.test/api/storage/request-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer valid-jwt-token' },
    });
    const env = makeEnv();
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    expect(res.headers.get('Warning')).toContain('Deprecated');
    const body = (await res.json()) as any;
    expect(body.upload_id).toBeDefined();
    expect(body.object_path).toBeDefined();
    expect(body.object_key).toBeDefined();
  });

  it('OPTIONS respects ALLOWED_ORIGINS whitelist', async () => {
    const env = makeEnv({ ALLOWED_ORIGINS: 'https://patchwork.app,http://localhost:8081' });
    const req = new Request('https://worker.test/api/ports/request-upload', {
      method: 'OPTIONS',
      headers: { Origin: 'http://localhost:8081' },
    });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:8081');
  });

  it('OPTIONS restricts to safe whitelist when ALLOWED_ORIGINS is unset', async () => {
    const env = makeEnv({ ALLOWED_ORIGINS: undefined });
    const req = new Request('https://worker.test/api/nodes?min_lat=40.0&min_lng=-75.0&max_lat=41.0&max_lng=-73.0', {
      method: 'OPTIONS',
      headers: { Origin: 'https://patchwork-stag.sunshade.icu' },
    });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://patchwork-stag.sunshade.icu');
  });

  it('POST /api/cron/bounty-trigger returns skipped message when WEBHOOK_URL is not set', async () => {
    const req = new Request('https://worker.test/api/cron/bounty-trigger', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    const env = makeEnv({ WEBHOOK_URL: undefined });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.skipped).toContain('WEBHOOK_URL');
  });

  it('POST /api/cron/bounty-trigger returns skipped message when WEBHOOK_URL contains .local placeholder', async () => {
    const req = new Request('https://worker.test/api/cron/bounty-trigger', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    });
    const env = makeEnv({ WEBHOOK_URL: 'https://api.patchwork.local/webhook/critter-bounty' });
    const res = await worker.fetch(req, env as any);

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.skipped).toContain('placeholder');
  });
});

// ---------------------------------------------------------------------------
// 2. Cloudflare Queues Consumer Tests (worker.queue)
// ---------------------------------------------------------------------------
describe('Worker Queue Consumer (worker.queue)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('happy path: fetches staging, hashes, copies to prod, upserts Supabase, deletes staging, acks', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(IMAGE_BYTES.buffer),
    });

    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/rest/v1/nodes?node_id=eq.')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: UPLOAD_ID, status: 'pending', latitude: 40.7128, longitude: -74.006 }],
          text: async () => '',
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        text: async () => '',
        json: async () => ({}),
      });
    }));

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(env.R2_STAGING.get).toHaveBeenCalledWith(KEY);
    expect(env.R2_PRODUCTION.put).toHaveBeenCalledWith(
      `ports/prod/${UPLOAD_ID}.jpg`,
      IMAGE_BYTES.buffer,
      expect.objectContaining({ httpMetadata: { contentType: 'image/jpeg' } })
    );
    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
    expect(msg.ack).toHaveBeenCalledTimes(1);
    expect(msg.retry).not.toHaveBeenCalled();
  });

  it('discards unverified staging uploads when no pending node exists', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(IMAGE_BYTES.buffer),
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [],
      text: async () => '',
    }));

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
    expect(env.R2_PRODUCTION.put).not.toHaveBeenCalled();
    expect(msg.ack).toHaveBeenCalledTimes(1);
  });

  it('rejects and deletes uploads exceeding max size limit (25MB)', async () => {
    const env = makeEnv();
    const oversizedBuffer = new Uint8Array(26 * 1024 * 1024);
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(oversizedBuffer.buffer),
    });

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
    expect(env.R2_PRODUCTION.put).not.toHaveBeenCalled();
    expect(msg.ack).toHaveBeenCalledTimes(1);
  });

  it('rejects and deletes non-JPEG uploads', async () => {
    const env = makeEnv();
    const nonJpegBuffer = new Uint8Array([0x89, 0x50, 0x4e, 0x47]); // PNG header
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(nonJpegBuffer.buffer),
    });

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
    expect(env.R2_PRODUCTION.put).not.toHaveBeenCalled();
    expect(msg.ack).toHaveBeenCalledTimes(1);
  });

  it('preserves verified status on retry without reverting to awaiting_verification', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(IMAGE_BYTES.buffer),
    });

    let upsertPayload: any = null;
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, opts?: any) => {
      if (url.includes('/rest/v1/nodes?node_id=eq.')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: UPLOAD_ID, status: 'verified', latitude: 40.7128, longitude: -74.006 }],
          text: async () => '',
        });
      }
      if (opts?.method === 'POST') {
        upsertPayload = JSON.parse(opts.body);
        return Promise.resolve({ ok: true, status: 200, text: async () => '' });
      }
      return Promise.resolve({ ok: true, status: 200 });
    }));

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(upsertPayload).toBeDefined();
    expect(upsertPayload.status).toBe('verified');
    expect(msg.ack).toHaveBeenCalledTimes(1);
  });

  it('skips events from mismatched buckets', async () => {
    const env = makeEnv();
    const msg = makeMessage({
      body: {
        action: 'PutObject',
        object: { key: KEY, size: IMAGE_BYTES.byteLength, etag: 'x' },
        account: 'test',
        bucket: 'some-other-bucket',
      },
    });
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(msg.ack).toHaveBeenCalledTimes(1);
    expect(env.R2_STAGING.get).not.toHaveBeenCalled();
  });

  it('nacks (retries) when staging object is missing', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue(null);

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(msg.retry).toHaveBeenCalledTimes(1);
    expect(msg.ack).not.toHaveBeenCalled();
    expect(env.R2_STAGING.delete).not.toHaveBeenCalled();
  });

  it('nacks when Supabase upsert fails', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(IMAGE_BYTES.buffer),
    });

    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.includes('/rest/v1/nodes?node_id=eq.')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: UPLOAD_ID, status: 'pending', latitude: 40.7128, longitude: -74.006 }],
          text: async () => '',
        });
      }
      return Promise.resolve({
        ok: false,
        status: 500,
        text: async () => 'Internal Server Error',
      });
    }));

    const msg = makeMessage();
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(msg.retry).toHaveBeenCalledTimes(1);
    expect(msg.ack).not.toHaveBeenCalled();
    expect(env.R2_STAGING.delete).not.toHaveBeenCalled();
  });

  it('retries without deleting staging when status promotion PATCH fails after metadata PATCH succeeds', async () => {
    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: vi.fn().mockResolvedValue(IMAGE_BYTES.buffer),
    });

    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      if (method === 'GET' && url.includes('/rest/v1/nodes?node_id=eq.')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: UPLOAD_ID, status: 'pending', latitude: 40.7128, longitude: -74.006 }],
          text: async () => '',
        });
      }
      if (method === 'PATCH' && url.includes('status=eq.pending')) {
        return Promise.resolve({
          ok: false,
          status: 503,
          text: async () => 'Service Unavailable',
        });
      }
      if (method === 'PATCH') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [],
          text: async () => '',
        });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => '' });
    }));

    const msg = makeMessage();
    await worker.queue({ messages: [msg] } as any, env as any);

    expect(msg.retry).toHaveBeenCalledTimes(1);
    expect(msg.ack).not.toHaveBeenCalled();
    expect(env.R2_STAGING.delete).not.toHaveBeenCalled();
  });

  it('acks and skips non-create events', async () => {
    const env = makeEnv();
    const msg = makeMessage({
      body: {
        action: 'DeleteObject',
        object: { key: KEY, size: 0, etag: '' },
        account: 'test',
        bucket: 'stag',
      },
    });
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(msg.ack).toHaveBeenCalledTimes(1);
    expect(env.R2_STAGING.get).not.toHaveBeenCalled();
  });

  it('acks and skips unrecognised key patterns', async () => {
    const env = makeEnv();
    const msg = makeMessage({
      body: {
        action: 'PutObject',
        object: { key: 'invalid/format.txt', size: 10, etag: 'x' },
        account: 'test',
        bucket: 'stag',
      },
    });
    const batch = { messages: [msg] };

    await worker.queue(batch as any, env as any);

    expect(msg.ack).toHaveBeenCalledTimes(1);
    expect(env.R2_STAGING.get).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// 3. Native Scheduled Cron Trigger Tests (worker.scheduled)
// ---------------------------------------------------------------------------
describe('Worker Scheduled Handler (worker.scheduled)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const env = makeEnv();

  it('triggers bounty-trigger for cron 5 0 * * * and executes webhook & patch', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string, options: any) => {
      if (url.includes('/rest/v1/nodes') && !options?.method) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              node_id: 'bounty-node-1',
              latitude: 40.7128,
              longitude: -74.006,
              h3_index: '8a2a1072b59ffff',
            },
          ],
        });
      }
      if (url.includes('/webhook/critter-bounty')) {
        return Promise.resolve({ ok: true, status: 200 });
      }
      if (url.includes('/rest/v1/nodes') && options?.method === 'PATCH') {
        return Promise.resolve({ ok: true, status: 200 });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    let waitedPromise: Promise<any> | null = null;
    const ctx = {
      waitUntil: vi.fn((p: Promise<any>) => {
        waitedPromise = p;
      }),
    };
    const event = { cron: '5 0 * * *', type: 'scheduled', scheduledTime: Date.now() };

    await worker.scheduled(event as any, env as any, ctx as any);
    expect(ctx.waitUntil).toHaveBeenCalledTimes(1);

    const result = await waitedPromise;
    expect(result).toEqual({ ok: true, job: 'bounty-trigger', triggered: 1, failed: 0 });

    const webhookCall = fetchMock.mock.calls.find((c) => c[0].includes('/webhook/critter-bounty'));
    expect(webhookCall).toBeDefined();
    expect(JSON.parse(webhookCall![1].body)).toEqual({
      node_id: 'bounty-node-1',
      h3_index: '8a2a1072b59ffff',
      latitude: 40.7128,
      longitude: -74.006,
    });
  });

  it('triggers archive-nodes for cron 10 0 * * * and executes patch', async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/rest/v1/nodes')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [{ node_id: 'archived-node-1' }],
        });
      }
      return Promise.resolve({ ok: true, status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    let waitedPromise: Promise<any> | null = null;
    const ctx = {
      waitUntil: vi.fn((p: Promise<any>) => {
        waitedPromise = p;
      }),
    };
    const event = { cron: '10 0 * * *', type: 'scheduled', scheduledTime: Date.now() };

    await worker.scheduled(event as any, env as any, ctx as any);
    expect(ctx.waitUntil).toHaveBeenCalledTimes(1);

    const result = await waitedPromise;
    expect(result).toEqual({ ok: true, job: 'archive-nodes', archived: 1 });
  });
});

// ---------------------------------------------------------------------------
// 4. Edge Image Transformations (PTW-10)
// ---------------------------------------------------------------------------
describe('GET /api/nodes Edge Image Transformations & Media Gating (PTW-10 / SEC)', () => {
  it('returns Cloudflare /cdn-cgi/image/ URLs for authenticated owner awaiting_verification nodes', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/v1/user')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ id: 'usr-123' }),
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => [
          {
            node_id: 'node-img-1',
            user_id: 'usr-123',
            latitude: 39.05,
            longitude: -84.19,
            status: 'awaiting_verification',
            sync_status: 'synced',
            image_key: 'ports/prod/node-img-1.jpg',
            h3_index: '8a2a1072b59ffff',
            created_at: '2026-12-15T00:00:00.000Z',
          },
        ],
      });
    }));

    const req = new Request('https://worker.test/api/nodes?min_lat=38&min_lng=-85&max_lat=40&max_lng=-83', {
      headers: { Authorization: 'Bearer valid-jwt-token' },
    });
    const env = makeEnv({
      R2_PUBLIC_BASE_URL: 'https://ports.patchwork.sunshade.icu/',
      IMAGE_TRANSFORM_ENABLED: 'true',
    });

    const res = await worker.fetch(req, env as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.nodes).toHaveLength(1);
    expect(body.nodes[0].thumbnail_url).toBe(
      'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320,quality=75,format=auto,fit=scale-down/ports/prod/node-img-1.jpg'
    );
    expect(body.nodes[0].image_url).toBe(
      'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=1280,quality=85,format=auto,fit=scale-down/ports/prod/node-img-1.jpg'
    );
  });

  it('withholds unverified photos from unauthenticated public GET /api/nodes callers', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          node_id: 'node-unverified',
          user_id: 'usr-999',
          latitude: 39.05,
          longitude: -84.19,
          status: 'awaiting_verification',
          sync_status: 'synced',
          image_key: 'ports/prod/node-unverified.jpg',
          h3_index: '8a2a1072b59ffff',
          created_at: '2026-12-15T00:00:00.000Z',
        },
        {
          node_id: 'node-verified',
          user_id: 'usr-999',
          latitude: 39.05,
          longitude: -84.19,
          status: 'verified',
          sync_status: 'synced',
          image_key: 'ports/prod/node-verified.jpg',
          h3_index: '8a2a1072b59ffff',
          created_at: '2026-12-15T00:00:00.000Z',
        },
      ],
    });
    vi.stubGlobal('fetch', fetchMock);

    const req = new Request('https://worker.test/api/nodes?min_lat=38&min_lng=-85&max_lat=40&max_lng=-83');
    const env = makeEnv({
      R2_PUBLIC_BASE_URL: 'https://ports.patchwork.sunshade.icu',
      IMAGE_TRANSFORM_ENABLED: 'true',
    });

    const res = await worker.fetch(req, env as any);
    expect(res.status).toBe(200);
    expect(fetchMock.mock.calls[0][0]).toContain('status=eq.verified');
    const body = (await res.json()) as any;
    expect(body.nodes.map((n: any) => n.id)).toEqual(['node-verified']);
    expect(body.nodes[0].image_url).toContain('node-verified.jpg');
  });

  it('supports authenticated GET /api/nodes?mine=true and GET /api/catalog/ads', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => {
      if (url.includes('/auth/v1/user')) {
        return Promise.resolve({ ok: true, status: 200, json: async () => ({ id: 'usr-123' }) });
      }
      if (url.includes('status=eq.verified')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => [
            {
              node_id: 'cat-1',
              latitude: 39.05,
              longitude: -84.19,
              status: 'verified',
              image_key: 'ports/prod/cat-1.jpg',
              h3_index: '8828308281fffff',
              metadata: { inside_school_buffer: true, community_stance: 'Decree Served' },
              created_at: '2026-12-15T00:00:00.000Z',
            },
          ],
        });
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => [
          {
            node_id: 'mine-1',
            user_id: 'usr-123',
            latitude: 39.05,
            longitude: -84.19,
            status: 'awaiting_verification',
            sync_status: 'synced',
            image_key: 'ports/prod/mine-1.jpg',
            h3_index: '8a2a1072b59ffff',
            sha256_hash: 'abc123',
            created_at: '2026-12-15T00:00:00.000Z',
          },
        ],
      });
    }));

    const unauthMine = await worker.fetch(new Request('https://worker.test/api/nodes?mine=true'), makeEnv() as any);
    expect(unauthMine.status).toBe(401);

    const authMine = await worker.fetch(
      new Request('https://worker.test/api/nodes?mine=true', {
        headers: { Authorization: 'Bearer valid-jwt-token' },
      }),
      makeEnv({ R2_PUBLIC_BASE_URL: 'https://ports.patchwork.sunshade.icu' }) as any
    );
    expect(authMine.status).toBe(200);
    const mineBody = (await authMine.json()) as any;
    expect(mineBody.nodes).toHaveLength(1);
    expect(mineBody.nodes[0].id).toBe('mine-1');
    expect(mineBody.nodes[0].thumbnail_url).toContain('mine-1.jpg');

    const catalogRes = await worker.fetch(
      new Request('https://worker.test/api/catalog/ads?buffer_only=true'),
      makeEnv({ R2_PUBLIC_BASE_URL: 'https://ports.patchwork.sunshade.icu' }) as any
    );
    expect(catalogRes.status).toBe(200);
    const catalogBody = (await catalogRes.json()) as any;
    expect(catalogBody.items).toHaveLength(1);
    expect(catalogBody.items[0].id).toBe('cat-1');
    expect(catalogBody.metrics.schoolBufferBreaches).toBe(1);
  });

  it('falls back to raw public R2 URL when IMAGE_TRANSFORM_ENABLED is false and null when base URL is unset', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [
        {
          node_id: 'node-img-2',
          latitude: 39.05,
          longitude: -84.19,
          status: 'verified',
          sync_status: 'synced',
          image_key: 'ports/prod/node-img-2.jpg',
          h3_index: '8a2a1072b59ffff',
          created_at: '2026-12-15T00:00:00.000Z',
        },
      ],
    }));

    const rawRes = await worker.fetch(
      new Request('https://worker.test/api/nodes?min_lat=38&min_lng=-85&max_lat=40&max_lng=-83'),
      makeEnv({ R2_PUBLIC_BASE_URL: 'https://ports.patchwork.sunshade.icu', IMAGE_TRANSFORM_ENABLED: 'false' }) as any
    );
    const rawBody = (await rawRes.json()) as any;
    expect(rawBody.nodes[0].thumbnail_url).toBe('https://ports.patchwork.sunshade.icu/ports/prod/node-img-2.jpg');

    const unsetRes = await worker.fetch(
      new Request('https://worker.test/api/nodes?min_lat=38&min_lng=-85&max_lat=40&max_lng=-83'),
      makeEnv({ R2_PUBLIC_BASE_URL: '' }) as any
    );
    const unsetBody = (await unsetRes.json()) as any;
    expect(unsetBody.nodes[0].thumbnail_url).toBeNull();
    expect(unsetBody.nodes[0].image_url).toBeNull();
  });
});

describe('POST /api/links/shorten proxy (TASK-LNK-DOGFOOD-PATCHWORK)', () => {
  it('forwards valid destination URLs to Links API and rejects invalid destinations', async () => {
    const env = makeEnv();

    const badRes = await worker.fetch(
      new Request('https://worker.test/api/links/shorten', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ destination: 'javascript:alert(1)' }),
      }),
      env as any
    );
    expect(badRes.status).toBe(400);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({
        id: 'lnk_pw_proxy',
        slug: 'pw-proxy',
        short_url: 'https://links.sunshade.icu/pw-proxy/patchwork',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const okRes = await worker.fetch(
      new Request('https://worker.test/api/links/shorten', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination: 'https://patchwork.pages.dev/?node=node-1',
          channel: 'patchwork',
        }),
      }),
      env as any
    );

    expect(okRes.status).toBe(201);
    const body = (await okRes.json()) as any;
    expect(body.short_url).toBe('https://links.sunshade.icu/pw-proxy/patchwork');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://links.sunshade.icu/api/v1/links',
      expect.objectContaining({ method: 'POST' })
    );
  });
});

describe('POST /api/v1/nodes/commit & Hub Bounty Webhook (EPIC-PW-V1-COMPLETION)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects mismatched SHA-256 attestation with 422 and purges staging object', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/v1/user')) {
          return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
        }
        if (url.includes('/rest/v1/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ node_id: UPLOAD_ID, user_id: 'user-123', status: 'pending', latitude: 39.1, longitude: -84.5 }],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );

    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: async () => IMAGE_BYTES.buffer.slice(0),
    });

    const req = new Request('https://worker.test/api/v1/nodes/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify({
        upload_id: UPLOAD_ID,
        object_key: KEY,
        sha256_hash: '0'.repeat(64),
      }),
    });

    const res = await worker.fetch(req, env as any);
    expect(res.status).toBe(422);
    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
  });

  it('accepts matching SHA-256 attestation and emits signed Hub bounty webhook with deterministic idempotencyKey', async () => {
    const hashBuf = await crypto.subtle.digest('SHA-256', IMAGE_BYTES);
    const expectedHex = Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');

    const fetchMock = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/auth/v1/user')) {
        return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
      }
      if (url.includes('/rest/v1/nodes')) {
        return {
          ok: true,
          status: 200,
          json: async () => [{ node_id: UPLOAD_ID, user_id: 'user-123', status: 'pending', latitude: 39.1, longitude: -84.5 }],
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const env = makeEnv({
      HUB_BOUNTY_URL: 'https://hub.sunshade.icu/api/webhooks/patchwork',
      HUB_BOUNTY_WEBHOOK_SECRET: 'super-secret-hmac',
    });
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      arrayBuffer: async () => IMAGE_BYTES.buffer.slice(0),
    });

    const req = new Request('https://worker.test/api/v1/nodes/commit', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid-jwt',
      },
      body: JSON.stringify({
        upload_id: UPLOAD_ID,
        object_key: KEY,
        sha256_hash: expectedHex,
        latitude: 39.1,
        longitude: -84.5,
      }),
    });

    const res = await worker.fetch(req, env as any);
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.ok).toBe(true);
    expect(body.sha256_hash).toBe(expectedHex);

    const hubCall = fetchMock.mock.calls.find(([url]) =>
      String(url).includes('hub.sunshade.icu/api/webhooks/patchwork')
    );
    expect(hubCall).toBeDefined();
    expect(hubCall![1].headers['X-Idempotency-Key']).toBe(`pw:PATCHWORK_NODE_LOGGED:${UPLOAD_ID}:user-123`);
    expect(hubCall![1].headers['X-SunShade-Signature']).toMatch(/^[a-f0-9]{64}$/);
  });

  it('returns 200 idempotently when commit arrives after queue already promoted and deleted staging', async () => {
    const expectedHex = 'a'.repeat(64);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/v1/user')) {
          return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
        }
        if (url.includes('/rest/v1/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                node_id: UPLOAD_ID,
                user_id: 'user-123',
                status: 'awaiting_verification',
                image_key: `ports/prod/${UPLOAD_ID}.jpg`,
                sha256_hash: expectedHex,
                latitude: 39.1,
                longitude: -84.5,
              },
            ],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );

    const env = makeEnv();
    (env.R2_STAGING.get as Mock).mockResolvedValue(null);

    const res = await worker.fetch(
      new Request('https://worker.test/api/v1/nodes/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ upload_id: UPLOAD_ID, object_key: KEY, sha256_hash: expectedHex }),
      }),
      env as any
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.already_promoted).toBe(true);
    expect(body.sha256_hash).toBe(expectedHex);
  });

  it('rejects commit for mismatched upload_id/object_key, missing node, ownerless node, and oversized object before buffering', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/v1/user')) {
          return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
        }
        if (url.includes('/rest/v1/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ node_id: UPLOAD_ID, user_id: null, status: 'pending' }],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );

    const env = makeEnv();

    // 1. Mismatched upload_id vs object_key
    const mismatchRes = await worker.fetch(
      new Request('https://worker.test/api/v1/nodes/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ upload_id: 'other-id', object_key: KEY }),
      }),
      env as any
    );
    expect(mismatchRes.status).toBe(400);

    // 2. Ownerless node rejected
    const ownerlessRes = await worker.fetch(
      new Request('https://worker.test/api/v1/nodes/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ upload_id: UPLOAD_ID, object_key: KEY }),
      }),
      env as any
    );
    expect(ownerlessRes.status).toBe(403);

    // 3. Oversized object rejected before arrayBuffer()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/v1/user')) {
          return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
        }
        if (url.includes('/rest/v1/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ node_id: UPLOAD_ID, user_id: 'user-123', status: 'pending' }],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );
    const arrayBufferSpy = vi.fn();
    (env.R2_STAGING.get as Mock).mockResolvedValue({
      size: 26 * 1024 * 1024,
      arrayBuffer: arrayBufferSpy,
    });

    const largeRes = await worker.fetch(
      new Request('https://worker.test/api/v1/nodes/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ upload_id: UPLOAD_ID, object_key: KEY }),
      }),
      env as any
    );
    expect(largeRes.status).toBe(413);
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
  });

  it('requires valid sha256_hash on POST /api/v1/uploads/presign and rejects mismatches in queue consumer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/auth/v1/user')) {
          return { ok: true, status: 200, json: async () => ({ id: 'user-123' }) };
        }
        if (url.includes('/rest/v1/nodes')) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                node_id: UPLOAD_ID,
                user_id: 'user-123',
                status: 'pending',
                sha256_hash: 'f'.repeat(64),
                latitude: 39.1,
                longitude: -84.5,
              },
            ],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      })
    );

    const env = makeEnv();
    const badPresign = await worker.fetch(
      new Request('https://worker.test/api/v1/uploads/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-jwt' },
        body: JSON.stringify({ latitude: 39.1, longitude: -84.5 }),
      }),
      env as any
    );
    expect(badPresign.status).toBe(400);

    (env.R2_STAGING.get as Mock).mockResolvedValue({
      size: IMAGE_BYTES.byteLength,
      arrayBuffer: async () => IMAGE_BYTES.buffer.slice(0),
    });
    const msg = makeMessage();
    await worker.queue({ messages: [msg] } as any, env as any);
    expect(env.R2_PRODUCTION.put).not.toHaveBeenCalled();
    expect(env.R2_STAGING.delete).toHaveBeenCalledWith(KEY);
    expect(msg.ack).toHaveBeenCalled();
  });
});
