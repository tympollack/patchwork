import { LinksClient, sanitizeUrl } from '@digitalcanopy/links';

const DEFAULT_PATCHWORK_ORIGIN = 'https://patchwork.sunshade.icu';

const shortlinkCache = new Map<string, string>();

let sharedClient: LinksClient | null = null;

function getShortlinksClient(): LinksClient {
  if (!sharedClient) {
    sharedClient = new LinksClient({
      baseUrl: process.env.EXPO_PUBLIC_LINKS_API_URL || 'https://links.sunshade.icu',
      tenantId: 'patchwork',
      enableFallback: true,
      timeoutMs: 3500,
    });
  }
  return sharedClient;
}

export function resetShortlinkCacheForTesting(): void {
  shortlinkCache.clear();
  sharedClient = null;
}

export function resolvePatchworkBaseOrigin(explicitOrigin?: string): string {
  const candidate =
    explicitOrigin?.trim() ||
    process.env.EXPO_PUBLIC_APP_URL?.trim() ||
    (typeof window !== 'undefined' &&
    window.location?.origin &&
    window.location.hostname.endsWith('sunshade.icu')
      ? window.location.origin
      : DEFAULT_PATCHWORK_ORIGIN);

  return candidate.replace(/\/+$/, '');
}

export function buildNodeDeepLink(nodeId: string, baseOrigin?: string): string {
  const origin = resolvePatchworkBaseOrigin(baseOrigin);
  return sanitizeUrl(`${origin}/?node=${encodeURIComponent(nodeId)}`);
}

export function buildH3DeepLink(h3Index: string, baseOrigin?: string): string {
  const origin = resolvePatchworkBaseOrigin(baseOrigin);
  return sanitizeUrl(`${origin}/?h3=${encodeURIComponent(h3Index)}`);
}

export interface ShortlinkResolution {
  shortUrl: string;
  destinationUrl: string;
  shortened: boolean;
}

export interface CreateShortlinkOptions {
  baseOrigin?: string;
  client?: LinksClient;
  channel?: string;
  metadata?: Record<string, unknown>;
}

async function resolveShortlink(
  cacheKey: string,
  destinationUrl: string,
  campaign: 'civic-node' | 'h3-cell',
  options: CreateShortlinkOptions = {}
): Promise<ShortlinkResolution> {
  const cached = shortlinkCache.get(cacheKey);
  if (cached) {
    return {
      shortUrl: cached,
      destinationUrl,
      shortened: cached !== destinationUrl,
    };
  }

  const client = options.client ?? getShortlinksClient();

  try {
    const result = await client.shortenUrl({
      destination: destinationUrl,
      channel: options.channel ?? 'patchwork',
      campaign,
      tenantId: 'patchwork',
      metadata: options.metadata,
    });

    const resolvedUrl = sanitizeUrl(result.shortUrl || destinationUrl) || destinationUrl;
    const shortened = Boolean(result.id && !result.id.startsWith('fallback-') && resolvedUrl !== destinationUrl);

    if (shortened) {
      shortlinkCache.set(cacheKey, resolvedUrl);
    }

    return {
      shortUrl: resolvedUrl,
      destinationUrl,
      shortened,
    };
  } catch {
    return {
      shortUrl: destinationUrl,
      destinationUrl,
      shortened: false,
    };
  }
}

export async function createNodeShortlink(
  nodeId: string,
  options: CreateShortlinkOptions = {}
): Promise<ShortlinkResolution> {
  const destinationUrl = buildNodeDeepLink(nodeId, options.baseOrigin);
  return resolveShortlink(`node:${destinationUrl}`, destinationUrl, 'civic-node', {
    ...options,
    metadata: { nodeId, ...options.metadata },
  });
}

export async function createH3Shortlink(
  h3Index: string,
  options: CreateShortlinkOptions = {}
): Promise<ShortlinkResolution> {
  const destinationUrl = buildH3DeepLink(h3Index, options.baseOrigin);
  return resolveShortlink(`h3:${destinationUrl}`, destinationUrl, 'h3-cell', {
    ...options,
    metadata: { h3Index, ...options.metadata },
  });
}

export interface PatchworkDeepLinkParams {
  nodeId?: string;
  h3Index?: string;
}

export function parsePatchworkDeepLink(search: string): PatchworkDeepLinkParams {
  if (!search || typeof search !== 'string') return {};
  const cleaned = search.startsWith('?') ? search.slice(1) : search;
  const params = new URLSearchParams(cleaned);
  const nodeId = params.get('node')?.trim() || undefined;
  const h3Index = params.get('h3')?.trim() || undefined;
  return { nodeId, h3Index };
}
