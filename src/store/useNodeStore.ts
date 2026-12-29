import { Q } from '@nozbe/watermelondb';
import { database } from '../db';
import Node from '../db/models/Node';
import { useEffect } from 'react';
import { create } from 'zustand';
import { useAuthStore } from './useAuthStore';
import { useSettingsStore } from './useSettingsStore';
import { isLocalMockMode } from '../lib/mock/patchworkFixtures';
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
  confirmationCount?: number;
  bountyCleared?: boolean;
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

const activeNativeSyncByOwner = new Map<string, Promise<number>>();
const milestoneMetaByNodeId = new Map<string, { confirmationCount?: number; bountyCleared?: boolean }>();

function applyMilestoneMeta(node: NodeData): NodeData {
  const cached = milestoneMetaByNodeId.get(node.id);
  return {
    ...node,
    confirmationCount: node.confirmationCount ?? cached?.confirmationCount ?? 0,
    bountyCleared: node.bountyCleared ?? cached?.bountyCleared ?? false,
  };
}

function requireOwnerId(): string {
  const userId = useAuthStore.getState().user?.id;
  if (!userId) {
    throw new Error('Sign in before writing offline PatchWork reports');
  }
  return userId;
}

export const useNodeStore = create<State>((set, get) => ({
  nodes: [],
  setNodes: (nodes) =>
    set((state) => ({
      nodes: preserveExistingMedia(nodes, state.nodes).map(applyMilestoneMeta),
    })),
  addQuickReport: async (lat, long) => {
    const ownerId = requireOwnerId();
    await database.write(async () => {
      await database.get('nodes').create((node) => {
        const nodeModel = node as Node;
        nodeModel.ownerId = ownerId;
        nodeModel.lat = lat;
        nodeModel.long = long;
        nodeModel.timestamp = Date.now();
        nodeModel.status = 'pending';
        nodeModel.nodeSyncStatus = 'pending_sync';
        nodeModel.description = null;
      });
    });

    // Opportunistic background sync if apiBase is configured (never in mock mode)
    if (!isLocalMockMode()) {
      try {
        const { apiBase } = useSettingsStore.getState();
        if (apiBase) {
          get().syncPendingReports(apiBase).catch(() => {});
        }
      } catch {
        // offline-safe fallback
      }
    }
  },
  recordUploadedCapture: async (input) => {
    const ownerId = requireOwnerId();
    await database.write(async () => {
      const existing = (await database.get('nodes').find(input.id).catch(() => null)) as Node | null;
      if (existing) return;
      await database.get('nodes').create((node) => {
        const nodeModel = node as Node;
        nodeModel._raw.id = input.id;
        nodeModel.ownerId = ownerId;
        nodeModel.lat = input.lat;
        nodeModel.long = input.long;
        nodeModel.timestamp = Date.now();
        nodeModel.status = input.status ?? 'awaiting_verification';
        nodeModel.nodeSyncStatus = input.syncStatus ?? 'synced';
        nodeModel.description = null;
        nodeModel.imageKey = input.imageKey ?? null;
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
    const ownerId = requireOwnerId();
    const node = (await database.get('nodes').find(id)) as Node;
    if (node.ownerId !== ownerId) {
      throw new Error('PatchWork report not found for the signed-in verifier');
    }
    await node.updateDescription(description);
  },
  markSynced: async (id: string) => {
    const ownerId = requireOwnerId();
    const node = (await database.get('nodes').find(id)) as Node;
    if (node.ownerId !== ownerId) {
      throw new Error('PatchWork report not found for the signed-in verifier');
    }
    await node.markSynced();
  },
  syncPendingReports: async (apiBase?: string, authToken?: string) => {
    if (isLocalMockMode()) return 0;
    let ownerId: string;
    try {
      ownerId = requireOwnerId();
    } catch (e) {
      console.warn('syncPendingReports error:', e);
      return 0;
    }

    const existing = activeNativeSyncByOwner.get(ownerId);
    if (existing) return existing;

    const runDrain = async (): Promise<number> => {
      try {
        const allNodes = (await database
          .get('nodes')
          .query(Q.where('owner_id', ownerId))
          .fetch()) as Node[];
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
      }
    };

    const drainPromise = runDrain().finally(() => {
      if (activeNativeSyncByOwner.get(ownerId) === drainPromise) {
        activeNativeSyncByOwner.delete(ownerId);
      }
    });

    activeNativeSyncByOwner.set(ownerId, drainPromise);
    return drainPromise;
  },
  hydrateRemoteMedia: async (apiBase?: string) => {
    if (isLocalMockMode()) return;
    try {
      const ownerId = useAuthStore.getState().user?.id;
      if (!ownerId) return;
      const base = (apiBase || useSettingsStore.getState().apiBase || '').trim();
      if (!base) return;
      const authToken = useAuthStore.getState().session?.access_token ?? null;
      const current = get().nodes;
      const [bboxRemote, ownedRemote] = await Promise.all([
        current.length ? fetchRemoteNodeMedia(current, base, globalThis.fetch, authToken) : Promise.resolve([]),
        authToken ? fetchOwnedRemoteNodes(base, globalThis.fetch, authToken) : Promise.resolve([]),
      ]);

      const remoteList = [...bboxRemote, ...ownedRemote];
      if (!remoteList.length) return;

      for (const remote of remoteList) {
        const id = remote.node_id || remote.id;
        if (!id) continue;
        if (typeof remote.confirmation_count === 'number' || typeof remote.bounty_cleared === 'boolean') {
          const prev = milestoneMetaByNodeId.get(id) ?? {};
          milestoneMetaByNodeId.set(id, {
            confirmationCount:
              typeof remote.confirmation_count === 'number'
                ? remote.confirmation_count
                : prev.confirmationCount,
            bountyCleared:
              typeof remote.bounty_cleared === 'boolean'
                ? remote.bounty_cleared
                : prev.bountyCleared,
          });
        }
      }

      const ownedIds = new Set(
        ownedRemote.map((r) => r.node_id || r.id).filter((id): id is string => Boolean(id))
      );

      await database.write(async () => {
        const seen = new Set<string>();
        for (const remote of [...ownedRemote, ...bboxRemote]) {
          const id = remote.node_id || remote.id;
          if (!id || seen.has(id)) continue;
          seen.add(id);

          const existing = (await database.get('nodes').find(id).catch(() => null)) as Node | null;
          if (existing) {
            if (existing.ownerId !== ownerId) continue;
            await existing.update((n: any) => {
              if (remote.status) n.status = remote.status;
              if (existing.nodeSyncStatus !== 'synced' && remote.sync_status) {
                n.nodeSyncStatus = remote.sync_status;
              }
              if (remote.image_key !== undefined) n.imageKey = remote.image_key ?? existing.imageKey ?? null;
              if (remote.image_url !== undefined) n.imageUrl = remote.image_url ?? existing.imageUrl ?? null;
              if (remote.thumbnail_url !== undefined) n.thumbnailUrl = remote.thumbnail_url ?? existing.thumbnailUrl ?? null;
              if (remote.sha256_hash !== undefined) n.sha256Hash = remote.sha256_hash ?? existing.sha256Hash ?? null;
            });
          } else if (ownedIds.has(id)) {
            await database.get('nodes').create((node) => {
              const nodeModel = node as Node;
              nodeModel._raw.id = id;
              nodeModel.ownerId = ownerId;
              nodeModel.lat = typeof remote.latitude === 'number' ? remote.latitude : 0;
              nodeModel.long = typeof remote.longitude === 'number' ? remote.longitude : 0;
              nodeModel.timestamp = remote.created_at ? Date.parse(remote.created_at) || Date.now() : Date.now();
              nodeModel.status = remote.status ?? 'awaiting_verification';
              nodeModel.nodeSyncStatus = 'synced';
              nodeModel.description = null;
              nodeModel.imageKey = remote.image_key ?? null;
              nodeModel.imageUrl = remote.image_url ?? null;
              nodeModel.thumbnailUrl = remote.thumbnail_url ?? null;
              nodeModel.sha256Hash = remote.sha256_hash ?? null;
            });
          }
        }
      });

      if (useAuthStore.getState().user?.id === ownerId) {
        set((state) => ({ nodes: mergeRemoteNodeMedia(state.nodes, remoteList) }));
      }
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

// Hook to subscribe to database changes scoped to the signed-in verifier
export function useNodeSubscription() {
  const setNodes = useNodeStore((s) => s.setNodes);
  const userId = useAuthStore((s) => s.user?.id ?? null);

  useEffect(() => {
    if (!userId) {
      setNodes([]);
      return undefined;
    }

    if (isLocalMockMode()) {
      return undefined;
    }

    const collection = database.get('nodes');
    const subscription = collection
      .query(Q.where('owner_id', userId))
      .observe()
      .subscribe((records) => {
        if (useAuthStore.getState().user?.id !== userId) return;
        const mapped = records.map((r) => {
          const node = r as Node;
          const base = {
            id: node.id,
            lat: node.lat,
            long: node.long,
            timestamp: node.timestamp,
            status: node.status,
            syncStatus: node.nodeSyncStatus,
            description: node.description,
            imageKey: node.imageKey ?? null,
            imageUrl: node.imageUrl ?? null,
            thumbnailUrl: node.thumbnailUrl ?? null,
            sha256Hash: node.sha256Hash ?? null,
          };
          return applyMilestoneMeta(base);
        });
        setNodes(mapped);
      });
    useNodeStore.getState().syncPendingReports().catch(() => {});
    return () => subscription.unsubscribe();
  }, [setNodes, userId]);
}
