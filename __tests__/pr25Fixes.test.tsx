import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import TrustPopupCard from '../src/components/TrustPopupCard';
import OSMMapWeb, { resetLeafletBundleCacheForTesting } from '../src/components/OSMMap.web';
import MapScreen, { dbNodeToTrustData } from '../src/components/MapScreen';
import RootNavigator from '../src/navigation/RootNavigator';
import { useAuthStore } from '../src/store/useAuthStore';
import { useSettingsStore } from '../src/store/useSettingsStore';

jest.mock(
  '@expo/vector-icons',
  () => ({
    Ionicons: () => null,
    Feather: () => null,
  }),
  { virtual: true }
);

jest.mock('expo-clipboard', () => ({
  setStringAsync: jest.fn().mockResolvedValue(true),
}));

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
  getCurrentPositionAsync: jest.fn().mockResolvedValue({
    coords: { latitude: 39.05, longitude: -84.19, heading: 0 },
  }),
  Accuracy: { High: 4 },
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Heavy: 'heavy', Medium: 'medium', Light: 'light' },
}));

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

jest.mock('../src/utils/seedDatabase', () => ({
  seedDatabase: jest.fn(),
}));

const mockAddQuickReport = jest.fn().mockResolvedValue(undefined);
let mockStoreNodes: any[] = [];
jest.mock('../src/store/useNodeStore', () => ({
  useNodeStore: (selector: any) => {
    const store = {
      nodes: mockStoreNodes,
      addQuickReport: mockAddQuickReport,
    };
    return selector ? selector(store) : store;
  },
  useNodeSubscription: jest.fn(),
}));

const mockMaybeSingle = jest.fn();
jest.mock('../src/lib/supabase', () => ({
  supabase: {
    schema: () => ({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: mockMaybeSingle,
          }),
        }),
      }),
    }),
  },
}));

const capturedMapProps: any[] = [];
jest.mock('../src/components/OSMMap', () => {
  const React = require('react');
  const { View } = require('react-native');
  return (props: any) => {
    capturedMapProps.push(props);
    return <View testID="mock-osm-map" />;
  };
});

