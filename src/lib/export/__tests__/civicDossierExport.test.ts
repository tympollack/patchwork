import {
  buildVerifiedDossierRecords,
  computeDossierSummary,
  exportDossierToCsv,
  exportDossierToJson,
} from '../civicDossierExport';

describe('civicDossierExport', () => {
  const sampleNodes = [
    {
      node_id: 'v-1',
      user_id: 'private-user-1',
      device_id: 'dev-secret-1',
      category: 'pothole',
      latitude: 39.1031,
      longitude: -84.512,
      status: 'verified',
      sha256_hash: 'a'.repeat(64),
      confirmation_count: 3,
      first_reported_at: '2026-12-20T00:00:00.000Z',
    },
    {
      node_id: 'g-1',
      user_id: 'private-user-2',
      category: 'streetlight',
      latitude: 39.104,
      longitude: -84.513,
      status: 'active_ghost',
      sha256_hash: 'b'.repeat(64),
      confirmation_count: 1,
      first_reported_at: '2026-12-25T00:00:00.000Z',
    },
    {
      node_id: 'a-1',
      user_id: 'private-user-3',
      category: 'crosswalk',
      latitude: 39.105,
      longitude: -84.514,
      status: 'archived',
      sha256_hash: 'c'.repeat(64),
      confirmation_count: 0,
      first_reported_at: '2026-11-01T00:00:00.000Z',
    },
  ];

  it('excludes unverified Ghost Nodes and archived nodes from dossier records', () => {
    const records = buildVerifiedDossierRecords(sampleNodes);
    expect(records).toHaveLength(1);
    expect(records[0].node_id).toBe('v-1');
    expect(records[0].sha256_attestation).toBe('a'.repeat(64));
  });

  it('strips reporter user_id and device_id from JSON and CSV exports', () => {
    const jsonText = exportDossierToJson(sampleNodes, '2026-12-27T00:00:00.000Z');
    const parsed = JSON.parse(jsonText);

    expect(parsed.pii_stripped).toBe(true);
    expect(parsed.summary.total_verified_hazards).toBe(1);
    expect(parsed.summary.max_days_unresolved).toBe(7);
    expect(jsonText).not.toContain('private-user-1');
    expect(jsonText).not.toContain('dev-secret-1');
    expect(jsonText).not.toContain('g-1');

    const csvText = exportDossierToCsv(sampleNodes);
    const lines = csvText.split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toContain('user_id');
    expect(csvText).not.toContain('private-user-1');
    expect(csvText).not.toContain('g-1');
  });

  it('neutralizes CSV formula injection characters', () => {
    const csv = exportDossierToCsv([
      {
        node_id: '=cmd|calc',
        category: '+pothole',
        lat: 39.1031,
        lng: -84.512,
        status: 'verified',
        sha256_hash: 'd'.repeat(64),
        confirmation_count: 3,
        first_reported_at: '2026-12-20T00:00:00.000Z',
      },
    ]);
    expect(csv).toContain("'=cmd|calc");
    expect(csv).toContain("'+pothole");
  });

  it('computes summary stats accurately', () => {
    const summary = computeDossierSummary(
      buildVerifiedDossierRecords(sampleNodes),
      Date.parse('2026-12-30T00:00:00.000Z')
    );
    expect(summary).toEqual({
      totalVerified: 1,
      maxDaysUnresolved: 10,
      uniqueH3Cells: 1,
    });
  });
});
