import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationState } from '@react-navigation/native';
import { createHttpTransport, type AnalyticsClient, type AnalyticsEvent, type AnalyticsEventName, type AnalyticsPayload } from '@digitalcanopy/analytics';
import { AnalyticsProvider, useAnalytics } from '@digitalcanopy/analytics/react';

const EVENT_NAME_PATTERN = /^[a-z][a-z0-9_]{1,80}$/;
const FORBIDDEN_KEY_PATTERN = /(^|_)(email|user_?id|session|token|wallet|ip|cookie|password|secret)(_|$)/i;

function hasForbiddenKey(value: unknown, depth = 0): boolean {
  if (depth > 4 || value == null) return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenKey(item, depth + 1));
  if (typeof value !== 'object') return false;
  return Object.entries(value as Record<string, unknown>).some(([key, nested]) => {
    const normalized = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
    return FORBIDDEN_KEY_PATTERN.test(normalized) || hasForbiddenKey(nested, depth + 1);
  });
}

function isBrowserDomAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.addEventListener === 'function';
}

export function resolvePatchworkTelemetryEndpoint(): string {
  const configured = process.env.EXPO_PUBLIC_HUB_API_URL?.trim();
  if (configured) {
    return `${configured.replace(/\/$/, '')}/api/telemetry`;
  }

  const host = typeof window !== 'undefined' ? (window.location?.hostname?.toLowerCase() ?? '') : '';
  const isStaging =
    host.includes('-stag') ||
    host.includes('staging') ||
    host.endsWith('.pages.dev') ||
    host === 'localhost' ||
    host === '127.0.0.1';

  return isStaging
    ? 'https://hub-stag.sunshade.icu/api/telemetry'
    : 'https://hub.sunshade.icu/api/telemetry';
}

export function getActiveRoutePath(state: NavigationState | undefined): string {
  if (!state || !Array.isArray(state.routes) || state.routes.length === 0) {
    return '/';
  }
  const activeRoute = state.routes[state.index ?? 0];
  if (!activeRoute) return '/';
  if (activeRoute.state) {
    return getActiveRoutePath(activeRoute.state as NavigationState);
  }
  return `/${activeRoute.name.toLowerCase()}`;
}

function createNativeSafeClient(endpoint: string): AnalyticsClient {
  const transport = createHttpTransport(endpoint);
  const queue: AnalyticsEvent[] = [];

  async function flush(): Promise<void> {
    if (queue.length === 0) return;
    const batch = queue.splice(0, 10);
    try {
      await transport(batch);
    } catch {
      queue.unshift(...batch);
      if (queue.length > 100) queue.splice(0, queue.length - 100);
    }
  }

  function track(name: AnalyticsEventName, payload?: AnalyticsPayload, path?: string): boolean {
    if (!EVENT_NAME_PATTERN.test(name) || hasForbiddenKey(payload)) return false;
    const cleanPath = (path || '/').split(/[?#]/, 1)[0].slice(0, 240) || '/';
    queue.push({
      name,
      appId: 'patchwork',
      path: cleanPath,
      occurredAt: new Date().toISOString(),
      payload: payload ? (JSON.parse(JSON.stringify(payload)) as AnalyticsPayload) : undefined,
    });
    if (queue.length >= 5) {
      void flush();
    }
    return true;
  }

  return {
    appId: 'patchwork',
    enabled: true,
    track,
    pageview(path?: string) {
      return track('pageview', undefined, path);
    },
    flush,
    teardown: flush,
  };
}

export function useOptionalTelemetry(): AnalyticsClient | null {
  try {
    return useAnalytics();
  } catch {
    return null;
  }
}

export function PatchworkTelemetryProvider({ children }: { children: React.ReactNode }) {
  const [endpoint, setEndpoint] = useState<string>(() => resolvePatchworkTelemetryEndpoint());
  const nativeClient = useMemo(
    () => (isBrowserDomAvailable() ? undefined : createNativeSafeClient(endpoint)),
    [endpoint]
  );

  useEffect(() => {
    setEndpoint(resolvePatchworkTelemetryEndpoint());
  }, []);

  useEffect(() => {
    if (!nativeClient) return;
    const subscription = AppState.addEventListener?.('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        void nativeClient.flush();
      }
    });
    return () => {
      subscription?.remove();
      void nativeClient.teardown();
    };
  }, [nativeClient]);

  return (
    <AnalyticsProvider
      appId="patchwork"
      endpoint={endpoint}
      client={nativeClient}
      batchSize={5}
      flushIntervalMs={2500}
    >
      {children}
    </AnalyticsProvider>
  );
}
