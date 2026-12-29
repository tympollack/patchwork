/**
 * Server-side PatchWork Civic Achievement Milestone Emitter (Cloudflare Worker).
 *
 * Emits namespaced `patchwork:*` milestone unlocks strictly for verified/
 * corroborated actions using H3 Resolution-8 cell indexes and anonymized node
 * references — never raw GPS coordinates. Legally separates civic verification
 * records from gamified critter mechanics while supporting Hub aggregation.
 */

import { signWebhookPayloadHmac } from './hubBountyClient';

export type WorkerMilestoneAction =
  | 'verified_report'
  | 'corroborated_verification'
  | 'stale_bounty_cleared';

export interface WorkerMilestoneInput {
  userId: string;
  action: WorkerMilestoneAction;
  nodeStatus: string;
  nodeId: string;
  h3Cell: string | null | undefined;
  sha256Hash?: string | null;
}

export interface WorkerAchievementEnv {
  HUB_ACHIEVEMENT_URL?: string;
  HUB_BOUNTY_WEBHOOK_SECRET?: string;
  SUNSHADE_HMAC_SECRET?: string;
  HUB_ACHIEVEMENT_WEBHOOK_SECRET?: string;
}

export interface WorkerMilestoneEmitResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  status?: number;
  idempotencyKey?: string;
  error?: string;
}

const ACTION_TO_ACHIEVEMENT_KEY: Readonly<Record<WorkerMilestoneAction, string>> = {
  verified_report: 'patchwork:first_verified_report',
  corroborated_verification: 'patchwork:first_corroboration',
  stale_bounty_cleared: 'patchwork:bounty_responder',
};

export function anonymizeWorkerNodeRef(nodeId: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < nodeId.length; i++) {
    const ch = nodeId.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i * 31), 0x85ebca6b) >>> 0;
  }
  return `pwn_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function buildWorkerMilestoneIdempotencyKey(
  achievementKey: string,
  userId: string,
  nodeRef: string
): string {
  return `ach:${achievementKey}:${userId}:${nodeRef}`;
}

export async function emitPatchworkCivicMilestone(
  input: WorkerMilestoneInput,
  env: WorkerAchievementEnv,
  fetchFn: typeof fetch = fetch
): Promise<WorkerMilestoneEmitResult> {
  const status = input.nodeStatus.trim().toLowerCase();
  if (status !== 'verified' && status !== 'corroborated') {
    return { ok: true, skipped: true, reason: 'unverified_status' };
  }

  const h3Cell = input.h3Cell?.trim() ?? '';
  if (!h3Cell || !/^[0-9a-f]{10,16}$/i.test(h3Cell)) {
    return { ok: true, skipped: true, reason: 'missing_h3_cell' };
  }

  const achievementKey = ACTION_TO_ACHIEVEMENT_KEY[input.action];
  const nodeRef = anonymizeWorkerNodeRef(input.nodeId);
  const idempotencyKey = buildWorkerMilestoneIdempotencyKey(
    achievementKey,
    input.userId,
    nodeRef
  );

  const targetUrl = env.HUB_ACHIEVEMENT_URL?.trim();
  const secret = (
    env.HUB_ACHIEVEMENT_WEBHOOK_SECRET ||
    env.HUB_BOUNTY_WEBHOOK_SECRET ||
    env.SUNSHADE_HMAC_SECRET ||
    ''
  ).trim();

  if (!targetUrl || !secret) {
    return {
      ok: true,
      skipped: true,
      reason: 'webhook_not_configured',
      idempotencyKey,
    };
  }

  // Strictly privacy-preserving payload: zero latitude/longitude fields.
  const body = JSON.stringify({
    achievement_id: achievementKey,
    app_id: 'patchwork',
    user_id: input.userId,
    action: input.action,
    domain: 'civic_verification',
    gamified: false,
    server_verified: true,
    idempotency_key: idempotencyKey,
    context: {
      h3_cell: h3Cell,
      node_ref: nodeRef,
      sha256_prefix: input.sha256Hash ? input.sha256Hash.slice(0, 16) : null,
      domain: 'civic_verification',
      gamified: false,
    },
    emitted_at: new Date().toISOString(),
  });

  const signature = await signWebhookPayloadHmac(body, secret);

  try {
    const res = await fetchFn(targetUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SunShade-Signature': signature,
        'X-Idempotency-Key': idempotencyKey,
      },
      body,
      signal: AbortSignal.timeout(8_000),
    });

    if (res.ok) {
      return { ok: true, status: res.status, idempotencyKey };
    }
    return {
      ok: false,
      status: res.status,
      idempotencyKey,
      error: `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      idempotencyKey,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
