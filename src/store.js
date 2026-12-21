// Persistent records for the app: projects he creates, chat sessions, renders.
// Namespaced by user id so accounts can be added later without a data migration.
// KV in production, an in-process Map in dev (see src/memory.js for why).
// Nothing is pre-filled: a fresh install has no projects and no sessions.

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

// --- projects --------------------------------------------------------------

export async function getProjects(env, uid) {
  return (await kv(env).get(`u:${uid}:projects`)) || {};
}

export async function saveProject(env, uid, project) {
  const s = kv(env);
  const all = await getProjects(env, uid);
  all[project.id] = { ...(all[project.id] || {}), ...project, updated: Date.now() };
  await s.put(`u:${uid}:projects`, all);
  return all[project.id];
}

export async function getProject(env, uid, id) {
  return (await getProjects(env, uid))[id] || null;
}

export async function deleteProject(env, uid, id) {
  const s = kv(env);
  const all = await getProjects(env, uid);
  delete all[id];
  await s.put(`u:${uid}:projects`, all);
  return all;
}

export function newProjectId() {
  return 'p_' + Math.random().toString(36).slice(2, 8);
}

// --- chat sessions ---------------------------------------------------------

export async function getSessionIndex(env, uid) {
  return (await kv(env).get(`u:${uid}:sessions`)) || {};
}

export async function touchSession(env, uid, threadId, preview, turns) {
  const s = kv(env);
  const idx = await getSessionIndex(env, uid);
  const prev = idx[threadId] || { id: threadId, created: Date.now() };
  idx[threadId] = { ...prev, last_at: Date.now(), preview: String(preview || '').slice(0, 120), turns };
  const kept = Object.values(idx)
    .sort((a, b) => (b.last_at || 0) - (a.last_at || 0))
    .slice(0, 60);
  await s.put(`u:${uid}:sessions`, Object.fromEntries(kept.map((x) => [x.id, x])));
}

// --- renders ---------------------------------------------------------------

export async function getRenders(env, uid) {
  return (await kv(env).get(`u:${uid}:renders`)) || [];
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

// --- probe cache -----------------------------------------------------------

export async function getProbe(env, uid) {
  return (await kv(env).get(`u:${uid}:probe`)) || null;
}

export async function setProbe(env, uid, probe) {
  await kv(env).put(`u:${uid}:probe`, probe);
  return probe;
}
