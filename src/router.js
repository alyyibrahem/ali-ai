// Picks a provider per task and walks the fallback chain.
// Nothing here spends money: every provider listed has a free tier and the
// app is meant to run on those quotas alone.

import { callProvider, configured, keyFor, modelChain, FREE_MODELS } from './providers.js';

// Heavy asks (a full script, an analysis, a long pasted message) start on the
// strong models; a short everyday message starts on the fast ones. Either way
// the chain continues through every model and provider, so one dead model
// never fails a reply.
const HEAVY = /(اكتب|سكريبت|كابشن|مقال|خطة|تحليل|قارن|اشرح|لخص|برومبت|كود|برمجة|فيديو|مشروع)/;

export function pickTier(task, messages) {
  if (task === 'script' || task === 'ideas') return 'strong';
  const list = Array.isArray(messages) ? messages : [];
  const last = [...list].reverse().find((m) => m && m.role === 'user');
  const text = String((last && last.content) || '');
  if (text.length > 600 || HEAVY.test(text)) return 'strong';
  return 'fast';
}

// Which provider to try first, per kind of work. Order is a judgement about
// the free tiers: Groq answers fastest for short replies, Gemini is the
// strongest writer for a full script, OpenRouter free models are the safety net.
export const TASKS = {
  chat: { chain: ['groq', 'gemini', 'openrouter'], timeout: 18000, budget: 40000, maxTokens: 1200, temperature: 0.8 },
  script: { chain: ['gemini', 'openrouter', 'groq'], timeout: 55000, budget: 95000, maxTokens: 3000, temperature: 0.9 },
  caption: { chain: ['groq', 'gemini', 'openrouter'], timeout: 18000, budget: 40000, maxTokens: 900, temperature: 0.9 },
  reason: { chain: ['groq', 'gemini', 'openrouter'], timeout: 12000, budget: 22000, maxTokens: 500, temperature: 0.3 },
  ideas: { chain: ['gemini', 'groq', 'openrouter'], timeout: 30000, budget: 60000, maxTokens: 1800, temperature: 1.0 },
};

// A provider that just returned 429 is skipped for a while, so a burned quota
// does not cost every request a slow failure first.
const cooldown = new Map(); // provider -> untilMs
const COOLDOWN_MS = 90 * 1000;
// An exhausted free quota does not come back in 90 seconds; park it longer so
// every request does not wait on a provider that is done for the day.
const QUOTA_COOLDOWN_MS = 20 * 60 * 1000;

export function chainFor(task, env) {
  const cfg = TASKS[task] || TASKS.chat;
  const have = configured(env);
  const now = Date.now();
  const ordered = cfg.chain.filter((p) => have.includes(p) && (cooldown.get(p) || 0) < now);
  const cooling = cfg.chain.filter((p) => have.includes(p) && !ordered.includes(p));
  return [...ordered, ...cooling];
}

export async function run(task, env, opts, fetchImpl = fetch) {
  const cfg = TASKS[task] || TASKS.chat;
  const chain = chainFor(task, env);
  if (!chain.length) {
    const err = new Error(
      'مفيش موديل متاح. ضيف مفتاح واحد على الأقل: GEMINI_API_KEY أو GROQ_API_KEY أو OPENROUTER_API_KEY.',
    );
    err.code = 'no_provider';
    throw err;
  }

  const tier = opts.tier || pickTier(task, opts.messages);
  const attempts = [];
  const quotaHit = new Set();
  const deadline = Date.now() + (opts.budget ?? cfg.budget ?? 45000);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  for (const [providerIndex, provider] of chain.entries()) {
    if (Date.now() > deadline - 4000) break;
    // Each provider gets a fair slice of what is left, so one slow provider
    // cannot eat the budget before the others are even tried.
    const providersLeft = chain.length - providerIndex;
    const slice = Math.max(6000, Math.floor((deadline - Date.now()) / providersLeft));
    const models = (await modelChain(env, provider, fetchImpl, { tier })).slice(0, 6);
    let quotaInProvider = 0;
    for (const model of models) {
      const left = deadline - Date.now();
      if (left < 4000) break;
      try {
        const res = await callProvider(
          env,
          provider,
          {
            model,
            messages: opts.messages,
            system: opts.system,
            json: opts.json,
            maxTokens: opts.maxTokens ?? cfg.maxTokens,
            temperature: opts.temperature ?? cfg.temperature,
            timeout: Math.min(opts.timeout ?? cfg.timeout, left, slice),
          },
          fetchImpl,
        );
        cooldown.delete(provider);
        return { ...res, task, tier, attempts };
      } catch (err) {
        attempts.push({ provider, model, error: String(err.message || err).slice(0, 160) });
        if (err.status === 429 || err.status === 402) {
          // Free quotas are per model, so try the provider's other models
          // before parking the whole provider.
          quotaHit.add(provider);
          quotaInProvider += 1;
          if (quotaInProvider >= models.length) cooldown.set(provider, Date.now() + QUOTA_COOLDOWN_MS);
          continue;
        }
        // A 503 is a demand spike that often clears in a second: try the same
        // model once more before moving on.
        if (err.status === 503 && Date.now() < deadline - 6000) {
          await sleep(1400);
          try {
            const res = await callProvider(
              env,
              provider,
              {
                model,
                messages: opts.messages,
                system: opts.system,
                json: opts.json,
                maxTokens: opts.maxTokens ?? cfg.maxTokens,
                temperature: opts.temperature ?? cfg.temperature,
                timeout: Math.min(opts.timeout ?? cfg.timeout, deadline - Date.now()),
              },
              fetchImpl,
            );
            return { ...res, task, tier, attempts };
          } catch (err2) {
            attempts.push({ provider, model, error: 'retry: ' + String(err2.message || err2).slice(0, 120) });
          }
        }
        if (!err.retryable) break;
      }
    }
  }
  // Free tiers run out. Say that in words a person can act on, not raw JSON.
  const allQuota = attempts.length > 0 && quotaHit.size > 0 && attempts.every((a) => /429|quota|402/.test(a.error));
  if (allQuota) {
    const err = new Error(
      `خلصت الحصة المجانية لموديلات ${[...quotaHit].join(' و ')}. ضيف مفتاح تاني (Groq أو OpenRouter) من الإعدادات، أو استنى لحد ما الحصة ترجع بكرة.`,
    );
    err.code = 'quota';
    err.attempts = attempts;
    throw err;
  }
  const err = new Error('كل الموديلات فشلت. ' + attempts.map((a) => `${a.provider}: ${a.error}`).join(' | '));
  err.code = 'all_failed';
  err.attempts = attempts;
  throw err;
}

export function status(env) {
  const now = Date.now();
  return Object.fromEntries(
    ['gemini', 'groq', 'openrouter'].map((p) => [
      p,
      {
        configured: Boolean(keyFor(env, p)),
        cooling_down: (cooldown.get(p) || 0) > now,
      },
    ]),
  );
}
