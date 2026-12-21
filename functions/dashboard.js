// /dashboard serves the same app shell as /. One source of truth: the static
// index.html fetched from this site, so the two routes cannot drift.
export async function onRequest(context) {
  const url = new URL(context.request.url);
  const res = await fetch(new URL('/index.html', url).toString(), { cf: { cacheTtl: 0 } });
  const html = await res.text();
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
  });
}
