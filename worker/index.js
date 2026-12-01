// Stateless CORS forwarder only. No cache, no KV, no body parsing, no HTML processing.
const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': '*',
  'access-control-max-age': '86400',
};

const SKIP_REQUEST_HEADERS = new Set([
  'host', 'content-length', 'connection', 'origin', 'accept-encoding',
  'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor',
  'x-forwarded-for', 'x-forwarded-proto',
]);

const SKIP_RESPONSE_HEADERS = new Set([
  'content-encoding', 'content-length', 'transfer-encoding', 'connection',
  'access-control-allow-origin', 'access-control-allow-methods',
  'access-control-allow-headers', 'access-control-max-age',
]);

function withCors(headers) {
  const h = new Headers(headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) h.set(key, value);
  return h;
}

function errorResponse(message, status) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: withCors({ 'content-type': 'application/json; charset=utf-8' }),
  });
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: withCors() });
    }

    const url = new URL(request.url);
    const target = url.searchParams.get('url');
    if (!target) return errorResponse('missing url', 400);

    let targetUrl;
    try {
      targetUrl = new URL(target);
    } catch {
      return errorResponse('invalid url', 400);
    }
    if (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') {
      return errorResponse('unsupported protocol', 400);
    }

    const allow = (env.ALLOWED_HOSTS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase().replace(/^\*\./, ''))
      .filter(Boolean);
    if (allow.length) {
      const host = targetUrl.hostname.toLowerCase();
      if (!allow.some((entry) => host === entry || host.endsWith(`.${entry}`))) {
        return errorResponse('host not allowed', 403);
      }
    }

    const headers = new Headers();
    for (const [key, value] of request.headers) {
      if (!SKIP_REQUEST_HEADERS.has(key.toLowerCase())) headers.set(key, value);
    }

    const init = { method: request.method, headers, redirect: 'follow' };
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      init.body = await request.arrayBuffer();
    }

    let upstream;
    try {
      upstream = await fetch(targetUrl.toString(), init);
    } catch (e) {
      return errorResponse(`upstream fetch failed: ${e instanceof Error ? e.message : String(e)}`, 502);
    }

    const outHeaders = new Headers();
    for (const [key, value] of upstream.headers) {
      if (!SKIP_RESPONSE_HEADERS.has(key.toLowerCase())) outHeaders.set(key, value);
    }
    for (const [key, value] of Object.entries(CORS_HEADERS)) outHeaders.set(key, value);

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: outHeaders,
    });
  },
};
