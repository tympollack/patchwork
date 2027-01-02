import {
  formatBbox,
  formatDistanceMeters,
  formatTaskCategory,
  isValidUuid,
  parseBboxParam,
} from '../tasks';
import { claimMaintenanceTask } from '../../../apps/web/src/actions/claimMaintenanceTask';
import { GET as getTasksRoute } from '../../../apps/web/src/app/api/tasks/route';
import { supabase } from '../../lib/supabase';

describe('task router helpers', () => {
  it('validates and parses WGS84 bounding boxes including antimeridian wrap', () => {
    expect(parseBboxParam('-78.7, 35.7, -78.6, 35.8')).toEqual({
      west: -78.7,
      south: 35.7,
      east: -78.6,
      north: 35.8,
    });
    expect(parseBboxParam('170,-10,-170,10')).toEqual({
      west: 170,
      south: -10,
      east: -170,
      north: 10,
    });
    expect(parseBboxParam('-78.7,36.0,-78.6,35.8')).toBeNull();
    expect(parseBboxParam('-78.7,35.7,-78.7,35.8')).toBeNull();
    expect(parseBboxParam('-190,35,-78,36')).toBeNull();
    expect(parseBboxParam('bad,input')).toBeNull();
  });

  it('formats bbox tuples, distances, categories, and UUIDs', () => {
    expect(formatBbox([-78.7, 35.7, -78.6, 35.8])).toBe('-78.7,35.7,-78.6,35.8');
    expect(formatBbox(null)).toBeNull();
    expect(formatDistanceMeters(420.4)).toBe('420 m');
    expect(formatDistanceMeters(1530)).toBe('1.53 km');
    expect(formatDistanceMeters(null)).toBe('--');
    expect(formatTaskCategory('AUDIT_VERIFY')).toBe('Audit Verify');
    expect(formatTaskCategory('DEBRIS_CLEAR')).toBe('Debris Clear');
    expect(isValidUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
  });
});

describe('claimMaintenanceTask server action', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('rejects invalid UUID without hitting Supabase', async () => {
    const rpcSpy = jest.spyOn(supabase, 'schema');
    const result = await claimMaintenanceTask('bad-id');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/UUID/i);
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('returns error when caller is unauthenticated', async () => {
    jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: null },
      error: null,
    } as never);

    const result = await claimMaintenanceTask('11111111-1111-4111-8111-111111111111');
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Authentication required/i);
  });

  it('claims task atomically via patchwork.claim_maintenance_task RPC', async () => {
    const claimedRow = {
      id: '11111111-1111-4111-8111-111111111111',
      node_id: '22222222-2222-4222-8222-222222222222',
      task_type: 'REPAIR_LOG',
      urgency: 'HIGH',
      status: 'claimed',
      claimed_by: '33333333-3333-4333-8333-333333333333',
      created_at: '2027-01-02T00:00:00Z',
    };

    jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: claimedRow.claimed_by } },
      error: null,
    } as never);

    const rpcMock = jest.fn().mockResolvedValue({ data: claimedRow, error: null });
    jest.spyOn(supabase, 'schema').mockReturnValue({ rpc: rpcMock } as never);

    const result = await claimMaintenanceTask(claimedRow.id);
    expect(result.success).toBe(true);
    expect(result.task?.status).toBe('claimed');
    expect(rpcMock).toHaveBeenCalledWith('claim_maintenance_task', {
      p_task_id: claimedRow.id,
    });
  });

  it('surfaces RPC error when task is already claimed', async () => {
    jest.spyOn(supabase.auth, 'getUser').mockResolvedValue({
      data: { user: { id: '33333333-3333-4333-8333-333333333333' } },
      error: null,
    } as never);
    jest.spyOn(supabase, 'schema').mockReturnValue({
      rpc: jest.fn().mockResolvedValue({ data: null, error: { message: 'Task is already claimed' } }),
    } as never);

    const result = await claimMaintenanceTask('11111111-1111-4111-8111-111111111111');
    expect(result.success).toBe(false);
    expect(result.error).toContain('already claimed');
  });
});

describe('GET /api/tasks route handler', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns 400 when bbox and lat/lng are missing', async () => {
    const res = await getTasksRoute(new Request('https://patchwork-stag.sunshade.icu/api/tasks'));
    expect(res.status).toBe(400);
  });

  it('queries patchwork.get_tasks_in_bbox and returns empty state cleanly', async () => {
    const rpcMock = jest.fn().mockResolvedValue({ data: [], error: null });
    jest.spyOn(supabase, 'schema').mockReturnValue({ rpc: rpcMock } as never);

    const res = await getTasksRoute(
      new Request('https://patchwork-stag.sunshade.icu/api/tasks?bbox=-78.7,35.7,-78.6,35.8')
    );
    const body = (await res.json()) as { tasks: unknown[] };

    expect(res.status).toBe(200);
    expect(body.tasks).toEqual([]);
    expect(rpcMock).toHaveBeenCalledWith('get_tasks_in_bbox', {
      p_west: -78.7,
      p_south: 35.7,
      p_east: -78.6,
      p_north: 35.8,
      p_limit: 200,
    });
  });

  it('queries patchwork.get_nearby_tasks when lat/lng are supplied', async () => {
    const rpcMock = jest.fn().mockResolvedValue({ data: [], error: null });
    jest.spyOn(supabase, 'schema').mockReturnValue({ rpc: rpcMock } as never);

    const res = await getTasksRoute(
      new Request('https://patchwork-stag.sunshade.icu/api/tasks?lat=35.78&lng=-78.64&radius_meters=1200')
    );
    expect(res.status).toBe(200);
    expect(rpcMock).toHaveBeenCalledWith('get_nearby_tasks', {
      lat: 35.78,
      lng: -78.64,
      radius_meters: 1200,
    });
  });
});
