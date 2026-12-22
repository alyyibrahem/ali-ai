// Dashboard state: the app's own control panel. Everything comes from what this
// app actually holds — keys, a live model probe, chat sessions, projects he
// created, renders. A fresh install shows zeros; nothing is pre-filled.

import { getProjects, getSessionIndex, getProbe, setProbe, getRenders, STAGES } from './store.js';
import { configured, callProvider, modelChain, freeModels, statFor } from './providers.js';

const PROBE_TTL_MS = 5 * 60 * 1000;
const PROVIDERS = ['gemini', 'groq', 'openrouter'];

// One tiny request per provider: does it answer right now, and how fast.
// Cached for five minutes so opening the dashboard does not burn free quota.
async function probeModels(env, uid, force = false) {
  const cached = await getProbe(env, uid);
  if (!force && cached && Date.now() - cached.at < PROBE_TTL_MS) return cached;

  const out = { at: Date.now(), providers: {} };
  const have = configured(env);
  for (const provider of PROVIDERS) {
    if (!have.includes(provider)) {
      out.providers[provider] = { configured: false, live: false, model: null, ms: null };
      continue;
    }
    const t0 = Date.now();
    // Probe the light models first: a big model that is out of daily quota
    // would paint the whole provider red while its fast models answer fine.
    const models = (await modelChain(env, provider, fetch, { tier: 'fast' })).slice(0, 3);
    let ok = null;
    let lastErr = null;
    for (const model of models) {
      try {
        ok = await callProvider(env, provider, {
          model,
          messages: [{ role: 'user', content: 'قول: تمام' }],
          maxTokens: 16,
          temperature: 0,
          timeout: 9000,
        });
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    out.providers[provider] = ok
      ? { configured: true, live: true, model: ok.model, ms: Date.now() - t0 }
      : {
          configured: true,
          live: false,
          model: models[0] || null,
          ms: Date.now() - t0,
          error: String((lastErr && lastErr.message) || 'no answer').slice(0, 140),
        };
  }
  // A failure is cached briefly, not for the full five minutes: rate limits
  // clear fast, and a stale red dot makes the dashboard look broken.
  out.free = await probeFreeModels(env, uid, force);
  const anyDown = Object.values(out.providers).some((p) => p.configured && !p.live);
  if (anyDown) out.at = Date.now() - (PROBE_TTL_MS - 90 * 1000);
  await setProbe(env, uid, out);
  return out;
}

// Every free model, with what the app actually measured: the probe runs each
// one once on demand (a tiny request, a few tokens), and after that the card
// reads the live stats from real chats so it never burns quota on its own.
async function probeFreeModels(env, uid, force) {
  const store = await getProbe(env, uid);
  const cached = (store && store.free) || null;
  if (!force && cached && Date.now() - cached.at < PROBE_TTL_MS) return cached;

  const models = freeModels(env);
  const out = { at: Date.now(), items: {} };
  const queue = [...models];
  const run = async () => {
    while (queue.length) {
      const m = queue.shift();
      const t0 = Date.now();
      try {
        await callProvider(env, m.provider, {
          model: m.id,
          messages: [{ role: 'user', content: 'قول: تمام' }],
          maxTokens: 64,
          temperature: 0,
          timeout: 12000,
        });
        out.items[m.id] = { state: 'ok', ms: Date.now() - t0, error: null };
      } catch (err) {
        const msg = String((err && err.message) || 'no answer').slice(0, 120);
        const state = /429|402|quota/i.test(msg)
          ? 'quota'
          : /404/.test(msg)
            ? 'gone'
            : /503|high demand|overloaded/i.test(msg)
              ? 'busy'
              : 'down';
        out.items[m.id] = { state, ms: Date.now() - t0, error: msg };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, queue.length || 1) }, run));
  return out;
}

export async function buildDashboard(env, uid, opts = {}) {
  const [projects, sessions, renders] = await Promise.all([
    getProjects(env, uid),
    getSessionIndex(env, uid),
    getRenders(env, uid),
  ]);
  const probe = await probeModels(env, uid, opts.force_probe);

  const projectList = Object.values(projects).sort((a, b) => (b.updated || 0) - (a.updated || 0));
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const p of projectList) if (counts[p.stage] != null) counts[p.stage] += 1;

  const sessionList = Object.values(sessions).sort((a, b) => (b.last_at || 0) - (a.last_at || 0));

  return {
    user: uid,
    owner: Boolean(opts.owner),
    storage: env.MEMORY ? 'kv' : 'memory',
    models: PROVIDERS.map((provider) => {
      const p = probe.providers[provider] || {};
      return {
        provider,
        configured: Boolean(p.configured),
        live: Boolean(p.live),
        model: p.model || null,
        ms: p.ms ?? null,
        error: p.error || null,
      };
    }),
    free_models: (() => {
      const probed = (probe.free && probe.free.items) || {};
      return freeModels(env).map((m) => {
        const p = probed[m.id] || null;
        const stat = statFor(m.provider, m.id);
        const live = p && p.state === 'ok';
        const state = p ? p.state : stat && stat.ok ? 'ok' : stat && stat.fail ? 'down' : 'untested';
        return {
          provider: m.provider,
          id: m.id,
          label: m.label,
          tier: m.tier,
          state,
          ms: (p && p.ms) || (stat && stat.ms) || null,
          error: (p && p.error) || (stat && stat.error) || null,
          used: stat ? stat.ok : 0,
        };
      });
    })(),
    free_at: (probe.free && probe.free.at) || null,
    probe_at: probe.at,
    sessions: {
      count: sessionList.length,
      recent: sessionList.slice(0, 6).map((s) => ({
        id: s.id,
        preview: s.preview || '',
        last_at: s.last_at,
        turns: s.turns || 0,
      })),
    },
    projects: {
      count: projectList.length,
      pipeline: counts,
      items: projectList.slice(0, 40).map((p) => ({
        id: p.id,
        title: p.title,
        stage: p.stage || 'idea',
        created: p.created,
        updated: p.updated,
        has_script: Boolean(p.script),
        has_caption: Boolean(p.caption),
        render: p.render || null,
      })),
    },
    renders: {
      // The account name never leaves the server: the UI only needs to know
      // whether a runner is wired up.
      connected: Boolean(env.GITHUB_TOKEN && env.GITHUB_REPO),
      running: renders.filter((r) => r.status === 'queued' || r.status === 'running'),
      failed: renders.filter((r) => r.status === 'failed'),
      recent: renders.slice(0, 8),
    },
  };
}
