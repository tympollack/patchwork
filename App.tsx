import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import RootNavigator from './src/navigation/RootNavigator';
import { supabase } from './src/lib/supabase';
import type { Session } from '@supabase/supabase-js';
import { useAuthStore } from './src/store/useAuthStore';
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
    // Local audit builds need deterministic access to the authenticated shell.
    // The bypass is doubly guarded by an explicit compile-time flag and a
    // localhost hostname check, so it cannot activate on deployed hostnames.
    if (isLocalUiAuditBypass()) {
      setSession(localAuditSession());
      setInitializing(false);
      return;
    }

    // Restore any persisted session, then clear the initializing flag so the
    // navigator can decide between AuthScreen and the tab navigator without flash.
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setInitializing(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
    return () => subscription.unsubscribe();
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
