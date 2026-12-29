#!/usr/bin/env node
/**
 * Zero-secret H3 spatial sandbox seed script (`npm run seed:mock`).
 *
 * Generates 25 deterministic civic infrastructure nodes within one H3
 * Resolution 7 cell (~1 km) across active_ghost, verified, and archived
 * statuses, complete with valid 64-char SHA-256 attestation hashes and
 * sample offline queued Ghost Nodes. Writes output to `.expo/mock-seed.json`.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { latLngToCell, cellToLatLng } from 'h3-js';

const mockFlag = (process.env.EXPO_PUBLIC_PATCHWORK_MOCK_MODE ?? 'true').toLowerCase();
if (mockFlag !== 'true') {
  console.log('EXPO_PUBLIC_PATCHWORK_MOCK_MODE is not true — skipping mock sandbox seed.');
  process.exit(0);
}

const CENTER_LAT = 39.1031;
const CENTER_LNG = -84.512;
const H3_RES7 = latLngToCell(CENTER_LAT, CENTER_LNG, 7);
const [CELL_LAT, CELL_LNG] = cellToLatLng(H3_RES7);
const BASE_EPOCH_MS = Date.parse('2026-12-01T12:00:00.000Z');

const STATUSES = ['active_ghost', 'verified', 'archived'];
const CATEGORIES = ['pothole', 'streetlight', 'crosswalk', 'structural'];

const nodes = Array.from({ length: 25 }, (_, idx) => {
  const angle = (idx / 25) * Math.PI * 2;
  const radiusDeg = 0.0012 + (idx % 5) * 0.0007;
  const lat = Number((CELL_LAT + Math.sin(angle) * radiusDeg).toFixed(6));
  const lng = Number((CELL_LNG + Math.cos(angle) * radiusDeg * 1.15).toFixed(6));
  const status = STATUSES[idx % STATUSES.length];
  const category = CATEGORIES[idx % CATEGORIES.length];
  const isOfflineQueued = idx >= 22;
  const ageDays = status === 'archived' ? 30 + (idx % 12) : status === 'verified' ? 4 + (idx % 8) : 1 + (idx % 5);
  const firstReportedAt = new Date(BASE_EPOCH_MS - ageDays * 86_400_000).toISOString();
  const id = `pw-mock-${String(idx + 1).padStart(3, '0')}`;
  const sha256Attestation = crypto
    .createHash('sha256')
    .update(`${id}:${lat}:${lng}:${firstReportedAt}:${category}`)
    .digest('hex');

  return {
    id,
    category,
    status,
    sync_status: isOfflineQueued ? 'pending_sync' : 'synced',
    lat,
    lng,
    h3_res7: latLngToCell(lat, lng, 7),
    h3_res8: latLngToCell(lat, lng, 8),
    h3_res10: latLngToCell(lat, lng, 10),
    sha256_attestation: sha256Attestation,
    confirmation_count: status === 'verified' ? 3 + (idx % 3) : status === 'active_ghost' ? idx % 3 : 0,
    first_reported_at: firstReportedAt,
    r2_object_key: `ports/mock/${H3_RES7}/${id}.webp`,
  };
});

// Validate every node before writing
for (const node of nodes) {
  if (!/^[a-f0-9]{64}$/.test(node.sha256_attestation)) {
    throw new Error(`Invalid SHA-256 hash generated for ${node.id}`);
  }
  if (!node.h3_res7 || !node.h3_res8) {
    throw new Error(`Invalid H3 cell index generated for ${node.id}`);
  }
}

const outDir = path.resolve(process.cwd(), '.expo');
const outFile = path.join(outDir, 'mock-seed.json');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(
  outFile,
  JSON.stringify(
    {
      mock_mode: true,
      generated_at: new Date(BASE_EPOCH_MS).toISOString(),
      h3_res7_anchor: H3_RES7,
      total_nodes: nodes.length,
      offline_queued_count: nodes.filter((n) => n.sync_status === 'pending_sync').length,
      nodes,
    },
    null,
    2
  )
);

console.log(`✓ Seeded ${nodes.length} deterministic mock nodes in H3 cell ${H3_RES7} -> ${path.relative(process.cwd(), outFile)}`);
