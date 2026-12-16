import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

const root = process.cwd();
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), 'utf8');

describe('STORY-CF-PWA-PATCHWORK: Cloudflare Pages PWA configuration', () => {
  it('configures Expo web as a Metro single-page application with PatchWork PWA metadata', () => {
    const appConfig = JSON.parse(read('app.json'));

    expect(appConfig.expo.web.bundler).toBe('metro');
    expect(appConfig.expo.web.output).toBe('single');
    expect(appConfig.expo.web.name).toBe('PatchWork Civic Verification');
    expect(appConfig.expo.web.shortName).toBe('PatchWork');
    expect(appConfig.expo.web.themeColor).toBe('#0B0F14');
    expect(appConfig.expo.web.backgroundColor).toBe('#0B0F14');
    expect(appConfig.expo.web.display).toBe('standalone');

    const babelConfig = read('babel.config.js');
    expect(babelConfig).toContain('unstable_transformImportMeta');
    expect(babelConfig).toContain('@babel/plugin-proposal-decorators');
    expect(babelConfig).toContain('src[\\\\/]db[\\\\/]models');
  });

  it('resolves Zustand to classic-script-compatible CommonJS entrypoints for Metro web', () => {
    const metroConfig = read('metro.config.js');
    expect(metroConfig).toContain('zustandCjsEntrypoints');
    expect(metroConfig).toContain("platform === 'web'");
    expect(metroConfig).toContain("'zustand/middleware': 'middleware.js'");
    expect(metroConfig).toContain("'zustand/vanilla': 'vanilla.js'");
  });

  it('ships a linked install manifest with required icon assets', () => {
    const indexHtml = read('public/index.html');
    const manifest = JSON.parse(read('public/manifest.json'));

    expect(indexHtml).toContain('<title>PatchWork Civic Verification</title>');
    expect(indexHtml).not.toContain('<title>undefined</title>');
    const navigatorSource = read('src/navigation/RootNavigator.tsx');
    expect(navigatorSource).toContain('documentTitle={documentTitle}');
    expect(navigatorSource).toContain("formatter: () => 'PatchWork Civic Verification'");
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.json" />');
    expect(indexHtml).toContain('serviceWorker');
    expect(indexHtml).toContain("window.location.protocol === 'https:'");
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#0B0F14');
    expect(manifest.background_color).toBe('#0B0F14');
    expect(manifest.icons.map((icon: any) => icon.src)).toEqual(
      expect.arrayContaining(['/logo192.png', '/logo512.png', '/logo512-maskable.png'])
    );

    for (const icon of ['logo192.png', 'logo512.png', 'logo512-maskable.png']) {
      const filePath = path.join(root, 'public', icon);
      expect(fs.existsSync(filePath)).toBe(true);
      expect(fs.statSync(filePath).size).toBeGreaterThan(500);
    }
  });

  it('relies on Cloudflare Pages native SPA fallback without an asset-overriding rewrite', () => {
    expect(fs.existsSync(path.join(root, 'public', '_redirects'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'public', '404.html'))).toBe(false);

    const headers = read('public/_headers');
    expect(headers).toContain('/sw.js');
    expect(headers).toContain('no-cache, no-store, must-revalidate');
    expect(headers).toContain('/_expo/static/*');
    expect(headers).toContain('max-age=31536000, immutable');
  });

  it('produces a syntactically valid offline service worker after build substitution', () => {
    const template = read('public/sw.js');
    expect(template).toContain('__BUILD_VERSION__');
    expect(template).toContain('__PRECACHE_ASSETS__');
    expect(template).toContain("url.pathname.startsWith('/api/')");
    expect(template).toContain("url.pathname === '/health.json'");
    expect(template).toContain("url.pathname === '/version.json'");
    expect(template).toContain("contentType.includes('text/html')");

    const rendered = template
      .replaceAll('__BUILD_VERSION__', 'testcache')
      .replace('__PRECACHE_ASSETS__', '["/index.html"]');
    expect(() => new Function(rendered)).not.toThrow();
  });

  it('post-processes the exported service worker with a content-addressed precache manifest', () => {
    const buildScript = read('scripts/build-web.mjs');
    expect(buildScript).toContain('npx expo export --platform web');
    expect(buildScript).toContain('crypto.createHash');
    expect(buildScript).toContain('replaceAll');
    expect(buildScript).toContain('__PRECACHE_ASSETS__');
    expect(buildScript).toContain("'_headers'");
    expect(buildScript).toContain("'/health.json'");
    expect(buildScript).toContain("'/version.json'");
    expect(buildScript).toContain('emitStaticHealthJson');
    expect(buildScript).toContain("'health.json'");
    expect(buildScript).not.toContain("path.join(publicDir, '_redirects')");
    expect(buildScript).toContain("fs.rmSync(path.join(distDir, '_redirects')");
  });
});

