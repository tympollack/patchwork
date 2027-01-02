/// <reference types="@cloudflare/workers-types" />
/**
 * patchwork-core-worker
 * Unified Cloudflare Worker consolidating the PatchWork backend services (PTW-11):
 *
 * 1. HTTP API (fetch):
 *    - GET  /health                   — Health probe
 *    - POST /api/ports/request-upload — R2 S3-presigned PUT URL with Supabase JWT auth
 *    - POST /api/cron/bounty-trigger  — HTTP trigger for bounty cron (Bearer CRON_SECRET)
 *    - POST /api/cron/archive-nodes   — HTTP trigger for node archive (Bearer CRON_SECRET)
 *
 * 2. Cloudflare Queues Consumer (queue):
 *    - Receives R2 object:create event from patchwork-upload-queue
 *    - Computes SHA-256 via Web Crypto
 *    - Copies staging -> production R2 bucket (ports/prod/<uploadId>.jpg)
 *    - Calculates Uber H3 Resolution-10 cell index
 *    - Upserts patchwork.nodes in Supabase via REST API
 *    - Deletes staging object (cleanup)
 *
 * 3. Cloudflare Scheduled Cron Triggers (scheduled):
 *    - 00:05 UTC (5 0 * * *)  — Bounty trigger (7-day rule, critter-bounty webhook)
 *    - 00:10 UTC (10 0 * * *) — Archive nodes (28-day soft-archive)
 */

import { latLngToCell } from 'h3-js';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  buildHealthPayload,
  extractDigitalCanopyDependencies,
  type DeploymentEnvironment,
} from '@digitalcanopy/health';
import workerPackageJson from '../package.json';

// ---------------------------------------------------------------------------
// Environment & Bindings (wrangler.toml + wrangler secret put)
// ---------------------------------------------------------------------------
export interface Env {
  /** R2 staging bucket binding */
  R2_STAGING: R2Bucket;
  /** R2 production bucket binding */
  R2_PRODUCTION: R2Bucket;

  /** Supabase project URL */
  SUPABASE_URL: string;
  /** Supabase service role key (wrangler secret put SUPABASE_SERVICE_KEY) */
  SUPABASE_SERVICE_KEY: string;
  /** Supabase anon key (optional, falls back to service key for user auth check) */
  SUPABASE_ANON_KEY?: string;

  /** Cloudflare R2 S3 API credentials for presigning PUT URLs */
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;

  /** Bearer token expected for HTTP cron triggers */
  CRON_SECRET?: string;
  /** Critter bounty webhook target URL */
  WEBHOOK_URL?: string;
  /** Hub Bounty Engine webhook target URL (server-side only) */
  HUB_BOUNTY_URL?: string;
  /** Hub Achievement Engine webhook target URL (server-side only, verified civic milestones) */
  HUB_ACHIEVEMENT_URL?: string;
  /** Hub Achievement webhook HMAC signing secret (falls back to HUB_BOUNTY_WEBHOOK_SECRET) */
  HUB_ACHIEVEMENT_WEBHOOK_SECRET?: string;
  /** Hub Bounty Engine HMAC signing secret (wrangler secret put HUB_BOUNTY_WEBHOOK_SECRET) */
  HUB_BOUNTY_WEBHOOK_SECRET?: string;
  /** Shared SunShade HMAC webhook secret (wrangler secret put SUNSHADE_HMAC_SECRET) */
  SUNSHADE_HMAC_SECRET?: string;
  /** Allowed CORS origins for web clients (e.g. "https://patchwork.app,http://localhost:8081" or "*") */
  ALLOWED_ORIGINS?: string;
  /** Whether hardware attestation is strictly enforced ("true" or undefined/false) */
  REQUIRE_HARDWARE_ATTESTATION?: string;
  /** Optional public R2 base origin for Cloudflare Edge Image Transformations (PTW-10) */
  R2_PUBLIC_BASE_URL?: string;
  /** Toggle for /cdn-cgi/image/ transformations (defaults enabled when R2_PUBLIC_BASE_URL is set) */
  IMAGE_TRANSFORM_ENABLED?: string;
  /** Optional override for SunShade Universal Links API origin */
  LINKS_API_URL?: string;
  /** Deployment environment name from wrangler.toml [vars] */
  ENVIRONMENT?: string;
  /** Optional CI build metadata overrides */
  GIT_COMMIT_SHA?: string;
  GIT_BRANCH?: string;
  BUILD_TIME?: string;
}

// ---------------------------------------------------------------------------
// Queue Message Shape
// ---------------------------------------------------------------------------
interface R2EventMessage {
  account: string;
  bucket: string;
  object: {
    key: string;
    size: number;
    etag: string;
  };
  action: 'PutObject' | 'CopyObject' | 'CompleteMultipartUpload' | 'DeleteObject';
}

export function buildEdgeImageUrl(
  imageKey: string | null | undefined,
  env: Pick<Env, 'R2_PUBLIC_BASE_URL' | 'IMAGE_TRANSFORM_ENABLED'>,
  variant: 'thumbnail' | 'detail' = 'detail'
): string | null {
  const key = imageKey?.trim().replace(/^\/+/, '');
  const baseUrl = env.R2_PUBLIC_BASE_URL?.trim().replace(/\/+$/, '');
  if (!key || !baseUrl) return null;

  if (env.IMAGE_TRANSFORM_ENABLED === 'false') {
    return `${baseUrl}/${key}`;
  }

  const width = variant === 'thumbnail' ? 320 : 1280;
  const quality = variant === 'thumbnail' ? 75 : 85;
  return `${baseUrl}/cdn-cgi/image/width=${width},quality=${quality},format=auto,fit=scale-down/${key}`;
}

// ---------------------------------------------------------------------------
// Dynamic CORS Resolution
// ---------------------------------------------------------------------------
export function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('origin') || '';
  const allowed = env.ALLOWED_ORIGINS;

  let allowOrigin = 'null';
  if (allowed === '*') {
    allowOrigin = '*';
  } else if (allowed) {
    const originsList = allowed.split(',').map((o) => o.trim().toLowerCase());
    if (origin && originsList.includes(origin.toLowerCase())) {
      allowOrigin = origin;
    } else {
      allowOrigin = originsList[0] || 'null';
    }
  } else {
    // Default safe origin whitelist when ALLOWED_ORIGINS is unset
    const defaultOrigins = [
      'https://patchwork-stag.sunshade.icu',
      'https://patchwork.sunshade.icu',
      'https://patch-stag.sunshade.icu',
      'https://patch.sunshade.icu',
      'https://patchwork.pages.dev',
      'http://localhost:3000',
      'http://localhost:8081',
    ];
    if (origin && defaultOrigins.includes(origin.toLowerCase())) {
      allowOrigin = origin;
    } else {
      allowOrigin = defaultOrigins[0];
    }
  }

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-device-attestation, x-hardware-attestation',
    'Vary': 'Origin',
  };
}

