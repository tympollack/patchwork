import { supabase } from '../../../../../../src/lib/supabase';
import {
  DEFAULT_TASK_RADIUS_METERS,
  MAX_TASK_RADIUS_METERS,
  parseBboxParam,
  type MaintenanceTask,
} from '../../../../../../src/types/tasks';

const NO_STORE_HEADERS = {
  'cache-control': 'no-store',
};

function parseLimit(raw: string | null): number {
  if (!raw) return 200;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 200;
  return Math.min(parsed, 500);
}

/**
 * GET /api/tasks?bbox=west,south,east,north[&limit=200]
 * Also supports radius lookup via GET /api/tasks?lat=...&lng=...[&radius_meters=5000].
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const bboxRaw = url.searchParams.get('bbox');
    const latRaw = url.searchParams.get('lat');
    const lngRaw = url.searchParams.get('lng');
    const limit = parseLimit(url.searchParams.get('limit'));

    if (bboxRaw !== null) {
      const bbox = parseBboxParam(bboxRaw);
      if (!bbox) {
        return Response.json(
          { error: 'Invalid bbox parameter. Expected WGS84 west,south,east,north with south < north and west <> east.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const { data, error } = await supabase
        .schema('patchwork')
        .rpc('get_tasks_in_bbox', {
          p_west: bbox.west,
          p_south: bbox.south,
          p_east: bbox.east,
          p_north: bbox.north,
          p_limit: limit,
        });

      if (error) {
        return Response.json(
          { error: `Failed to fetch maintenance tasks: ${error.message}` },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }

      return Response.json(
        { tasks: (data ?? []) as MaintenanceTask[], bbox },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    if (latRaw !== null || lngRaw !== null) {
      const lat = latRaw === null || latRaw.trim() === '' ? NaN : Number(latRaw);
      const lng = lngRaw === null || lngRaw.trim() === '' ? NaN : Number(lngRaw);
      const radiusRaw = url.searchParams.get('radius_meters');
      const radius =
        radiusRaw === null || radiusRaw.trim() === ''
          ? DEFAULT_TASK_RADIUS_METERS
          : Number(radiusRaw);

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        return Response.json(
          { error: 'Invalid lat/lng parameters. Expected finite WGS84 coordinates.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      if (!Number.isFinite(radius) || radius <= 0) {
        return Response.json(
          { error: 'Invalid radius_meters parameter. Expected a positive number.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const clampedRadius = Math.min(radius, MAX_TASK_RADIUS_METERS);
      const { data, error } = await supabase
        .schema('patchwork')
        .rpc('get_nearby_tasks', {
          lat,
          lng,
          radius_meters: clampedRadius,
        });

      if (error) {
        return Response.json(
          { error: `Failed to fetch nearby maintenance tasks: ${error.message}` },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }

      return Response.json(
        { tasks: (data ?? []) as MaintenanceTask[], center: { lat, lng }, radius_meters: clampedRadius },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    }

    return Response.json(
      { error: 'Missing required query parameter: provide bbox=west,south,east,north or lat & lng.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Unexpected task lookup failure.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
