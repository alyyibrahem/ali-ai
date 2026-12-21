// Pages Function: proxy /api/* to the Worker so the browser only ever talks to
// this origin. The Worker origin lives in a Pages env var, never in the client.
export async function onRequest(context) {
  const { request, env, params } = context;
  const origin = (env.WORKER_ORIGIN || '').replace(/\/$/, '');
  if (!origin) {
    return new Response(JSON.stringify({ error: 'backend not configured' }), {
      status: 500,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  }
  const path = Array.isArray(params.path) ? params.path.join('/') : params.path || '';
  const url = new URL(request.url);
  const target = `${origin}/api/${path}${url.search}`;
  const headers = { 'content-type': request.headers.get('content-type') || 'application/json' };
  const cookie = request.headers.get('cookie');
  if (cookie) headers.cookie = cookie;

  const init = { method: request.method, headers };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.text();

  const res = await fetch(target, init);
  const out = { 'content-type': res.headers.get('content-type') || 'application/json; charset=utf-8' };
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) out['set-cookie'] = setCookie;
  // Streamed replies pass through unbuffered; everything else is buffered so
  // the runtime never pulls node:stream into the bundle.
  if ((out['content-type'] || '').includes('text/event-stream') && res.body) {
    out['cache-control'] = 'no-cache, no-transform';
    return new Response(res.body, { status: res.status, headers: out });
  }
  const body = await res.arrayBuffer();
  return new Response(body, { status: res.status, headers: out });
}
