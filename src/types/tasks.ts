export type MaintenanceTaskType =
  | 'AUDIT_VERIFY'
  | 'DEBRIS_CLEAR'
  | 'BUFFER_INSPECT'
  | 'REPAIR_LOG';

export type MaintenanceTaskUrgency = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type MaintenanceTaskStatus = 'open' | 'claimed' | 'resolved';

export type NodeDecayState = 'green' | 'yellow' | 'red' | 'unknown';

export interface MaintenanceTask {
  id: string;
  node_id: string;
  task_type: MaintenanceTaskType;
  urgency: MaintenanceTaskUrgency;
  status: MaintenanceTaskStatus;
  claimed_by: string | null;
  claimed_at?: string | null;
  created_at: string;
  latitude: number;
  longitude: number;
  h3_index: string | null;
  node_status?: string | null;
  decay_state: NodeDecayState;
  distance_meters: number | null;
}

export interface ParsedBbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export const DEFAULT_TASK_RADIUS_METERS = 5000;
export const MAX_TASK_RADIUS_METERS = 50000;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

/**
 * Parse a WGS84 bounding box string formatted as `west,south,east,north`.
 * Supports antimeridian-crossing viewports where west > east.
 */
export function parseBboxParam(raw: string | null | undefined): ParsedBbox | null {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split(',').map((s) => s.trim());
  if (parts.length !== 4) return null;

  const nums = parts.map((p) => (p === '' ? NaN : Number(p)));
  const [west, south, east, north] = nums;

  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (south < -90 || north > 90 || west < -180 || west > 180 || east < -180 || east > 180) {
    return null;
  }
  if (west === east || south >= north) return null;

  return { west, south, east, north };
}

export function formatBbox(bbox: string | [number, number, number, number] | null): string | null {
  if (!bbox) return null;
  if (typeof bbox === 'string') {
    const parsed = parseBboxParam(bbox);
    return parsed ? `${parsed.west},${parsed.south},${parsed.east},${parsed.north}` : null;
  }
  if (bbox.length !== 4 || bbox.some((n) => !Number.isFinite(n))) return null;
  const joined = `${bbox[0]},${bbox[1]},${bbox[2]},${bbox[3]}`;
  return parseBboxParam(joined) ? joined : null;
}

export function formatDistanceMeters(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters) || meters < 0) return '--';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

export function formatTaskCategory(taskType: MaintenanceTaskType): string {
  switch (taskType) {
    case 'AUDIT_VERIFY':
      return 'Audit Verify';
    case 'DEBRIS_CLEAR':
      return 'Debris Clear';
    case 'BUFFER_INSPECT':
      return 'Buffer Inspect';
    case 'REPAIR_LOG':
      return 'Repair Log';
    default:
      return String(taskType).replace(/_/g, ' ');
  }
}
