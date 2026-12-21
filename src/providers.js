// Free-tier model providers. Every provider here has a no-card free tier.
// The router (src/router.js) picks one per task and falls back on failure.

const CATALOG_TTL_MS = 60 * 60 * 1000;
const catalogCache = new Map(); // provider -> { at, ids: string[] }

export const PROVIDERS = ['gemini', 'groq', 'openrouter'];

// Preference lists, best first. Each id is checked against the live catalog
// before use, so a retired model name never breaks a request: the router just
// moves down the list, then falls back to any free model the provider lists.
export const PREFERRED = {
  gemini: [
    'gemini-flash-latest',
    'gemini-flash-lite-latest',
    'gemini-3.5-flash',
    'gemini-3.1-flash-lite',
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'openai/gpt-oss-120b',
    'llama-3.1-8b-instant',
    'qwen/qwen3-32b',
  ],
  openrouter: [
    'z-ai/glm-5.3:free',
    'nvidia/nemotron-3-ultra-550b-a55b:free',
    'google/gemma-4-31b-it:free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'deepseek/deepseek-chat-v3-0324:free',
  ],
};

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
export async function modelChain(env, provider, fetchImpl = fetch) {
  const ids = await fetchCatalog(env, provider, fetchImpl);
  const out = [];
  for (const want of PREFERRED[provider] || []) {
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
  return out.length ? out : [PREFERRED[provider][0]];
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
  return String((c.message && c.message.content) || '').trim();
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
    return { text: out, provider, model, ms: Date.now() - started };
  } catch (err) {
    if (err.name === 'AbortError') {
      throw Object.assign(new Error(`${provider} timed out after ${timeout}ms`), { retryable: true });
    }
    if (err.retryable === undefined) err.retryable = true;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
