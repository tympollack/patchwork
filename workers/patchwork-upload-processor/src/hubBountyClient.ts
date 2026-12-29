/**
 * Hub Bounty Engine Webhook Client (server-side only).
 *
 * Emits signed, idempotent attestations from the Cloudflare Worker to
 * hub.sunshade.icu without exposing any Hub secret keys to Expo clients.
 */

export type PatchworkBountyEventType = 'PATCHWORK_NODE_LOGGED' | 'PATCHWORK_NODE_VERIFIED';

export interface PatchworkBountyEventInput {
  userId: string;
  eventType: PatchworkBountyEventType;
  nodeId: string;
  sha256Hash: string;
  idempotencyKey?: string;
  h3Cell?: string | null;
}

export interface HubBountyEnv {
  HUB_BOUNTY_URL?: string;
  HUB_BOUNTY_WEBHOOK_SECRET?: string;
  SUNSHADE_HMAC_SECRET?: string;
}

export interface HubBountyEmitResult {
  ok: boolean;
  skipped?: boolean;
  status?: number;
  idempotencyKey: string;
  error?: string;
}

export function buildBountyIdempotencyKey(
  eventType: PatchworkBountyEventType,
  nodeId: string,
  userId: string
): string {
  return `pw:${eventType}:${nodeId}:${userId}`;
}

export async function signWebhookPayloadHmac(payload: string, secret: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function emitPatchworkBountyEvent(
  input: PatchworkBountyEventInput,
  env: HubBountyEnv,
  fetchFn: typeof fetch = fetch
): Promise<HubBountyEmitResult> {
  const idempotencyKey =
    input.idempotencyKey || buildBountyIdempotencyKey(input.eventType, input.nodeId, input.userId);

  const targetUrl = env.HUB_BOUNTY_URL?.trim();
  const secret = (env.HUB_BOUNTY_WEBHOOK_SECRET || env.SUNSHADE_HMAC_SECRET || '').trim();

  if (!targetUrl || !secret) {
    console.warn(
      `[BOUNTY] Skipping ${input.eventType} for node ${input.nodeId}: HUB_BOUNTY_URL or webhook secret not configured.`
    );
    return { ok: true, skipped: true, idempotencyKey };
  }

  const body = JSON.stringify({
    event_type: input.eventType,
    node_id: input.nodeId,
    user_id: input.userId,
    sha256_hash: input.sha256Hash,
    h3_cell: input.h3Cell ?? null,
    idempotency_key: idempotencyKey,
    emitted_at: new Date().toISOString(),
  });

  const signature = await signWebhookPayloadHmac(body, secret);

  const MAX_ATTEMPTS = 3;
  let lastStatus: number | undefined;
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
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

      lastStatus = res.status;
      if (res.ok) {
        return { ok: true, status: res.status, idempotencyKey };
      }

      lastError = `HTTP ${res.status}`;
      console.warn(
        `[BOUNTY] Non-200 Hub response (attempt ${attempt}/${MAX_ATTEMPTS}) for ${idempotencyKey}: ${lastError}`
      );
      if (res.status < 500) {
        // 4xx errors are non-retryable
        return { ok: false, status: res.status, idempotencyKey, error: lastError };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      console.warn(
        `[BOUNTY] Hub webhook request error (attempt ${attempt}/${MAX_ATTEMPTS}) for ${idempotencyKey}: ${lastError}`
      );
    }
  }

  return { ok: false, status: lastStatus, idempotencyKey, error: lastError };
}
