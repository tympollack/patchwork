import { LinksClient } from '@digitalcanopy/links';
import {
  buildH3DeepLink,
  buildNodeDeepLink,
  createH3Shortlink,
  createNodeShortlink,
  parsePatchworkDeepLink,
  resetShortlinkCacheForTesting,
} from '../src/services/shortlinks';

describe('TASK-LNK-DOGFOOD-PATCHWORK: @digitalcanopy/links shortlinks', () => {
  beforeEach(() => {
    resetShortlinkCacheForTesting();
  });

  it('builds sanitized canonical deep links for civic nodes and H3 cells', () => {
    expect(buildNodeDeepLink('node-123', 'https://patchwork.sunshade.icu')).toBe(
      'https://patchwork.sunshade.icu/?node=node-123'
    );
    expect(buildH3DeepLink('8a2a1072b59ffff', 'https://patchwork-stag.sunshade.icu/')).toBe(
      'https://patchwork-stag.sunshade.icu/?h3=8a2a1072b59ffff'
    );
  });

  it('parses node and h3 query parameters cleanly', () => {
    expect(parsePatchworkDeepLink('?node=abc-123')).toEqual({
      nodeId: 'abc-123',
      h3Index: undefined,
    });
    expect(parsePatchworkDeepLink('?h3=8a2a1072b59ffff')).toEqual({
      nodeId: undefined,
      h3Index: '8a2a1072b59ffff',
    });
    expect(parsePatchworkDeepLink('')).toEqual({});
  });

  it('creates and caches node shortlinks via LinksClient', async () => {
    const mockFetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 201,
      statusText: 'Created',
      json: async () => ({
        id: 'lnk_pw_1',
        slug: 'pw-node-1',
        short_url: 'https://links.sunshade.icu/pw-node-1/patchwork',
        destination_url: 'https://patchwork.sunshade.icu/?node=node-1',
        channel: 'patchwork',
        created_at: '2026-12-15T00:00:00.000Z',
      }),
    });

    const client = new LinksClient({
      baseUrl: 'https://links.sunshade.icu',
      tenantId: 'patchwork',
      fetch: mockFetch as unknown as typeof fetch,
    });

    const first = await createNodeShortlink('node-1', {
      baseOrigin: 'https://patchwork.sunshade.icu',
      client,
    });
    expect(first).toEqual({
      shortUrl: 'https://links.sunshade.icu/pw-node-1/patchwork',
      destinationUrl: 'https://patchwork.sunshade.icu/?node=node-1',
      shortened: true,
    });

    const second = await createNodeShortlink('node-1', {
      baseOrigin: 'https://patchwork.sunshade.icu',
      client,
    });
    expect(second.shortUrl).toBe(first.shortUrl);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to canonical URL when offline or shortener fails', async () => {
    const failingFetch = jest.fn().mockRejectedValue(new Error('Network offline'));
    const client = new LinksClient({
      baseUrl: 'https://links.sunshade.icu',
      tenantId: 'patchwork',
      fetch: failingFetch as unknown as typeof fetch,
      enableFallback: true,
    });

    const result = await createH3Shortlink('8a2a1072b59ffff', {
      baseOrigin: 'https://patchwork.sunshade.icu',
      client,
    });

    expect(result).toEqual({
      shortUrl: 'https://patchwork.sunshade.icu/?h3=8a2a1072b59ffff',
      destinationUrl: 'https://patchwork.sunshade.icu/?h3=8a2a1072b59ffff',
      shortened: false,
    });
  });
});
