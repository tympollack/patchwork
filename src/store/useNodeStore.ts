import { database } from '../db';
import Node from '../db/models/Node';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useAuthStore } from './useAuthStore';
import { useSettingsStore } from './useSettingsStore';
import {
  fetchOwnedRemoteNodes,
  fetchRemoteNodeMedia,
  mergeRemoteNodeMedia,
  preserveExistingMedia,
} from '../utils/nodeMedia';

export interface UploadedCaptureInput {
  id: string;
  lat: number;
  long: number;
  imageKey?: string | null;
  status?: string;
  syncStatus?: string;
}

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
  sha256Hash?: string | null;
}

interface State {
  nodes: NodeData[];
  addQuickReport: (lat: number, long: number) => Promise<void>;
  recordUploadedCapture: (input: UploadedCaptureInput) => Promise<void>;
  updateNodeDescription: (id: string, description: string) => Promise<void>;
  markSynced: (id: string) => Promise<void>;
  syncPendingReports: (apiBase?: string, authToken?: string) => Promise<number>;
  hydrateRemoteMedia: (apiBase?: string) => Promise<void>;
  setNodes: (nodes: NodeData[]) => void;
}

let activeNativeSync: Promise<number> | null = null;

export const useNodeStore = create<State>((set, get) => ({
  nodes: [],
  setNodes: (nodes) => set((state) => ({ nodes: preserveExistingMedia(nodes, state.nodes) })),
  addQuickReport: async (lat, long) => {
    await database.write(async () => {
      await database.get('nodes').create((node) => {
        const nodeModel = node as Node;
        nodeModel.lat = lat;
        nodeModel.long = long;
        nodeModel.timestamp = Date.now();
        nodeModel.status = 'pending';
        nodeModel.nodeSyncStatus = 'pending_sync';
        nodeModel.description = null;
      });
    });

    // Opportunistic background sync if apiBase is configured
    try {
      const { apiBase } = useSettingsStore.getState();
      if (apiBase) {
        get().syncPendingReports(apiBase).catch(() => {});
      }
    } catch {
      // offline-safe fallback
    }
  },
  recordUploadedCapture: async (input) => {
    await database.write(async () => {
      const existing = await database.get('nodes').find(input.id).catch(() => null);
      if (existing) return;
      await database.get('nodes').create((node) => {
        const nodeModel = node as Node;
        nodeModel._raw.id = input.id;
        nodeModel.lat = input.lat;
        nodeModel.long = input.long;
        nodeModel.timestamp = Date.now();
        nodeModel.status = input.status ?? 'awaiting_verification';
        nodeModel.nodeSyncStatus = input.syncStatus ?? 'synced';
        nodeModel.description = null;
      });
    });

    if (input.imageKey) {
      set((state) => ({
        nodes: state.nodes.map((node) =>
          node.id === input.id ? { ...node, imageKey: input.imageKey ?? null } : node
        ),
      }));
    }
  },
  updateNodeDescription: async (id, description) => {
    const node = await database.get('nodes').find(id);
    await (node as Node).updateDescription(description);
  },
  markSynced: async (id: string) => {
    const node = (await database.get('nodes').find(id)) as Node;
    await node.markSynced();
  },
  syncPendingReports: async (apiBase?: string, authToken?: string) => {
    if (activeNativeSync) return activeNativeSync;

    activeNativeSync = (async () => {
      try {
        const allNodes = (await database.get('nodes').query().fetch()) as Node[];
        const pending = allNodes.filter((n) => n.nodeSyncStatus === 'pending_sync');
        if (pending.length === 0) return 0;

        const base = (apiBase || useSettingsStore.getState().apiBase || '').trim().replace(/\/+$/, '');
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

        const token = authToken ?? useAuthStore.getState().session?.access_token ?? undefined;
        let synced = 0;
        for (const node of pending) {
          try {
            const res = await fetch(`${base}/api/nodes`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                node_id: node.id,
                latitude: node.lat,
                longitude: node.long,
                status: node.status,
              }),
            });
            if (res.ok) {
              await node.markSynced();
              synced++;
            }
          } catch {
            // offline; remains pending_sync
          }
        }
        return synced;
      } catch (e) {
        console.warn('syncPendingReports error:', e);
        return 0;
      } finally {
        activeNativeSync = null;
      }
    })();

    return activeNativeSync;
  },
  hydrateRemoteMedia: async (apiBase?: string) => {
    try {
      const base = (apiBase || useSettingsStore.getState().apiBase || '').trim();
      if (!base) return;
      const authToken = useAuthStore.getState().session?.access_token ?? null;
      const current = get().nodes;
      const [bboxRemote, ownedRemote] = await Promise.all([
        current.length ? fetchRemoteNodeMedia(current, base, globalThis.fetch, authToken) : Promise.resolve([]),
        authToken ? fetchOwnedRemoteNodes(base, globalThis.fetch, authToken) : Promise.resolve([]),
      ]);

      const remoteList = [...bboxRemote, ...ownedRemote];
      if (ownedRemote.length > 0) {
        const localIds = new Set(current.map((n) => n.id));
        const missing = ownedRemote.filter((remote) => {
          const id = remote.node_id || remote.id;
          return Boolean(id && !localIds.has(id));
        });
        if (missing.length > 0) {
          await database.write(async () => {
            for (const remote of missing) {
              const id = remote.node_id || remote.id;
              if (!id) continue;
              const existing = await database.get('nodes').find(id).catch(() => null);
              if (existing) continue;
              await database.get('nodes').create((node) => {
                const nodeModel = node as Node;
                nodeModel._raw.id = id;
                nodeModel.lat = typeof remote.latitude === 'number' ? remote.latitude : 0;
                nodeModel.long = typeof remote.longitude === 'number' ? remote.longitude : 0;
                nodeModel.timestamp = remote.created_at ? Date.parse(remote.created_at) || Date.now() : Date.now();
                nodeModel.status = remote.status ?? 'awaiting_verification';
                nodeModel.nodeSyncStatus = remote.sync_status ?? 'synced';
                nodeModel.description = null;
              });
            }
          });
        }
      }

      if (!remoteList.length) return;
      set((state) => ({ nodes: mergeRemoteNodeMedia(state.nodes, remoteList) }));
    } catch {
      // Offline or unavailable; keep local/map fallback
    }
  },
}));

// Hook to subscribe to database changes
export function useNodeSubscription() {
  const setNodes = useNodeStore((s) => s.setNodes);
  useEffect(() => {
    const collection = database.get('nodes');
    const subscription = collection.query().observe().subscribe((records) => {
      const mapped = records.map((r) => {
        const node = r as Node;
        return {
          id: node.id,
          lat: node.lat,
          long: node.long,
          timestamp: node.timestamp,
          status: node.status,
          syncStatus: node.nodeSyncStatus,
          description: node.description,
        };
      });
      setNodes(mapped);
    });
    useNodeStore.getState().syncPendingReports().catch(() => {});
    return () => subscription.unsubscribe();
  }, [setNodes]);
}
