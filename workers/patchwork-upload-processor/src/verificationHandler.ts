/**
 * Server-authoritative PatchWork Verification & Civic Milestone Handlers.
 *
 * Addresses PR #39 and PR #55 review findings:
 * 1. Connects `emitPatchworkCivicMilestone` and `PATCHWORK_NODE_VERIFIED` to the
 *    authoritative verification/corroboration/bounty-clear route.
 * 2. Requires conditional PATCH confirmation (`Prefer: return=representation`)
 *    before reporting success or emitting Hub events.
 * 3. Counts only distinct peer `user_id` corroborations (never the owner's own
 *    evidence uploads) in `fetchPortConfirmationCounts`.
 * 4. Never credits a report owner with another verifier's stale bounty clear.
 */

import { cellToParent, getResolution, isValidCell, latLngToCell } from 'h3-js';
import type { Env } from './index';
import {
  emitPatchworkCivicMilestone,
  type WorkerMilestoneAction,
} from './achievementEmitter';
import { emitPatchworkBountyEvent } from './hubBountyClient';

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

const ZERO_SENTINEL_H3_RES8 = latLngToCell(0, 0, 8);
const ZERO_SENTINEL_H3_RES10 = latLngToCell(0, 0, 10);

function resolveH3Res8(row: NodeVerificationRow): string | null {
  const lat = row.latitude ?? null;
  const lng = row.longitude ?? null;
  // Missing-GPS uploads persist (0, 0) as a sentinel; never emit that cell to Hub.
  if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
    if (lat === 0 && lng === 0) {
      return null;
    }
    return latLngToCell(lat, lng, 8);
  }
  const existing = row.h3_index?.trim();
  if (!existing || !isValidCell(existing)) {
    return null;
  }
  if (existing === ZERO_SENTINEL_H3_RES8 || existing === ZERO_SENTINEL_H3_RES10) {
    return null;
  }
  const res = getResolution(existing);
  if (res === 8) return existing;
  if (res > 8) return cellToParent(existing, 8);
  return null;
}

/**
 * Fetches distinct peer confirmation counts from `patchwork.ports` keyed by
 * `node_id`. Excludes owner uploads (ordinary evidence submitted by the node's
 * own reporter) and fails closed to an empty map if the ports query fails.
 */
export async function fetchPortConfirmationCounts(
  env: Env,
  nodeIds: readonly string[],
  fetchFn: typeof fetch = fetch,
  ownerByNodeId?: ReadonlyMap<string, string | null | undefined>
): Promise<Map<string, number>> {
  const peerSets = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  if (!nodeIds.length || !env.SUPABASE_URL) return counts;

  const unique = Array.from(new Set(nodeIds.filter(Boolean)));
  if (!unique.length) return counts;

  try {
    const encodedList = unique.map((id) => `"${encodeURIComponent(id)}"`).join(',');
    const url = `${env.SUPABASE_URL}/rest/v1/ports?select=node_id,user_id&node_id=in.(${encodedList})`;
    const res = await fetchFn(url, { headers: postgrestHeaders(env) });
    if (!res.ok) return counts;

    const rows = (await res.json()) as Array<{ node_id?: string | null; user_id?: string | null }>;
    if (!Array.isArray(rows)) return counts;

    for (const row of rows) {
      if (!row?.node_id || !row?.user_id) continue;
      const ownerId = ownerByNodeId?.get(row.node_id);
      // Owner's own evidence upload is never a peer corroboration.
      if (ownerId && row.user_id === ownerId) continue;

      let peers = peerSets.get(row.node_id);
      if (!peers) {
        peers = new Set<string>();
        peerSets.set(row.node_id, peers);
      }
      peers.add(row.user_id);
    }

    for (const [nodeId, peers] of peerSets.entries()) {
      counts.set(nodeId, peers.size);
    }
  } catch {
    // Non-blocking enrichment: return empty counts on transient error.
  }

  return counts;
}

