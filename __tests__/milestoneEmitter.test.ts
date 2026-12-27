import {
  anonymizeNodeRef,
  buildCivicMilestonePayload,
  emitCivicMilestoneEvent,
  stripCoordinateFields,
} from '../src/lib/achievements/milestoneEmitter';

describe('Civic Milestone Emitter (TASK-PW-ACHIEVEMENT-TRACK-EMIT)', () => {
  const validH3 = '8828308281fffff';

  it('rejects unverified, pending, denied, and archived nodes', async () => {
    for (const status of ['pending', 'awaiting_verification', 'denied', 'archived']) {
      const transport = jest.fn();
      const result = await emitCivicMilestoneEvent(
        {
          action: 'verified_report',
          nodeStatus: status,
          subjectRef: 'user-1',
          nodeId: 'node-raw-uuid-1',
          h3Cell: validH3,
        },
        { transport }
      );
      expect(result.emitted).toBe(false);
      expect(result.skippedReason).toBe('unverified_action');
      expect(transport).not.toHaveBeenCalled();
    }
  });

  it('rejects emission when H3 cell is missing or malformed', () => {
    const built = buildCivicMilestonePayload({
      action: 'verified_report',
      nodeStatus: 'verified',
      subjectRef: 'user-1',
      nodeId: 'node-1',
      h3Cell: '',
    });
    expect(built).toEqual({ ok: false, reason: 'missing_h3_cell' });
  });

  it('strips raw coordinates recursively and marks civic records non-gamified', () => {
    const cleaned = stripCoordinateFields({
      h3_cell: validH3,
      lat: 39.1031,
      lng: -84.512,
      nested: {
        latitude: 39.1031,
        longitude: -84.512,
        coords: [39.1031, -84.512],
        corridor: 'main-st',
      },
    });
    expect(cleaned).toEqual({
      h3_cell: validH3,
      nested: { corridor: 'main-st' },
    });

    const built = buildCivicMilestonePayload({
      action: 'corroborated_verification',
      nodeStatus: 'verified',
      subjectRef: 'user-42',
      nodeId: 'secret-node-uuid-999',
      h3Cell: validH3,
      corroborationCount: 3,
      context: {
        latitude: 39.1031,
        longitude: -84.512,
        gps_lat: 39.1031,
        gps_lng: -84.512,
        category: 'crosswalk',
      },
    });

    expect(built.ok).toBe(true);
    if (!built.ok) return;

    const { payload } = built;
    expect(payload.achievementId).toBe('patchwork:first_corroboration');
    expect(payload.domain).toBe('civic_verification');
    expect(payload.gamified).toBe(false);
    expect(payload.serverVerified).toBe(true);
    expect(payload.allowClientUnlock).toBe(false);
    expect(payload.nodeRef).toBe(anonymizeNodeRef('secret-node-uuid-999'));
    expect(payload.nodeRef).not.toContain('secret-node-uuid-999');

    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain('39.1031');
    expect(serialized).not.toContain('-84.512');
    expect(serialized).not.toContain('latitude');
    expect(serialized).not.toContain('longitude');
  });

  it('emits each verified milestone once per deterministic idempotency key', async () => {
    const emittedKeys = new Set<string>();
    const transport = jest.fn().mockResolvedValue(undefined);
    const input = {
      action: 'stale_bounty_cleared' as const,
      nodeStatus: 'verified',
      subjectRef: 'user-7',
      nodeId: 'node-bounty-1',
      h3Cell: validH3,
    };

    const first = await emitCivicMilestoneEvent(input, { emittedKeys, transport });
    const second = await emitCivicMilestoneEvent(input, { emittedKeys, transport });

    expect(first.emitted).toBe(true);
    expect(second.emitted).toBe(false);
    expect(second.skippedReason).toBe('duplicate_event');
    expect(second.idempotencyKey).toBe(first.idempotencyKey);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
