import { Platform } from 'react-native';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createBrowserClient,
  isLocalHostname,
  isSunShadeHostname,
  SSO_DOMAIN,
} from '@digitalcanopy/supabase';

const PLACEHOLDER_URLS = new Set([
  'https://YOUR_PROJECT_REF.supabase.co',
  'https://YOUR_HUB_PROJECT_REF.supabase.co',
  'https://placeholder.supabase.co',
]);

const PLACEHOLDER_KEYS = new Set([
  'your_anon_key_here',
  'your_hub_anon_key_here',
  'placeholder-anon-key',
]);

export interface SupabaseRuntimeConfig {
  url: string;
  anonKey: string;
  configured: boolean;
  isWeb: boolean;
  ssoDomain: string;
  crossDomainSso: boolean;
}

type EnvRecord = Record<string, string | undefined>;

export function isSupabaseConfigured(env: EnvRecord = process.env): boolean {
  const url = (env.EXPO_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (env.EXPO_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

  if (!url || !anonKey) return false;
  if (PLACEHOLDER_URLS.has(url) || PLACEHOLDER_KEYS.has(anonKey)) return false;
  if (/YOUR_(?:HUB_)?PROJECT_REF/i.test(url)) return false;

  return /^https?:\/\//i.test(url);
}

export function getSupabaseConfig(
  env: EnvRecord = process.env,
  platformOS: string = Platform.OS,
  hostname: string = typeof window !== 'undefined' && window.location ? window.location.hostname : ''
): SupabaseRuntimeConfig {
  const configured = isSupabaseConfigured(env);
  const rawUrl = (env.EXPO_PUBLIC_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const rawAnonKey = (env.EXPO_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const isWeb = platformOS === 'web';

  return {
    url: configured ? rawUrl : 'https://placeholder.supabase.co',
    anonKey: configured ? rawAnonKey : 'placeholder-anon-key',
    configured,
    isWeb,
    ssoDomain: SSO_DOMAIN,
    crossDomainSso: isWeb && isSunShadeHostname(hostname),
  };
}

export function createPatchworkSupabaseClient(options?: {
  env?: EnvRecord;
  platformOS?: string;
  hostname?: string;
}): SupabaseClient {
  const env = options?.env ?? process.env;
  const platformOS = options?.platformOS ?? Platform.OS;
  const hostname =
    options?.hostname ??
    (typeof window !== 'undefined' && window.location ? window.location.hostname : '');

  const config = getSupabaseConfig(env, platformOS, hostname);
  const isTestRuntime = env.NODE_ENV === 'test' || Boolean(env.JEST_WORKER_ID);

  if (
    !config.configured &&
    !isTestRuntime &&
    env.NODE_ENV === 'production' &&
    env.EXPO_PUBLIC_UI_AUDIT_BYPASS !== 'true' &&
    !(config.isWeb && isLocalHostname(hostname))
  ) {
    throw new Error(
      '[PatchWork Supabase] Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY in production runtime.'
    );
  }

  if (config.isWeb) {
    return createBrowserClient(config.url, config.anonKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    });
  }

  return createClient(config.url, config.anonKey, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });
}

export async function migrateLegacyWebSession(
  client: SupabaseClient,
  config: SupabaseRuntimeConfig = getSupabaseConfig()
): Promise<boolean> {
  if (!config.isWeb || !config.configured) return false;
  if (typeof window === 'undefined' || !window.localStorage) return false;

  try {
    const { data } = await client.auth.getSession();
    if (data?.session) {
      return false;
    }

    const projectRef = new URL(config.url).hostname.split('.')[0];
    if (!projectRef) return false;

    const legacyKey = `sb-${projectRef}-auth-token`;
    const raw = window.localStorage.getItem(legacyKey);
    if (!raw) return false;

    const parsed = JSON.parse(raw) as {
      access_token?: string;
      refresh_token?: string;
      currentSession?: { access_token?: string; refresh_token?: string };
    };
    const accessToken = parsed?.access_token ?? parsed?.currentSession?.access_token;
    const refreshToken = parsed?.refresh_token ?? parsed?.currentSession?.refresh_token;
    if (!accessToken || !refreshToken) return false;

    const { error } = await client.auth.setSession({
      access_token: accessToken,
      refresh_token: refreshToken,
    });
    if (error) return false;

    window.localStorage.removeItem(legacyKey);
    return true;
  } catch {
    return false;
  }
}

export const supabase: SupabaseClient = createPatchworkSupabaseClient();
