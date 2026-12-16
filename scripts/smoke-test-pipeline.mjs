#!/usr/bin/env node
/**
 * End-to-End Staging Image Pipeline Smoke Test (PTW-07).
 *
 * Verifies the live staging pipeline:
 * 1. Worker health check (GET /health)
 * 2. Authenticated presigned upload request (POST /api/ports/request-upload)
 * 3. Direct PUT upload of a valid JPEG to Cloudflare R2 staging bucket
 * 4. Queue consumer promotion to R2 production bucket, H3 Res-10 calculation,
 *    and Supabase `patchwork.nodes` upsert (polled via GET /api/nodes)
 * 5. Deterministic cleanup of synthetic smoke-test records and R2 objects
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, DeleteObjectCommand } from '@aws-sdk/client-s3';

const DEFAULT_STAGING_WORKER_URL = 'https://patchwork-upload-processor.tymzpollack.workers.dev';
const SMOKE_LAT = 39.0501;
const SMOKE_LNG = -84.1915;

// Minimal valid 1x1 JPEG image (FF D8 FF E0 ... FF D9)
const MINIMAL_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03, 0x03, 0x03, 0x03, 0x04,
  0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
  0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d,
  0x0e, 0x12, 0x10, 0x0d, 0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10,
  0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f, 0x17, 0x18, 0x16, 0x14,
  0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14, 0x10, 0x01, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0xd2, 0xcf, 0x20, 0xff, 0xd9,
]);

function loadEnv() {
  const envPath = path.resolve(process.cwd(), '.env');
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

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function obtainSmokeJwt({ supabaseUrl, anonKey, serviceKey, onTempUserCreated }) {
  if (process.env.SMOKE_TEST_JWT?.trim()) {
    return { jwt: process.env.SMOKE_TEST_JWT.trim(), tempUserId: null };
  }

  if (!supabaseUrl || !anonKey) {
    throw new Error('Missing SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY (or SMOKE_TEST_JWT) in .env');
  }

  if (process.env.SMOKE_TEST_EMAIL?.trim() && process.env.SMOKE_TEST_PASSWORD?.trim()) {
    const signInRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: anonKey,
      },
      body: JSON.stringify({
        email: process.env.SMOKE_TEST_EMAIL.trim(),
        password: process.env.SMOKE_TEST_PASSWORD.trim(),
      }),
    });
    if (!signInRes.ok) {
      throw new Error(`Supabase sign-in failed: HTTP ${signInRes.status}`);
    }
    const authJson = await signInRes.json();
    if (!authJson.access_token) {
      throw new Error('Supabase sign-in succeeded without access_token');
    }
    return { jwt: authJson.access_token, tempUserId: null };
  }

  if (!serviceKey) {
    throw new Error('Missing SMOKE_TEST_JWT, SMOKE_TEST_EMAIL/PASSWORD, or SUPABASE_SERVICE_KEY to mint smoke-test user');
  }

  const email = `smoke-${Date.now()}-${crypto.randomBytes(4).toString('hex')}@patchwork.invalid`;
  const password = `PwSmoke_${crypto.randomBytes(12).toString('hex')}!1`;

  const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
    },
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`Failed to create temporary smoke-test user: HTTP ${createRes.status} — ${errText.slice(0, 160)}`);
  }
  const createdUser = await createRes.json();
  const tempUserId = createdUser.id;
  if (tempUserId && typeof onTempUserCreated === 'function') {
    onTempUserCreated(tempUserId);
  }

  const signInRes = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: anonKey,
    },
    body: JSON.stringify({ email, password }),
  });
  if (!signInRes.ok) {
    const errText = await signInRes.text().catch(() => '');
    throw new Error(`Temporary smoke-test sign-in failed: HTTP ${signInRes.status} — ${errText.slice(0, 160)}`);
  }
  const authJson = await signInRes.json();
  if (!authJson.access_token) {
    throw new Error('Temporary smoke-test sign-in returned no access_token');
  }

  return { jwt: authJson.access_token, tempUserId };
}

async function cleanupArtifacts({
  supabaseUrl,
  serviceKey,
  tempUserId,
  uploadId,
  r2AccountId,
  r2AccessKeyId,
  r2SecretAccessKey,
  stagingBucket,
  prodBucket,
}) {
  const errors = [];

  if (uploadId) {
    if (!supabaseUrl || !serviceKey) {
      errors.push(`Cannot delete smoke node ${uploadId}: missing SUPABASE_URL or SUPABASE_SERVICE_KEY`);
    } else {
      try {
        const res = await fetch(`${supabaseUrl}/rest/v1/nodes?node_id=eq.${encodeURIComponent(uploadId)}`, {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Accept-Profile': 'patchwork',
            'Content-Profile': 'patchwork',
          },
        });
        if (!res.ok) {
          const txt = await res.text().catch(() => '');
          errors.push(`Failed to delete smoke node ${uploadId}: HTTP ${res.status} — ${txt.slice(0, 120)}`);
        }
      } catch (err) {
        errors.push(`Failed to delete smoke node ${uploadId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    if (!r2AccountId || !r2AccessKeyId || !r2SecretAccessKey) {
      errors.push(`Cannot delete R2 objects for ${uploadId}: missing R2 credentials`);
    } else {
      const r2 = new S3Client({
        region: 'auto',
        endpoint: `https://${r2AccountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: r2AccessKeyId,
          secretAccessKey: r2SecretAccessKey,
        },
      });
      for (const [bucket, key, allowNotFound] of [
        [stagingBucket, `ports/${uploadId}.jpg`, true],
        [prodBucket, `ports/prod/${uploadId}.jpg`, false],
      ]) {
        try {
          await r2.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        } catch (err) {
          const status = err?.$metadata?.httpStatusCode;
          const isNotFound = err?.name === 'NoSuchKey' || status === 404;
          if (!(allowNotFound && isNotFound)) {
            errors.push(
              `Failed to delete R2 object ${bucket}/${key}: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }
      }
    }
  }

  if (tempUserId) {
    if (!supabaseUrl || !serviceKey) {
      errors.push(`Cannot delete temporary auth user ${tempUserId}: missing SUPABASE_URL or SUPABASE_SERVICE_KEY`);
    } else {
      try {
        const res = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(tempUserId)}`, {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
          },
        });
        if (!res.ok && res.status !== 404) {
          const txt = await res.text().catch(() => '');
          errors.push(`Failed to delete temporary auth user ${tempUserId}: HTTP ${res.status} — ${txt.slice(0, 120)}`);
        }
      } catch (err) {
        errors.push(
          `Failed to delete temporary auth user ${tempUserId}: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  }

  if (errors.length > 0) {
    throw new Error(`Cleanup incomplete:\n  - ${errors.join('\n  - ')}`);
  }
}

function validateCleanupCredentials({ supabaseUrl, serviceKey, r2AccountId, r2AccessKeyId, r2SecretAccessKey }) {
  const missing = [];
  if (!supabaseUrl) missing.push('SUPABASE_URL');
  if (!serviceKey) missing.push('SUPABASE_SERVICE_KEY');
  if (!r2AccountId) missing.push('R2_ACCOUNT_ID');
  if (!r2AccessKeyId) missing.push('R2_ACCESS_KEY_ID');
  if (!r2SecretAccessKey) missing.push('R2_SECRET_ACCESS_KEY');
  if (missing.length > 0) {
    throw new Error(`Missing required cleanup credentials in .env: ${missing.join(', ')}`);
  }
}

async function main() {
  loadEnv();

  const workerUrl = (process.env.PATCHWORK_STAGING_WORKER_URL || DEFAULT_STAGING_WORKER_URL).replace(/\/+$/, '');
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';
  const serviceKey = process.env.SUPABASE_SERVICE_KEY || '';
  const r2AccountId = process.env.R2_ACCOUNT_ID?.trim() || '';
  const r2AccessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const r2SecretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const stagingBucket = process.env.R2_BUCKET_NAME?.trim() || 'patchwork-ports-stag';
  const prodBucket = process.env.R2_PROD_BUCKET_NAME?.trim() || 'patchwork-ports';

  console.log('\n================================================================');
  console.log('  PATCHWORK // Staging E2E Image Pipeline Smoke Test (PTW-07)');
  console.log(`  Worker: ${workerUrl}`);
  console.log('================================================================\n');

  validateCleanupCredentials({
    supabaseUrl,
    serviceKey,
    r2AccountId,
    r2AccessKeyId,
    r2SecretAccessKey,
  });

  let tempUserId = null;
  let uploadId = null;
  let testError = null;
  let cleanupError = null;

  try {
    // 1. Health probe
    console.log('1/5 Probing Worker health endpoint...');
    const healthRes = await fetch(`${workerUrl}/health`);
    if (!healthRes.ok) {
      throw new Error(`Worker /health returned HTTP ${healthRes.status}`);
    }
    const healthJson = await healthRes.json();
    console.log(`  ✓ Health OK (${healthJson.status || 'ok'})`);

    // 2. Authenticate
    console.log('2/5 Obtaining staging Supabase JWT...');
    const auth = await obtainSmokeJwt({
      supabaseUrl,
      anonKey,
      serviceKey,
      onTempUserCreated: (id) => {
        tempUserId = id;
      },
    });
    console.log('  ✓ Staging JWT acquired');

    // 3. Request presigned upload URL
    console.log('3/5 Requesting presigned R2 staging PUT URL...');
    const presignRes = await fetch(`${workerUrl}/api/ports/request-upload`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.jwt}`,
      },
      body: JSON.stringify({
        latitude: SMOKE_LAT,
        longitude: SMOKE_LNG,
      }),
    });
    if (!presignRes.ok) {
      const errBody = await presignRes.text().catch(() => '');
      throw new Error(`request-upload failed: HTTP ${presignRes.status} — ${errBody.slice(0, 200)}`);
    }
    const presignJson = await presignRes.json();
    uploadId = presignJson.upload_id;
    if (!uploadId || !presignJson.presigned_url || !presignJson.object_key) {
      throw new Error('request-upload response missing upload_id, presigned_url, or object_key');
    }
    console.log(`  ✓ Presigned upload issued (upload_id: ${uploadId})`);

    // 4. PUT minimal JPEG directly to presigned staging URL
    console.log('4/5 Uploading minimal valid JPEG to R2 staging...');
    const putRes = await fetch(presignJson.presigned_url, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/jpeg' },
      body: MINIMAL_JPEG_BYTES,
    });
    if (!putRes.ok) {
      const putErr = await putRes.text().catch(() => '');
      throw new Error(`Direct R2 PUT failed: HTTP ${putRes.status} — ${putErr.slice(0, 200)}`);
    }
    console.log(`  ✓ Staging R2 PUT accepted (HTTP ${putRes.status})`);

    // 5. Poll GET /api/nodes for Queue promotion -> prod R2 + H3 + awaiting_verification
    // Wrangler queue consumer uses max_batch_timeout = 30s, so allow up to 65s for batch delivery + processing.
    console.log('5/5 Polling GET /api/nodes for Queue consumer promotion...');
    const deadline = Date.now() + 65_000;
    let promotedNode = null;
    let lastObservedNode = null;
    let attempts = 0;

    while (Date.now() < deadline) {
      attempts += 1;
      const nodesRes = await fetch(
        `${workerUrl}/api/nodes?min_lat=39.04&min_lng=-84.20&max_lat=39.06&max_lng=-84.18`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );
      if (nodesRes.ok) {
        const nodesJson = await nodesRes.json();
        const found = (nodesJson.nodes || []).find((n) => n.node_id === uploadId);
        if (found) {
          lastObservedNode = found;
          if (
            found.status === 'awaiting_verification' &&
            found.sync_status === 'synced' &&
            found.image_key === `ports/prod/${uploadId}.jpg` &&
            typeof found.h3_index === 'string' &&
            found.h3_index.length > 0
          ) {
            promotedNode = found;
            break;
          }
        }
      } else {
        const errTxt = await nodesRes.text().catch(() => '');
        console.warn(`  ! /api/nodes returned HTTP ${nodesRes.status}: ${errTxt.slice(0, 120)}`);
      }
      await sleep(2500);
    }

    if (!promotedNode) {
      const detail = lastObservedNode
        ? `last observed state: status=${lastObservedNode.status}, sync_status=${lastObservedNode.sync_status}, image_key=${lastObservedNode.image_key}`
        : 'node not returned by /api/nodes';
      throw new Error(`Timed out after ${attempts} polls waiting for queue promotion of ${uploadId} (${detail})`);
    }

    console.log(
      `  ✓ Node promoted in ${attempts} poll(s): status=${promotedNode.status}, h3_index=${promotedNode.h3_index}, image_key=${promotedNode.image_key}`
    );
  } catch (err) {
    testError = err;
  } finally {
    try {
      await cleanupArtifacts({
        supabaseUrl,
        serviceKey,
        tempUserId,
        uploadId,
        r2AccountId,
        r2AccessKeyId,
        r2SecretAccessKey,
        stagingBucket,
        prodBucket,
      });
      console.log('  ✓ Synthetic smoke-test node, R2 objects, and auth user cleaned up');
    } catch (err) {
      cleanupError = err;
    }
  }

  if (testError) throw testError;
  if (cleanupError) throw cleanupError;
  console.log('\n🎉 STAGING E2E IMAGE PIPELINE SMOKE TEST PASSED\n');
}

main().catch((err) => {
  console.error(`\n❌ SMOKE TEST FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
