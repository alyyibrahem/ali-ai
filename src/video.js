// Video jobs: script -> voice (when a TTS provider is connected) -> render on
// GitHub Actions -> the MP4 comes back here and is served from the app itself,
// so the chat shows a real player instead of a link.

import { kvStore } from './store.js';
import { makeScript, toShotlist } from './tools.js';
import { triggerRender, renderConnected } from './render.js';
import { extractZipEntry } from './zip.js';

const MAX_STORE_BYTES = 18 * 1024 * 1024; // KV values top out at 25 MB
const ARTIFACT_NAME = 'reel';

function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      'x-github-api-version': '2022-11-28',
      'user-agent': 'ali-ai',
      ...(init.headers || {}),
    },
  });
}

function scrub(text, env) {
  const t = String(text || '');
  const repo = env.GITHUB_REPO;
  return (repo ? t.split(repo).join('الريبو') : t).slice(0, 240);
}

function b64(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function fromB64(text) {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

const key = (uid, id) => `u:${uid}:video:${id}`;

export async function startVideo(env, uid, topic) {
  if (!renderConnected(env)) {
    return {
      ok: false,
      code: 'not_connected',
      message: 'الرندر مش متوصل بحساب GitHub على السيرفر، فمش هقدر أعمل الفيديو دلوقتي.',
    };
  }
  const clean = String(topic || '').trim().slice(0, 160);
  if (!clean) return { ok: false, code: 'no_topic', message: 'قولي الفيديو عن إيه بالظبط.' };

  let script;
  try {
    script = await makeScript(env, clean);
  } catch (err) {
    return { ok: false, code: 'script_failed', message: `السكريبت مطلعش: ${String(err.message || err).slice(0, 160)}` };
  }
  const shotlist = toShotlist(script);

  // Remember the newest run before we ask for one, so two jobs started close
  // together can never grab each other's video.
  let previousRunId = null;
  try {
    const before = await gh(env, '/actions/workflows/render.yml/runs?per_page=1');
    if (before.ok) {
      const jb = await before.json();
      previousRunId = (jb.workflow_runs || [])[0]?.id || null;
    }
  } catch {}

  const sent = await triggerRender(env, { title: script.title || clean, shotlist, caption: script.caption || '' });
  if (!sent.ok) {
    return { ok: false, code: sent.code || 'render_failed', message: sent.message || 'GitHub رفض طلب الرندر.' };
  }

  // GitHub takes a moment to register the run; ours is the first new one.
  let runId = null;
  for (let i = 0; i < 6 && !runId; i += 1) {
    const r = await gh(env, '/actions/workflows/render.yml/runs?per_page=3');
    if (r.ok) {
      const j = await r.json();
      const fresh = (j.workflow_runs || []).find((run) => run.id !== previousRunId);
      if (fresh && Date.now() - new Date(fresh.created_at).getTime() < 5 * 60 * 1000) runId = fresh.id;
    }
    if (!runId) await new Promise((res) => setTimeout(res, 1500));
  }

  const id = `v_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const record = {
    id, title: script.title || clean, runId, status: 'rendering',
    // A normal run of this workflow lands around 90 seconds; the chat counts
    // down from here and switches to "still working" if it runs long.
    expected: 90, startedAt: Date.now(),
    script: { hook: script.hook, shots: script.shots, caption: script.caption }, at: Date.now(),
  };
  await kvStore(env).put(key(uid, id), record);
  const index = (await kvStore(env).get(`u:${uid}:videos`)) || [];
  await kvStore(env).put(`u:${uid}:videos`, [id, ...index.filter((x) => x !== id)].slice(0, 12));
  return { ok: true, id, title: record.title, hook: script.hook, shots: (script.shots || []).length, runId, expected: record.expected };
}

async function pullArtifact(env, uid, record) {
  const r = await gh(env, `/actions/runs/${record.runId}/artifacts`);
  if (!r.ok) return { error: `GitHub رجع ${r.status} وهو بيدور على الفيديو` };
  const j = await r.json();
  const art = (j.artifacts || []).find((a) => a.name === ARTIFACT_NAME) || (j.artifacts || [])[0];
  if (!art) return { error: 'الرندر خلص بس مفيش ملف فيديو في الـartifact' };
  const dl = await gh(env, `/actions/artifacts/${art.id}/zip`);
  if (!dl.ok) return { error: `تنزيل الفيديو من GitHub فشل (${dl.status})` };
  const buf = await dl.arrayBuffer();
  const entry = await extractZipEntry(buf, /\.mp4$/i);
  if (!entry) return { error: 'الـartifact مفيش فيه mp4' };
  if (entry.bytes.length > MAX_STORE_BYTES) return { error: 'الفيديو أكبر من المساحة المتاحة للتخزين' };
  await kvStore(env).put(`${key(uid, record.id)}:file`, { data: b64(entry.bytes), size: entry.bytes.length, name: entry.name });
  return { size: entry.bytes.length, name: entry.name };
}

export async function videoStatus(env, uid, id) {
  const store = kvStore(env);
  const record = await store.get(key(uid, id));
  if (!record) return { ok: false, code: 'not_found', message: 'مفيش فيديو بالرقم ده.' };
  const elapsed = Math.max(0, Math.round((Date.now() - (record.startedAt || record.at || Date.now())) / 1000));
  const remaining = Math.max(0, (record.expected || 90) - elapsed);
  if (record.status === 'ready') {
    return { ok: true, status: 'ready', id, title: record.title, url: `/api/video/file?id=${id}`, size: record.size || null, elapsed };
  }
  if (record.status === 'failed') return { ok: false, status: 'failed', id, message: record.error, elapsed };
  if (!record.runId) return { ok: true, status: 'rendering', id, title: record.title, remaining, elapsed };

  const r = await gh(env, `/actions/runs/${record.runId}`);
  if (!r.ok) return { ok: true, status: 'rendering', id, title: record.title, remaining, elapsed };
  const run = await r.json();

  if (run.status !== 'completed') {
    return { ok: true, status: 'rendering', id, title: record.title, step: run.status, remaining, elapsed, over: remaining === 0 };
  }
  if (run.conclusion !== 'success') {
    const reason = `الرندر فشل على GitHub (${run.conclusion})`;
    await store.put(key(uid, id), { ...record, status: 'failed', error: reason });
    return { ok: false, status: 'failed', id, message: reason };
  }
  const got = await pullArtifact(env, uid, record);
  if (got.error) {
    await store.put(key(uid, id), { ...record, status: 'failed', error: got.error });
    return { ok: false, status: 'failed', id, message: got.error };
  }
  await store.put(key(uid, id), { ...record, status: 'ready', size: got.size, at: Date.now() });
  return { ok: true, status: 'ready', id, title: record.title, url: `/api/video/file?id=${id}`, size: got.size, elapsed };
}

export async function videoFile(env, uid, id) {
  const rec = await kvStore(env).get(`${key(uid, id)}:file`);
  if (!rec || !rec.data) return null;
  const bytes = fromB64(rec.data);
  return { bytes, name: rec.name || 'onion.mp4' };
}

export { scrub as scrubRenderError };

// Everything this account asked for recently, newest first. The chat uses this
// on load so a render started before a page close is still there afterwards.
export async function listVideos(env, uid) {
  const store = kvStore(env);
  const ids = (await store.get(`u:${uid}:videos`)) || [];
  const out = [];
  for (const id of ids.slice(0, 8)) {
    const rec = await store.get(key(uid, id));
    if (!rec) continue;
    out.push({
      id: rec.id,
      title: rec.title,
      status: rec.status,
      url: rec.status === 'ready' ? `/api/video/file?id=${rec.id}` : null,
      at: rec.at,
      error: rec.error || null,
    });
  }
  return out;
}
