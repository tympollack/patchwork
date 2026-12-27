export interface NodeMediaFields {
  id: string;
  lat: number;
  long: number;
  status?: string;
  syncStatus?: string;
  imageKey?: string | null;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
  sha256Hash?: string | null;
  confirmationCount?: number;
  bountyCleared?: boolean;
}

export interface RemoteNodeMediaPayload {
  node_id?: string;
  id?: string;
  latitude?: number;
  longitude?: number;
  status?: string;
  sync_status?: string;
  created_at?: string;
  image_key?: string | null;
  image_url?: string | null;
  thumbnail_url?: string | null;
  sha256_hash?: string | null;
  confirmation_count?: number;
  bounty_cleared?: boolean;
}

export function mergeRemoteNodeMedia<T extends NodeMediaFields>(
  localNodes: T[],
  remoteNodes: RemoteNodeMediaPayload[]
): T[] {
  if (!localNodes.length || !remoteNodes.length) return localNodes;

  const byId = new Map<string, RemoteNodeMediaPayload>();
  for (const remote of remoteNodes) {
    const id = remote.node_id || remote.id;
    if (id) byId.set(id, remote);
  }

  let changed = false;
  const next = localNodes.map((node) => {
    const match = byId.get(node.id);
    if (!match) return node;

    const imageKey = match.image_key ?? node.imageKey ?? null;
    const imageUrl = match.image_url ?? node.imageUrl ?? null;
    const thumbnailUrl = match.thumbnail_url ?? node.thumbnailUrl ?? null;
    const sha256Hash = match.sha256_hash ?? node.sha256Hash ?? null;
    const nextStatus = match.status ?? node.status;
    // Preserve client delivery confirmation: once a report is marked synced locally,
    // server processing flags like `pending_sync` must not revert it to unsent.
    const nextSyncStatus =
      node.syncStatus === 'synced' ? 'synced' : (match.sync_status ?? node.syncStatus);
    const nextConfirmationCount =
      typeof match.confirmation_count === 'number'
        ? match.confirmation_count
        : node.confirmationCount;
    const nextBountyCleared =
      typeof match.bounty_cleared === 'boolean'
        ? match.bounty_cleared
        : node.bountyCleared;

    if (
      imageKey === (node.imageKey ?? null) &&
      imageUrl === (node.imageUrl ?? null) &&
      thumbnailUrl === (node.thumbnailUrl ?? null) &&
      sha256Hash === (node.sha256Hash ?? null) &&
      nextStatus === node.status &&
      nextSyncStatus === node.syncStatus &&
      nextConfirmationCount === node.confirmationCount &&
      nextBountyCleared === node.bountyCleared
    ) {
      return node;
    }

    changed = true;
    return {
      ...node,
      ...(nextStatus !== undefined ? { status: nextStatus } : {}),
      ...(nextSyncStatus !== undefined ? { syncStatus: nextSyncStatus } : {}),
      ...(nextConfirmationCount !== undefined ? { confirmationCount: nextConfirmationCount } : {}),
      ...(nextBountyCleared !== undefined ? { bountyCleared: nextBountyCleared } : {}),
      imageKey,
      imageUrl,
      thumbnailUrl,
      sha256Hash,
    };
  });

  return changed ? next : localNodes;
}

export function preserveExistingMedia<T extends NodeMediaFields>(
  incoming: T[],
  existing: T[]
): T[] {
  if (!incoming.length || !existing.length) return incoming;
  const mediaById = new Map<
    string,
    Pick<NodeMediaFields, 'imageKey' | 'imageUrl' | 'thumbnailUrl' | 'sha256Hash'>
  >();
  for (const item of existing) {
    if (item.imageKey || item.imageUrl || item.thumbnailUrl || item.sha256Hash) {
      mediaById.set(item.id, {
        imageKey: item.imageKey ?? null,
        imageUrl: item.imageUrl ?? null,
        thumbnailUrl: item.thumbnailUrl ?? null,
        sha256Hash: item.sha256Hash ?? null,
      });
    }
  }
  if (mediaById.size === 0) return incoming;

  return incoming.map((item) => {
    const prev = mediaById.get(item.id);
    if (!prev) return item;
    return {
      ...item,
      imageKey: item.imageKey ?? prev.imageKey ?? null,
      imageUrl: item.imageUrl ?? prev.imageUrl ?? null,
      thumbnailUrl: item.thumbnailUrl ?? prev.thumbnailUrl ?? null,
      sha256Hash: item.sha256Hash ?? prev.sha256Hash ?? null,
    };
  });
}

export async function fetchRemoteNodeMedia(
  nodes: Array<{ lat: number; long: number }>,
  apiBase: string,
  fetchFn: typeof fetch = globalThis.fetch,
  authToken?: string | null
): Promise<RemoteNodeMediaPayload[]> {
  if (!nodes.length || !apiBase?.trim()) return [];

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;

  for (const n of nodes) {
    if (!Number.isFinite(n.lat) || !Number.isFinite(n.long)) continue;
    if (n.lat < minLat) minLat = n.lat;
    if (n.lat > maxLat) maxLat = n.lat;
    if (n.long < minLng) minLng = n.long;
    if (n.long > maxLng) maxLng = n.long;
  }

  if (!Number.isFinite(minLat)) return [];

  const pad = 0.005;
  const base = apiBase.trim().replace(/\/+$/, '');
  const query = `min_lat=${minLat - pad}&min_lng=${minLng - pad}&max_lat=${maxLat + pad}&max_lng=${maxLng + pad}`;
  const headers = authToken ? { Authorization: `Bearer ${authToken}` } : undefined;
  const res = await fetchFn(`${base}/api/nodes?${query}`, headers ? { headers } : undefined);
  if (!res.ok) return [];
  const data = (await res.json()) as { nodes?: RemoteNodeMediaPayload[] };
  return Array.isArray(data.nodes) ? data.nodes : [];
}

export async function fetchOwnedRemoteNodes(
  apiBase: string,
  fetchFn: typeof fetch = globalThis.fetch,
  authToken?: string | null
): Promise<RemoteNodeMediaPayload[]> {
  if (!apiBase?.trim() || !authToken) return [];
  const base = apiBase.trim().replace(/\/+$/, '');
  const res = await fetchFn(`${base}/api/nodes?mine=true`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (!res.ok) return [];
  const data = (await res.json()) as { nodes?: RemoteNodeMediaPayload[] };
  return Array.isArray(data.nodes) ? data.nodes : [];
}
