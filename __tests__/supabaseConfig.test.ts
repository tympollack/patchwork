import {
  createPatchworkSupabaseClient,
  getSupabaseConfig,
  isSupabaseConfigured,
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
});
