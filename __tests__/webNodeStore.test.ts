import 'fake-indexeddb/auto';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { useAuthStore } from '../src/store/useAuthStore';
import { useSettingsStore } from '../src/store/useSettingsStore';
import { closeWebNodeDatabase, useNodeStore, useNodeSubscription } from '../src/store/useNodeStore.web';

const originalSyncPendingReports = useNodeStore.getState().syncPendingReports;

function setVerifier(userId: string, accessToken = 'token-123') {
  useAuthStore.setState({
    user: { id: userId } as any,
    session: { access_token: accessToken, user: { id: userId } } as any,
    loading: false,
    error: null,
    initializing: false,
  });
}

function openRawDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('patchwork-web-reports', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readRawNodes(): Promise<any[]> {
  const db = await openRawDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('nodes', 'readonly');
      const request = transaction.objectStore('nodes').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

describe('web node IndexedDB store', () => {
  afterAll(async () => {
    await closeWebNodeDatabase();
  });

  beforeEach(() => {
    useNodeStore.setState({ nodes: [], syncPendingReports: originalSyncPendingReports });
    jest.spyOn(useNodeStore.getState(), 'syncPendingReports').mockResolvedValue(0);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    useNodeStore.setState({ syncPendingReports: originalSyncPendingReports });
  });

  it('resolves report writes only after an IndexedDB transaction commits', async () => {
    setVerifier('verifier-a');
    await useNodeStore.getState().addQuickReport(39.1, -84.5);

    const rawNodes = await readRawNodes();
    const saved = rawNodes.find((node) => node.ownerId === 'verifier-a');
    expect(saved).toMatchObject({
      lat: 39.1,
      long: -84.5,
      status: 'pending',
      syncStatus: 'pending_sync',
    });
    expect(useNodeStore.getState().nodes).toHaveLength(1);
  });

  it('keeps offline reports isolated between verifier accounts', async () => {
    setVerifier('verifier-a');
    await useNodeStore.getState().addQuickReport(39.1, -84.5);

    setVerifier('verifier-b');
    expect(useNodeStore.getState().nodes).toEqual([]);
    await useNodeStore.getState().addQuickReport(39.2, -84.6);

    const rawNodes = await readRawNodes();
    expect(rawNodes.some((node) => node.ownerId === 'verifier-a')).toBe(true);
    expect(rawNodes.some((node) => node.ownerId === 'verifier-b')).toBe(true);
    expect(useNodeStore.getState().nodes.every((node) => node.lat !== 39.1)).toBe(true);
  });

  it('preserves concurrent transactional writes instead of overwriting whole-database snapshots', async () => {
    setVerifier('verifier-concurrent');
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        useNodeStore.getState().addQuickReport(40 + index / 1000, -85 - index / 1000)
      )
    );

    const rawNodes = await readRawNodes();
    expect(rawNodes.filter((node) => node.ownerId === 'verifier-concurrent')).toHaveLength(8);
    expect(useNodeStore.getState().nodes).toHaveLength(8);
  });

  it('persists server-assigned upload IDs on camera capture and hydrates promoted media', async () => {
    setVerifier('verifier-camera', 'jwt-camera');
    useSettingsStore.setState({ apiBase: 'https://patchwork-api.sunshade.icu' });

    await useNodeStore.getState().recordUploadedCapture({
      id: 'upload-uuid-999',
      lat: 39.1031,
      long: -84.512,
      imageKey: 'ports/upload-uuid-999.jpg',
    });

    const rawNodes = await readRawNodes();
    expect(rawNodes.find((n) => n.id === 'upload-uuid-999')).toMatchObject({
      ownerId: 'verifier-camera',
      imageKey: 'ports/upload-uuid-999.jpg',
      syncStatus: 'synced',
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes('mine=true')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            nodes: [
              {
                node_id: 'upload-uuid-999',
                latitude: 39.1031,
                longitude: -84.512,
                status: 'awaiting_verification',
                sync_status: 'synced',
                image_key: 'ports/prod/upload-uuid-999.jpg',
                thumbnail_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320/ports/prod/upload-uuid-999.jpg',
                image_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=1280/ports/prod/upload-uuid-999.jpg',
              },
            ],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ nodes: [] }) });
    }) as any;

    try {
      await useNodeStore.getState().hydrateRemoteMedia('https://patchwork-api.sunshade.icu');
      const updated = useNodeStore.getState().nodes.find((n) => n.id === 'upload-uuid-999');
      expect(updated?.thumbnailUrl).toContain('upload-uuid-999.jpg');
      expect(updated?.status).toBe('awaiting_verification');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('drains queued offline reports automatically when the browser comes back online', async () => {
    jest.restoreAllMocks();
    useNodeStore.setState({ syncPendingReports: originalSyncPendingReports });
    setVerifier('verifier-offline-drain', 'jwt-drain');
    useSettingsStore.setState({ apiBase: 'https://patchwork-api.sunshade.icu' });

    const origFetch = globalThis.fetch;
    const origWindow = (globalThis as any).window;
    const listeners = new Map<string, Set<() => void>>();

    (globalThis as any).window = {
      addEventListener: (event: string, cb: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
      },
      removeEventListener: (event: string, cb: () => void) => {
        listeners.get(event)?.delete(cb);
      },
    };

    let online = false;
    const postMock = jest.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith('/api/nodes') && init?.method === 'POST') {
        if (!online) return Promise.reject(new Error('Network offline'));
        return Promise.resolve({ ok: true, json: async () => ({ success: true }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({ nodes: [] }) });
    });
    globalThis.fetch = postMock as any;

    const Probe = () => {
      useNodeSubscription();
      return null;
    };

    let tree: ReturnType<typeof renderer.create> | undefined;
    try {
      await useNodeStore.getState().addQuickReport(39.77, -84.19);
      await new Promise((r) => setTimeout(r, 40));
      expect(useNodeStore.getState().nodes[0].syncStatus).toBe('pending_sync');

      await act(async () => {
        tree = renderer.create(React.createElement(Probe));
        await Promise.resolve();
      });

      online = true;
      const callsBeforeReconnect = postMock.mock.calls.length;
      await act(async () => {
        for (const cb of listeners.get('online') ?? []) {
          cb();
        }
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(postMock.mock.calls.length).toBeGreaterThan(callsBeforeReconnect);
      const syncedNode = useNodeStore.getState().nodes.find((n) => n.lat === 39.77);
      expect(syncedNode?.syncStatus).toBe('synced');
    } finally {
      await act(async () => {
        tree?.unmount();
      });
      globalThis.fetch = origFetch;
      (globalThis as any).window = origWindow;
    }
  });

  it('preserves local descriptions and persists verified status and digest across cold hydration and offline restart', async () => {
    setVerifier('verifier-cold-hydrate', 'jwt-cold');
    useSettingsStore.setState({ apiBase: 'https://patchwork-api.sunshade.icu' });

    await useNodeStore.getState().recordUploadedCapture({
      id: 'cold-capture-1',
      lat: 39.15,
      long: -84.45,
      imageKey: 'ports/cold-capture-1.jpg',
    });
    await useNodeStore.getState().updateNodeDescription('cold-capture-1', 'Faces the school entrance');

    // Simulate cold Ledger load before IndexedDB subscription populates memory
    useNodeStore.setState({ nodes: [] });

    const origFetch = globalThis.fetch;
    const digest = 'b'.repeat(64);
    globalThis.fetch = jest.fn().mockImplementation((url: string) => {
      if (url.includes('mine=true')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            nodes: [
              {
                node_id: 'cold-capture-1',
                latitude: 39.15,
                longitude: -84.45,
                status: 'verified',
                sync_status: 'pending_sync',
                image_key: 'ports/prod/cold-capture-1.jpg',
                thumbnail_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=320/ports/prod/cold-capture-1.jpg',
                image_url: 'https://ports.patchwork.sunshade.icu/cdn-cgi/image/width=1280/ports/prod/cold-capture-1.jpg',
                sha256_hash: digest,
              },
            ],
          }),
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({ nodes: [] }) });
    }) as any;

    try {
      await useNodeStore.getState().hydrateRemoteMedia('https://patchwork-api.sunshade.icu');

      const rawNodes = await readRawNodes();
      const persisted = rawNodes.find((n) => n.id === 'cold-capture-1');
      expect(persisted).toMatchObject({
        description: 'Faces the school entrance',
        status: 'verified',
        syncStatus: 'synced',
        sha256Hash: digest,
      });

      const inMemory = useNodeStore.getState().nodes.find((n) => n.id === 'cold-capture-1');
      expect(inMemory?.description).toBe('Faces the school entrance');
      expect(inMemory?.status).toBe('verified');
      expect(inMemory?.syncStatus).toBe('synced');
      expect(inMemory?.sha256Hash).toBe(digest);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
