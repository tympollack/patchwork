import {
  createPatchworkSupabaseClient,
  getSupabaseConfig,
  isSupabaseConfigured,
  migrateLegacyWebSession,
} from '../src/lib/supabase';

describe('SPEC-PW-04: @digitalcanopy/supabase & Hub DB config', () => {
  it('treats missing or placeholder credentials as unconfigured', () => {
    expect(isSupabaseConfigured({})).toBe(false);
    expect(
      isSupabaseConfigured({
        EXPO_PUBLIC_SUPABASE_URL: 'https://YOUR_PROJECT_REF.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: 'your_anon_key_here',
      })
    ).toBe(false);
    expect(
      isSupabaseConfigured({
        EXPO_PUBLIC_SUPABASE_URL: 'https://placeholder.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: 'placeholder-anon-key',
      })
    ).toBe(false);
    expect(
      isSupabaseConfigured({
        EXPO_PUBLIC_SUPABASE_URL: 'https://YOUR_HUB_PROJECT_REF.supabase.co',
        EXPO_PUBLIC_SUPABASE_ANON_KEY: 'your_hub_anon_key_here',
      })
    ).toBe(false);
  });

  it('recognizes valid Hub Supabase environment variables', () => {
    const env = {
      EXPO_PUBLIC_SUPABASE_URL: 'https://hub-project.supabase.co',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid',
    };

    expect(isSupabaseConfigured(env)).toBe(true);
    const webCfg = getSupabaseConfig(env, 'web', 'patchwork.sunshade.icu');
    expect(webCfg.configured).toBe(true);
    expect(webCfg.isWeb).toBe(true);
    expect(webCfg.ssoDomain).toBe('.sunshade.icu');
    expect(webCfg.crossDomainSso).toBe(true);
    expect(webCfg.url).toBe('https://hub-project.supabase.co');
  });

  it('creates web client via @digitalcanopy/supabase and native client with AsyncStorage', () => {
    const env = {
      EXPO_PUBLIC_SUPABASE_URL: 'https://hub-project.supabase.co',
      EXPO_PUBLIC_SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.valid',
      NODE_ENV: 'test',
    };

    const webClient = createPatchworkSupabaseClient({
      env,
      platformOS: 'web',
      hostname: 'patchwork.sunshade.icu',
    });
    const nativeClient = createPatchworkSupabaseClient({
      env,
      platformOS: 'ios',
    });

    expect(webClient).toBeDefined();
    expect(typeof webClient.auth.getSession).toBe('function');
    expect(nativeClient).toBeDefined();
    expect(typeof nativeClient.auth.getSession).toBe('function');
  });

  it('throws in non-test production builds when Hub credentials are missing on non-local hosts', () => {
    expect(() =>
      createPatchworkSupabaseClient({
        env: { NODE_ENV: 'production' },
        platformOS: 'web',
        hostname: 'patchwork.sunshade.icu',
      })
    ).toThrow(/Missing EXPO_PUBLIC_SUPABASE_URL/);
  });

  it('allows localhost audit runtime even without Hub credentials', () => {
    const client = createPatchworkSupabaseClient({
      env: { NODE_ENV: 'production' },
      platformOS: 'web',
      hostname: 'localhost',
    });
    expect(client).toBeDefined();
  });

  it('migrates matching legacy localStorage web session into cookie client and ignores other projects', async () => {
    const storageMap = new Map<string, string>();
    const origWindow = (globalThis as any).window;
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, v),
        removeItem: (k: string) => storageMap.delete(k),
      },
    };

    try {
      const config = getSupabaseConfig(
        {
          EXPO_PUBLIC_SUPABASE_URL: 'https://hubproj.supabase.co',
          EXPO_PUBLIC_SUPABASE_ANON_KEY: 'valid-anon-key',
        },
        'web',
        'patchwork.sunshade.icu'
      );

      // 1. Ignores tokens from a different Supabase project ref
      storageMap.set(
        'sb-otherproj-auth-token',
        JSON.stringify({ access_token: 'other-a', refresh_token: 'other-r' })
      );
      const mockClientOther: any = {
        auth: {
          getSession: jest.fn().mockResolvedValue({ data: { session: null } }),
          setSession: jest.fn().mockResolvedValue({ error: null }),
        },
      };
      expect(await migrateLegacyWebSession(mockClientOther, config)).toBe(false);
      expect(mockClientOther.auth.setSession).not.toHaveBeenCalled();

      // 2. Migrates matching project ref token when no cookie session exists
      storageMap.set(
        'sb-hubproj-auth-token',
        JSON.stringify({ access_token: 'hub-a', refresh_token: 'hub-r' })
      );
      expect(await migrateLegacyWebSession(mockClientOther, config)).toBe(true);
      expect(mockClientOther.auth.setSession).toHaveBeenCalledWith({
        access_token: 'hub-a',
        refresh_token: 'hub-r',
      });
      expect(storageMap.has('sb-hubproj-auth-token')).toBe(false);

      // 3. Preserves existing cookie session without overwriting
      storageMap.set(
        'sb-hubproj-auth-token',
        JSON.stringify({ access_token: 'stale-a', refresh_token: 'stale-r' })
      );
      const mockClientExisting: any = {
        auth: {
          getSession: jest.fn().mockResolvedValue({ data: { session: { access_token: 'cookie-a' } } }),
          setSession: jest.fn(),
        },
      };
      expect(await migrateLegacyWebSession(mockClientExisting, config)).toBe(false);
      expect(mockClientExisting.auth.setSession).not.toHaveBeenCalled();
    } finally {
      (globalThis as any).window = origWindow;
    }
  });
});
