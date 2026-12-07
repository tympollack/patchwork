import React from 'react';
import { Text } from 'react-native';
import { render, waitFor } from '@testing-library/react-native';
import type { NavigationState } from '@react-navigation/native';
import {
  getActiveRoutePath,
  PatchworkTelemetryProvider,
  resolvePatchworkTelemetryEndpoint,
  useOptionalTelemetry,
} from '../src/services/telemetry';

function RouteProbe() {
  const telemetry = useOptionalTelemetry();
  React.useEffect(() => {
    telemetry?.pageview('/map');
  }, [telemetry]);
  return <Text>Telemetry Probe</Text>;
}

describe('PatchWork telemetry instrumentation', () => {
  const originalEnv = process.env.EXPO_PUBLIC_HUB_API_URL;
  const originalFetch = global.fetch;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.EXPO_PUBLIC_HUB_API_URL;
    } else {
      process.env.EXPO_PUBLIC_HUB_API_URL = originalEnv;
    }
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('derives normalized paths from nested React Navigation state', () => {
    const state = {
      index: 1,
      routes: [
        { name: 'Map', key: 'map' },
        { name: 'Ledger', key: 'ledger' },
      ],
    } as unknown as NavigationState;

    expect(getActiveRoutePath(state)).toBe('/ledger');
    expect(getActiveRoutePath(undefined)).toBe('/');
  });

  it('resolves Hub telemetry endpoint from env or environment fallback', () => {
    process.env.EXPO_PUBLIC_HUB_API_URL = 'https://hub-stag.sunshade.icu/';
    expect(resolvePatchworkTelemetryEndpoint()).toBe('https://hub-stag.sunshade.icu/api/telemetry');
  });

  it('wraps children and emits cookieless pageview events without throwing outside provider', async () => {
    process.env.EXPO_PUBLIC_HUB_API_URL = 'https://hub-stag.sunshade.icu';
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 202 });
    global.fetch = fetchMock as unknown as typeof fetch;

    const standalone = render(<RouteProbe />);
    expect(standalone.getByText('Telemetry Probe')).toBeTruthy();
    standalone.unmount();

    const mounted = render(
      <PatchworkTelemetryProvider>
        <RouteProbe />
      </PatchworkTelemetryProvider>
    );
    expect(mounted.getByText('Telemetry Probe')).toBeTruthy();
    mounted.unmount();

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://hub-stag.sunshade.icu/api/telemetry');
    const parsed = JSON.parse((init as RequestInit).body as string);
    expect(parsed.events[0]).toMatchObject({
      name: 'pageview',
      appId: 'patchwork',
      path: '/map',
    });
  });
});
