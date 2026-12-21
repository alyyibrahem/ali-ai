// Cloudflare Worker entry. Serves the JSON API behind the app; the static UI is
// either uploaded to Cloudflare Pages (which calls this Worker by URL) or served
// straight from this Worker's ASSETS binding when both are deployed together.
// Runs the same way under `wrangler dev` and under dev/server.mjs.

import { run, status as routerStatus } from './router.js';
import { resolveModel, configured } from './providers.js';
import { CHAT, systemWithContext } from './prompts.js';
import { makeScript, makeCaption, makeIdeas, toShotlist } from './tools.js';
import { memoryFor, newThreadId, messagesFor } from './memory.js';
import {
  uidFrom,
  getVideos,
  saveVideo,
  getVideo,
  getPage,
  setPage,
  STAGES,
  addRender,
  updateRender,
} from './store.js';
import { buildDashboard } from './dashboard.js';
import { triggerRender, recentRuns, renderConnected } from './render.js';
import BANK from './bank.js';

function corsHeaders(env) {
  return {
    'access-control-allow-origin': env.APP_ORIGIN || '*',
    'access-control-allow-headers': 'content-type,x-ali-uid',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  };
}

function json(env, data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...corsHeaders(env) },
  });
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

function command(message) {
  const m = String(message || '').trim();
  const match = m.match(/^\/([a-z_]+)\s*([\s\S]*)$/i);
  if (!match) return null;
  return { name: match[1].toLowerCase(), rest: match[2].trim() };
}

// --- chat ------------------------------------------------------------------

async function handleChat(env, request) {
  const body = await readBody(request);
  const uid = uidFrom(request, body);
  const mem = memoryFor(env, uid);
  const message = String(body.message || '').trim();
  if (!message) return json(env, { error: 'اكتب حاجة الأول.' }, 400);
  const threadId = body.threadId || newThreadId();
  const cmd = command(message);

  if (cmd) {
    if (cmd.name === 'new') {
      await mem.clearThread(threadId);
      return json(env, { threadId, reply: 'شات جديد.', provider: 'app', model: 'app' });
    }
    if (cmd.name === 'remember') {
      const facts = await mem.addFact(cmd.rest);
      return json(env, { threadId, reply: `حفظت: ${cmd.rest}`, facts, provider: 'app', model: 'app' });
    }
    if (cmd.name === 'facts') {
      const facts = await mem.getFacts();
      return json(env, {
        threadId,
        reply: facts.length ? facts.map((f, i) => `${i + 1}. ${f}`).join('\n') : 'مفيش حاجة محفوظة لسه.',
        provider: 'app',
        model: 'app',
      });
    }
    if (cmd.name === 'forget') {
      const facts = await mem.forgetFact(cmd.rest);
      return json(env, { threadId, reply: 'اتشالت.', facts, provider: 'app', model: 'app' });
    }
    if (cmd.name === 'script') {
      if (!cmd.rest) return json(env, { error: 'اكتب الموضوع بعد الأمر: /script موضوع' }, 400);
      const script = await makeScript(env, cmd.rest);
      const shotlist = toShotlist(script);
      await mem.appendTurn(threadId, 'user', message);
      await mem.appendTurn(threadId, 'assistant', `سكريبت: ${script.title}`);
      return json(env, {
        threadId,
        kind: 'script',
        script,
        shotlist,
        provider: script.provider,
        model: script.model,
        ms: script.ms,
      });
    }
    if (cmd.name === 'caption') {
      if (!cmd.rest) return json(env, { error: 'اكتب الموضوع بعد الأمر: /caption موضوع' }, 400);
      const cap = await makeCaption(env, cmd.rest);
      return json(env, { threadId, kind: 'caption', caption: cap, provider: cap.provider, model: cap.model });
    }
    if (cmd.name === 'ideas') {
      const n = Math.max(1, Math.min(15, parseInt(cmd.rest, 10) || 5));
      const ideas = await makeIdeas(env, n);
      return json(env, { threadId, kind: 'ideas', ideas, provider: ideas.provider, model: ideas.model });
    }
    return json(env, { error: `أمر مش معروف: /${cmd.name}` }, 400);
  }

  const facts = await mem.getFacts();
  const thread = await mem.getThread(threadId);
  const messages = [...messagesFor(thread), { role: 'user', content: message }];
  const res = await run('chat', env, { system: systemWithContext(CHAT, facts), messages });
  await mem.appendTurn(threadId, 'user', message);
  await mem.appendTurn(threadId, 'assistant', res.text);
  return json(env, {
    threadId,
    reply: res.text,
    provider: res.provider,
    model: res.model,
    ms: res.ms,
    fell_back: res.attempts.length > 0,
  });
}

// --- video pipeline --------------------------------------------------------

async function handleNext(env, request) {
  const body = await readBody(request);
  const uid = uidFrom(request, body);
  const videos = await getVideos(env, uid);
  const taken = new Set(Object.values(videos).map((v) => v.n));
  const topic = BANK.find((t) => !taken.has(t.n));
  if (!topic) return json(env, { error: 'خلصت الـ٣٠ موضوع كلهم.' }, 409);
  const video = await saveVideo(env, uid, {
    n: topic.n,
    title: topic.title,
    hook: topic.hook,
    stage: 'idea',
    taken_at: Date.now(),
  });
  return json(env, { video });
}

