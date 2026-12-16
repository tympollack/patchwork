export interface NodeMediaFields {
  id: string;
  lat: number;
  long: number;
  imageKey?: string | null;
  imageUrl?: string | null;
  thumbnailUrl?: string | null;
}

export interface RemoteNodeMediaPayload {
  node_id?: string;
  id?: string;
  image_key?: string | null;
  image_url?: string | null;
  thumbnail_url?: string | null;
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

    if (
      imageKey === (node.imageKey ?? null) &&
      imageUrl === (node.imageUrl ?? null) &&
      thumbnailUrl === (node.thumbnailUrl ?? null)
    ) {
      return node;
    }

    changed = true;
    return {
      ...node,
      imageKey,
      imageUrl,
      thumbnailUrl,
    };
  });

  return changed ? next : localNodes;
}

export function preserveExistingMedia<T extends NodeMediaFields>(
  incoming: T[],
  existing: T[]
): T[] {
  if (!incoming.length || !existing.length) return incoming;
  const mediaById = new Map<string, Pick<NodeMediaFields, 'imageKey' | 'imageUrl' | 'thumbnailUrl'>>();
  for (const item of existing) {
    if (item.imageKey || item.imageUrl || item.thumbnailUrl) {
      mediaById.set(item.id, {
        imageKey: item.imageKey ?? null,
        imageUrl: item.imageUrl ?? null,
        thumbnailUrl: item.thumbnailUrl ?? null,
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
    };
  });
}

export async function fetchRemoteNodeMedia(
  nodes: Array<{ lat: number; long: number }>,
  apiBase: string,
  fetchFn: typeof fetch = globalThis.fetch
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
  const res = await fetchFn(`${base}/api/nodes?${query}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { nodes?: RemoteNodeMediaPayload[] };
  return Array.isArray(data.nodes) ? data.nodes : [];
}