describe('STORY-CF-PWA-PATCHWORK: R2 and Worker pipeline parity', () => {
  it('proxies same-origin Pages /api traffic to the consolidated upload Worker without caching', () => {
    const pagesFunction = read('functions/api/[[path]].js');
    expect(pagesFunction).toContain('patchwork-api.sunshade.icu');
    expect(pagesFunction).toContain('PATCHWORK_WORKER_ORIGIN');
    expect(pagesFunction).toContain('cache-control');
    expect(pagesFunction).toContain('no-store');
    expect(pagesFunction).toContain('x-patchwork-api-proxy');
  });

  it('defaults deployed web clients to same-origin Pages APIs while native clients use the Worker', () => {
    const settingsStore = read('src/store/useSettingsStore.ts');
    expect(settingsStore).toContain("Platform.OS === 'web'");
    expect(settingsStore).toContain('window.location.origin');
    expect(settingsStore).toContain('patchwork-api.sunshade.icu');
  });

  it('allows the Cloudflare Pages production origins in the Worker CORS contract', () => {
    const workerSource = read('workers/patchwork-upload-processor/src/index.ts');
    const wranglerConfig = read('workers/patchwork-upload-processor/wrangler.toml');

    for (const origin of ['https://patchwork.sunshade.icu', 'https://patchwork.pages.dev']) {
      expect(workerSource).toContain(origin);
      expect(wranglerConfig).toContain(origin);
    }
  });

  it('defines an explicit production Worker environment with branded API routing and required bindings', () => {
    const wranglerConfig = read('workers/patchwork-upload-processor/wrangler.toml');
    expect(wranglerConfig).toContain('[env.production]');
    expect(wranglerConfig).toContain('pattern = "patchwork-api.sunshade.icu"');
    expect(wranglerConfig).toContain('custom_domain = true');
    expect(wranglerConfig).toContain('[env.production.vars]');
    expect(wranglerConfig).toContain('ENVIRONMENT = "production"');
    expect(wranglerConfig).toContain('[[env.production.r2_buckets]]');
    expect(wranglerConfig).toContain('[[env.production.queues.consumers]]');
    expect(wranglerConfig).toContain('https://patchwork.sunshade.icu');
    expect(wranglerConfig).toContain('patchwork-ports-prod-stag');
    expect(wranglerConfig).toContain('patchwork-upload-queue-production');
    expect(wranglerConfig).toContain('patchwork-upload-dlq-production');

    const productionCors = JSON.parse(read('workers/patchwork-upload-processor/r2-cors-production.json'));
    expect(productionCors.rules[0].allowed.origins).toEqual(
      expect.arrayContaining(['https://patchwork.sunshade.icu', 'https://patchwork.pages.dev'])
    );
    expect(productionCors.rules[0].allowed.methods).toEqual(expect.arrayContaining(['GET', 'PUT', 'HEAD']));
    expect(productionCors.rules[0].exposeHeaders).toContain('ETag');

    const productionBlock = wranglerConfig.slice(wranglerConfig.indexOf('\n[env.production]'));
    expect(productionBlock).not.toContain('queue        = "patchwork-upload-queue"');

    const rootPackage = JSON.parse(read('package.json'));
    const workerPackage = JSON.parse(read('workers/patchwork-upload-processor/package.json'));
    expect(rootPackage.scripts['deploy:web:production']).toContain('--branch main');
    expect(rootPackage.scripts['worker:deploy:production']).toContain('deploy:production');
    expect(workerPackage.scripts['deploy:production']).toBe('wrangler deploy --env production');
  });

  it('uses the Worker presigned upload contract and forwards required headers in the mobile client', () => {
    const captureScreen = read('src/components/CaptureScreen.tsx');
    expect(captureScreen).toContain('/api/ports/request-upload');
    expect(captureScreen).toContain('required_headers');
    expect(captureScreen).toContain("Platform.OS === 'web'");
    expect(captureScreen).toContain("method: 'PUT'");
    expect(captureScreen).toContain("imageType: 'jpg'");
  });

  it('isolates the web map frame and bundles pinned Leaflet assets locally for offline PWA precache', () => {
    const mapSource = read('src/components/OSMMap.web.tsx');
    expect(mapSource).toContain('sandbox="allow-scripts"');
    expect(mapSource).toContain('/vendor/leaflet/leaflet.css');
    expect(mapSource).toContain('/vendor/leaflet/leaflet.js');
    expect(mapSource).not.toContain('unpkg.com');

    const jsHash = crypto
      .createHash('sha384')
      .update(fs.readFileSync(path.join(root, 'public/vendor/leaflet/leaflet.js')))
      .digest('base64');
    const cssHash = crypto
      .createHash('sha384')
      .update(fs.readFileSync(path.join(root, 'public/vendor/leaflet/leaflet.css')))
      .digest('base64');
    expect(`sha384-${jsHash}`).toBe('sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH');
    expect(`sha384-${cssHash}`).toBe('sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H');
  });

  it('uses verifier-scoped transactional IndexedDB rather than whole-database Loki snapshots on web', () => {
    expect(fs.existsSync(path.join(root, 'src', 'db', 'index.web.ts'))).toBe(false);

    const webStore = read('src/store/useNodeStore.web.ts');
    expect(webStore).toContain('indexedDB.open');
    expect(webStore).toContain('ownerId');
    expect(webStore).toContain('transaction.oncomplete');
    expect(webStore).toContain('BroadcastChannel');
    expect(webStore).not.toContain('LokiJSAdapter');
  });
});
