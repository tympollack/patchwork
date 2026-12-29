import { describe, it, expect, vi } from 'vitest';
import {
  fetchPortConfirmationCounts,
  handleAchievementSummary,
  handleNodeVerification,
} from './verificationHandler';
import type { Env } from './index';

const baseEnv = {
  SUPABASE_URL: 'https://supabase.test',
  SUPABASE_SERVICE_KEY: 'service-key',
  CRON_SECRET: 'cron-secret',
  HUB_BOUNTY_URL: 'https://hub-stag.sunshade.icu/api/webhooks/bounties',
  HUB_BOUNTY_WEBHOOK_SECRET: 'bounty-hmac-secret',
  HUB_ACHIEVEMENT_URL: 'https://hub-stag.sunshade.icu/api/webhooks/achievements',
  HUB_ACHIEVEMENT_WEBHOOK_SECRET: 'hmac-secret',
} as unknown as Env;

const cors = { 'Access-Control-Allow-Origin': '*' };

describe('verificationHandler (PR #39 & PR #55 review fixes)', () => {
  it('rejects unauthenticated requests to /api/v1/nodes/verify', async () => {
    const req = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      body: JSON.stringify({ node_id: 'n1', action: 'verified_report' }),
    });
    const res = await handleNodeVerification(req, baseEnv, cors);
    expect(res.status).toBe(401);
  });

  it('transitions awaiting_verification node to verified and emits both milestone and PATCHWORK_NODE_VERIFIED bounty', async () => {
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
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify([{ node_id: 'node-123', status: 'verified' }]), {
          status: 200,
        });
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

    const achCall = calls.find((c) => c.url.includes('/webhooks/achievements'));
    expect(achCall).toBeTruthy();
    const achBody = JSON.parse(achCall!.body!);
    expect(achBody.user_id).toBe('reporter-1');
    expect(achBody.achievement_id).toBe('patchwork:first_verified_report');
    expect(achBody.context.h3_cell).toBeTruthy();
    expect(achCall!.body).not.toContain('39.1031');
    expect(achCall!.body).not.toContain('-84.512');

    const bountyCall = calls.find((c) => c.url.includes('/webhooks/bounties'));
    expect(bountyCall).toBeTruthy();
    const bountyBody = JSON.parse(bountyCall!.body!);
    expect(bountyBody.event_type).toBe('PATCHWORK_NODE_VERIFIED');
    expect(bountyBody.user_id).toBe('reporter-1');
  });

  it('returns 409 and emits no milestone when conditional PATCH updates zero rows and node is not verified', async () => {
    const webhookCalls: string[] = [];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('hub-stag.sunshade.icu')) {
        webhookCalls.push(url);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            node_id: 'n-race',
            user_id: 'rep-1',
            status: 'awaiting_verification',
            bounty_triggered: false,
          },
        ]),
        { status: 200 }
      );
    });

    const req = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: 'n-race', action: 'verified_report' }),
    });
    const res = await handleNodeVerification(req, baseEnv, cors, fetchFn as any);
    expect(res.status).toBe(409);
    expect(webhookCalls).toHaveLength(0);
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
      if (url.includes('/webhooks/achievements')) {
        webhookBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('/webhooks/bounties')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify([{ node_id: 'n2', status: 'verified' }]), { status: 200 });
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

  it('excludes owner uploads and deduplicates distinct peer corroborations', async () => {
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify([
          { node_id: 'n1', user_id: 'owner-1' },
          { node_id: 'n1', user_id: 'peer-a' },
          { node_id: 'n1', user_id: 'peer-a' },
          { node_id: 'n1', user_id: 'peer-b' },
          { node_id: 'n2', user_id: 'owner-1' },
        ]),
        { status: 200 }
      )
    );
    const ownerMap = new Map([
      ['n1', 'owner-1'],
      ['n2', 'owner-1'],
    ]);
    const counts = await fetchPortConfirmationCounts(baseEnv, ['n1', 'n2'], fetchFn as any, ownerMap);
    expect(counts.get('n1')).toBe(2);
    expect(counts.get('n2')).toBeUndefined();
  });

  it('returns summary counts excluding owner uploads and never attributing bounty clears to owner', async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('/rest/v1/nodes?')) {
        return new Response(
          JSON.stringify([
            { node_id: 'n1', user_id: 'caller-1', status: 'verified' },
            { node_id: 'n2', user_id: 'caller-1', status: 'awaiting_verification' },
            { node_id: 'n3', user_id: 'caller-1', status: 'verified' },
          ]),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify([
          { node_id: 'n1', user_id: 'caller-1' },
          { node_id: 'n1', user_id: 'peer-1' },
          { node_id: 'n3', user_id: 'peer-2' },
        ]),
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
      corroborations: 2,
      stale_bounties_cleared: 0,
    });
  });

  it('sends null h3_cell on verified bounty webhook for GPS-less sentinel (0,0) nodes', async () => {
    const { latLngToCell } = await import('h3-js');
    const sentinelRes10 = latLngToCell(0, 0, 10);
    let bountyBody = '';
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/webhooks/bounties')) {
        bountyBody = String(init?.body ?? '');
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.includes('/webhooks/achievements')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (init?.method === 'PATCH') {
        return new Response(JSON.stringify([{ node_id: 'n-nogps', status: 'verified' }]), { status: 200 });
      }
      return new Response(
        JSON.stringify([
          {
            node_id: 'n-nogps',
            user_id: 'rep-1',
            status: 'awaiting_verification',
            latitude: 0,
            longitude: 0,
            h3_index: sentinelRes10,
            sha256_hash: 'c'.repeat(64),
            bounty_triggered: false,
          },
        ]),
        { status: 200 }
      );
    });

    const req = new Request('https://api.test/api/v1/nodes/verify', {
      method: 'POST',
      headers: { Authorization: 'Bearer cron-secret', 'Content-Type': 'application/json' },
      body: JSON.stringify({ node_id: 'n-nogps', action: 'verified_report' }),
    });
    const res = await handleNodeVerification(req, baseEnv, cors, fetchFn as any);
    expect(res.status).toBe(200);
    expect(JSON.parse(bountyBody).h3_cell).toBeNull();
  });
});
