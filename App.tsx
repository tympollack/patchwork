import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import { getSupabaseConfig, migrateLegacyWebSession, supabase } from './src/lib/supabase';
import type { Session } from '@supabase/supabase-js';
import { useAuthStore } from './src/store/useAuthStore';
import { useNodeStore } from './src/store/useNodeStore';
import { isLocalMockMode, MOCK_PATCHWORK_NODES } from './src/lib/mock/patchworkFixtures';
import { PatchworkTelemetryProvider } from './src/services/telemetry';

function isLocalUiAuditBypass(): boolean {
  return (
    process.env.EXPO_PUBLIC_UI_AUDIT_BYPASS === 'true' &&
    typeof window !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(window.location.hostname)
  );
}

function localAuditSession(): Session {
  return {
    access_token: 'localhost-ui-audit',
    refresh_token: 'localhost-ui-audit',
    token_type: 'bearer',
    expires_in: 3600,
    user: {
      id: 'localhost-ui-audit-verifier',
      aud: 'authenticated',
      role: 'authenticated',
      email: 'ui-audit@localhost',
      app_metadata: {},
      user_metadata: {},
      created_at: new Date(0).toISOString(),
    },
  } as Session;
}

export default function App() {
  const setSession = useAuthStore((s) => s.setSession);
  const setInitializing = useAuthStore((s) => s.setInitializing);

  useEffect(() => {
    // Local audit & mock sandbox builds need deterministic access to the authenticated shell.
    // Both bypasses are doubly guarded by an explicit compile-time flag and a
    // localhost hostname check, so they cannot activate on deployed hostnames.
    if (isLocalUiAuditBypass() || isLocalMockMode()) {
      setSession(localAuditSession());
      if (isLocalMockMode()) {
        useNodeStore.getState().setNodes(
          MOCK_PATCHWORK_NODES.map((n) => ({
            id: n.id,
            lat: n.lat,
            long: n.lng,
            timestamp: n.timestamp,
            status: n.ledgerStatus,
            syncStatus: n.syncStatus,
            description: n.description,
            imageKey: n.r2ObjectKey,
            thumbnailUrl: n.thumbnailUrl,
            sha256Hash: n.sha256Attestation,
          }))
        );
      }
      setInitializing(false);
      return;
    }

    let active = true;

    // Restore any persisted session (migrating legacy AsyncStorage/localStorage web tokens into SSO cookies if needed),
    // then clear the initializing flag so the navigator can decide between AuthScreen and the tab navigator without flash.
    (async () => {
      await migrateLegacyWebSession(supabase, getSupabaseConfig()).catch(() => false);
      const { data } = await supabase.auth.getSession();
      if (!active) return;
      setSession(data.session);
      setInitializing(false);
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  return (
    <SafeAreaProvider>
      <PatchworkTelemetryProvider>
        <RootNavigator />
        <StatusBar style="light" />
      </PatchworkTelemetryProvider>
    </SafeAreaProvider>
  );
}
