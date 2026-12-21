// Dashboard state. Everything here comes from what the app actually holds:
// the video records, the bank, a live model probe, and the GitHub runs when a
// runner is connected. Nothing is a placeholder number.

import BANK from './bank.js';
import { getVideos, getPage, getProbe, setProbe, getRenders, STAGES } from './store.js';
import { configured, callProvider, resolveModel, modelChain } from './providers.js';

const PROBE_TTL_MS = 5 * 60 * 1000;

// One tiny request per provider: does it answer right now, and how fast.
// Cached for five minutes so opening the dashboard does not burn free quota.
async function probeModels(env, uid, force = false) {
  const cached = await getProbe(env, uid);
  if (!force && cached && Date.now() - cached.at < PROBE_TTL_MS) return cached;

  const out = { at: Date.now(), providers: {} };
  for (const provider of ['gemini', 'groq', 'openrouter']) {
    if (!configured(env).includes(provider)) {
      out.providers[provider] = { configured: false, live: false, model: null, ms: null };
      continue;
    }
    const t0 = Date.now();
    const models = (await modelChain(env, provider)).slice(0, 3);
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
  await setProbe(env, uid, out);
  return out;
}

export async function buildDashboard(env, uid, opts = {}) {
  const [page, videos, renders] = await Promise.all([getPage(env, uid), getVideos(env, uid), getRenders(env, uid)]);
  const probe = await probeModels(env, uid, opts.force_probe);

  const list = Object.values(videos).sort((a, b) => a.n - b.n);
  const counts = Object.fromEntries(STAGES.map((s) => [s, 0]));
  for (const v of list) if (counts[v.stage] != null) counts[v.stage] += 1;

  const startedNums = new Set(list.map((v) => v.n));
  const next = BANK.find((t) => !startedNums.has(t.n)) || null;
  const posted = list.filter((v) => v.stage === 'posted');

  const lastPost = posted.map((v) => v.posted_at || v.updated).filter(Boolean).sort().pop() || null;
  const streak = (() => {
    if (!posted.length) return 0;
    const days = new Set(
      posted.map((v) => new Date(v.posted_at || v.updated).toISOString().slice(0, 10)),
    );
    let n = 0;
    const d = new Date();
    for (;;) {
      const key = d.toISOString().slice(0, 10);
      if (days.has(key)) {
        n += 1;
        d.setDate(d.getDate() - 1);
      } else if (n === 0) {
        d.setDate(d.getDate() - 1);
        if (days.size === 0) break;
        const prev = d.toISOString().slice(0, 10);
        if (!days.has(prev)) break;
      } else break;
    }
    return n;
  })();

  const active = renders.filter((r) => r.status === 'queued' || r.status === 'running');
  const failed = renders.filter((r) => r.status === 'failed');

  return {
    user: uid,
    page: {
      handle: page.handle,
      name: page.name,
      posted: posted.length,
      last_post_at: lastPost,
      streak_days: streak,
    },
    bank: {
      total: BANK.length,
      started: list.length,
      remaining: BANK.length - list.length,
      next,
      topics: BANK,
    },
    pipeline: counts,
    videos: list.map((v) => ({
      n: v.n,
      title: v.title,
      stage: v.stage,
      updated: v.updated,
      has_script: Boolean(v.script),
      has_caption: Boolean(v.caption),
      render: v.render || null,
    })),
    models: Object.entries(probe.providers).map(([provider, p]) => ({ provider, ...p })),
    probe_at: probe.at,
    renders: {
      connected: Boolean(env.GITHUB_TOKEN && env.GITHUB_REPO),
      repo: env.GITHUB_REPO || null,
      running: active,
      failed,
      recent: renders.slice(0, 8),
    },
  };
}

export { resolveModel };