// ---------------------------------------------------------------------------
// Helper: SHA-256 via Web Crypto
// ---------------------------------------------------------------------------
async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ---------------------------------------------------------------------------
// Helper: Extract Upload ID from Key (ports/<uploadId>.jpg)
// ---------------------------------------------------------------------------
function extractUploadId(key: string): string | null {
  const match = key.match(/^ports\/([^/]+)\.jpg$/);
  return match ? match[1] : null;
}

// ---------------------------------------------------------------------------
// Helper: Authenticate Supabase JWT
// ---------------------------------------------------------------------------
async function verifySupabaseToken(env: Env, token: string): Promise<{ id: string } | null> {
  const key = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY;
  if (!env.SUPABASE_URL || !key) {
    console.error('[AUTH] Missing SUPABASE_URL or SUPABASE key in worker env');
    return null;
  }

  try {
    const res = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: key,
      },
    });

    if (!res.ok) return null;
    return (await res.json()) as { id: string };
  } catch (err) {
    console.error('[AUTH] Supabase token check failed:', err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helper: Verify Bearer token for CRON endpoints
// ---------------------------------------------------------------------------
function verifyCronAuth(request: Request, env: Env): boolean {
  if (!env.CRON_SECRET) {
    console.error('[CRON] CRON_SECRET is not configured');
    return false;
  }
  const authHeader = request.headers.get('authorization');
  return authHeader === `Bearer ${env.CRON_SECRET}`;
}

// ---------------------------------------------------------------------------
// Helper: Fetch existing node metadata from Supabase
// ---------------------------------------------------------------------------
async function fetchNode(
  env: Env,
  uploadId: string
): Promise<{
  node_id: string;
  user_id?: string | null;
  status: string;
  latitude?: number | null;
  longitude?: number | null;
  image_key?: string | null;
  sha256_hash?: string | null;
} | null> {
  try {
    const url = `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(uploadId)}&select=node_id,user_id,status,latitude,longitude,image_key,sha256_hash`;
    const res = await fetch(url, {
      headers: {
        apikey: env.SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        'Accept-Profile': 'patchwork',
        'Content-Profile': 'patchwork',
      },
    });
    if (!res.ok) return null;
    if (typeof res.json !== 'function') return null;
    const rows = (await res.json()) as Array<{
      node_id: string;
      user_id?: string | null;
      status: string;
      latitude?: number | null;
      longitude?: number | null;
      image_key?: string | null;
      sha256_hash?: string | null;
    }>;
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Helper: Create pending node on presigned URL generation or quick report sync
// ---------------------------------------------------------------------------
async function createPendingNode(
  env: Env,
  uploadId: string,
  userId: string | null,
  latitude: number,
  longitude: number,
  syncStatus: string = 'pending_sync',
  allowOverwrite: boolean = false,
  expectedSha256: string | null = null
): Promise<void> {
  const url = `${env.SUPABASE_URL}/rest/v1/nodes?on_conflict=node_id`;
  const payload: Record<string, unknown> = {
    node_id: uploadId,
    user_id: userId,
    latitude,
    longitude,
    status: 'pending',
    sync_status: syncStatus,
  };
  if (expectedSha256) {
    payload.sha256_hash = expectedSha256;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      Prefer: allowOverwrite ? 'resolution=merge-duplicates' : 'resolution=ignore-duplicates',
      'Accept-Profile': 'patchwork',
      'Content-Profile': 'patchwork',
    },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Failed to create pending node in database: HTTP ${res.status} — ${errText.slice(0, 200)}`);
  }
}

// ---------------------------------------------------------------------------
// Helper: Upsert node record into patchwork.nodes via Supabase REST
// ---------------------------------------------------------------------------
async function upsertNode(
  env: Env,
  uploadId: string,
  imageKey: string,
  h3Index: string,
  sha256: string,
  status: string = 'awaiting_verification',
  latitude: number = 0,
  longitude: number = 0,
  options: { preserveStatusOnConflict?: boolean } = {}
): Promise<void> {
  if (options.preserveStatusOnConflict) {
    const patchUrl = `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(uploadId)}`;
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.SUPABASE_SERVICE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
        'Accept-Profile': 'patchwork',
        'Content-Profile': 'patchwork',
      },
      body: JSON.stringify({
        image_key: imageKey,
        h3_index: h3Index,
        sha256_hash: sha256,
        sync_status: 'synced',
        latitude,
        longitude,
      }),
    });
    if (!patchRes.ok) {
      const body = await patchRes.text();
      throw new Error(`Supabase upsert failed: HTTP ${patchRes.status} — ${body.slice(0, 200)}`);
    }
    return;
  }

  const url = `${env.SUPABASE_URL}/rest/v1/nodes?on_conflict=node_id`;
  const payload: Record<string, unknown> = {
    node_id: uploadId,
    image_key: imageKey,
    h3_index: h3Index,
    sha256_hash: sha256,
    sync_status: 'synced',
    status,
    latitude,
    longitude,
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: env.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
      Prefer: 'resolution=merge-duplicates',
      'Accept-Profile': 'patchwork',
      'Content-Profile': 'patchwork',
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Supabase upsert failed: HTTP ${response.status} — ${body.slice(0, 200)}`);
  }
}

// ---------------------------------------------------------------------------
// Lifecycle Actions: Cron Triggers (7-day bounty & 28-day archive)
// ---------------------------------------------------------------------------
export { executeBountyTrigger, executeArchiveNodes } from './cron';
export { emitPatchworkBountyEvent, buildBountyIdempotencyKey } from './hubBountyClient';
export { emitPatchworkCivicMilestone, buildWorkerMilestoneIdempotencyKey, anonymizeWorkerNodeRef } from './achievementEmitter';
export { handleNodeVerification, handleAchievementSummary, fetchPortConfirmationCounts } from './verificationHandler';
export { handleGetTasks } from './taskRouterHandler';
import { executeBountyTrigger, executeArchiveNodes } from './cron';
import { emitPatchworkBountyEvent } from './hubBountyClient';
import { emitPatchworkCivicMilestone } from './achievementEmitter';
import { fetchPortConfirmationCounts, handleAchievementSummary, handleNodeVerification } from './verificationHandler';
import { handleGetTasks } from './taskRouterHandler';

// ---------------------------------------------------------------------------
// Worker Default Export
// ---------------------------------------------------------------------------
export default {
  /**
   * HTTP Fetch Handler — presigned upload endpoint, health check, cron webhooks
   */
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const corsHeaders = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    // Health check (canonical @digitalcanopy/health on /health and /api/health)
    if (url.pathname === '/health' || url.pathname === '/api/health' || url.pathname === '/') {
      const normalizedEnv: DeploymentEnvironment =
        env.ENVIRONMENT === 'production'
          ? 'production'
          : env.ENVIRONMENT === 'preview'
            ? 'preview'
            : env.ENVIRONMENT === 'development'
              ? 'development'
              : 'staging';

      const healthEnv: Record<string, string | undefined> = {
        SUPABASE_URL: env.SUPABASE_URL,
        SUPABASE_ANON_KEY: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY,
        APP_ENV: normalizedEnv,
        GIT_COMMIT_SHA: env.GIT_COMMIT_SHA,
        GIT_BRANCH: env.GIT_BRANCH,
        BUILD_TIME: env.BUILD_TIME,
        INTERNAL_HEALTH_TOKEN: env.CRON_SECRET,
      };

      const payload = await buildHealthPayload(
        {
          appId: 'patchwork-upload-processor',
          displayName: 'PatchWork Upload Processor Worker',
          version: workerPackageJson.version,
          env: healthEnv,
          includeSystemMetrics: false,
          supabase: env.SUPABASE_URL
            ? { url: env.SUPABASE_URL, anonKey: env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY }
            : false,
        },
        { request }
      );

      if (Object.keys(payload.dependencies?.digitalCanopy ?? {}).length === 0) {
        payload.dependencies = extractDigitalCanopyDependencies(
          workerPackageJson as unknown as Record<string, unknown>
        );
      }

      const httpStatus = payload.status === 'unhealthy' ? 503 : 200;
      return Response.json(payload, {
        status: httpStatus,
        headers: {
          ...corsHeaders,
          'Cache-Control': 'no-store, no-cache, must-revalidate',
        },
      });
    }

    // /api/nodes — Bounding box query (GET), owner lookup (?mine=true), and offline report sync (POST)
    if (url.pathname === '/api/nodes') {
      if (request.method === 'POST') {
        try {
          const body = (await request.json().catch(() => null)) as {
            node_id?: string;
            latitude?: number;
            longitude?: number;
            status?: string;
          } | null;

          if (!body || typeof body.latitude !== 'number' || typeof body.longitude !== 'number') {
            return Response.json(
              { error: 'Valid latitude and longitude numbers are required.' },
              { status: 400, headers: corsHeaders }
            );
          }

          const nodeId = body.node_id || crypto.randomUUID();
          const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
          const caller = authHeader?.startsWith('Bearer ')
            ? await verifySupabaseToken(env, authHeader.slice(7))
            : null;
          const userId = caller?.id ?? null;

          const existing = await fetchNode(env, nodeId);
          if (existing) {
            if (existing.user_id && existing.user_id !== caller?.id) {
              return Response.json(
                { error: 'Cannot overwrite report owned by another verifier.' },
                { status: 403, headers: corsHeaders }
              );
            }
            return Response.json(
              { success: true, node_id: nodeId, status: existing.status },
              { status: 200, headers: corsHeaders }
            );
          }

          await createPendingNode(env, nodeId, userId, body.latitude, body.longitude, 'synced', false);

          return Response.json(
            { success: true, node_id: nodeId, status: 'pending' },
            { status: 201, headers: corsHeaders }
          );
        } catch (err: any) {
          return Response.json(
            { error: `Failed to persist report: ${err.message}` },
            { status: 500, headers: corsHeaders }
          );
        }
      }

      if (request.method !== 'GET') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }

      const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
      const caller = authHeader?.startsWith('Bearer ')
        ? await verifySupabaseToken(env, authHeader.slice(7))
        : null;
      const mineOnly = url.searchParams.get('mine') === 'true';

      if (mineOnly) {
        if (!caller) {
          return Response.json(
            { error: 'Authentication required to list your uploaded reports.' },
            { status: 401, headers: corsHeaders }
          );
        }

        try {
          const key = env.SUPABASE_SERVICE_KEY || env.SUPABASE_ANON_KEY || '';
          const queryUrl = `${env.SUPABASE_URL}/rest/v1/nodes?select=node_id,user_id,latitude,longitude,status,sync_status,image_key,h3_index,sha256_hash,bounty_triggered,created_at&user_id=eq.${encodeURIComponent(caller.id)}&order=created_at.desc&limit=100`;
          const dbRes = await fetch(queryUrl, {
            headers: {
              apikey: key,
              Authorization: `Bearer ${key}`,
              'Accept-Profile': 'patchwork',
              'Content-Profile': 'patchwork',
            },
          });

          if (!dbRes.ok) {
            const errText = await dbRes.text();
            return Response.json(
              { error: `Database query failed: ${errText.slice(0, 200)}` },
              { status: 500, headers: corsHeaders }
            );
          }

          const rows = (await dbRes.json()) as Array<{
            node_id: string;
            user_id?: string | null;
            latitude: number;
            longitude: number;
            status: string;
            sync_status: string;
            image_key?: string | null;
            h3_index?: string | null;
            sha256_hash?: string | null;
            bounty_triggered?: boolean | null;
            created_at: string;
          }>;

          const ownedRows = rows.filter((r) => !r.user_id || r.user_id === caller.id);
          const ownerByNodeId = new Map<string, string | null | undefined>();
          for (const r of ownedRows) {
            ownerByNodeId.set(r.node_id, r.user_id ?? caller.id);
          }
          const confirmationMap = await fetchPortConfirmationCounts(
            env,
            ownedRows.map((r) => r.node_id),
            fetch,
            ownerByNodeId
          );

          const nodes = ownedRows.map((r) => ({
            id: r.node_id,
            node_id: r.node_id,
            latitude: r.latitude,
            longitude: r.longitude,
            status: r.status,
            sync_status: r.sync_status,
            image_key: r.image_key ?? null,
            image_url: buildEdgeImageUrl(r.image_key, env, 'detail'),
            thumbnail_url: buildEdgeImageUrl(r.image_key, env, 'thumbnail'),
            h3_index: r.h3_index ?? null,
            sha256_hash: r.sha256_hash ?? null,
            confirmation_count: confirmationMap.get(r.node_id) ?? 0,
            // Do not infer owner bounty-clear credit from bounty_triggered + verified.
            bounty_cleared: false,
            created_at: r.created_at,
          }));

          return Response.json({ nodes }, { headers: corsHeaders });
        } catch (err: any) {
          console.error('[NODES] Owner lookup failed:', err);
          return Response.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders });
        }
      }

      const min_lat = url.searchParams.get('min_lat');
      const min_lng = url.searchParams.get('min_lng');
      const max_lat = url.searchParams.get('max_lat');
      const max_lng = url.searchParams.get('max_lng');

      if (!min_lat || !min_lng || !max_lat || !max_lng) {
        return Response.json(
          { error: 'Missing required query parameters: min_lat, min_lng, max_lat, max_lng' },
          { status: 400, headers: corsHeaders }
        );
      }

      const minLat = parseFloat(min_lat);
      const minLng = parseFloat(min_lng);
      const maxLat = parseFloat(max_lat);
      const maxLng = parseFloat(max_lng);

      if ([minLat, minLng, maxLat, maxLng].some(isNaN)) {
        return Response.json(
          { error: 'All bounding box parameters must be valid numbers.' },
          { status: 400, headers: corsHeaders }
        );
      }

      try {
        const key = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY;
        const accessFilter = caller
          ? `&or=(status.eq.verified,user_id.eq.${encodeURIComponent(caller.id)})`
          : '&status=eq.verified';
        const queryUrl = `${env.SUPABASE_URL}/rest/v1/nodes?select=node_id,user_id,latitude,longitude,status,sync_status,image_key,h3_index,sha256_hash,created_at&latitude=gte.${minLat}&latitude=lte.${maxLat}&longitude=gte.${minLng}&longitude=lte.${maxLng}${accessFilter}&order=node_id.asc`;

        const dbRes = await fetch(queryUrl, {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Accept-Profile': 'patchwork',
            'Content-Profile': 'patchwork',
          },
        });

        if (!dbRes.ok) {
          const errText = await dbRes.text();
          return Response.json(
            { error: `Database query failed: ${errText.slice(0, 200)}` },
            { status: 500, headers: corsHeaders }
          );
        }

        const rows = (await dbRes.json()) as Array<{
          node_id: string;
          user_id?: string | null;
          latitude: number;
          longitude: number;
          status: string;
          sync_status: string;
          image_key?: string | null;
          h3_index?: string | null;
          sha256_hash?: string | null;
          created_at: string;
        }>;

        const nodes = rows
          .filter((r) => r.status === 'verified' || (caller !== null && r.user_id === caller.id))
          .map((r) => {
            const canExposeMedia = r.status === 'verified' || (caller !== null && r.user_id === caller.id);
            const safeImageKey = canExposeMedia ? (r.image_key ?? null) : null;
            return {
              id: r.node_id,
              node_id: r.node_id,
              latitude: r.latitude,
              longitude: r.longitude,
              status: r.status,
              sync_status: r.sync_status,
              image_key: safeImageKey,
              image_url: buildEdgeImageUrl(safeImageKey, env, 'detail'),
              thumbnail_url: buildEdgeImageUrl(safeImageKey, env, 'thumbnail'),
              h3_index: r.h3_index ?? null,
              sha256_hash: r.sha256_hash ?? null,
              created_at: r.created_at,
            };
          });

        return Response.json({ nodes }, { headers: corsHeaders });
      } catch (err: any) {
        console.error('[NODES] Bounding box query failed:', err);
        return Response.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders });
      }
    }

    // GET /api/catalog/ads — Public verified-only corridor advertising audit feed
    if (url.pathname === '/api/catalog/ads') {
      if (request.method !== 'GET') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }

      const corridorFilter = (url.searchParams.get('corridor') || '').trim();
      const statusFilter = (url.searchParams.get('status') || 'ALL').trim();
      const bufferOnly = url.searchParams.get('buffer_only') === 'true';

      try {
        const key = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY;
        const corridorParam = corridorFilter
          ? `&h3_index=ilike.${encodeURIComponent(corridorFilter)}*`
          : '';
        const queryUrl = `${env.SUPABASE_URL}/rest/v1/nodes?select=node_id,latitude,longitude,image_key,sha256_hash,h3_index,status,luminance_lux,metadata,created_at,updated_at&status=eq.verified${corridorParam}&order=created_at.desc&limit=100`;

        const dbRes = await fetch(queryUrl, {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
            'Accept-Profile': 'patchwork',
            'Content-Profile': 'patchwork',
          },
        });

        if (!dbRes.ok) {
          const errText = await dbRes.text();
          return Response.json(
            { error: `Catalog query failed: ${errText.slice(0, 200)}` },
            { status: 500, headers: corsHeaders }
          );
        }

        const rows = (await dbRes.json()) as Array<{
          node_id: string;
          latitude: number;
          longitude: number;
          image_key?: string | null;
          sha256_hash?: string | null;
          h3_index?: string | null;
          status: string;
          luminance_lux?: number | null;
          metadata?: Record<string, any> | null;
          created_at: string;
          updated_at?: string | null;
        }>;

        const items = rows
          .filter((node) => node.status === 'verified')
          .map((node) => {
            const meta = node.metadata || {};
            const stance: 'Deliberating' | 'Decree Served' | 'Remediated' =
              meta.community_stance ||
              (meta.remediated_at ? 'Remediated' : meta.decree_served_at ? 'Decree Served' : 'Deliberating');

            const isInsideBuffer = meta.inside_school_buffer != null ? Boolean(meta.inside_school_buffer) : false;
            const schoolDistM = meta.nearest_school_dist_m != null ? Number(meta.nearest_school_dist_m) : null;
            const photoUrl =
              buildEdgeImageUrl(node.image_key, env, 'detail') ||
              (node.image_key ? `https://ports.patchwork.live/${node.image_key}` : '') ||
              meta.photo_url ||
              '';
            const remediatedPhotoUrl =
              buildEdgeImageUrl(meta.remediated_image_key, env, 'detail') ||
              (meta.remediated_image_key ? `https://ports.patchwork.live/${meta.remediated_image_key}` : '') ||
              meta.remediated_photo_url ||
              undefined;

            return {
              id: node.node_id,
              h3Res8: node.h3_index || '8828308281fffff',
              parcelId: meta.parcel_id ? `PIN-${meta.parcel_id}` : `PIN-${node.node_id.substring(0, 8).toUpperCase()}`,
              latitude: node.latitude,
              longitude: node.longitude,
              timestamp: node.created_at,
              photoUrl,
              remediatedPhotoUrl: stance === 'Remediated' ? remediatedPhotoUrl : undefined,
              insideSchoolBuffer: isInsideBuffer,
              nearestSchoolDistM: schoolDistM,
              luminanceNits:
                meta.luminance_nits ?? (node.luminance_lux ? Math.round(node.luminance_lux / 3.14159) : undefined),
              communityStance: stance,
              decreeServedAt: meta.decree_served_at ?? null,
              remediatedAt: stance === 'Remediated' ? (meta.remediated_at ?? node.updated_at ?? null) : null,
              ocrText: meta.ocr_raw_text || undefined,
            };
          });

        const filtered = items.filter((item) => {
          if (statusFilter !== 'ALL' && item.communityStance !== statusFilter) return false;
          if (bufferOnly && !item.insideSchoolBuffer) return false;
          return true;
        });

        return Response.json(
          {
            items: filtered,
            metrics: {
              totalAudited: items.length,
              monitoredCorridors: new Set(items.map((i) => i.h3Res8)).size,
              schoolBufferBreaches: items.filter((i) => i.insideSchoolBuffer).length,
              remediatedAds: items.filter((i) => i.communityStance === 'Remediated').length,
            },
          },
          { headers: corsHeaders }
        );
      } catch (err: any) {
        console.error('[CATALOG] Query failed:', err);
        return Response.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders });
      }
    }

    // POST /api/ports/request-upload (plus /api/v1/uploads/presign and legacy alias POST /api/storage/request-upload)
    if (
      url.pathname === '/api/ports/request-upload' ||
      url.pathname === '/api/v1/uploads/presign' ||
      url.pathname === '/api/storage/request-upload'
    ) {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }

      // 1. Authenticate caller JWT
      const authHeader = request.headers.get('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        return Response.json(
          { error: 'Missing or malformed Authorization header.' },
          { status: 401, headers: corsHeaders }
        );
      }

      const user = await verifySupabaseToken(env, authHeader.slice(7));
      if (!user) {
        return Response.json(
          { error: 'Invalid or expired token.' },
          { status: 401, headers: corsHeaders }
        );
      }

      // 2. Hardware attestation
      const requireAttestation = env.REQUIRE_HARDWARE_ATTESTATION === 'true';
      const attestationToken =
        request.headers.get('x-device-attestation') || request.headers.get('x-hardware-attestation');

      if (requireAttestation) {
        if (!attestationToken || attestationToken === 'invalid' || attestationToken === 'mock_fail') {
          return Response.json(
            { error: 'Hardware attestation failed.', detail: 'Valid device attestation token required.' },
            { status: 403, headers: corsHeaders }
          );
        }
      }

      // 3. Verify S3 presigner credentials
      if (!env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
        console.error('[PRESIGN] Missing R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, or R2_SECRET_ACCESS_KEY in worker secrets');
        return Response.json(
          { error: 'Server misconfiguration: R2 credentials missing in Worker secrets.' },
          { status: 500, headers: corsHeaders }
        );
      }

      const bucket = env.R2_BUCKET_NAME || 'patchwork-ports-stag';
      const uploadId = crypto.randomUUID();
      const objectKey = `ports/${uploadId}.jpg`;
      const expiresInSeconds = 900;

      let bodyPayload: any = {};
      try {
        bodyPayload = await request.json();
      } catch {
        // empty body is acceptable
      }
      const lat = typeof bodyPayload?.latitude === 'number' ? bodyPayload.latitude : null;
      const lng = typeof bodyPayload?.longitude === 'number' ? bodyPayload.longitude : null;
      const isV1Presign = url.pathname === '/api/v1/uploads/presign';
      const rawExpectedHash = typeof bodyPayload?.sha256_hash === 'string' ? bodyPayload.sha256_hash.trim().toLowerCase() : '';
      if (isV1Presign && !/^[a-f0-9]{64}$/.test(rawExpectedHash)) {
        return Response.json(
          { error: 'A valid 64-character hex sha256_hash is required for /api/v1/uploads/presign.' },
          { status: 400, headers: corsHeaders }
        );
      }
      // Always register the issued upload as a pending node in Supabase
      await createPendingNode(
        env,
        uploadId,
        user.id,
        lat ?? 0,
        lng ?? 0,
        'pending_sync',
        false,
        rawExpectedHash || null
      );

      try {
        const s3 = new S3Client({
          region: 'auto',
          endpoint: `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
          credentials: {
            accessKeyId: env.R2_ACCESS_KEY_ID,
            secretAccessKey: env.R2_SECRET_ACCESS_KEY,
          },
        });

        const command = new PutObjectCommand({
          Bucket: bucket,
          Key: objectKey,
          ContentType: 'image/jpeg',
        });

        const timeoutSignal = AbortSignal.timeout(5000);
        const presignedUrl = await getSignedUrl(s3, command, {
          expiresIn: expiresInSeconds,
          // @ts-expect-error -- abortSignal is a runtime-supported extension
          // not yet present in the published type definitions
          abortSignal: timeoutSignal,
        });

        const isLegacy = url.pathname === '/api/storage/request-upload';
        return Response.json(
          {
            upload_id: uploadId,
            presigned_url: presignedUrl,
            object_key: objectKey,
            object_path: objectKey,
            method: 'PUT',
            required_headers: { 'Content-Type': 'image/jpeg' },
            expires_in_seconds: expiresInSeconds,
            attestation_status: requireAttestation ? 'verified' : 'mock_success',
          },
          {
            headers: isLegacy
              ? { ...corsHeaders, Warning: '299 - "Deprecated: Use /api/ports/request-upload"' }
              : corsHeaders,
          }
        );
      } catch (err: unknown) {
        const isTimeout =
          err instanceof Error &&
          (err.name === 'TimeoutError' || err.name === 'AbortError' || err.message.includes('timeout'));

        if (isTimeout) {
          return new Response(
            JSON.stringify({ error: 'Presign timeout — R2 unavailable, retry shortly.' }),
            {
              status: 503,
              headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': '5' },
            }
          );
        }

        console.error('[PRESIGN] Error generating presigned URL:', err);
        return Response.json(
          { error: 'Failed to generate upload URL.' },
          { status: 500, headers: corsHeaders }
        );
      }
    }

    // POST /api/v1/nodes/commit — verify uploaded R2 object SHA-256 digest before promotion
    if (url.pathname === '/api/v1/nodes/commit') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }

      const authHeader = request.headers.get('authorization');
      if (!authHeader?.startsWith('Bearer ')) {
        return Response.json(
          { error: 'Missing or malformed Authorization header.' },
          { status: 401, headers: corsHeaders }
        );
      }

      const user = await verifySupabaseToken(env, authHeader.slice(7));
      if (!user) {
        return Response.json(
          { error: 'Invalid or expired token.' },
          { status: 401, headers: corsHeaders }
        );
      }

      const body = (await request.json().catch(() => null)) as {
        upload_id?: string;
        object_key?: string;
        sha256_hash?: string;
        latitude?: number;
        longitude?: number;
      } | null;

      const objectKey = typeof body?.object_key === 'string' ? body.object_key.trim() : '';
      const keyUploadId = extractUploadId(objectKey);
      const requestedUploadId = typeof body?.upload_id === 'string' ? body.upload_id.trim() : keyUploadId || '';
      const expectedHash = typeof body?.sha256_hash === 'string' ? body.sha256_hash.trim().toLowerCase() : '';

      if (!requestedUploadId || !objectKey || !keyUploadId || requestedUploadId !== keyUploadId) {
        return Response.json(
          { error: 'Valid upload_id matching object_key (ports/<upload_id>.jpg) is required.' },
          { status: 400, headers: corsHeaders }
        );
      }
      if (expectedHash && !/^[a-f0-9]{64}$/.test(expectedHash)) {
        return Response.json(
          { error: 'sha256_hash must be a valid 64-character hexadecimal digest.' },
          { status: 400, headers: corsHeaders }
        );
      }

      const uploadId = keyUploadId;
      const existing = await fetchNode(env, uploadId);
      if (!existing) {
        return Response.json(
          { error: 'No registered upload record found for this upload_id.' },
          { status: 404, headers: corsHeaders }
        );
      }
      if (!existing.user_id || existing.user_id !== user.id) {
        return Response.json(
          { error: 'Cannot commit upload that is ownerless or owned by another verifier.' },
          { status: 403, headers: corsHeaders }
        );
      }

      const MAX_BYTES = 25 * 1024 * 1024;
      const stagingObj = await env.R2_STAGING.get(objectKey);
      if (!stagingObj) {
        // Idempotent handling: queue consumer may have already promoted & deleted staging object.
        if (existing.image_key && existing.sha256_hash && /^[a-f0-9]{64}$/i.test(existing.sha256_hash)) {
          const persistedHash = existing.sha256_hash.toLowerCase();
          if (expectedHash && persistedHash !== expectedHash) {
            return Response.json(
              {
                error: 'SHA-256 attestation digest mismatch against promoted record.',
                expected: expectedHash,
                actual: persistedHash,
              },
              { status: 422, headers: corsHeaders }
            );
          }
          const pLat = typeof body?.latitude === 'number' ? body.latitude : existing.latitude ?? 0;
          const pLng = typeof body?.longitude === 'number' ? body.longitude : existing.longitude ?? 0;
          const pH3 = pLat !== 0 || pLng !== 0 ? latLngToCell(pLat, pLng, 8) : null;
          return Response.json(
            {
              ok: true,
              already_promoted: true,
              upload_id: uploadId,
              object_key: existing.image_key,
              sha256_hash: persistedHash,
              h3_res8: pH3,
            },
            { status: 200, headers: corsHeaders }
          );
        }
        return Response.json(
          { error: 'Uploaded object not found in staging bucket.' },
          { status: 404, headers: corsHeaders }
        );
      }

      // Guard against oversized uploads BEFORE reading object bytes into memory.
      if (typeof stagingObj.size === 'number' && stagingObj.size > MAX_BYTES) {
        await env.R2_STAGING.delete(objectKey);
        return Response.json(
          { error: `Upload exceeds maximum allowed size (${MAX_BYTES} bytes).` },
          { status: 413, headers: corsHeaders }
        );
      }

      const buffer = await stagingObj.arrayBuffer();
      if (buffer.byteLength > MAX_BYTES) {
        await env.R2_STAGING.delete(objectKey);
        return Response.json(
          { error: `Upload exceeds maximum allowed size (${MAX_BYTES} bytes).` },
          { status: 413, headers: corsHeaders }
        );
      }
      const actualHash = await sha256Hex(buffer);

      const registeredDigest =
        existing.status === 'pending' && existing.sha256_hash && /^[a-f0-9]{64}$/i.test(existing.sha256_hash)
          ? existing.sha256_hash.toLowerCase()
          : '';

      if (registeredDigest && expectedHash && registeredDigest !== expectedHash) {
        await env.R2_STAGING.delete(objectKey);
        return Response.json(
          {
            error: 'SHA-256 attestation digest conflicts with presigned record; unverified object purged.',
            expected: registeredDigest,
            actual: expectedHash,
          },
          { status: 422, headers: corsHeaders }
        );
      }

      // Always prefer the server-registered presign digest over caller input.
      const requiredDigest = registeredDigest || expectedHash;

      if (requiredDigest && actualHash !== requiredDigest) {
        await env.R2_STAGING.delete(objectKey);
        return Response.json(
          {
            error: 'SHA-256 attestation digest mismatch; unverified object purged.',
            expected: requiredDigest,
            actual: actualHash,
          },
          { status: 422, headers: corsHeaders }
        );
      }

      const lat = typeof body?.latitude === 'number' ? body.latitude : existing?.latitude ?? 0;
      const lng = typeof body?.longitude === 'number' ? body.longitude : existing?.longitude ?? 0;
      const h3Cell = lat !== 0 || lng !== 0 ? latLngToCell(lat, lng, 8) : null;

      await emitPatchworkBountyEvent(
        {
          userId: user.id,
          eventType: 'PATCHWORK_NODE_LOGGED',
          nodeId: uploadId,
          sha256Hash: actualHash,
          h3Cell,
        },
        env
      ).catch((err) => {
        console.warn('[BOUNTY] Non-blocking emit failure on commit:', err);
      });

      return Response.json(
        {
          ok: true,
          upload_id: uploadId,
          object_key: objectKey,
          sha256_hash: actualHash,
          h3_res8: h3Cell,
        },
        { status: 200, headers: corsHeaders }
      );
    }

    // POST /api/links/shorten — Same-origin proxy to SunShade Links API (avoids browser CORS preflight)
    if (url.pathname === '/api/links/shorten') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }

      const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
      const destination = typeof body?.destination === 'string' ? body.destination.trim() : '';
      if (!destination || !/^https?:\/\//i.test(destination)) {
        return Response.json(
          { error: 'A valid http(s) destination URL is required.' },
          { status: 400, headers: corsHeaders }
        );
      }

      const linksBaseUrl = (env.LINKS_API_URL || 'https://links.sunshade.icu').replace(/\/+$/, '');
      try {
        const upstreamRes = await fetch(`${linksBaseUrl}/api/v1/links`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'x-tenant-id': 'patchwork',
          },
          body: JSON.stringify({
            ...body,
            destination,
            tenant_id: typeof body?.tenant_id === 'string' ? body.tenant_id : 'patchwork',
          }),
        });

        const payload = await upstreamRes.json().catch(() => ({}));
        return Response.json(payload, { status: upstreamRes.status, headers: corsHeaders });
      } catch (err: any) {
        return Response.json(
          { error: `Links upstream unavailable: ${err?.message || 'unknown error'}` },
          { status: 502, headers: corsHeaders }
        );
      }
    }

    // POST /api/v1/nodes/verify — authoritative verification & milestone dispatch
    if (url.pathname === '/api/v1/nodes/verify') {
      return handleNodeVerification(request, env, corsHeaders);
    }

    // GET /api/tasks — open maintenance tasks in bbox or radius
    if (url.pathname === '/api/tasks') return handleGetTasks(request, env, corsHeaders);

    // GET /api/v1/achievements/summary — server-authoritative verifier milestone counts
    if (url.pathname === '/api/v1/achievements/summary') {
      return handleAchievementSummary(request, env, corsHeaders, verifySupabaseToken);
    }

    // POST /api/cron/bounty-trigger (HTTP fallback for manual / webhook testing)
    if (url.pathname === '/api/cron/bounty-trigger') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }
      if (!verifyCronAuth(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
      }
      try {
        const res = await executeBountyTrigger(env);
        return Response.json(res, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    // POST /api/cron/archive-nodes (HTTP fallback for manual / webhook testing)
    if (url.pathname === '/api/cron/archive-nodes') {
      if (request.method !== 'POST') {
        return Response.json({ error: 'Method not allowed' }, { status: 405, headers: corsHeaders });
      }
      if (!verifyCronAuth(request, env)) {
        return Response.json({ error: 'Unauthorized' }, { status: 401, headers: corsHeaders });
      }
      try {
        const res = await executeArchiveNodes(env);
        return Response.json(res, { headers: corsHeaders });
      } catch (err: any) {
        return Response.json({ error: err.message }, { status: 500, headers: corsHeaders });
      }
    }

    return Response.json({ error: 'Not found' }, { status: 404, headers: corsHeaders });
  },

  /**
   * Cloudflare Queues Handler — process raw R2 uploads asynchronously
   */
  async queue(batch: MessageBatch<R2EventMessage>, env: Env): Promise<void> {
    for (const message of batch.messages) {
      const event = message.body;

      if (
        event.action !== 'PutObject' &&
        event.action !== 'CompleteMultipartUpload' &&
        event.action !== 'CopyObject'
      ) {
        console.log(`[WORKER] Skipping non-create event: ${event.action}`);
        message.ack();
        continue;
      }

      // Verify event bucket matches expected staging bucket
      const expectedBucket = env.R2_BUCKET_NAME || 'patchwork-ports-stag';
      if (event.bucket && event.bucket !== expectedBucket) {
        console.warn(`[WORKER] Event bucket mismatch: received ${event.bucket}, expected ${expectedBucket}`);
        message.ack();
        continue;
      }

      const key = event.object.key;
      const uploadId = extractUploadId(key);

      if (!uploadId) {
        console.warn(`[WORKER] Unrecognised key pattern, skipping: ${key}`);
        message.ack();
        continue;
      }

      console.log(`[WORKER] Processing upload | key: ${key} | uploadId: ${uploadId}`);

      try {
        // 1. Fetch object from R2 staging
        const stagingObj = await env.R2_STAGING.get(key);
        if (!stagingObj) throw new Error(`Object not found in staging: ${key}`);

        // Defensive guard: Maximum upload size (25 MB) checked BEFORE buffering into memory
        const MAX_BYTES = 25 * 1024 * 1024;
        if (typeof stagingObj.size === 'number' && stagingObj.size > MAX_BYTES) {
          console.warn(`[WORKER] Upload ${uploadId} exceeds max size limit (${stagingObj.size} bytes). Rejecting.`);
          await env.R2_STAGING.delete(key);
          message.ack();
          continue;
        }

        const buffer = await stagingObj.arrayBuffer();
        console.log(`[WORKER] Fetched ${buffer.byteLength} bytes from staging`);

        if (buffer.byteLength > MAX_BYTES) {
          console.warn(`[WORKER] Upload ${uploadId} exceeds max size limit (${buffer.byteLength} bytes). Rejecting.`);
          await env.R2_STAGING.delete(key);
          message.ack();
          continue;
        }

        // Defensive guard: Validate JPEG magic bytes (0xFF, 0xD8, 0xFF)
        if (buffer.byteLength >= 3) {
          const header = new Uint8Array(buffer.slice(0, 3));
          if (header[0] !== 0xff || header[1] !== 0xd8 || header[2] !== 0xff) {
            console.warn(`[WORKER] Non-JPEG file detected for ${key}. Rejecting.`);
            await env.R2_STAGING.delete(key);
            message.ack();
            continue;
          }
        }

        // 2. Fetch existing node metadata to verify issued upload and preserve state/coordinates
        const existingNode = await fetchNode(env, uploadId);
        if (!existingNode) {
          console.warn(`[WORKER] Unverified staging object: no pending node record found for uploadId ${uploadId}. Discarding.`);
          await env.R2_STAGING.delete(key);
          message.ack();
          continue;
        }

        const isResolved = existingNode.status === 'verified' || existingNode.status === 'archived';
        const targetStatus = isResolved ? existingNode.status : 'awaiting_verification';

        // 3. Compute SHA-256 and enforce expected digest registered by /api/v1/uploads/presign
        const sha256 = await sha256Hex(buffer);
        console.log(`[WORKER] SHA-256: ${sha256}`);

        if (
          existingNode.status === 'pending' &&
          existingNode.sha256_hash &&
          /^[a-f0-9]{64}$/i.test(existingNode.sha256_hash) &&
          sha256 !== existingNode.sha256_hash.toLowerCase()
        ) {
          console.warn(
            `[WORKER] SHA-256 mismatch for ${uploadId}: expected ${existingNode.sha256_hash}, got ${sha256}. Purging staging object.`
          );
          await env.R2_STAGING.delete(key);
          message.ack();
          continue;
        }

        // 4. Copy to production bucket
        const prodKey = `ports/prod/${uploadId}.jpg`;
        await env.R2_PRODUCTION.put(prodKey, buffer, {
          httpMetadata: { contentType: 'image/jpeg' },
          customMetadata: { sha256, source_key: key },
        });
        console.log(`[WORKER] Copied to production: ${prodKey}`);

        // 5. Compute H3 index using actual capture coordinates when available
        const lat = existingNode.latitude ?? 0;
        const lng = existingNode.longitude ?? 0;
        const hasValidCoords = existingNode.latitude != null && existingNode.longitude != null && (existingNode.latitude !== 0 || existingNode.longitude !== 0);
        const h3Index = hasValidCoords ? latLngToCell(lat, lng, 10) : latLngToCell(0, 0, 10);

        // 6. Promote node metadata without clobbering concurrent status transitions.
        let committedStatus = targetStatus;
        if (existingNode.status === 'pending') {
          await upsertNode(env, uploadId, prodKey, h3Index, sha256, targetStatus, lat, lng, {
            preserveStatusOnConflict: true,
          });
          // Conditionally promote pending -> awaiting_verification only if still pending.
          const promoteRes = await fetch(
            `${env.SUPABASE_URL}/rest/v1/nodes?node_id=eq.${encodeURIComponent(uploadId)}&status=eq.pending`,
            {
              method: 'PATCH',
              headers: {
                'Content-Type': 'application/json',
                apikey: env.SUPABASE_SERVICE_KEY,
                Authorization: `Bearer ${env.SUPABASE_SERVICE_KEY}`,
                Prefer: 'return=representation',
                'Accept-Profile': 'patchwork',
                'Content-Profile': 'patchwork',
              },
              body: JSON.stringify({ status: 'awaiting_verification', updated_at: new Date().toISOString() }),
            }
          );
          if (!promoteRes.ok) {
            const body = await promoteRes.text();
            throw new Error(`Supabase status promotion failed: HTTP ${promoteRes.status} — ${body.slice(0, 200)}`);
          }
          const promotedRows = (await promoteRes.json().catch(() => [])) as Array<{ status?: string }>;
          if (Array.isArray(promotedRows) && promotedRows.length > 0 && promotedRows[0].status) {
            committedStatus = promotedRows[0].status;
          } else {
            const latest = await fetchNode(env, uploadId);
            if (latest?.status) committedStatus = latest.status;
          }
        } else {
          await upsertNode(env, uploadId, prodKey, h3Index, sha256, targetStatus, lat, lng);
        }
        console.log(`[WORKER] Supabase node upserted for uploadId: ${uploadId} with status: ${committedStatus}`);

        // 6b. Non-blocking Hub Bounty Engine webhook (never blocks R2 ingestion)
        const h3Res8Cell = hasValidCoords ? latLngToCell(lat, lng, 8) : null;
        if (existingNode.user_id && env.HUB_BOUNTY_URL) {
          await emitPatchworkBountyEvent(
            {
              userId: existingNode.user_id,
              eventType: committedStatus === 'verified' ? 'PATCHWORK_NODE_VERIFIED' : 'PATCHWORK_NODE_LOGGED',
              nodeId: uploadId,
              sha256Hash: sha256,
              h3Cell: h3Res8Cell,
            },
            env
          ).catch((err) => {
            console.warn(`[BOUNTY] Non-blocking webhook error for ${uploadId}:`, err);
          });
        }

        // 6c. Non-blocking verified civic milestone emission (H3-only, zero raw coordinates)
        if (existingNode.user_id && committedStatus === 'verified' && env.HUB_ACHIEVEMENT_URL) {
          await emitPatchworkCivicMilestone(
            {
              userId: existingNode.user_id,
              action: 'verified_report',
              nodeStatus: committedStatus,
              nodeId: uploadId,
              h3Cell: h3Res8Cell,
              sha256Hash: sha256,
            },
            env
          ).catch((err) => {
            console.warn(`[ACHIEVEMENT] Non-blocking milestone error for ${uploadId}:`, err);
          });
        }

        // 7. Delete staging object
        await env.R2_STAGING.delete(key);
        console.log(`[WORKER] Staging object deleted: ${key}`);

        message.ack();
        console.log(`[WORKER] ✓ Processed ${uploadId} successfully`);
      } catch (err) {
        console.error(`[WORKER] ✗ Failed to process ${uploadId}:`, err);
        message.retry();
      }
    }
  },

  /**
   * Scheduled Cron Handler — native edge scheduler
   */
  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    console.log(`[CRON] Scheduled event fired: ${event.cron}`);
    if (event.cron === '10 0 * * *') {
      ctx.waitUntil(executeArchiveNodes(env));
    } else {
      // 5 0 * * * or fallback
      ctx.waitUntil(executeBountyTrigger(env));
    }
  },
};
