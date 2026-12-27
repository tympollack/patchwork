import {
  buildAttestationPayloadBytes,
  computeAttestationHash,
  normalizeAttestationCoords,
  sha256FallbackHex,
} from '../attestationHash';

describe('attestationHash', () => {
  const SAMPLE_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  const SAMPLE_ISO = '2026-12-27T08:00:00.000Z';

  it('produces deterministic 64-character lowercase SHA-256 hex digest', async () => {
    const h1 = await computeAttestationHash(SAMPLE_BYTES, 39.103123, -84.512046, SAMPLE_ISO);
    const h2 = await computeAttestationHash(SAMPLE_BYTES, 39.103124, -84.512049, SAMPLE_ISO);

    expect(h1).toMatch(/^[a-f0-9]{64}$/);
    // Coordinates rounded to 5 decimals match identically
    expect(normalizeAttestationCoords(39.103123, -84.512046)).toBe('39.10312,-84.51205');
    expect(normalizeAttestationCoords(39.103124, -84.512049)).toBe('39.10312,-84.51205');
    expect(h1).toBe(h2);
  });

  it('changes digest when a single image byte changes', async () => {
    const modified = new Uint8Array(SAMPLE_BYTES);
    modified[modified.length - 1] ^= 0x01;

    const h1 = await computeAttestationHash(SAMPLE_BYTES, 39.1031, -84.512, SAMPLE_ISO);
    const h2 = await computeAttestationHash(modified, 39.1031, -84.512, SAMPLE_ISO);

    expect(h1).not.toBe(h2);
  });

  it('changes digest when coordinates or timestamp differ', async () => {
    const base = await computeAttestationHash(SAMPLE_BYTES, 39.1031, -84.512, SAMPLE_ISO);
    const diffCoord = await computeAttestationHash(SAMPLE_BYTES, 39.1032, -84.512, SAMPLE_ISO);
    const diffTime = await computeAttestationHash(SAMPLE_BYTES, 39.1031, -84.512, '2026-12-27T08:00:01.000Z');

    expect(base).not.toBe(diffCoord);
    expect(base).not.toBe(diffTime);
  });

  it('pure-JS SHA-256 fallback matches standard FIPS 180-4 empty and abc vectors', () => {
    const enc = new TextEncoder();
    expect(sha256FallbackHex(new Uint8Array([]))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256FallbackHex(enc.encode('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('fallback hash matches WebCrypto subtle digest when available', async () => {
    const payload = buildAttestationPayloadBytes(SAMPLE_BYTES, 39.1031, -84.512, SAMPLE_ISO);
    const fallback = sha256FallbackHex(payload);
    const computed = await computeAttestationHash(SAMPLE_BYTES, 39.1031, -84.512, SAMPLE_ISO);
    expect(fallback).toBe(computed);
  });
});
