// Free-tier model providers. Every provider here has a no-card free tier.
// The router (src/router.js) picks one per task and falls back on failure.

const CATALOG_TTL_MS = 60 * 60 * 1000;
const catalogCache = new Map(); // provider -> { at, ids: string[] }

export const PROVIDERS = ['gemini', 'groq', 'openrouter'];

// Every free model this app can call, with the tier that decides when the
// router reaches for it: "fast" for ordinary chat, "strong" for the heavy
// writing tasks. The list is checked against the provider's live catalog
// before use, so a retired name never breaks a request.
export const FREE_MODELS = [
  // Groq: the fastest tokens on a free tier.
  { provider: 'groq', id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B', tier: 'strong' },
  { provider: 'groq', id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B', tier: 'fast' },
  { provider: 'groq', id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B', tier: 'fast' },
  { provider: 'groq', id: 'allam-2-7b', label: 'Allam 2 7B', tier: 'fast' },

  // Gemini: the strongest writer of the three, and the biggest context.
  { provider: 'gemini', id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-pro-latest', label: 'Gemini Pro', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro', tier: 'strong' },
  { provider: 'gemini', id: 'gemini-flash-latest', label: 'Gemini Flash', tier: 'fast' },
  { provider: 'gemini', id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite', tier: 'fast' },
  { provider: 'gemini', id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite', tier: 'fast' },
  { provider: 'gemini', id: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite', tier: 'fast' },
  { provider: 'gemini', id: 'gemma-4-31b-it', label: 'Gemma 4 31B', tier: 'fast' },

  // OpenRouter: everything the catalog lists at a zero price.
  { provider: 'openrouter', id: 'z-ai/glm-5.3:free', label: 'GLM 5.3', tier: 'strong' },
  { provider: 'openrouter', id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra', tier: 'strong' },
  { provider: 'openrouter', id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL', tier: 'strong' },
  { provider: 'openrouter', id: 'prime-intellect/intellect-4:free', label: 'INTELLECT-4', tier: 'strong' },
  { provider: 'openrouter', id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B (OR)', tier: 'strong' },
  { provider: 'openrouter', id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning', tier: 'fast' },
  { provider: 'openrouter', id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free', label: 'Nemotron 3 Nano Omni', tier: 'fast' },
  { provider: 'openrouter', id: 'google/gemma-4-26b-a4b-it:free', label: 'Gemma 4 26B A4B', tier: 'fast' },
  { provider: 'openrouter', id: 'recursive/flint-v1.1:free', label: 'Flint 1.1', tier: 'fast' },
  { provider: 'openrouter', id: 'liquid/lfm-3-1.7b:free', label: 'LFM3 1.7B', tier: 'fast' },
  { provider: 'openrouter', id: 'scaledown/toolcall:free', label: 'Toolcall', tier: 'fast' },
  { provider: 'openrouter', id: 'scaledown/toolcall-fast:free', label: 'Toolcall Fast', tier: 'fast' },
];

// Preference lists, best first. Kept for callers that want a provider's order
// without a tier, and used to build the tiered chains below.
export const PREFERRED = {
  gemini: FREE_MODELS.filter((m) => m.provider === 'gemini').map((m) => m.id),
  groq: FREE_MODELS.filter((m) => m.provider === 'groq').map((m) => m.id),
  openrouter: FREE_MODELS.filter((m) => m.provider === 'openrouter').map((m) => m.id),
};

// What the app actually saw: one record per model, so the dashboard can show
// which ones answer and how fast instead of guessing.
const stats = new Map(); // `${provider}:${id}` -> {ok, fail, ms, at, error}

export function recordResult(provider, model, ok, ms, error) {
  const key = `${provider}:${model}`;
  const prev = stats.get(key) || { ok: 0, fail: 0, ms: null, at: 0, error: null };
  if (ok) stats.set(key, { ok: prev.ok + 1, fail: prev.fail, ms: ms ?? prev.ms, at: Date.now(), error: null });
  else stats.set(key, { ok: prev.ok, fail: prev.fail + 1, ms: prev.ms, at: Date.now(), error: String(error || '').slice(0, 140) });
}

export function statFor(provider, model) {
  return stats.get(`${provider}:${model}`) || null;
}

export function freeModels(env) {
  const have = configured(env);
  return FREE_MODELS.filter((m) => !have.length || have.includes(m.provider));
}

export function keyFor(env, provider) {
  if (provider === 'gemini') return env.GEMINI_API_KEY || '';
  if (provider === 'groq') return env.GROQ_API_KEY || '';
  if (provider === 'openrouter') return env.OPENROUTER_API_KEY || '';
  return '';
}

export function configured(env) {
  return PROVIDERS.filter((p) => keyFor(env, p));
}

async function fetchCatalog(env, provider, fetchImpl) {
  const key = keyFor(env, provider);
  if (!key) return [];
  const now = Date.now();
  const hit = catalogCache.get(provider);
  if (hit && now - hit.at < CATALOG_TTL_MS) return hit.ids;

  let ids = [];
  try {
    if (provider === 'gemini') {
      const r = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${key}`,
        { headers: { 'user-agent': 'ali-ai' } },
      );
      const j = await r.json();
      ids = (j.models || [])
        .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m) => String(m.name).replace(/^models\//, ''));
    } else if (provider === 'groq') {
      const r = await fetchImpl('https://api.groq.com/openai/v1/models', {
        headers: { authorization: `Bearer ${key}` },
      });
      const j = await r.json();
      ids = (j.data || []).map((m) => m.id);
    } else {
      const r = await fetchImpl('https://openrouter.ai/api/v1/models');
      const j = await r.json();
      ids = (j.data || []).map((m) => m.id).filter((id) => id.endsWith(':free'));
    }
  } catch {
    ids = [];
  }
  if (ids.length) catalogCache.set(provider, { at: now, ids });
  return ids;
}

// A model name that 404s is retired for this key: remember it and stop trying
// it, so a stale name costs one failed request an hour instead of one per call.
const dead = new Map(); // `${provider}:${model}` -> untilMs
const DEAD_MS = 60 * 60 * 1000;

// A model that answers 503 "high demand" is skipped for a minute; it usually
// comes back, and a per-model pause beats failing the whole request on it.
const busy = new Map(); // `${provider}:${model}` -> untilMs
const BUSY_MS = 60 * 1000;

function isDead(provider, model) {
  const until = dead.get(`${provider}:${model}`) || 0;
  return until > Date.now();
}

export function markBusy(provider, model) {
  busy.set(`${provider}:${model}`, Date.now() + BUSY_MS);
}

function isBusy(provider, model) {
  const until = busy.get(`${provider}:${model}`) || 0;
  return until > Date.now();
}

export function markDead(provider, model) {
  dead.set(`${provider}:${model}`, Date.now() + DEAD_MS);
}

export function markAlive(provider, model) {
  dead.delete(`${provider}:${model}`);
}

// Ordered list of models to try on one provider: the preference list first,
// then any other cheap text model the provider still lists. Never longer than
// four, so a total outage does not become a long chain of timeouts.
export async function modelChain(env, provider, fetchImpl = fetch, opts = {}) {
  const ids = await fetchCatalog(env, provider, fetchImpl);
  const tier = opts.tier || '';
  // The tier decides the order, not the list: a fast request starts on the
  // light models and a heavy one starts on the strong models, and either can
  // still fall through to everything else on that provider.
  const mine = FREE_MODELS.filter((m) => m.provider === provider);
  const ordered = tier
    ? [...mine.filter((m) => m.tier === tier), ...mine.filter((m) => m.tier !== tier)]
    : mine;
  const out = [];
  for (const want of ordered.map((m) => m.id)) {
    if (isDead(provider, want) || isBusy(provider, want)) continue;
    if (!ids.length || ids.includes(want)) out.push(want);
    if (out.length >= 4) break;
  }
  if (out.length < 2 && ids.length) {
    for (const id of ids) {
      if (out.includes(id) || isDead(provider, id) || isBusy(provider, id)) continue;
      // Skip anything that is not a text chat model: a TTS or embedding model
      // in the fallback list produces errors that look like an outage.
      if (/tts|speech|whisper|orpheus|playai|audio|voice|image|vision|embed|rerank|guard|moderation/i.test(id)) continue;
      if (provider === 'openrouter' && !id.endsWith(':free')) continue;
      out.push(id);
      if (out.length >= 2) break;
    }
  }
  return out.length ? out : [((ordered[0] || {}).id) || PREFERRED[provider][0]];
}

export async function resolveModel(env, provider, fetchImpl = fetch) {
  const chain = await modelChain(env, provider, fetchImpl);
  return chain[0];
}

export async function catalog(env, fetchImpl = fetch) {
  const out = {};
  for (const p of configured(env)) out[p] = await fetchCatalog(env, p, fetchImpl);
  return out;
}

function geminiBody({ messages, system, json, maxTokens, temperature }) {
  const contents = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'model' : 'user';
    const last = contents[contents.length - 1];
    if (last && last.role === role) last.parts.push({ text: m.content });
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  const body = {
    contents,
    generationConfig: {
      temperature: temperature ?? 0.8,
      maxOutputTokens: maxTokens ?? 2048,
    },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  if (json) body.generationConfig.responseMimeType = 'application/json';
  return body;
}

function openaiBody({ model, messages, system, json, maxTokens, temperature }) {
  const msgs = system ? [{ role: 'system', content: system }, ...messages] : messages;
  const body = {
    model,
    messages: msgs,
    temperature: temperature ?? 0.8,
    max_tokens: maxTokens ?? 2048,
  };
  if (json) body.response_format = { type: 'json_object' };
  return body;
}

function readGemini(j) {
  const cand = (j.candidates || [])[0] || {};
  const parts = (cand.content && cand.content.parts) || [];
  return parts.map((p) => p.text || '').join('').trim();
}

function readOpenAI(j) {
  const c = (j.choices || [])[0] || {};
  const m = c.message || {};
  // gpt-oss and other reasoning models put the thinking in a separate field
  // and can leave content empty on a small token budget.
  return String(m.content || m.reasoning_content || m.reasoning || '').trim();
}

// One request to one provider. Throws an Error with .retryable set when the
// next provider should be tried.
export async function callProvider(env, provider, opts, fetchImpl = fetch) {
  const key = keyFor(env, provider);
  if (!key) throw Object.assign(new Error(`no key for ${provider}`), { retryable: true });
  const model = opts.model || (await resolveModel(env, provider, fetchImpl));
  const timeout = opts.timeout ?? 30000;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const started = Date.now();

  try {
    let url;
    let init;
    if (provider === 'gemini') {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
      init = {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(geminiBody(opts)),
      };
    } else if (provider === 'groq') {
      url = 'https://api.groq.com/openai/v1/chat/completions';
      init = {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(openaiBody({ ...opts, model })),
      };
    } else {
      url = 'https://openrouter.ai/api/v1/chat/completions';
      init = {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${key}`,
          'HTTP-Referer': env.APP_ORIGIN || 'https://ali-ai.local',
          'X-Title': 'Ali AI',
        },
        body: JSON.stringify(openaiBody({ ...opts, model })),
      };
    }
    init.signal = ctl.signal;

    const r = await fetchImpl(url, init);
    const text = await r.text();
    if (!r.ok) {
      if (r.status === 404 || r.status === 400) markDead(provider, model);
      if (r.status === 503) markBusy(provider, model);
      const retryable = r.status === 429 || r.status === 402 || r.status >= 500 || r.status === 400 || r.status === 404;
      throw Object.assign(new Error(`${provider} ${r.status}: ${text.slice(0, 300)}`), {
        retryable,
        status: r.status,
      });
    }
    const j = JSON.parse(text);
    const out = provider === 'gemini' ? readGemini(j) : readOpenAI(j);
    if (!out) throw Object.assign(new Error(`${provider} returned an empty answer`), { retryable: true });
    markAlive(provider, model);
    const ms = Date.now() - started;
    recordResult(provider, model, true, ms, null);
    return { text: out, provider, model, ms };
  } catch (err) {
    if (err.name === 'AbortError') {
      recordResult(provider, model, false, null, 'timeout');
      throw Object.assign(new Error(`${provider} timed out after ${timeout}ms`), { retryable: true });
    }
    if (err.retryable === undefined) err.retryable = true;
    recordResult(provider, model, false, null, err.message);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
