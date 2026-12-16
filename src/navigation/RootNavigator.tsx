import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  NavigationContainer,
  DefaultTheme,
  useNavigationContainerRef,
  type NavigationState,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Feather } from '@expo/vector-icons';
import LedgerScreen from '../components/LedgerScreen';
import MapScreen from '../components/MapScreen';
import CaptureScreen from '../components/CaptureScreen';
import SettingsScreen from '../components/SettingsScreen';
import AuthScreen from '../components/AuthScreen';
import PublicCatalogScreen from '../components/PublicCatalogScreen';
import { useAuthStore } from '../store/useAuthStore';
import BottomTabBar from '../components/navigation/BottomTabBar';
import { canopyTokens } from '../theme/tokens';
import { getActiveRoutePath, useOptionalTelemetry } from '../services/telemetry';

const Tab = createBottomTabNavigator();

const navTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: canopyTokens.colors.terminalCanvas,
    primary: canopyTokens.colors.primaryCyan,
    text: canopyTokens.colors.blueprintGrid,
    card: canopyTokens.colors.terminalCanvas,
    border: canopyTokens.colors.blueprintGrid,
  },
};

type FeatherName = React.ComponentProps<typeof Feather>['name'];

const TAB_ICONS: Record<string, FeatherName> = {
  Ledger: 'database',
  Map: 'crosshair',
  Camera: 'aperture',
  Settings: 'settings',
};

const documentTitle = {
  formatter: () => 'PatchWork Civic Verification',
};

export const patchworkLinking = {
  prefixes: [
    'patchwork://',
    'http://localhost:3000',
    'https://patchwork.pages.dev',
    'https://patchwork.sunshade.icu',
    'https://patchwork-stag.sunshade.icu',
  ],
  config: {
    screens: {
      Map: '',
      Ledger: 'ledger',
      Camera: 'camera',
      Settings: 'settings',
      CatalogAds: 'catalog/ads',
    },
  },
};

export function isPublicCatalogPathname(pathname?: string | null): boolean {
  if (!pathname) return false;
  return /^\/catalog\/ads\/?$/i.test(pathname);
}

export default function RootNavigator() {
  const session = useAuthStore((s) => s.session);
  // initializing: true until getSession() resolves — prevents AuthScreen flash for returning users
  const initializing = useAuthStore((s) => s.initializing);
  const telemetry = useOptionalTelemetry();
  const navigationRef = useNavigationContainerRef();
  const lastTrackedPathRef = useRef<string | null>(null);
  const [showPublicCatalog, setShowPublicCatalog] = useState<boolean>(
    () =>
      Platform.OS === 'web' &&
      typeof window !== 'undefined' &&
      isPublicCatalogPathname(window.location?.pathname)
  );

  useEffect(() => {
    if (showPublicCatalog && lastTrackedPathRef.current !== '/catalog/ads') {
      lastTrackedPathRef.current = '/catalog/ads';
      telemetry?.pageview('/catalog/ads');
    }
  }, [showPublicCatalog, telemetry]);

  const handleStateChange = (state: NavigationState | undefined) => {
    const nextPath = getActiveRoutePath(state);
    if (nextPath !== lastTrackedPathRef.current) {
      lastTrackedPathRef.current = nextPath;
      telemetry?.pageview(nextPath);
    }
  };

  const handleReady = () => {
    const rootState = navigationRef.getRootState?.();
    if (rootState) {
      handleStateChange(rootState);
    } else if (!session && lastTrackedPathRef.current !== '/auth') {
      lastTrackedPathRef.current = '/auth';
      telemetry?.pageview('/auth');
    }
  };

  if (showPublicCatalog) {
    return (
      <PublicCatalogScreen
        onExitCatalog={() => {
          setShowPublicCatalog(false);
          if (Platform.OS === 'web' && typeof window !== 'undefined' && window.history?.replaceState) {
            window.history.replaceState(null, '', '/');
          }
        }}
      />
    );
  }

  if (initializing) {
    // Blank navy canvas while session restores — no flash of AuthScreen
    return null;
  }

  if (!session) {
    return (
      <NavigationContainer
        ref={navigationRef}
        theme={navTheme}
        documentTitle={documentTitle}
        linking={patchworkLinking}
        onReady={handleReady}
        onStateChange={handleStateChange}
      >
        <AuthScreen />
      </NavigationContainer>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      theme={navTheme}
      documentTitle={documentTitle}
      linking={patchworkLinking}
      onReady={handleReady}
      onStateChange={handleStateChange}
    >
      <Tab.Navigator
        // Map is the primary launch screen per AGENTS.md requirements
        initialRouteName="Map"
        tabBar={(props) => <BottomTabBar {...props} />}
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarIcon: ({ color, focused }) => {
            const name = TAB_ICONS[route.name] ?? 'circle';
            return (
              <Feather
                name={name}
                size={focused ? 20 : 18}
                color={color}
              />
            );
          },
        })}
      >
        <Tab.Screen name="Ledger" component={LedgerScreen} />
        <Tab.Screen name="Map" component={MapScreen} />
        <Tab.Screen name="Camera" component={CaptureScreen} />
        <Tab.Screen name="Settings" component={SettingsScreen} />
      </Tab.Navigator>
    </NavigationContainer>
  );
}