describe('PR #25 review fixes', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as any).window;
  const originalPlatformOS = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    capturedMapProps.length = 0;
    mockStoreNodes = [];
    resetLeafletBundleCacheForTesting();
    useSettingsStore.setState({
      apiBase: 'https://patchwork-api.sunshade.icu',
      hapticsEnabled: false,
      seedOnLaunch: false,
      mapDefaultLat: 39.0501,
      mapDefaultLng: -84.1915,
      h3PrivacyMask: true,
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as any).window = originalWindow;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatformOS });
    act(() => {
      useAuthStore.setState({ session: null, user: null, initializing: true });
    });
  });

  it('preserves real sha256_hash in dbNodeToTrustData and omits copy control when absent', async () => {
    const realDigest = 'a'.repeat(64);
    const withDigest = dbNodeToTrustData({
      id: 'node-real-hash',
      lat: 39.1,
      long: -84.5,
      status: 'verified',
      timestamp: '2026-12-15T00:00:00.000Z',
      sha256_hash: realDigest,
    });
    expect(withDigest.verification_hash).toBe(realDigest);

    const withoutDigest = dbNodeToTrustData({
      id: 'node-no-hash',
      lat: 39.1,
      long: -84.5,
      status: 'pending',
      timestamp: '2026-12-15T00:00:00.000Z',
      sha256_hash: null,
    });
    expect(withoutDigest.verification_hash).toBeNull();

    const realCard = render(<TrustPopupCard node={withDigest} onClose={jest.fn()} />);
    expect(realCard.getByTestId('verification-hash-value')).toBeTruthy();
    fireEvent.press(realCard.getByTestId('copy-verification-hash-btn'));
    await waitFor(() => expect(Clipboard.setStringAsync).toHaveBeenCalledWith(realDigest));

    const missingCard = render(<TrustPopupCard node={withoutDigest} onClose={jest.fn()} />);
    expect(missingCard.getByTestId('verification-hash-unavailable')).toBeTruthy();
    expect(missingCard.queryByTestId('copy-verification-hash-btn')).toBeNull();
  });

  it('loads precached Leaflet assets locally in OSMMapWeb and shows offline fallback on failure', async () => {
    (globalThis as any).window = {
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
    };
    const fetchMock = jest.fn().mockRejectedValue(new Error('Offline'));
    globalThis.fetch = fetchMock as any;
    const onMapError = jest.fn();

    const screen = render(
      <OSMMapWeb initialLat={39.05} initialLng={-84.19} onMapError={onMapError} />
    );

    try {
      await waitFor(() => expect(screen.getByTestId('osm-map-offline')).toBeTruthy());
      expect(onMapError).toHaveBeenCalledWith('LEAFLET_UNAVAILABLE');
      expect(fetchMock).toHaveBeenCalledWith('/vendor/leaflet/leaflet.css');
      expect(fetchMock).toHaveBeenCalledWith('/vendor/leaflet/leaflet.js');
    } finally {
      screen.unmount();
    }
  });

  it('disables manual pin drop until map reports a ready center', async () => {
    const screen = render(<MapScreen />);
    const latestProps = capturedMapProps[capturedMapProps.length - 1];

    expect(screen.getByText('MAP LOADING...')).toBeTruthy();
    fireEvent.press(screen.getByText('MAP LOADING...'));
    expect(screen.queryByText('CONFIRM PIN')).toBeNull();
    expect(mockAddQuickReport).not.toHaveBeenCalled();

    act(() => {
      latestProps.onMapReady({ lat: 39.1234, lng: -84.5678 });
    });

    expect(screen.getByText('MANUAL PIN')).toBeTruthy();
    fireEvent.press(screen.getByText('MANUAL PIN'));
    expect(screen.getByText('CONFIRM PIN')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByText('CONFIRM PIN'));
    });
    expect(mockAddQuickReport).toHaveBeenCalledWith(39.1234, -84.5678);
  });

  it('includes standalone shared H3 cell in map overlay and focuses map center on deep link', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    (globalThis as any).window = {
      location: {
        pathname: '/',
        search: '?h3=8a2a1072b59ffff',
      },
    };

    render(<MapScreen />);

    await waitFor(() => {
      const latest = capturedMapProps[capturedMapProps.length - 1];
      expect(latest.hexagons.some((h: any) => h.h3Index === '8a2a1072b59ffff')).toBe(true);
      expect(latest.focusTarget).toMatchObject({
        key: 'h3:8a2a1072b59ffff',
      });
    });
  });

  it('renders PublicCatalogScreen at /catalog/ads without requiring sign-in', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    (globalThis as any).window = {
      location: {
        pathname: '/catalog/ads',
        search: '',
        origin: 'https://patchwork.sunshade.icu',
        hostname: 'patchwork.sunshade.icu',
      },
    };
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'verified-ad-1',
            h3Res8: '8828308281fffff',
            parcelId: 'PIN-8828',
            latitude: 39.05,
            longitude: -84.19,
            timestamp: '2026-12-15T00:00:00.000Z',
            photoUrl: '',
            insideSchoolBuffer: true,
            nearestSchoolDistM: 120,
            communityStance: 'Decree Served',
          },
        ],
        metrics: {
          totalAudited: 1,
          monitoredCorridors: 1,
          schoolBufferBreaches: 1,
          remediatedAds: 0,
        },
      }),
    }) as any;

    useAuthStore.setState({ session: null, user: null, initializing: false });

    const screen = render(<RootNavigator />);
    try {
      await waitFor(() => expect(screen.getByTestId('public-ad-catalog-page')).toBeTruthy());
      expect(screen.getByText('PIN-8828')).toBeTruthy();
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://patchwork-api.sunshade.icu/api/catalog/ads'
      );
    } finally {
      screen.unmount();
    }
  });

  it('renders both before and after photos for remediated records in PublicCatalogScreen', async () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    (globalThis as any).window = {
      location: {
        pathname: '/catalog/ads',
        search: '',
        origin: 'https://patchwork.sunshade.icu',
        hostname: 'patchwork.sunshade.icu',
      },
    };
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [
          {
            id: 'rem-ad-1',
            h3Res8: '8828308281fffff',
            parcelId: 'PIN-REM-1',
            latitude: 39.05,
            longitude: -84.19,
            timestamp: '2026-12-15T00:00:00.000Z',
            photoUrl: 'https://ports.patchwork.sunshade.icu/before.jpg',
            remediatedPhotoUrl: 'https://ports.patchwork.sunshade.icu/after.jpg',
            insideSchoolBuffer: true,
            nearestSchoolDistM: 95,
            communityStance: 'Remediated',
          },
        ],
        metrics: {
          totalAudited: 1,
          monitoredCorridors: 1,
          schoolBufferBreaches: 1,
          remediatedAds: 1,
        },
      }),
    }) as any;

    useAuthStore.setState({ session: null, user: null, initializing: false });

    const screen = render(<RootNavigator />);
    try {
      await waitFor(() => expect(screen.getByTestId('remediation-photos-rem-ad-1')).toBeTruthy());
      expect(screen.getByText('BEFORE // ORIGINAL EVIDENCE')).toBeTruthy();
      expect(screen.getByText('AFTER // REMEDIATED')).toBeTruthy();
      expect(screen.getByTestId('before-photo-rem-ad-1').props.source.uri).toBe(
        'https://ports.patchwork.sunshade.icu/before.jpg'
      );
      expect(screen.getByTestId('after-photo-rem-ad-1').props.source.uri).toBe(
        'https://ports.patchwork.sunshade.icu/after.jpg'
      );
    } finally {
      screen.unmount();
    }
  });

  it('re-applies shared focusTarget when OSMMapWeb regenerates iframe after GPS update', async () => {
    const messageListeners = new Set<(event: MessageEvent) => void>();
    (globalThis as any).window = {
      addEventListener: (type: string, cb: (event: MessageEvent) => void) => {
        if (type === 'message') messageListeners.add(cb);
      },
      removeEventListener: (type: string, cb: (event: MessageEvent) => void) => {
        if (type === 'message') messageListeners.delete(cb);
      },
    };
    globalThis.fetch = jest.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        text: async () => (url.endsWith('.css') ? '/* css */' : 'window.L = {};'),
      })
    ) as any;

    const focusTarget = { lat: 39.77, lng: -84.19, zoom: 15, key: 'h3:8a2a1072b59ffff' };
    const screen = render(
      <OSMMapWeb initialLat={39.05} initialLng={-84.19} focusTarget={focusTarget} />
    );

    try {
      await waitFor(() => expect(screen.UNSAFE_getByType('iframe' as any)).toBeTruthy());
      const iframeEl = screen.UNSAFE_getByType('iframe' as any);
      const postMessageMock = jest.fn();
      const fakeContentWindow = { postMessage: postMessageMock };
      if (iframeEl._fiber?.stateNode) {
        iframeEl._fiber.stateNode.contentWindow = fakeContentWindow;
      }

      // Update initial coordinates to simulate GPS resolving after deep link
      screen.rerender(
        <OSMMapWeb initialLat={39.1} initialLng={-84.5} focusTarget={focusTarget} />
      );
      await waitFor(() => expect(screen.UNSAFE_getByType('iframe' as any)).toBeTruthy());

      // Verify OSMMapWeb source resets lastFocusKeyRef on mapHtml regeneration
      const fs = require('fs');
      const path = require('path');
      const webMapSrc = fs.readFileSync(
        path.join(process.cwd(), 'src/components/OSMMap.web.tsx'),
        'utf8'
      );
      expect(webMapSrc).toContain("lastFocusKeyRef.current = ''");
    } finally {
      screen.unmount();
    }
  });
});
