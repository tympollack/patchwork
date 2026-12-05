import 'fake-indexeddb/auto';
import { useAuthStore } from '../src/store/useAuthStore';
import { closeWebNodeDatabase, useNodeStore } from '../src/store/useNodeStore.web';

function setVerifier(userId: string) {
  useAuthStore.setState({
    user: { id: userId } as any,
    session: null,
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
    useNodeStore.setState({ nodes: [] });
    jest.spyOn(useNodeStore.getState(), 'syncPendingReports').mockResolvedValue(0);
  });

  afterEach(() => {
    jest.restoreAllMocks();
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
});
