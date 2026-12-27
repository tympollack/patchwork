/**
 * Server-authoritative PatchWork Verification & Civic Milestone Handlers.
 *
 * Addresses PR #39 review findings:
 * 1. Connects `emitPatchworkCivicMilestone` to the authoritative verification,
 *    corroboration, and stale-bounty-clear workflow (POST /api/v1/nodes/verify)
 *    rather than relying solely on the R2 object-create queue consumer.
 * 2. Exposes server-authoritative `confirmation_count` and `bounty_cleared`
 *    fields (derived strictly from `status === 'verified' && bounty_triggered`)
 *    plus GET /api/v1/achievements/summary with zero raw GPS coordinates.
 */

import { latLngToCell } from 'h3-js';
import type { Env } from './index';
import {
  emitPatchworkCivicMilestone,
  type WorkerMilestoneAction,
} from './achievementEmitter';

export interface NodeVerificationRow {
  node_id: string;
  user_id?: string | null;
  status: string;
  latitude?: number | null;
  longitude?: number | null;
  h3_index?: string | null;
  sha256_hash?: string | null;
  bounty_triggered?: boolean | null;
}

const VALID_ACTIONS = new Set<WorkerMilestoneAction>([
  'verified_report',
  'corroborated_verification',
  'stale_bounty_cleared',
]);

function postgrestHeaders(env: Env): Record<string, string> {
  const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_ANON_KEY || '';
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Accept-Profile': 'patchwork',
    'Content-Profile': 'patchwork',
  };
}

function resolveH3Res8(row: NodeVerificationRow): string | null {
  const lat = row.latitude ?? null;
  const lng = row.longitude ?? null;
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
    return latLngToCell(lat, lng, 8);
  }
  const existing = row.h3_index?.trim();
  if (existing && /^[0-9a-f]{10,16}$/i.test(existing)) {
    return existing;
  }
  return null;
}

/**
 * Fetches server-authoritative confirmation counts from `patchwork.ports`
 * keyed by `node_id`. Fails closed to an empty map if the ports query fails.
 */
export async function fetchPortConfirmationCounts(
  env: Env,
  nodeIds: readonly string[],
  fetchFn: typeof fetch = fetch
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (!nodeIds.length || !env.SUPABASE_URL) return counts;

  const unique = Array.from(new Set(nodeIds.filter(Boolean)));
  if (!unique.length) return counts;

  try {
    const encodedList = unique.map((id) => `"${encodeURIComponent(id)}"`).join(',');
    const url = `${env.SUPABASE_URL}/rest/v1/ports?select=node_id&node_id=in.(${encodedList})`;
    const res = await fetchFn(url, { headers: postgrestHeaders(env) });
    if (!res.ok) return counts;

    const rows = (await res.json()) as Array<{ node_id?: string | null }>;
    if (!Array.isArray(rows)) return counts;

    for (const row of rows) {
      if (!row?.node_id) continue;
      counts.set(row.node_id, (counts.get(row.node_id) ?? 0) + 1);
    }
  } catch {
    // Non-blocking enrichment: return empty counts on transient error.
  }

  return counts;
}

/**
 * POST /api/v1/nodes/verify — Server-authorized verification transition and
 * civic milestone emission. Requires `Authorization: Bearer <CRON_SECRET>`.
 */
