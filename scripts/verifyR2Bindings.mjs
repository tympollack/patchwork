#!/usr/bin/env node
/**
 * Startup validation script for Cloudflare R2 & Worker bindings (PTW-04).
 * Confirms required env/secret names exist without printing raw secret values.
 */

import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_SECRETS = [
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET_NAME',
  'WEBHOOK_URL',
];

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

export function validateR2Bindings(env = process.env) {
  const missing = REQUIRED_SECRETS.filter((key) => !env[key] || !String(env[key]).trim());
  const wranglerPath = path.resolve(process.cwd(), 'workers/patchwork-upload-processor/wrangler.toml');
  const wranglerExists = fs.existsSync(wranglerPath);
  const wranglerContent = wranglerExists ? fs.readFileSync(wranglerPath, 'utf8') : '';
  const hasStagingBucket = wranglerContent.includes('patchwork-ports-stag');
  const hasProdBucket = wranglerContent.includes('patchwork-ports');

  return {
    ok: missing.length === 0 && wranglerExists && hasStagingBucket && hasProdBucket,
    missing,
    wranglerExists,
    hasStagingBucket,
    hasProdBucket,
  };
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}`) {
  loadDotEnv();
  const result = validateR2Bindings(process.env);
  if (!result.wranglerExists || !result.hasStagingBucket || !result.hasProdBucket) {
    console.error('✗ wrangler.toml is missing required R2 bucket bindings (patchwork-ports-stag / patchwork-ports).');
    process.exit(1);
  }
  if (result.missing.length > 0) {
    console.error(`✗ Missing required R2/Worker bindings: ${result.missing.join(', ')}`);
    console.error('  Push missing Worker secrets via: npx wrangler secret put <NAME> [--env production]');
    process.exit(1);
  }
  console.log('✓ All required R2 and Worker bindings are present.');
}
