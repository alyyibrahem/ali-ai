// Pages Function: proxy /api/* to the Worker so the browser only ever talks to
// this origin. The Worker origin lives in a Pages env var, never in the client.
export async function onRequest(context) {
  const { request, env, params } = context;
  // Fall back to the Worker's own host when the Pages var is unset, so a
  // renamed workers.dev subdomain never takes the site down.
  const origin = (env.WORKER_ORIGIN || 'https://ali-ai.onion-app.workers.dev').replace(/\/$/, '');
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
  // Images and voice notes arrive as raw bytes; forward them untouched, plus
  // the filename the browser sent.
  // The Worker needs the origin the browser is really on: the session
  // cookie and the OAuth redirect have to land on this site, not on the Worker.
  const host = request.headers.get('host');
  if (host) headers['x-onion-origin'] = `https://${host}`;
  const filename = request.headers.get('x-filename');
  if (filename) headers['x-filename'] = filename;

  // Sign-in redirects (Google OAuth) must reach the browser untouched:
  // following them here would land Google's page on this origin.
  const init = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const buf = await request.arrayBuffer();
    if (buf.byteLength) init.body = buf;
  }

  const res = await fetch(target, init);
  const out = { 'content-type': res.headers.get('content-type') || 'application/json; charset=utf-8' };
  const location = res.headers.get('location');
  if (location) out.location = location;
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
