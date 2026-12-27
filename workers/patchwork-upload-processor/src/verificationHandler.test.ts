import { describe, it, expect, vi } from 'vitest';
import {
  handleAchievementSummary,
  handleNodeVerification,
} from './verificationHandler';
import type { Env } from './index';

const baseEnv = {
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_KEY: 'service-key',
  CRON_SECRET: 'cron-secret',
  HUB_ACHIEVEMENT_URL: 'https://hub-stag.sunshade.icu/api/webhooks/achievements',
  HUB_ACHIEVEMENT_WEBHOOK_SECRET: 'hmac-secret',
} as unknown as Env;

const cors = { 'Access-Control-Allow-Origin': '*' };

describe('verificationHandler (PR #39 review fixes)', () => {
  it('rejects unauthenticated requests to /api/v1/nodes/verify', async () => {
    const req = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      body: JSON.stringify({ node_id: 'n1', action: 'verified_report' }),
    });
    const res = await handleNodeVerification(req, baseEnv, cors);
    expect(res.status).toBe(401);
  });

  it('transitions awaiting_verification node to verified and emits H3-only milestone for reporter', async () => {
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body as string | undefined });
      if (url.includes('/rest/v1/nodes?node_id=eq.node-123&select=')) {
        return new Response(
          JSON.stringify([
            {
              node_id: 'node-123',
              user_id: 'reporter-1',
              status: 'awaiting_verification',
              latitude: 39.1031,
              longitude: -84.512,
              sha256_hash: 'b'.repeat(64),
              bounty_triggered: false,
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const req = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: 'node-123', action: 'verified_report' }),
    });
    const res = await handleNodeVerification(req, baseEnv, cors, fetchFn as any);
    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.status).toBe('verified');
    expect(json.bounty_cleared).toBe(false);
    expect(json.milestone.ok).toBe(true);

    const webhookCall = calls.find((c) => c.url.includes('hub-stag.sunshade.icu'));
    expect(webhookCall).toBeTruthy();
    const body = JSON.parse(webhookCall!.body!);
    expect(body.user_id).toBe('reporter-1');
    expect(body.achievement_id).toBe('patchwork:first_verified_report');
    expect(body.context.h3_cell).toBeTruthy();
    expect(webhookCall!.body).not.toContain('39.1031');
    expect(webhookCall!.body).not.toContain('-84.512');
  });

  it('rejects stale_bounty_cleared when bounty was not triggered and credits verifier when triggered', async () => {
    const untriggeredFetch = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { node_id: 'n1', user_id: 'rep-1', status: 'awaiting_verification', bounty_triggered: false },
        ]),
        { status: 200 }
      )
    );
    const badReq = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: 'n1',
        action: 'stale_bounty_cleared',
        verifier_user_id: 'ver-9',
      }),
    });
    const badRes = await handleNodeVerification(badReq, baseEnv, cors, untriggeredFetch as any);
    expect(badRes.status).toBe(409);

    let webhookBody = '';
    const triggeredFetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('hub-stag.sunshade.icu')) {
        webhookBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            node_id: 'n2',
            user_id: 'rep-1',
            status: 'awaiting_verification',
            latitude: 39.1031,
            longitude: -84.512,
            bounty_triggered: true,
          },
        ]),
        { status: 200 }
      );
    });
    const goodReq = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        node_id: 'n2',
        action: 'stale_bounty_cleared',
        verifier_user_id: 'ver-9',
      }),
    });
    const goodRes = await handleNodeVerification(goodReq, baseEnv, cors, triggeredFetch as any);
    expect(goodRes.status).toBe(200);
    const payload = JSON.parse(webhookBody);
    expect(payload.user_id).toBe('ver-9');
    expect(payload.achievement_id).toBe('patchwork:bounty_responder');
  });

  it('returns server-authoritative milestone summary counts with zero coordinates', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/rest/v1/nodes?')) {
        return new Response(
          JSON.stringify([
            { node_id: 'n1', status: 'verified', bounty_triggered: true },
            { node_id: 'n2', status: 'awaiting_verification', bounty_triggered: true },
            { node_id: 'n3', status: 'verified', bounty_triggered: false },
          ]),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify([{ node_id: 'n1' }, { node_id: 'n1' }, { node_id: 'n3' }]),
        { status: 200 }
      );
    });

    const req = new Request('https://api.test/api/v1/achievements/summary', {
      method: 'GET',
      headers: { Authorization: 'Bearer user-jwt' },
    });
    const res = await handleAchievementSummary(
      req,
      baseEnv,
      cors,
      async () => ({ id: 'caller-1' }),
      fetchFn as any
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({
      verified_reports: 2,
      corroborations: 3,
      stale_bounties_cleared: 1,
    });
  });
});
