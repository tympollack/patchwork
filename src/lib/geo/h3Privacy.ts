/**
 * H3 Spatial Indexing & Zero-Knowledge Coordinate Masking (TASK-MESH-H3-PRIVACY).
 */

import { latLngToCell, cellToLatLng } from 'h3-js';

export interface SpatialCellEncoding {
  h3Res7: string;
  h3Res8: string;
  h3Res10: string;
  snappedCentroid: {
    lat: number;
    lng: number;
  };
}

export function encodeSpatialCells(lat: number, lng: number): SpatialCellEncoding {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error(`Invalid coordinates for H3 encoding: lat=${lat}, lng=${lng}`);
  }

  const h3Res7 = latLngToCell(lat, lng, 7);
  const h3Res8 = latLngToCell(lat, lng, 8);
  const h3Res10 = latLngToCell(lat, lng, 10);
  const [centroidLat, centroidLng] = cellToLatLng(h3Res8);

  return {
    h3Res7,
    h3Res8,
    h3Res10,
    snappedCentroid: {
      lat: Number(centroidLat.toFixed(6)),
      lng: Number(centroidLng.toFixed(6)),
    },
  };
}

export interface RawReporterNode {
  node_id?: string;
  id?: string;
  user_id?: string | null;
  reporter_id?: string | null;
  device_id?: string | null;
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
  long?: number;
  status?: string;
  category?: string;
  sha256_hash?: string | null;
  sha256Attestation?: string | null;
  confirmationCount?: number;
  confirmation_count?: number;
  first_reported_at?: string;
  firstReportedAt?: string;
}

export interface SanitizedPublicNode {
  node_id: string;
  h3_res7: string;
  h3_res8: string;
  snapped_lat: number;
  snapped_lng: number;
  status: string;
  category: string;
  sha256_attestation: string | null;
  confirmation_count: number;
  first_reported_at: string | null;
}

/**
 * Strip reporter-identifying fields (`user_id`, `reporter_id`, `device_id`)
 * and snap raw sub-10m GPS coordinates to the enclosing H3 Resolution 8 centroid.
 */
export function sanitizePublicNode(node: RawReporterNode): SanitizedPublicNode {
  const lat = node.latitude ?? node.lat ?? 0;
  const lng = node.longitude ?? node.lng ?? node.long ?? 0;
  const cells = encodeSpatialCells(lat, lng);

  return {
    node_id: String(node.node_id ?? node.id ?? ''),
    h3_res7: cells.h3Res7,
    h3_res8: cells.h3Res8,
    snapped_lat: cells.snappedCentroid.lat,
    snapped_lng: cells.snappedCentroid.lng,
    status: String(node.status ?? 'active_ghost'),
    category: String(node.category ?? 'infrastructure'),
    sha256_attestation: node.sha256_hash ?? node.sha256Attestation ?? null,
    confirmation_count: Number(node.confirmation_count ?? node.confirmationCount ?? 0),
    first_reported_at: node.first_reported_at ?? node.firstReportedAt ?? null,
  };
}

export interface CellConsensusDensity {
  h3Res8: string;
  nodeCount: number;
  verifiedCount: number;
  activeGhostCount: number;
  totalConfirmations: number;
}

/**
 * Calculate node and corroboration consensus counts per H3 Resolution 8 cell.
 */
export function computeCellConsensusDensity(nodes: RawReporterNode[]): CellConsensusDensity[] {
  const map = new Map<string, CellConsensusDensity>();

  for (const node of nodes) {
    const lat = node.latitude ?? node.lat;
    const lng = node.longitude ?? node.lng ?? node.long;
    if (lat === undefined || lng === undefined || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      continue;
    }

    const h3Res8 = latLngToCell(lat, lng, 8);
    const existing = map.get(h3Res8) ?? {
      h3Res8,
      nodeCount: 0,
      verifiedCount: 0,
      activeGhostCount: 0,
      totalConfirmations: 0,
    };

    existing.nodeCount += 1;
    if (node.status === 'verified') existing.verifiedCount += 1;
    if (node.status === 'active_ghost' || node.status === 'awaiting_verification') {
      existing.activeGhostCount += 1;
    }
    existing.totalConfirmations += Number(node.confirmation_count ?? node.confirmationCount ?? 0);
    map.set(h3Res8, existing);
  }

  return Array.from(map.values()).sort((a, b) => b.totalConfirmations - a.totalConfirmations || b.nodeCount - a.nodeCount);
}