export async function handleNodeVerification(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  if (request.method !== 'POST') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
  }

  if (!env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${env.CRON_SECRET}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
  }

  const body = (await request.json().catch(() => null)) as {
    node_id?: string;
    action?: string;
    verifier_user_id?: string;
  } | null;

  const nodeId = typeof body?.node_id === 'string' ? body.node_id.trim() : '';
  const action = (typeof body?.action === 'string' ? body.action.trim() : 'verified_report') as WorkerMilestoneAction;
  const verifierUserId = typeof body?.verifier_user_id === 'string' ? body.verifier_user_id.trim() : '';

  if (!nodeId || !VALID_ACTIONS.has(action)) {
    return Response.json(
      { error: 'Valid node_id and action (verified_report | corroborated_verification | stale_bounty_cleared) are required.' },
      { status: 400, headers: corsHeaders }
    );
  }

  if ((action === 'corroborated_verification' || action === 'stale_bounty_cleared') && !verifierUserId) {
    return Response.json(
      { error: 'verifier_user_id is required to credit corroboration or stale bounty milestones.' },
      { status: 400, headers: corsHeaders }
    );
  }

  const lookupUrl = `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(nodeId)}&select=node_id,user_id,status,latitude,longitude,h3_index,sha256_hash,bounty_triggered`;
  const lookupRes = await fetchFn(lookupUrl, { headers: postgrestHeaders(env) });
  if (!lookupRes.ok) {
    return Response.json({ error: 'Failed to look up node.' }, { status: 500, headers: corsHeaders });
  }
  const rows = (await lookupRes.json()) as NodeVerificationRow[];
  const node = rows?.[0];
  if (!node) {
    return Response.json({ error: 'Node not found.' }, { status: 404, headers: corsHeaders });
  }

  if (node.status === 'archived' || node.status === 'denied') {
    return Response.json(
      { error: `Cannot verify node in terminal status: ${node.status}` },
      { status: 409, headers: corsHeaders }
    );
  }

  if (action === 'stale_bounty_cleared' && !node.bounty_triggered) {
    return Response.json(
      { error: 'Node does not have an active stale bounty to clear.' },
      { status: 409, headers: corsHeaders }
    );
  }

  let nextStatus = node.status;
  if (node.status !== 'verified' && (action === 'verified_report' || action === 'stale_bounty_cleared')) {
    const patchUrl = `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(nodeId)}&status=in.(pending,awaiting_verification)`;
    const patchRes = await fetchFn(patchUrl, {
      method: 'PATCH',
      headers: {
        ...postgrestHeaders(env),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'verified', updated_at: new Date().toISOString() }),
    });
    if (!patchRes.ok) {
      return Response.json({ error: 'Failed to commit verified node status.' }, { status: 500, headers: corsHeaders });
    }
    nextStatus = 'verified';
  }

  const creditedUserId =
    action === 'verified_report'
      ? (node.user_id?.trim() || verifierUserId)
      : verifierUserId;

  const h3Cell = resolveH3Res8(node);
  const effectiveMilestoneStatus =
    action === 'corroborated_verification' && nextStatus !== 'verified'
      ? 'corroborated'
      : nextStatus;

  let milestoneResult = null;
  if (creditedUserId) {
    milestoneResult = await emitPatchworkCivicMilestone(
      {
        userId: creditedUserId,
        action,
        nodeStatus: effectiveMilestoneStatus,
        nodeId: node.node_id,
        h3Cell,
        sha256Hash: node.sha256_hash ?? null,
      },
      env,
      fetchFn
    );
  }

  return Response.json(
    {
      ok: true,
      node_id: node.node_id,
      status: nextStatus,
      bounty_cleared: nextStatus === 'verified' && Boolean(node.bounty_triggered),
      milestone: milestoneResult,
    },
    { status: 200, headers: corsHeaders }
  );
}

/**
 * GET /api/v1/achievements/summary — Server-authoritative civic milestone
 * counts for the authenticated verifier. Never returns raw coordinates.
 */
export async function handleAchievementSummary(
  request: Request,
  env: Env,
  corsHeaders: Record<string, string>,
  verifyToken: (env: Env, token: string) => Promise<{ id: string } | null>,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  if (request.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
  }

  const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
  const caller = authHeader?.startsWith('Bearer ')
    ? await verifyToken(env, authHeader.slice(7))
    : null;

  if (!caller) {
    return Response.json(
      { error: 'Authentication required to fetch civic milestone summary.' },
      { status: 401, headers: corsHeaders }
    );
  }

  const queryUrl = `${env.SUPABASE_URL}/rest/v1/nodes?select=node_id,status,bounty_triggered&user_id=eq.${encodeURIComponent(caller.id)}&limit=500`;
  const dbRes = await fetchFn(queryUrl, { headers: postgrestHeaders(env) });
  if (!dbRes.ok) {
    return Response.json(
      { error: 'Failed to load civic milestone summary.' },
      { status: 500, headers: corsHeaders }
    );
  }

  const rows = (await dbRes.json()) as Array<{
    node_id: string;
    status: string;
    bounty_triggered?: boolean | null;
  }>;

  const nodeIds = rows.map((r) => r.node_id);
  const confirmationMap = await fetchPortConfirmationCounts(env, nodeIds, fetchFn);

  let verifiedReports = 0;
  let corroborations = 0;
  let staleBountiesCleared = 0;

  for (const row of rows) {
    if (row.status === 'verified') {
      verifiedReports += 1;
      if (row.bounty_triggered) {
        staleBountiesCleared += 1;
      }
    }
    corroborations += confirmationMap.get(row.node_id) ?? 0;
  }

  return Response.json(
    {
      verified_reports: verifiedReports,
      corroborations,
      stale_bounties_cleared: staleBountiesCleared,
    },
    { status: 200, headers: corsHeaders }
  );
}
