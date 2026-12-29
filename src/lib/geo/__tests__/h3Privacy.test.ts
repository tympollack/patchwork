import { isValidCell } from 'h3-js';
import {
  computeCellConsensusDensity,
  encodeSpatialCells,
  sanitizePublicNode,
} from '../h3Privacy';

describe('h3Privacy', () => {
  it('encodes valid coordinates into H3 Resolution 7, 8, and 10 cells with snapped centroid', () => {
    const cells = encodeSpatialCells(39.1031, -84.512);
    expect(isValidCell(cells.h3Res7)).toBe(true);
    expect(isValidCell(cells.h3Res8)).toBe(true);
    expect(isValidCell(cells.h3Res10)).toBe(true);
    expect(Number.isFinite(cells.snappedCentroid.lat)).toBe(true);
    expect(Number.isFinite(cells.snappedCentroid.lng)).toBe(true);
  });

  it('throws on invalid coordinates', () => {
    expect(() => encodeSpatialCells(Number.NaN, -84.5)).toThrow();
    expect(() => encodeSpatialCells(95, -84.5)).toThrow();
  });

  it('strips reporter PII and snaps GPS coordinates in sanitizePublicNode', () => {
    const raw = {
      node_id: 'node-abc',
      user_id: 'secret-user-uuid',
      reporter_id: 'reporter-99',
      device_id: 'ios-device-xyz',
      latitude: 39.103149,
      longitude: -84.512087,
      status: 'verified',
      category: 'pothole',
      sha256_hash: 'a'.repeat(64),
      confirmation_count: 3,
      first_reported_at: '2026-12-01T12:00:00.000Z',
    };

    const sanitized = sanitizePublicNode(raw);
    expect(sanitized.node_id).toBe('node-abc');
    expect(isValidCell(sanitized.h3_res8)).toBe(true);
    expect((sanitized as any).user_id).toBeUndefined();
    expect((sanitized as any).reporter_id).toBeUndefined();
    expect((sanitized as any).device_id).toBeUndefined();
    expect(sanitized.snapped_lat).not.toBe(raw.latitude);
  });

  it('computes corroboration consensus density per H3 Resolution 8 hex', () => {
    const density = computeCellConsensusDensity([
      { id: '1', lat: 39.1031, lng: -84.512, status: 'verified', confirmation_count: 3 },
      { id: '2', lat: 39.10315, lng: -84.51205, status: 'active_ghost', confirmation_count: 1 },
      { id: '3', lat: 39.25, lng: -84.7, status: 'verified', confirmation_count: 4 },
      { id: '4', status: 'verified' }, // ignored: missing coords
    ]);

    expect(density.length).toBe(2);
    expect(density[0].totalConfirmations).toBe(4);
    expect(density[1].nodeCount).toBe(1);
  });
});
