import { useEffect } from 'react';
import { create } from 'zustand';
import { useAuthStore } from './useAuthStore';
import { useSettingsStore } from './useSettingsStore';
import { fetchRemoteNodeMedia, mergeRemoteNodeMedia, preserveExistingMedia } from '../utils/nodeMedia';

interface NodeData {
  id: string;
  lat: number;
  long: number;
  timestamp: number;
  status: string;
  syncStatus: string;
  description?: string | null;
  imageKey?: string | null;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
}

interface StoredNode extends NodeData {
  ownerId: string;
  description: string | null;
}

interface State {
  nodes: NodeData[];
  addQuickReport: (lat: number, long: number) => Promise<void>;
  updateNodeDescription: (id: string, description: string) => Promise<void>;
  markSynced: (id: string) => Promise<void>;
  syncPendingReports: (apiBase?: string, authToken?: string) => Promise<number>;
  hydrateRemoteMedia: (apiBase?: string) => Promise<void>;
  setNodes: (nodes: NodeData[]) => void;
}

const DB_NAME = 'patchwork-web-reports';
const DB_VERSION = 1;
const STORE_NAME = 'nodes';
const CHANNEL_NAME = 'patchwork-web-reports-changed';

let databasePromise: Promise<IDBDatabase> | null = null;
let broadcastChannel: BroadcastChannel | null | undefined;

export async function closeWebNodeDatabase(): Promise<void> {
  if (databasePromise) {
    const db = await databasePromise.catch(() => null);
    db?.close();
    databasePromise = null;
  }
  if (broadcastChannel) {
    broadcastChannel.close();
    broadcastChannel = undefined;
  }
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open PatchWork web report database'));
    request.onblocked = () => reject(new Error('PatchWork web report database upgrade is blocked by another tab'));
  });

  databasePromise.catch(() => {
    databasePromise = null;
  });
  return databasePromise;
}

function requestPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

async function withTransaction<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => Promise<T>
): Promise<T> {
  const db = await openDatabase();
  const transaction = db.transaction(STORE_NAME, mode);
  const store = transaction.objectStore(STORE_NAME);
  const done = transactionDone(transaction);
  try {
    const result = await work(store);
    await done;
    return result;
  } catch (error) {
    await done.catch(() => {});
    throw error;
  }
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (broadcastChannel !== undefined) return broadcastChannel;
  broadcastChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL_NAME);
  return broadcastChannel;
}

function requireOwnerId(): string {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) {
    throw new Error('Sign in before writing offline PatchWork reports');
  }
  return userId;
}

function notifyNodesChanged(ownerId: string) {
  getBroadcastChannel()?.postMessage({ type: 'nodes-changed', ownerId });
}

function isCurrentOwner(ownerId: string): boolean {
  return useAuthStore.getState().user?.id === ownerId;
}

function toPublicNode(record: StoredNode): NodeData {
  return {
    id: record.id,
    lat: record.lat,
    long: record.long,
    timestamp: record.timestamp,
    status: record.status,
    syncStatus: record.syncStatus,
    description: record.description,
    imageKey: record.imageKey ?? null,
    imageUrl: record.imageUrl ?? null,
    thumbnailUrl: record.thumbnailUrl ?? null,
  };
}

async function listNodesForOwner(ownerId: string): Promise<NodeData[]> {
  const records = await withTransaction('readonly', async (store) => {
    const request = store.index('ownerId').getAll(ownerId) as IDBRequest<StoredNode[]>;
    return requestPromise(request);
  });

  return records
    .filter((record) => record.ownerId === ownerId)
    .sort((a, b) => b.timestamp - a.timestamp)
    .map(toPublicNode);
}

async function putNode(record: StoredNode): Promise<void> {
  await withTransaction('readwrite', async (store) => {
    await requestPromise(store.put(record));
  });
  notifyNodesChanged(record.ownerId);
}

async function updateOwnedNode(id: string, ownerId: string, update: (record: StoredNode) => StoredNode): Promise<StoredNode> {
  const updated = await withTransaction('readwrite', async (store) => {
    const existing = await requestPromise(store.get(id) as IDBRequest<StoredNode | undefined>);
    if (!existing || existing.ownerId !== ownerId) {
      throw new Error('PatchWork report not found for the signed-in verifier');
    }
    const next = update(existing);
    await requestPromise(store.put(next));
    return next;
  });
  notifyNodesChanged(ownerId);
  return updated;
}

function createNodeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 18)}`;
}

async function refreshNodes(ownerId: string, setNodes: (nodes: NodeData[]) => void) {
  const nodes = await listNodesForOwner(ownerId);
  if (isCurrentOwner(ownerId)) {
    setNodes(nodes);
  }
}

export const useNodeStore = create<State>((set, get) => ({
  nodes: [],
  setNodes: (nodes) => set((state) => ({ nodes: preserveExistingMedia(nodes, state.nodes) })),

  addQuickReport: async (lat, long) => {
    const ownerId = requireOwnerId();
    const record: StoredNode = {
      id: createNodeId(),
      ownerId,
      lat,
      long,
      timestamp: Date.now(),
      status: 'pending',
      syncStatus: 'pending_sync',
      description: null,
    };

    await putNode(record);
    if (isCurrentOwner(ownerId)) {
      set((state) => ({ nodes: [toPublicNode(record), ...state.nodes] }));
    }

    try {
      const { apiBase } = useSettingsStore.getState();
      if (apiBase) {
        get().syncPendingReports(apiBase).catch(() => {});
      }
    } catch {
      // Offline-safe fallback: the IndexedDB write above is the durable local copy.
    }
  },

  updateNodeDescription: async (id, description) => {
    const ownerId = requireOwnerId();
    const updated = await updateOwnedNode(id, ownerId, (record) => ({ ...record, description }));
    if (isCurrentOwner(ownerId)) {
      set((state) => ({
        nodes: state.nodes.map((node) => (node.id === id ? toPublicNode(updated) : node)),
      }));
    }
  },

  markSynced: async (id) => {
    const ownerId = requireOwnerId();
    const updated = await updateOwnedNode(id, ownerId, (record) => ({ ...record, syncStatus: 'synced' }));
    if (isCurrentOwner(ownerId)) {
      set((state) => ({
        nodes: state.nodes.map((node) => (node.id === id ? toPublicNode(updated) : node)),
      }));
    }
  },

  syncPendingReports: async (apiBase?: string, authToken?: string) => {
    try {
      const ownerId = requireOwnerId();
      const allNodes = await listNodesForOwner(ownerId);
      const pending = allNodes.filter((node) => node.syncStatus === 'pending_sync');
      if (pending.length === 0) return 0;

      const base = (apiBase || useSettingsStore.getState().apiBase || '').trim();
      if (!base) return 0;

      const isSecure =
        base.startsWith('https://') ||
        (__DEV__ &&
          (base.startsWith('http://localhost') ||
            base.startsWith('http://127.0.0.1') ||
            base.startsWith('http://10.0.2.2')));
      if (!isSecure) {
        console.warn('Plain HTTP backend rejected: HTTPS required to protect report coordinates');
        return 0;
      }

      let synced = 0;
      for (const node of pending) {
        try {
          const res = await fetch(`${base}/api/nodes`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
            },
            body: JSON.stringify({
              node_id: node.id,
              latitude: node.lat,
              longitude: node.long,
              status: node.status,
            }),
          });
          if (res.ok) {
            await get().markSynced(node.id);
            synced++;
          }
        } catch {
          // Offline; remains pending_sync in IndexedDB.
        }
      }
      return synced;
    } catch (error) {
      console.warn('syncPendingReports error:', error);
      return 0;
    }
  },

  hydrateRemoteMedia: async (apiBase?: string) => {
    try {
      const current = get().nodes;
      if (!current.length) return;
      const base = (apiBase || useSettingsStore.getState().apiBase || '').trim();
      if (!base) return;
      const remoteNodes = await fetchRemoteNodeMedia(current, base);
      if (!remoteNodes.length) return;
      set((state) => ({ nodes: mergeRemoteNodeMedia(state.nodes, remoteNodes) }));
    } catch {
      // Offline or unavailable; keep local/map fallback
    }
  },
}));

useAuthStore.subscribe((state, previousState) => {
  if (state.user?.id !== previousState.user?.id) {
    useNodeStore.setState({ nodes: [] });
  }
});

export function useNodeSubscription() {
  const setNodes = useNodeStore((state) => state.setNodes);
  const userId = useAuthStore((state) => state.user?.id ?? null);

  useEffect(() => {
    let cancelled = false;
    const guardedSetNodes = (nodes: NodeData[]) => {
      if (!cancelled) setNodes(nodes);
    };

    if (!userId) {
      setNodes([]);
      return undefined;
    }

    refreshNodes(userId, guardedSetNodes).catch((error) => {
      console.warn('Unable to load PatchWork web reports:', error);
    });

    const channel = getBroadcastChannel();
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'nodes-changed' && event.data?.ownerId === userId) {
        refreshNodes(userId, guardedSetNodes).catch((error) => {
          console.warn('Unable to refresh PatchWork web reports:', error);
        });
      }
    };
    channel?.addEventListener('message', onMessage);

    return () => {
      cancelled = true;
      channel?.removeEventListener('message', onMessage);
    };
  }, [setNodes, userId]);
}
