import { describe, it, expect, vi } from 'vitest';
import {
  anonymizeWorkerNodeRef,
  buildWorkerMilestoneIdempotencyKey,
  emitPatchworkCivicMilestone,
} from './achievementEmitter';

describe('worker achievementEmitter', () => {
  it('skips unverified uploads and missing H3 cells', async () => {
    const fetchFn = vi.fn();
    const env = {
      HUB_ACHIEVEMENT_URL: 'https://hub-stag.sunshade.icu/api/webhooks/achievements',
      HUB_ACHIEVEMENT_WEBHOOK_SECRET: 'test-secret',
    };

    const pending = await emitPatchworkCivicMilestone(
      {
        userId: 'user-1',
        action: 'verified_report',
        nodeStatus: 'awaiting_verification',
        nodeId: 'node-1',
        h3Cell: '8828308281fffff',
      },
      env,
      fetchFn as any
    );
    expect(pending.skipped).toBe(true);
    expect(pending.reason).toBe('unverified_status');

    const missingH3 = await emitPatchworkCivicMilestone(
      {
        userId: 'user-1',
        action: 'verified_report',
        nodeStatus: 'verified',
        nodeId: 'node-1',
        h3Cell: null,
      },
      env,
      fetchFn as any
    );
    expect(missingH3.skipped).toBe(true);
    expect(missingH3.reason).toBe('missing_h3_cell');
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('posts HMAC-signed, idempotent, H3-only verified milestone payload', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await emitPatchworkCivicMilestone(
      {
        userId: 'user-99',
        action: 'verified_report',
        nodeStatus: 'verified',
        nodeId: 'raw-node-uuid',
        h3Cell: '8828308281fffff',
        sha256Hash: 'a'.repeat(64),
      },
      {
        HUB_ACHIEVEMENT_URL: 'https://hub-stag.sunshade.icu/api/webhooks/achievements',
        HUB_ACHIEVEMENT_WEBHOOK_SECRET: 'worker-hmac-secret',
      },
      fetchFn as any
    );

    const expectedRef = anonymizeWorkerNodeRef('raw-node-uuid');
    const expectedKey = buildWorkerMilestoneIdempotencyKey(
      'patchwork:first_verified_report',
      'user-99',
      expectedRef
    );

    expect(res.ok).toBe(true);
    expect(res.idempotencyKey).toBe(expectedKey);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const [, init] = fetchFn.mock.calls[0];
    expect(init.headers['X-Idempotency-Key']).toBe(expectedKey);
    expect(init.headers['X-SunShade-Signature']).toMatch(/^[a-f0-9]{64}$/);

    const body = JSON.parse(init.body);
    expect(body.achievement_id).toBe('patchwork:first_verified_report');
    expect(body.domain).toBe('civic_verification');
    expect(body.gamified).toBe(false);
    expect(body.server_verified).toBe(true);
    expect(body.context.h3_cell).toBe('8828308281fffff');
    expect(body.context.node_ref).toBe(expectedRef);
    expect(init.body).not.toContain('latitude');
    expect(init.body).not.toContain('longitude');
    expect(init.body).not.toContain('raw-node-uuid');
  });
});
