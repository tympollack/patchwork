import {
  COORDINATE_CONTEXT_KEYS,
  buildUnlockIdempotencyKey,
  redactCoordinateFields,
} from '@digitalcanopy/achievements';

/**
 * Privacy-Preserving PatchWork Civic Milestone Emitter
 * (TASK-PW-ACHIEVEMENT-TRACK-EMIT)
 *
 * Delegates idempotency key generation and recursive coordinate redaction to
 * `@digitalcanopy/achievements@0.3.0`.
 */

export { COORDINATE_CONTEXT_KEYS };

export type CivicMilestoneAction =
  | 'verified_report'
  | 'corroborated_verification'
  | 'stale_bounty_cleared';

export type PatchworkAchievementKey =
  | 'patchwork:first_verified_report'
  | 'patchwork:first_corroboration'
  | 'patchwork:bounty_responder';

export const MILESTONE_ACTION_TO_KEY: Readonly<Record<CivicMilestoneAction, PatchworkAchievementKey>> =
  Object.freeze({
    verified_report: 'patchwork:first_verified_report',
    corroborated_verification: 'patchwork:first_corroboration',
    stale_bounty_cleared: 'patchwork:bounty_responder',
  });

export interface CivicMilestoneInput {
  action: CivicMilestoneAction;
  nodeStatus: string;
  subjectRef: string;
  nodeId: string;
  h3Cell: string;
  corroborationCount?: number;
  occurredAtIso?: string;
  context?: Record<string, unknown>;
}

export interface CivicMilestonePayload {
  achievementId: PatchworkAchievementKey;
  appId: 'patchwork';
  action: CivicMilestoneAction;
  idempotencyKey: string;
  domain: 'civic_verification';
  gamified: false;
  serverVerified: true;
  allowClientUnlock: false;
  h3Cell: string;
  nodeRef: string;
  emittedAt: string;
  context: Record<string, unknown>;
}

export interface EmitCivicMilestoneResult {
  emitted: boolean;
  skippedReason?: 'unverified_action' | 'missing_h3_cell' | 'duplicate_event' | 'transport_error';
  idempotencyKey?: string;
  payload?: CivicMilestonePayload;
  error?: string;
}

export interface EmitCivicMilestoneOptions {
  emittedKeys?: Set<string>;
  transport?: (payload: CivicMilestonePayload) => Promise<void>;
}

/**
 * Pure-JS deterministic anonymization hash for node references (zero raw UUID
 * or coordinate leakage across RN/Web/Worker runtimes).
 */
export function anonymizeNodeRef(nodeId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < nodeId.length; i++) {
    const ch = nodeId.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 0x85ebca6b) >>> 0;
  }
  return `pwn_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export const buildMilestoneIdempotencyKey = buildUnlockIdempotencyKey;
export const stripCoordinateFields = redactCoordinateFields;

const VERIFIED_STATUS_SET = new Set(['verified', 'corroborated']);

export function buildCivicMilestonePayload(
  input: CivicMilestoneInput
): { ok: true; payload: CivicMilestonePayload } | { ok: false; reason: 'unverified_action' | 'missing_h3_cell' } {
  const normalizedStatus = input.nodeStatus.trim().toLowerCase();
  if (!VERIFIED_STATUS_SET.has(normalizedStatus)) {
    return { ok: false, reason: 'unverified_action' };
  }

  const h3Cell = input.h3Cell.trim();
  if (!h3Cell || !/^[0-9a-f]{10,16}$/i.test(h3Cell)) {
    return { ok: false, reason: 'missing_h3_cell' };
  }

  const achievementId = MILESTONE_ACTION_TO_KEY[input.action];
  const nodeRef = anonymizeNodeRef(input.nodeId);
  const idempotencyKey = buildMilestoneIdempotencyKey(
    achievementId,
    input.subjectRef,
    nodeRef
  );

  const sanitizedContext = stripCoordinateFields(input.context ?? {});
  const context: Record<string, unknown> = {
    ...sanitizedContext,
    h3_cell: h3Cell,
    node_ref: nodeRef,
    domain: 'civic_verification',
    gamified: false,
    ...(typeof input.corroborationCount === 'number'
      ? { corroboration_count: Math.max(0, Math.floor(input.corroborationCount)) }
      : {}),
  };

  return {
    ok: true,
    payload: {
      achievementId,
      appId: 'patchwork',
      action: input.action,
      idempotencyKey,
      domain: 'civic_verification',
      gamified: false,
      serverVerified: true,
      allowClientUnlock: false,
      h3Cell,
      nodeRef,
      emittedAt: input.occurredAtIso ?? new Date().toISOString(),
      context,
    },
  };
}

/**
 * Validates, sanitizes, deduplicates, and emits a verified PatchWork civic
 * milestone event. Never emits for unverified actions or without an H3 cell.
 */
export async function emitCivicMilestoneEvent(
  input: CivicMilestoneInput,
  options: EmitCivicMilestoneOptions = {}
): Promise<EmitCivicMilestoneResult> {
  const built = buildCivicMilestonePayload(input);
  if (!built.ok) {
    return { emitted: false, skippedReason: built.reason };
  }

  const { payload } = built;
  const seen = options.emittedKeys;
  if (seen?.has(payload.idempotencyKey)) {
    return {
      emitted: false,
      skippedReason: 'duplicate_event',
      idempotencyKey: payload.idempotencyKey,
    };
  }

  try {
    if (options.transport) {
      await options.transport(payload);
    }
    seen?.add(payload.idempotencyKey);
    return {
      emitted: true,
      idempotencyKey: payload.idempotencyKey,
      payload,
    };
  } catch (err) {
    return {
      emitted: false,
      skippedReason: 'transport_error',
      idempotencyKey: payload.idempotencyKey,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
