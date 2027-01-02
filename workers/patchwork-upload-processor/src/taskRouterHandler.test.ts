import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleGetTasks, type TaskRouterEnv } from './taskRouterHandler';

const TEST_ENV: TaskRouterEnv = {
  SUPABASE_URL: 'https://test-project.supabase.co',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_SERVICE_KEY: 'test-service-key',
};

const CORS = { 'Access-Control-Allow-Origin': '*' };

describe('handleGetTasks', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('rejects non-GET requests with 405', async () => {
    const req = new Request('https://patchwork-api.sunshade.icu/api/tasks?bbox=-80,35,-79,36', {
      method: 'POST',
    });
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    expect(res.status).toBe(405);
  });

  it('returns 400 when neither bbox nor lat/lng are provided', async () => {
    const req = new Request('https://patchwork-api.sunshade.icu/api/tasks');
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    expect(res.status).toBe(400);
  });

  it('returns 400 for malformed bbox', async () => {
    const req = new Request('https://patchwork-api.sunshade.icu/api/tasks?bbox=-80,37,-79,36');
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    expect(res.status).toBe(400);
  });

  it('calls patchwork.get_tasks_in_bbox and returns open tasks', async () => {
    const mockTasks = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        node_id: '22222222-2222-4222-8222-222222222222',
        task_type: 'AUDIT_VERIFY',
        urgency: 'HIGH',
        status: 'open',
        claimed_by: null,
        created_at: '2027-01-02T00:00:00Z',
        latitude: 35.78,
        longitude: -78.64,
        h3_index: '8a2a1072b59ffff',
        decay_state: 'red',
        distance_meters: 145.5,
      },
    ];

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(mockTasks), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = new Request('https://patchwork-api.sunshade.icu/api/tasks?bbox=-78.7,35.7,-78.6,35.8&limit=50');
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    const body = (await res.json()) as { tasks: unknown[]; bbox: Record<string, number> };

    expect(res.status).toBe(200);
    expect(body.tasks).toEqual(mockTasks);
    expect(body.bbox).toEqual({ west: -78.7, south: 35.7, east: -78.6, north: 35.8 });
    expect(fetchMock).toHaveBeenCalledWith(
      'https://test-project.supabase.co/rest/v1/rpc/get_tasks_in_bbox',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Accept-Profile': 'patchwork',
          'Content-Profile': 'patchwork',
        }),
        body: JSON.stringify({
          p_west: -78.7,
          p_south: 35.7,
          p_east: -78.6,
          p_north: 35.8,
          p_limit: 50,
        }),
      })
    );
  });

  it('calls patchwork.get_nearby_tasks when lat/lng are provided and clamps radius', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const req = new Request(
      'https://patchwork-api.sunshade.icu/api/tasks?lat=35.78&lng=-78.64&radius_meters=999999'
    );
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    const body = (await res.json()) as { tasks: unknown[]; radius_meters: number };

    expect(res.status).toBe(200);
    expect(body.tasks).toEqual([]);
    expect(body.radius_meters).toBe(50000);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://test-project.supabase.co/rest/v1/rpc/get_nearby_tasks',
      expect.objectContaining({
        body: JSON.stringify({ lat: 35.78, lng: -78.64, radius_meters: 50000 }),
      })
    );
  });

  it('returns 502 when Supabase RPC fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response('boom', { status: 500 })
    ) as unknown as typeof fetch;

    const req = new Request('https://patchwork-api.sunshade.icu/api/tasks?bbox=-78.7,35.7,-78.6,35.8');
    const res = await handleGetTasks(req, TEST_ENV, CORS);
    expect(res.status).toBe(502);
  });
});
