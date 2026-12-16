import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { NavigationState } from '@react-navigation/native';

jest.mock('@expo/vector-icons', () => ({ Feather: () => null }), { virtual: true });

jest.mock('react-native-safe-area-context', () => {
  const React = require('react');
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const frame = { x: 0, y: 0, width: 390, height: 844 };
  return {
    useSafeAreaInsets: () => insets,
    useSafeAreaFrame: () => frame,
    SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
    SafeAreaInsetsContext: React.createContext(insets),
    SafeAreaFrameContext: React.createContext(frame),
    initialWindowMetrics: { insets, frame },
  };
});

jest.mock('../src/components/MapScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, null, 'Map Screen');
});
jest.mock('../src/components/LedgerScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, null, 'Ledger Screen');
});
jest.mock('../src/components/CaptureScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, null, 'Camera Screen');
});
jest.mock('../src/components/SettingsScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, null, 'Settings Screen');
});
jest.mock('../src/components/AuthScreen', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return () => React.createElement(Text, null, 'Auth Screen');
});

import RootNavigator from '../src/navigation/RootNavigator';
import { useAuthStore } from '../src/store/useAuthStore';
import {
  getActiveRoutePath,
  PatchworkTelemetryProvider,
  resolvePatchworkTelemetryEndpoint,
} from '../src/services/telemetry';

describe('PatchWork telemetry instrumentation', () => {
  const originalEnv = process.env.EXPO_PUBLIC_HUB_API_URL;
  const originalFetch = global.fetch;
  const originalWindow = global.window;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.EXPO_PUBLIC_HUB_API_URL;
    } else {
      process.env.EXPO_PUBLIC_HUB_API_URL = originalEnv;
    }
    global.fetch = originalFetch;
    (global as unknown as { window: unknown }).window = originalWindow;
    useAuthStore.setState({ session: null, initializing: true });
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

  it('resolves Hub telemetry endpoint across production, staging, and env override', () => {
    delete process.env.EXPO_PUBLIC_HUB_API_URL;
    (global as unknown as { window: { location: { hostname: string } } }).window = {
      location: { hostname: 'patchwork.pages.dev' },
    };
    expect(resolvePatchworkTelemetryEndpoint()).toBe('https://hub.sunshade.icu/api/telemetry');

    (global as unknown as { window: { location: { hostname: string } } }).window = {
      location: { hostname: 'preview.patchwork.pages.dev' },
    };
    expect(resolvePatchworkTelemetryEndpoint()).toBe('https://hub-stag.sunshade.icu/api/telemetry');

    process.env.EXPO_PUBLIC_HUB_API_URL = 'https://hub-stag.sunshade.icu/';
    expect(resolvePatchworkTelemetryEndpoint()).toBe('https://hub-stag.sunshade.icu/api/telemetry');
  });

  it('records the initial landing screen on cold launch and subsequent tab transitions', async () => {
    process.env.EXPO_PUBLIC_HUB_API_URL = 'https://hub-stag.sunshade.icu';
    const sentPaths: string[] = [];
    const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse((init?.body as string) || '{}');
      for (const ev of parsed.events || []) {
        sentPaths.push(ev.path);
      }
      return { ok: true, status: 202 };
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    useAuthStore.setState({
      session: { access_token: 'test', user: { id: 'u1' } } as never,
      initializing: false,
    });

    const mounted = render(
      <PatchworkTelemetryProvider>
        <RootNavigator />
      </PatchworkTelemetryProvider>
    );

    try {
      expect(await mounted.findByText('Map Screen')).toBeTruthy();

      fireEvent.press(mounted.getByTestId('bottom-tab-ledger'));
      expect(await mounted.findByText('Ledger Screen')).toBeTruthy();
    } finally {
      mounted.unmount();
    }

    await waitFor(() => expect(sentPaths).toEqual(['/map', '/ledger']));
  });

  it('records /auth on unauthenticated cold launch', async () => {
    process.env.EXPO_PUBLIC_HUB_API_URL = 'https://hub-stag.sunshade.icu';
    const sentPaths: string[] = [];
    const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse((init?.body as string) || '{}');
      for (const ev of parsed.events || []) {
        sentPaths.push(ev.path);
      }
      return { ok: true, status: 202 };
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    useAuthStore.setState({ session: null, initializing: false });

    const mounted = render(
      <PatchworkTelemetryProvider>
        <RootNavigator />
      </PatchworkTelemetryProvider>
    );

    try {
      expect(await mounted.findByText('Auth Screen')).toBeTruthy();
    } finally {
      mounted.unmount();
    }

    await waitFor(() => expect(sentPaths).toEqual(['/auth']));
  });
});
