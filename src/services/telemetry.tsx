import React, { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import type { NavigationState } from '@react-navigation/native';
import { createAnalyticsClient, type AnalyticsClient } from '@digitalcanopy/analytics';
import { AnalyticsProvider, useAnalytics } from '@digitalcanopy/analytics/react';

function isBrowserDomAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.addEventListener === 'function';
}

export function resolvePatchworkTelemetryEndpoint(): string {
  const configured = process.env.EXPO_PUBLIC_HUB_API_URL?.trim();
  if (configured) {
    return `${configured.replace(/\/$/, '')}/api/telemetry`;
  }

  const host = typeof window !== 'undefined' ? (window.location?.hostname?.toLowerCase() ?? '') : '';
  if (host === 'patchwork.sunshade.icu' || host === 'patchwork.pages.dev') {
    return 'https://hub.sunshade.icu/api/telemetry';
  }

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
    () =>
      isBrowserDomAvailable()
        ? undefined
        : createAnalyticsClient({
            appId: 'patchwork',
            endpoint,
            batchSize: 5,
            flushIntervalMs: 2500,
            offlineQueue: false,
            autoHydrate: false,
          }),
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
