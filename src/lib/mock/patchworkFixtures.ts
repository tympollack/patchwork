import { latLngToCell, cellToLatLng } from 'h3-js';

export type MockNodeStatus = 'active_ghost' | 'verified' | 'archived';
export type MockHazardCategory = 'pothole' | 'streetlight' | 'crosswalk' | 'structural';

export interface MockPatchworkNode {
  id: string;
  node_id: string;
  category: MockHazardCategory;
  status: MockNodeStatus;
  ledgerStatus: 'awaiting_verification' | 'verified' | 'archived' | 'pending';
  syncStatus: 'synced' | 'pending_sync';
  lat: number;
  lng: number;
  long: number;
  h3Res7: string;
  h3Res8: string;
  h3Res10: string;
  sha256Attestation: string;
  sha256Hash: string;
  confirmationCount: number;
  requiredConfirmations: number;
  firstReportedAt: string;
  timestamp: number;
  description: string;
  reporterAlias: string;
  thumbnailUrl: string;
  r2ObjectKey: string;
  isOfflineQueued: boolean;
}

export const MOCK_CELL_CENTER = {
  lat: 39.1031,
  lng: -84.512,
} as const;

export const MOCK_H3_RES7_CELL = latLngToCell(MOCK_CELL_CENTER.lat, MOCK_CELL_CENTER.lng, 7);

const STATUS_SEQUENCE: MockNodeStatus[] = ['active_ghost', 'verified', 'archived'];
const CATEGORY_SEQUENCE: MockHazardCategory[] = ['pothole', 'streetlight', 'crosswalk', 'structural'];

const CATEGORY_DESCRIPTIONS: Record<MockHazardCategory, string[]> = {
  pothole: [
    'Deep asphalt crater in northbound lane',
    'Unpatched curb-lane depression near crosswalk',
    'Clustered potholes slowing transit stop approach',
  ],
  streetlight: [
    'Dark sodium-vapor fixture at pedestrian intersection',
    'Flickering pole luminaire over mid-block crossing',
    'Inoperable corridor lamp post missing diffuser',
  ],
  crosswalk: [
    'Faded thermoplastic bars at school zone crossing',
    'Obstructed curb ramp tactile warning strip',
    'Broken pedestrian signal countdown display',
  ],
  structural: [
    'Spalled concrete curb exposing rusted rebar',
    'Cracked storm grate frame adjacent to bike lane',
    'Tilted utility bollard encroaching on sidewalk width',
  ],
};

// Deterministic 64-char hex digest generator (pure JS so fixtures work without Node crypto in RN/Web)
function deterministicSha256Hex(seed: string): string {
  const words = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    for (let j = 0; j < 8; j++) {
      words[j] = Math.imul(words[j] ^ (c + j * 31 + i * 17), 0x01000193) >>> 0;
      words[j] = ((words[j] << 7) | (words[j] >>> 25)) >>> 0;
    }
  }
  return words.map((w) => w.toString(16).padStart(8, '0')).join('');
}

// Base epoch anchored to a fixed UTC timestamp for deterministic test output
const BASE_EPOCH_MS = Date.parse('2026-12-01T12:00:00.000Z');

export function buildMockPatchworkFixtures(count: number = 25): MockPatchworkNode[] {
  const [centerLat, centerLng] = cellToLatLng(MOCK_H3_RES7_CELL);

  return Array.from({ length: count }, (_, idx) => {
    const angle = (idx / count) * Math.PI * 2;
    const radiusDeg = 0.0012 + (idx % 5) * 0.0007;
    const lat = Number((centerLat + Math.sin(angle) * radiusDeg).toFixed(6));
    const lng = Number((centerLng + Math.cos(angle) * radiusDeg * 1.15).toFixed(6));

    const h3Res7 = latLngToCell(lat, lng, 7);
    const h3Res8 = latLngToCell(lat, lng, 8);
    const h3Res10 = latLngToCell(lat, lng, 10);

    const status = STATUS_SEQUENCE[idx % STATUS_SEQUENCE.length];
    const category = CATEGORY_SEQUENCE[idx % CATEGORY_SEQUENCE.length];
    const isOfflineQueued = idx >= count - 3;

    const ageDays = status === 'archived' ? 30 + (idx % 12) : status === 'verified' ? 4 + (idx % 8) : 1 + (idx % 5);
    const timestamp = BASE_EPOCH_MS - ageDays * 24 * 60 * 60 * 1000;
    const firstReportedAt = new Date(timestamp).toISOString();

    const id = `pw-mock-${String(idx + 1).padStart(3, '0')}`;
    const sha256Attestation = deterministicSha256Hex(`${id}:${lat}:${lng}:${firstReportedAt}:${category}`);
    const ledgerStatus = isOfflineQueued
      ? 'pending'
      : status === 'active_ghost'
        ? 'awaiting_verification'
        : status;

    const descriptions = CATEGORY_DESCRIPTIONS[category];
    const confirmationCount = status === 'verified' ? 3 + (idx % 3) : status === 'active_ghost' ? idx % 3 : 0;

    return {
      id,
      node_id: id,
      category,
      status,
      ledgerStatus,
      syncStatus: isOfflineQueued ? 'pending_sync' : 'synced',
      lat,
      lng,
      long: lng,
      h3Res7,
      h3Res8,
      h3Res10,
      sha256Attestation,
      sha256Hash: sha256Attestation,
      confirmationCount,
      requiredConfirmations: 3,
      firstReportedAt,
      timestamp,
      description: descriptions[idx % descriptions.length],
      reporterAlias: `mock_verifier_${String((idx % 7) + 1).padStart(2, '0')}`,
      thumbnailUrl: `https://ports-stag.patchwork.sunshade.icu/mock/${id}.webp`,
      r2ObjectKey: `ports/mock/${h3Res7}/${id}.webp`,
      isOfflineQueued,
    };
  });
}

export const MOCK_PATCHWORK_NODES: MockPatchworkNode[] = buildMockPatchworkFixtures(25);

export const MOCK_OFFLINE_GHOST_QUEUE: MockPatchworkNode[] = MOCK_PATCHWORK_NODES.filter(
  (node) => node.isOfflineQueued
);

export function isMockModeEnabled(env?: Record<string, string | undefined>): boolean {
  // Read process.env.EXPO_PUBLIC_PATCHWORK_MOCK_MODE directly so Expo/Metro
  // statically inlines the flag into web/native bundles.
  const flag = env
    ? env.EXPO_PUBLIC_PATCHWORK_MOCK_MODE
    : process.env.EXPO_PUBLIC_PATCHWORK_MOCK_MODE;
  return flag === 'true';
}

export function isLocalMockMode(
  env?: Record<string, string | undefined>,
  hostname: string = typeof window !== 'undefined' && window.location ? window.location.hostname : ''
): boolean {
  return (
    isMockModeEnabled(env) &&
    (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0')
  );
}
