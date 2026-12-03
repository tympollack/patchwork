const DEFAULT_WORKER_ORIGIN = 'https://patchwork-upload-processor.sunshade.workers.dev';
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'content-length',
  'host',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);

function getWorkerOrigin(env) {
  const configured = env.PATCHWORK_WORKER_ORIGIN || env.EXPO_PUBLIC_WORKER_URL || DEFAULT_WORKER_ORIGIN;
  return String(configured).replace(/\/+$/, '');
}

function filteredRequestHeaders(request, url) {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      headers.set(key, value);
    }
  });
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  return headers;
}

export async function onRequest(context) {
  const { request, env } = context;
  const incomingUrl = new URL(request.url);
  const workerOrigin = getWorkerOrigin(env);
  const upstreamUrl = `${workerOrigin}${incomingUrl.pathname}${incomingUrl.search}`;

  try {
    const init = {
      method: request.method,
      headers: filteredRequestHeaders(request, incomingUrl),
      redirect: 'manual',
    };

    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = request.body;
      init.duplex = 'half';
    }

    const upstreamResponse = await fetch(upstreamUrl, init);
    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.set('cache-control', 'no-store');
    responseHeaders.set('x-patchwork-api-proxy', 'cloudflare-pages');

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch (error) {
    return Response.json(
      {
        error: 'PatchWork upstream worker unavailable',
        detail: error instanceof Error ? error.message : String(error),
      },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    );
  }
}
