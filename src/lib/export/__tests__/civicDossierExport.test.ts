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

  it('keeps negative numeric coordinates unquoted and omits verified nodes lacking valid SHA-256 attestations', () => {
    const records = buildVerifiedDossierRecords([
      ...sampleNodes,
      {
        node_id: 'verified-no-hash',
        category: 'pothole',
        lat: 39.1031,
        lng: -84.512,
        status: 'verified',
        sha256_hash: null,
      },
    ]);
    expect(records).toHaveLength(1);

    const csv = exportDossierToCsv(sampleNodes);
    expect(csv).not.toContain("'-84.");
    expect(csv).toMatch(/,-84\.\d+,/);
  });

  it('exports null confirmation_count instead of fabricating 1 when unknown', () => {
    const json = JSON.parse(
      exportDossierToJson([
        {
          node_id: 'v-unknown-count',
          lat: 39.1031,
          lng: -84.512,
          status: 'verified',
          sha256_hash: 'e'.repeat(64),
          first_reported_at: '2026-12-20T00:00:00.000Z',
        },
      ])
    );
    expect(json.records[0].confirmation_count).toBeNull();
  });

  it('preserves unknown location instead of inventing H3 cell at 0,0 for GPS-less reports', () => {
    const records = buildVerifiedDossierRecords([
      {
        node_id: 'v-no-gps',
        lat: 0,
        lng: 0,
        status: 'verified',
        sha256_hash: 'f'.repeat(64),
        first_reported_at: '2026-12-20T00:00:00.000Z',
      },
    ]);
    expect(records).toHaveLength(1);
    expect(records[0].h3_res8).toBeNull();
    expect(records[0].snapped_lat).toBeNull();
    expect(records[0].snapped_lng).toBeNull();

    const summary = computeDossierSummary(records);
    expect(summary.uniqueH3Cells).toBe(0);
  });
});
