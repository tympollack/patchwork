#!/usr/bin/env node
/**
 * Build the PatchWork Expo web PWA for Cloudflare Pages.
 *
 * Runs `expo export --platform web`, then post-processes dist/sw.js with a
 * content-addressed precache manifest so the app shell and hashed Metro assets
 * remain available offline without caching API traffic.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { emitStaticHealthJson } from '@digitalcanopy/health';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const publicDir = path.join(root, 'public');

function fail(message) {
  console.error(`\n✗ build:web failed: ${message}`);
  process.exit(1);
}

function loadDotEnvIfPresent() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function validateDeployEnv() {
  const isAudit = process.argv.includes('--audit');
  const requireEnv = process.argv.includes('--require-env') || process.env.CF_PAGES === '1';
  if (isAudit || !requireEnv) return;

  const url = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  const anonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const invalidUrl =
    !url ||
    !/^https?:\/\//i.test(url) ||
    /YOUR_(?:HUB_)?PROJECT_REF/i.test(url) ||
    url === 'https://placeholder.supabase.co';
  const invalidKey =
    !anonKey ||
    anonKey === 'your_anon_key_here' ||
    anonKey === 'your_hub_anon_key_here' ||
    anonKey === 'placeholder-anon-key';

  if (invalidUrl || invalidKey) {
    fail(
      'Missing valid EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY for deployable web export. Supply them in .env or shell env before running deploy:web.'
    );
  }
}

function runExpoExport() {
  loadDotEnvIfPresent();
  validateDeployEnv();
  if (process.argv.includes('--audit')) {
    process.env.EXPO_PUBLIC_UI_AUDIT_BYPASS = 'true';
    console.log('▶ Localhost-only UI audit verifier bypass enabled for this export.');
  }
  console.log('▶ Exporting Expo web bundle...');
  const result = spawnSync('npx expo export --platform web', {
    cwd: root,
    env: process.env,
    shell: true,
    stdio: 'inherit',
  });

  if (result.error) fail(result.error.message);
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    return entry.isDirectory() ? walkFiles(fullPath) : [fullPath];
  });
}

function toAssetPath(filePath) {
  return `/${path.relative(distDir, filePath).split(path.sep).join('/')}`;
}

function validateTemplateFiles() {
  for (const required of ['index.html', 'manifest.json', 'sw.js', '_headers']) {
    if (!fs.existsSync(path.join(publicDir, required))) {
      fail(`missing required public/${required}`);
    }
  }
}

function collectPrecacheAssets() {
  const excluded = new Set(['/_headers', '/sw.js', '/health.json', '/version.json']);
  return walkFiles(distDir)
    .map(toAssetPath)
    .filter((assetPath) => !excluded.has(assetPath))
    .filter((assetPath) => !assetPath.endsWith('.map'))
    .sort();
}

function buildVersionFor(assets, serviceWorkerTemplate) {
  const hash = crypto.createHash('sha256');
  hash.update(serviceWorkerTemplate);
  for (const assetPath of assets) {
    const filePath = path.join(distDir, assetPath.replace(/^\//, ''));
    hash.update(assetPath);
    hash.update(fs.readFileSync(filePath));
  }
  return hash.digest('hex').slice(0, 16);
}

function renderServiceWorker() {
  const swDistPath = path.join(distDir, 'sw.js');
  if (!fs.existsSync(swDistPath)) fail('dist/sw.js was not copied from public/');

  const serviceWorkerTemplate = fs.readFileSync(swDistPath, 'utf8');
  const assets = collectPrecacheAssets();
  if (!assets.includes('/index.html')) fail('dist/index.html is missing');
  if (!assets.includes('/manifest.json')) fail('dist/manifest.json is missing');

  const version = buildVersionFor(assets, serviceWorkerTemplate);
  const rendered = serviceWorkerTemplate
    .replaceAll('__BUILD_VERSION__', version)
    .replace('__PRECACHE_ASSETS__', JSON.stringify(assets, null, 2));

  if (rendered.includes('__BUILD_VERSION__') || rendered.includes('__PRECACHE_ASSETS__')) {
    fail('service worker template placeholders were not fully replaced');
  }

  fs.writeFileSync(swDistPath, rendered);
  return { assets, version };
}

function validateOutput() {
  const indexPath = path.join(distDir, 'index.html');
  const indexHtml = fs.readFileSync(indexPath, 'utf8');
  if (indexHtml.includes('%WEB_TITLE%') || indexHtml.includes('%LANG_ISO_CODE%') || indexHtml.includes('<title>undefined</title>')) {
    fail('Expo HTML template placeholders were not substituted in dist/index.html');
  }
  if (!indexHtml.includes('manifest.json')) {
    fail('dist/index.html does not link the PWA manifest');
  }
  if (!indexHtml.includes('serviceWorker')) {
    fail('dist/index.html does not register the service worker');
  }

  if (fs.existsSync(path.join(distDir, '_redirects'))) {
    fail('dist/_redirects must not be deployed; use Cloudflare Pages native SPA fallback');
  }

  for (const required of ['_headers', 'manifest.json', 'sw.js', 'logo192.png', 'logo512.png', 'health.json', 'version.json']) {
    if (!fs.existsSync(path.join(distDir, required))) {
      fail(`dist/${required} is missing after export`);
    }
  }

  const healthPayload = JSON.parse(fs.readFileSync(path.join(distDir, 'health.json'), 'utf8'));
  if (!healthPayload.dependencies?.digitalCanopy) {
    fail('dist/health.json is missing @digitalcanopy/* dependency manifest');
  }
}

function emitPwaHealthManifest() {
  const result = emitStaticHealthJson({
    appId: 'patchwork',
    displayName: 'PatchWork Civic Verification',
    rootDir: root,
    outPaths: [path.join(distDir, 'health.json'), path.join(distDir, 'version.json')],
    pretty: true,
  });
  console.log(
    `✓ Health manifest emitted (${result.payload.build?.environment || 'unknown'}, ${Object.keys(result.payload.dependencies?.digitalCanopy || {}).length} @digitalcanopy/* packages)`
  );
}

validateTemplateFiles();
runExpoExport();
// expo export normally cleans dist/, but remove stale rewrites defensively:
// Cloudflare Pages redirect rules can override real Metro/service-worker assets.
fs.rmSync(path.join(distDir, '_redirects'), { force: true });
emitPwaHealthManifest();
const { assets, version } = renderServiceWorker();
validateOutput();

console.log(`✓ Cloudflare Pages PWA export complete: dist/`);
console.log(`✓ Offline precache: ${assets.length} assets, cache version ${version}`);
