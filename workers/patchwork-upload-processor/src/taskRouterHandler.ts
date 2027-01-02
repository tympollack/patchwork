/**
 * Cloudflare Worker handler for GET /api/tasks?bbox=... (and ?lat=...&lng=...&radius_meters=...)
 * Calls PostgREST RPCs in the `patchwork` schema so Cloudflare Pages /api/* proxies
 * return live open civic maintenance tasks inside the requested viewport.
 */

export interface TaskRouterEnv {
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SERVICE_KEY: string;
}

const DEFAULT_RADIUS_METERS = 5000;
const MAX_RADIUS_METERS = 50000;

function parseBbox(raw: string): { west: number; south: number; east: number; north: number } | null {
  const parts = raw.split(',').map((s) => s.trim());
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (p === '' ? NaN : Number(p)));
  const [west, south, east, north] = nums;
  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (south < -90 || north > 90 || west < -180 || west > 180 || east < -180 || east > 180) return null;
  if (west === east || south >= north) return null;
  return { west, south, east, north };
}

function parseLimit(raw: string | null): number {
  if (!raw) return 200;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 200;
  return Math.min(parsed, 500);
}

export async function handleGetTasks(
  request: Request,
  env: TaskRouterEnv,
  corsHeaders: Record<string, string>
): Promise<Response> {
  const headers = { ...corsHeaders, 'cache-control': 'no-store' };

  if (request.method !== 'GET') {
    return Response.json({ error: 'Method not allowed' }, { status: 405, headers });
  }

  const supabaseKey = env.SUPABASE_ANON_KEY || env.SUPABASE_SERVICE_KEY;
  if (!env.SUPABASE_URL || !supabaseKey) {
    return Response.json({ error: 'Task dispatcher database is not configured.' }, { status: 503, headers });
  }

  const url = new URL(request.url);
  const bboxRaw = url.searchParams.get('bbox');
  const latRaw = url.searchParams.get('lat');
  const lngRaw = url.searchParams.get('lng');
  const limit = parseLimit(url.searchParams.get('limit'));

  let rpcName: string;
  let body: Record<string, unknown>;
  let meta: Record<string, unknown>;

  if (bboxRaw !== null) {
    const bbox = parseBbox(bboxRaw);
    if (!bbox) {
      return Response.json(
        { error: 'Invalid bbox parameter. Expected WGS84 west,south,east,north with south < north and west <> east.' },
        { status: 400, headers }
      );
    }
    rpcName = 'get_tasks_in_bbox';
    body = {
      p_west: bbox.west,
      p_south: bbox.south,
      p_east: bbox.east,
      p_north: bbox.north,
      p_limit: limit,
    };
    meta = { bbox };
  } else if (latRaw !== null || lngRaw !== null) {
    const lat = latRaw === null || latRaw.trim() === '' ? NaN : Number(latRaw);
    const lng = lngRaw === null || lngRaw.trim() === '' ? NaN : Number(lngRaw);
    const radiusRaw = url.searchParams.get('radius_meters');
    const radius =
      radiusRaw === null || radiusRaw.trim() === '' ? DEFAULT_RADIUS_METERS : Number(radiusRaw);

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return Response.json(
        { error: 'Invalid lat/lng parameters. Expected finite WGS84 coordinates.' },
        { status: 400, headers }
      );
    }
    if (!Number.isFinite(radius) || radius <= 0) {
      return Response.json(
        { error: 'Invalid radius_meters parameter. Expected a positive number.' },
        { status: 400, headers }
      );
    }
    const clampedRadius = Math.min(radius, MAX_RADIUS_METERS);
    rpcName = 'get_nearby_tasks';
    body = { lat, lng, radius_meters: clampedRadius };
    meta = { center: { lat, lng }, radius_meters: clampedRadius };
  } else {
    return Response.json(
      { error: 'Missing required query parameter: provide bbox=west,south,east,north or lat & lng.' },
      { status: 400, headers }
    );
  }

  try {
    const baseUrl = env.SUPABASE_URL.replace(/\/+$/, '');
    const res = await fetch(`${baseUrl}/rest/v1/rpc/${rpcName}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Accept-Profile': 'patchwork',
        'Content-Profile': 'patchwork',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return Response.json(
        { error: `Failed to fetch maintenance tasks (${res.status})`, detail: detail.slice(0, 300) },
        { status: 502, headers }
      );
    }

    const tasks = await res.json();
    return Response.json({ tasks: Array.isArray(tasks) ? tasks : [], ...meta }, { status: 200, headers });
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Task router upstream failure.' },
      { status: 502, headers }
    );
  }
}
