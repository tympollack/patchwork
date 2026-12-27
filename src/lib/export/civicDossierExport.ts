/**
 * Sanitized Municipal Accountability Dossier & CSV/JSON Exporter.
 *
 * Strictly includes ONLY `verified` infrastructure nodes, snaps coordinates to
 * H3 Resolution 8 centroids, and strips all reporter `user_id` / device PII.
 */

import { encodeSpatialCells, type RawReporterNode } from '../geo/h3Privacy';

export interface DossierRecord {
  node_id: string;
  category: string;
  h3_res8: string;
  snapped_lat: number;
  snapped_lng: number;
  sha256_attestation: string;
  confirmation_count: number | null;
  first_reported_at: string;
}

export interface DossierSummaryStats {
  totalVerified: number;
  maxDaysUnresolved: number;
  uniqueH3Cells: number;
}

export const DOSSIER_COLUMNS: ReadonlyArray<keyof DossierRecord> = [
  'node_id',
  'category',
  'h3_res8',
  'snapped_lat',
  'snapped_lng',
  'sha256_attestation',
  'confirmation_count',
  'first_reported_at',
];

function escapeCsvCell(value: string | number | null): string {
  if (value === null) return '';
  const raw = String(value);
  // Neutralize spreadsheet formula injection in text fields only.
  const safe = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

export function buildVerifiedDossierRecords(nodes: RawReporterNode[]): DossierRecord[] {
  return nodes
    .filter((node) => {
      const digest = node.sha256_hash ?? node.sha256Attestation ?? '';
      return node.status === 'verified' && SHA256_HEX_REGEX.test(digest);
    })
    .map((node) => {
      const lat = node.latitude ?? node.lat ?? 0;
      const lng = node.longitude ?? node.lng ?? node.long ?? 0;
      const { h3Res8, snappedCentroid } = encodeSpatialCells(lat, lng);
      const rawCount = node.confirmation_count ?? node.confirmationCount;

      return {
        node_id: String(node.node_id ?? node.id ?? ''),
        category: String(node.category ?? 'infrastructure'),
        h3_res8: h3Res8,
        snapped_lat: snappedCentroid.lat,
        snapped_lng: snappedCentroid.lng,
        sha256_attestation: String(node.sha256_hash ?? node.sha256Attestation ?? ''),
        confirmation_count: typeof rawCount === 'number' && Number.isFinite(rawCount) ? rawCount : null,
        first_reported_at: String(node.first_reported_at ?? node.firstReportedAt ?? ''),
      };
    });
}

export function computeDossierSummary(
  records: DossierRecord[],
  nowMs: number = Date.now()
): DossierSummaryStats {
  const h3Set = new Set(records.map((r) => r.h3_res8));
  let maxDaysUnresolved = 0;

  for (const r of records) {
    const reportedMs = Date.parse(r.first_reported_at);
    if (Number.isFinite(reportedMs)) {
      const days = Math.max(0, Math.floor((nowMs - reportedMs) / 86_400_000));
      if (days > maxDaysUnresolved) maxDaysUnresolved = days;
    }
  }

  return {
    totalVerified: records.length,
    maxDaysUnresolved,
    uniqueH3Cells: h3Set.size,
  };
}

export function exportDossierToJson(nodes: RawReporterNode[], nowIso: string = new Date().toISOString()): string {
  const records = buildVerifiedDossierRecords(nodes);
  const summary = computeDossierSummary(records, Date.parse(nowIso));
  return JSON.stringify(
    {
      schema: 'patchwork.municipal_dossier.v1',
      generated_at: nowIso,
      pii_stripped: true,
      summary: {
        total_verified_hazards: summary.totalVerified,
        max_days_unresolved: summary.maxDaysUnresolved,
        unique_h3_res8_cells: summary.uniqueH3Cells,
      },
      records,
    },
    null,
    2
  );
}

export function exportDossierToCsv(nodes: RawReporterNode[]): string {
  const records = buildVerifiedDossierRecords(nodes);
  const header = DOSSIER_COLUMNS.join(',');
  const rows = records.map((record) =>
    DOSSIER_COLUMNS.map((col) => escapeCsvCell(record[col])).join(',')
  );
  return [header, ...rows].join('\n');
}
