import { Platform } from 'react-native';
import { LinksClient, sanitizeUrl } from '@digitalcanopy/links';
import { isValidCell, cellToBoundary, cellToLatLng } from 'h3-js';
import { useSettingsStore } from '../store/useSettingsStore';
import { calculateDensityTier, getHexagonStyle } from '../utils/h3Spatial';
import type { H3HexagonCell } from '../types/h3';

const DEFAULT_PATCHWORK_ORIGIN = 'https://patchwork.sunshade.icu';

const shortlinkCache = new Map<string, string>();

let sharedClient: LinksClient | null = null;

export function isSupportedWebDeploymentHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().split(':')[0];
  if (!normalized) return false;
  return (
    normalized === 'sunshade.icu' ||
    normalized.endsWith('.sunshade.icu') ||
    normalized === 'patchwork.pages.dev' ||
    normalized.endsWith('.patchwork.pages.dev') ||
    normalized === 'localhost' ||
    normalized === '127.0.0.1'
  );
}

export function createWebProxyFetch(
  getApiBase: () => string = () => useSettingsStore.getState().apiBase
): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (rawUrl.endsWith('/api/v1/links') && (!init?.method || init.method.toUpperCase() === 'POST')) {
      const apiBase = (getApiBase() || DEFAULT_PATCHWORK_ORIGIN).replace(/\/+$/, '');
      return globalThis.fetch(`${apiBase}/api/links/shorten`, init);
    }
    return globalThis.fetch(input, init);
  };
}

function getShortlinksClient(): LinksClient {
  if (!sharedClient) {
    const explicitLinksUrl = process.env.EXPO_PUBLIC_LINKS_API_URL?.trim();
    const useWebProxy = Platform.OS === 'web' && !explicitLinksUrl;
    sharedClient = new LinksClient({
      baseUrl: explicitLinksUrl || 'https://links.sunshade.icu',
      tenantId: 'patchwork',
      enableFallback: true,
      timeoutMs: 3500,
      ...(useWebProxy ? { fetch: createWebProxyFetch() } : {}),
    });
  }
  return sharedClient;
}

export function resetShortlinkCacheForTesting(): void {
  shortlinkCache.clear();
  sharedClient = null;
}

export function resolvePatchworkBaseOrigin(explicitOrigin?: string): string {
  const windowOrigin =
    typeof window !== 'undefined' &&
    window.location?.origin &&
    isSupportedWebDeploymentHostname(window.location.hostname)
      ? window.location.origin
      : undefined;

  const candidate =
    explicitOrigin?.trim() ||
    process.env.EXPO_PUBLIC_APP_URL?.trim() ||
    windowOrigin ||
    DEFAULT_PATCHWORK_ORIGIN;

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

export function buildStandaloneH3Cell(h3Index: string): H3HexagonCell | null {
  if (!h3Index || !isValidCell(h3Index)) return null;
  const boundary = cellToBoundary(h3Index) as Array<[number, number]>;
  const center = cellToLatLng(h3Index) as [number, number];
  return {
    h3Index,
    count: 0,
    boundary,
    center,
    nodeIds: [],
    statuses: {},
    dominantStatus: 'pending',
    densityTier: calculateDensityTier(0),
    style: getHexagonStyle(0, 'pending'),
  };
}
