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
  const uid = request.headers.get('x-ali-uid');
  if (uid) headers['x-ali-uid'] = uid;

  const init = { method: request.method, headers };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = await request.text();

  const res = await fetch(target, init);
  // Buffer the body: passing a ReadableStream straight through pulls node:stream
  // into the Pages Functions bundle, which the runtime refuses.
  const body = await res.arrayBuffer();
  return new Response(body, {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') || 'application/json; charset=utf-8' },
  });
}
