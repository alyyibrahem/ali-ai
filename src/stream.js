// Token-by-token streaming. The first provider that opens a stream wins; the
// rest of the chain is only tried when a provider fails before any token, so a
// rate-limited provider costs one fast failure instead of a slow wait.

import { configured, modelChain, keyFor } from './providers.js';

const CHAIN = ['groq', 'gemini', 'openrouter'];

function bodyFor(provider, model, opts) {
  if (provider === 'gemini') {
    const contents = [];
    for (const m of opts.messages) {
      const role = m.role === 'assistant' ? 'model' : 'user';
      const last = contents[contents.length - 1];
      if (last && last.role === role) last.parts.push({ text: m.content });
      else contents.push({ role, parts: [{ text: m.content }] });
    }
    // Pictures ride along with the last user turn; Gemini reads them directly.
    if (opts.images && opts.images.length) {
      let lastUser = null;
      for (const c of contents) if (c.role === 'user') lastUser = c;
      if (lastUser) {
        for (const img of opts.images) {
          lastUser.parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
        }
      }
    }
    return {
      contents,
      ...(opts.system ? { systemInstruction: { parts: [{ text: opts.system }] } } : {}),
      generationConfig: {
        temperature: opts.temperature ?? 0.8,
        maxOutputTokens: opts.maxTokens ?? 1200,
      },
    };
  }
  const msgs = opts.messages.map((m) => ({ ...m }));
  if (opts.images && opts.images.length && msgs.length) {
    // These providers are text-only; say what came with the message instead of
    // silently dropping it.
    const names = opts.images.map((i) => i.name).join('، ');
    const lastMsg = msgs[msgs.length - 1];
    lastMsg.content = `[مرفق صورة: ${names}]\n${lastMsg.content}`;
  }
  return {
    model,
    messages: opts.system ? [{ role: 'system', content: opts.system }, ...msgs] : msgs,
    temperature: opts.temperature ?? 0.8,
    max_tokens: opts.maxTokens ?? 1200,
    stream: true,
  };
}

function requestFor(provider, model, opts) {
  const key = keyFor(envOf(opts), provider);
  if (provider === 'gemini') {
    return {
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${key}`,
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(bodyFor(provider, model, opts)),
      },
    };
  }
  if (provider === 'groq') {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(bodyFor(provider, model, opts)),
      },
    };
  }
  return {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    init: {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${key}`,
        'HTTP-Referer': opts.origin || 'https://onion',
        'X-Title': 'Onion',
      },
      body: JSON.stringify(bodyFor(provider, model, opts)),
    },
  };
}

function envOf(opts) {
  return opts.env || {};
}

// Pull the text out of one SSE payload, per provider.
export function deltaOf(provider, payload) {
  try {
    const j = JSON.parse(payload);
    if (provider === 'gemini') {
      const parts = j.candidates?.[0]?.content?.parts || [];
      return parts.map((p) => p.text || '').join('');
    }
    return j.choices?.[0]?.delta?.content || '';
  } catch {
    return '';
  }
}

export async function openStream(env, opts) {
  const have = configured(env);
  const attempts = [];
  // Only Gemini reads images, so a message with a picture starts there.
  const chain = opts.images && opts.images.length ? ['gemini', ...CHAIN.filter((p) => p !== 'gemini')] : CHAIN;
  for (const provider of chain) {
    if (!have.includes(provider)) continue;
    // Pictures need a vision model, so allow one more try on that provider.
    const models = (await modelChain(env, provider)).slice(0, opts.images && opts.images.length ? 3 : 2);
    for (const model of models) {
      const { url, init } = requestFor(provider, model, { ...opts, env });
      try {
        const res = await fetch(url, init);
        if (res.ok && res.body) return { provider, model, body: res.body, attempts };
        attempts.push({ provider, model, status: res.status });
        // 429 is usually one model's quota, not the whole provider's, so try the
        // next model first. 402 and 503 mean this provider can't serve us now.
        if (res.status === 402 || res.status === 503) break;
      } catch (err) {
        attempts.push({ provider, model, error: String(err.message || err).slice(0, 80) });
      }
    }
  }
  const err = new Error('مفيش موديل رد دلوقتي. جرّب تاني بعد شوية.');
  err.code = 'no_stream';
  err.attempts = attempts;
  throw err;
}

// Wrap a provider SSE body into our own event stream:
//   data: {"meta":{...}} / data: {"t":"chunk"} / data: {"done":true,...}
export function toClientStream(provider, upstream, meta, onDone) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';

  return upstream.pipeThrough(
    new TransformStream({
      start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ meta })}\n\n`));
      },
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          const text = deltaOf(provider, payload);
          if (!text) continue;
          full += text;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ t: text })}\n\n`));
        }
      },
      async flush(controller) {
        const payload = { done: true, at: Date.now(), ...meta, chars: full.length };
        if (onDone) {
          try {
            const extra = await onDone(full);
            if (extra) Object.assign(payload, extra);
          } catch {}
        }
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
      },
    }),
  );
}
