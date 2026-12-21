// Persistent records for the app: his video pipeline, page details, probe cache.
// Namespaced by user id so accounts can be added later without a data migration.
// KV in production, an in-process Map in dev (see src/memory.js for why).

const local = new Map();

function kv(env) {
  const b = env && env.MEMORY;
  if (b && typeof b.get === 'function') {
    return {
      async get(key) {
        return (await b.get(key, 'json')) || null;
      },
      async put(key, value) {
        await b.put(key, JSON.stringify(value));
      },
    };
  }
  return {
    async get(key) {
      return local.has(key) ? local.get(key) : null;
    },
    async put(key, value) {
      local.set(key, value);
    },
  };
}

export const STAGES = ['idea', 'script', 'rendered', 'posted'];

export function uidFrom(request, body) {
  const header = request && request.headers ? request.headers.get('x-ali-uid') : '';
  const raw = (body && body.uid) || header || 'ali';
  return String(raw).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'ali';
}

export async function getPage(env, uid) {
  const s = kv(env);
  return (
    (await s.get(`u:${uid}:page`)) || {
      handle: '3liai_',
      name: 'Ali Ibrahem | Ai',
      started: '2026-12-21',
    }
  );
}

export async function setPage(env, uid, patch) {
  const s = kv(env);
  const page = { ...(await getPage(env, uid)), ...patch };
  await s.put(`u:${uid}:page`, page);
  return page;
}

export async function getVideos(env, uid) {
  const s = kv(env);
  const v = (await s.get(`u:${uid}:videos`)) || {};
  return v;
}

export async function saveVideo(env, uid, video) {
  const s = kv(env);
  const all = await getVideos(env, uid);
  all[video.n] = { ...(all[video.n] || {}), ...video, updated: Date.now() };
  await s.put(`u:${uid}:videos`, all);
  return all[video.n];
}

export async function getVideo(env, uid, n) {
  const all = await getVideos(env, uid);
  return all[n] || null;
}

export async function getProbe(env, uid) {
  const s = kv(env);
  return (await s.get(`u:${uid}:probe`)) || null;
}

export async function setProbe(env, uid, probe) {
  const s = kv(env);
  await s.put(`u:${uid}:probe`, probe);
  return probe;
}

export async function getRenders(env, uid) {
  const s = kv(env);
  return (await s.get(`u:${uid}:renders`)) || [];
}

export async function addRender(env, uid, render) {
  const s = kv(env);
  const list = await getRenders(env, uid);
  list.unshift(render);
  await s.put(`u:${uid}:renders`, list.slice(0, 40));
  return list;
}

export async function updateRender(env, uid, id, patch) {
  const s = kv(env);
  const list = await getRenders(env, uid);
  const i = list.findIndex((r) => r.id === id);
  if (i >= 0) list[i] = { ...list[i], ...patch };
  await s.put(`u:${uid}:renders`, list);
  return list;
}