/**
 * POST /api/v1/nodes/verify — Server-authorized verification transition and
 * civic milestone / bounty emission. Requires `Authorization: Bearer <CRON_SECRET>`.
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
  let transitionedToVerified = false;
  if (node.status !== 'verified' && (action === 'verified_report' || action === 'stale_bounty_cleared')) {
    const patchUrl = `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(nodeId)}&status=in.(pending,awaiting_verification)`;
    const patchRes = await fetchFn(patchUrl, {
      method: 'PATCH',
      headers: {
        ...postgrestHeaders(env),
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ status: 'verified', updated_at: new Date().toISOString() }),
    });
    if (!patchRes.ok) {
      return Response.json({ error: 'Failed to commit verified node status.' }, { status: 500, headers: corsHeaders });
    }

    const updatedRows = (await patchRes.json().catch(() => [])) as NodeVerificationRow[];
    if (Array.isArray(updatedRows) && updatedRows.length > 0) {
      nextStatus = updatedRows[0].status || 'verified';
      transitionedToVerified = nextStatus === 'verified';
    } else {
      // Confirm whether a concurrent request already transitioned the node to verified.
      const recheckRes = await fetchFn(lookupUrl, { headers: postgrestHeaders(env) });
      const recheckRows = recheckRes.ok ? ((await recheckRes.json().catch(() => [])) as NodeVerificationRow[]) : [];
      const latestStatus = recheckRows?.[0]?.status;
      if (latestStatus !== 'verified') {
        return Response.json(
          { error: `Node verification transition conflicted; current status: ${latestStatus ?? 'unknown'}` },
          { status: 409, headers: corsHeaders }
        );
      }
      nextStatus = 'verified';
    }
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

  // Emit PATCHWORK_NODE_VERIFIED on the committed verification transition so Hub
  // receives the verified bounty event (deterministic idempotency key prevents dupes).
  let bountyResult = null;
  if (
    nextStatus === 'verified' &&
    node.user_id &&
    (transitionedToVerified || action === 'verified_report' || action === 'stale_bounty_cleared') &&
    env.HUB_BOUNTY_URL
  ) {
    bountyResult = await emitPatchworkBountyEvent(
      {
        userId: node.user_id,
        eventType: 'PATCHWORK_NODE_VERIFIED',
        nodeId: node.node_id,
        sha256Hash: node.sha256_hash ?? '',
        h3Cell,
      },
      env,
      fetchFn
    ).catch((err) => {
      console.warn(`[BOUNTY] Non-blocking verified emit failure for ${node.node_id}:`, err);
      return null;
    });
  }

  return Response.json(
    {
      ok: true,
      node_id: node.node_id,
      status: nextStatus,
      bounty_cleared: action === 'stale_bounty_cleared' && nextStatus === 'verified',
      milestone: milestoneResult,
      bounty: bountyResult,
    },
    { status: 200, headers: corsHeaders }
  );
}

/**
 * GET /api/v1/achievements/summary — Server-authoritative civic milestone
 * counts for the authenticated verifier. Never returns raw coordinates and
 * never attributes a peer's bounty clear to the report owner.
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

  const queryUrl = `${env.SUPABASE_URL}/rest/v1/nodes?select=node_id,user_id,status&user_id=eq.${encodeURIComponent(caller.id)}&limit=500`;
  const dbRes = await fetchFn(queryUrl, { headers: postgrestHeaders(env) });
  if (!dbRes.ok) {
    return Response.json(
      { error: 'Failed to load civic milestone summary.' },
      { status: 500, headers: corsHeaders }
    );
  }

  const rows = (await dbRes.json()) as Array<{
    node_id: string;
    user_id?: string | null;
    status: string;
  }>;

  const ownerByNodeId = new Map<string, string | null | undefined>();
  for (const row of rows) {
    ownerByNodeId.set(row.node_id, row.user_id ?? caller.id);
  }

  const confirmationMap = await fetchPortConfirmationCounts(
    env,
    rows.map((r) => r.node_id),
    fetchFn,
    ownerByNodeId
  );

  let verifiedReports = 0;
  let corroborations = 0;

  for (const row of rows) {
    if (row.status === 'verified') {
      verifiedReports += 1;
    }
    corroborations += confirmationMap.get(row.node_id) ?? 0;
  }

  // `stale_bounties_cleared` requires verifier-attributed clear persistence
  // (never inferred from owner node `bounty_triggered && status === 'verified'`).
  return Response.json(
    {
      verified_reports: verifiedReports,
      corroborations,
      stale_bounties_cleared: 0,
    },
    { status: 200, headers: corsHeaders }
  );
}
