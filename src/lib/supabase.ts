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
  'https://placeholder.supabase.co',
]);

const PLACEHOLDER_KEYS = new Set([
  'your_anon_key_here',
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
  if (url.includes('YOUR_PROJECT_REF')) return false;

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

export const supabase: SupabaseClient = createPatchworkSupabaseClient();