async function handleVideoAction(env, request, action) {
  const body = await readBody(request);
  const uid = uidFrom(request, body);
  const n = Number(body.n);
  const video = await getVideo(env, uid, n);
  if (!video) return json(env, { error: 'الفيديو ده مش موجود في البنك.' }, 404);

  if (action === 'script') {
    const script = await makeScript(env, body.topic || video.title, { notes: body.notes });
    const saved = await saveVideo(env, uid, {
      n,
      title: video.title,
      script,
      shotlist: toShotlist(script),
      stage: video.stage === 'idea' ? 'script' : video.stage,
      scripted_at: Date.now(),
    });
    return json(env, { video: saved, script, provider: script.provider, model: script.model });
  }

  if (action === 'caption') {
    const scriptText = (video.script?.shots || []).map((s) => s.vo).filter(Boolean).join('\n');
    const caption = await makeCaption(env, video.title, scriptText);
    const saved = await saveVideo(env, uid, { n, caption, captioned_at: Date.now() });
    return json(env, { video: saved, caption, provider: caption.provider, model: caption.model });
  }

  if (action === 'save') {
    const patch = {};
    if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0, 120);
    if (body.script && Array.isArray(body.script.shots)) {
      patch.script = body.script;
      patch.shotlist = toShotlist(body.script);
      if (video.stage === 'idea') patch.stage = 'script';
    }
    if (body.caption && typeof body.caption === 'object') patch.caption = body.caption;
    const saved = await saveVideo(env, uid, { n, ...patch });
    return json(env, { video: saved });
  }

  if (action === 'stage') {
    const stage = String(body.stage || '');
    if (!STAGES.includes(stage)) return json(env, { error: 'مرحلة مش معروفة.' }, 400);
    const saved = await saveVideo(env, uid, {
      n,
      stage,
      ...(stage === 'posted' ? { posted_at: Date.now() } : {}),
    });
    return json(env, { video: saved });
  }

  if (action === 'render') {
    if (!video.script) return json(env, { error: 'مفيش سكريبت لسه — اعمل السكريبت الأول.' }, 409);
    const shotlist = video.shotlist || toShotlist(video.script);
    const res = await triggerRender(env, {
      title: video.title,
      shotlist,
      caption: video.caption?.caption || '',
    });
    if (!res.ok) return json(env, { error: res.message, code: res.code }, res.code === 'not_connected' ? 409 : 502);
    const render = { id: `r_${Date.now().toString(36)}`, n, status: 'queued', at: Date.now() };
    await addRender(env, uid, render);
    await saveVideo(env, uid, { n, render });
    return json(env, { render });
  }

  return json(env, { error: 'action مش معروف' }, 400);
}

// --- routes ----------------------------------------------------------------

export default {
  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });

    try {
      if (path.startsWith('/api/')) {
        if (path === '/api/health') {
          const out = { ok: false, providers: routerStatus(env), models: {} };
          for (const p of configured(env)) {
            try {
              out.models[p] = await resolveModel(env, p);
            } catch (err) {
              out.models[p] = `error: ${String(err.message || err).slice(0, 120)}`;
            }
          }
          out.ok = Object.values(out.providers).some((p) => p.configured);
          out.render_connected = renderConnected(env);
          out.bank_size = BANK.length;
          return json(env, out);
        }
        if (path === '/api/bank') return json(env, { topics: BANK });
        if (path === '/api/dashboard') {
          const uid = uidFrom(request, {});
          const dash = await buildDashboard(env, uid, { force_probe: url.searchParams.get('probe') === '1' });
          return json(env, dash);
        }
        if (path === '/api/page' && request.method === 'POST') {
          const body = await readBody(request);
          const uid = uidFrom(request, body);
          const page = await setPage(env, uid, {
            ...(body.handle ? { handle: String(body.handle).replace(/^@/, '').slice(0, 40) } : {}),
            ...(body.name ? { name: String(body.name).slice(0, 80) } : {}),
          });
          return json(env, { page });
        }
        if (path === '/api/video/next' && request.method === 'POST') return handleNext(env, request);
        if (path === '/api/video/get') {
          const uid = uidFrom(request, {});
          const video = await getVideo(env, uid, Number(url.searchParams.get('n')));
          if (!video) return json(env, { error: 'مش موجود' }, 404);
          return json(env, { video });
        }
        if (path.startsWith('/api/video/') && request.method === 'POST') {
          const parts = path.split('/').filter(Boolean); // api video <action>
          return handleVideoAction(env, request, parts[2]);
        }
        if (path === '/api/renders') {
          const uid = uidFrom(request, {});
          const runs = await recentRuns(env);
          return json(env, { ...runs, connected: renderConnected(env) });
        }
        if (path === '/api/chat' && request.method === 'POST') return handleChat(env, request);
        if (path === '/api/thread') {
          const uid = uidFrom(request, {});
          const mem = memoryFor(env, uid);
          return json(env, await mem.getThread(url.searchParams.get('id') || ''));
        }
        return json(env, { error: 'not found' }, 404);
      }

      if (env.ASSETS && typeof env.ASSETS.fetch === 'function') return env.ASSETS.fetch(request);
      return new Response('static assets not bound; deploy the UI on Cloudflare Pages', {
        status: 500,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    } catch (err) {
      return json(env, { error: String(err.message || err), code: err.code || 'error' }, 500);
    }
  },
};
