// Cloudflare Worker entry. The JSON API behind the app; the static UI is either
// uploaded to Cloudflare Pages (calling this Worker by URL) or served straight
// from this Worker's ASSETS binding when both are deployed together.
// Runs the same way under `wrangler dev` and under dev/server.mjs.

import { run, status as routerStatus } from './router.js';
import { resolveModel, configured } from './providers.js';
import { CHAT, systemWithContext } from './prompts.js';
import { makeScript, makeCaption, makeIdeas, toShotlist } from './tools.js';
import { memoryFor, newThreadId, messagesFor } from './memory.js';
import {
  uidFrom,
  getProjects,
  getProject,
  saveProject,
  deleteProject,
  newProjectId,
  touchSession,
  STAGES,
  addRender,
} from './store.js';
import { buildDashboard } from './dashboard.js';
import { triggerRender, recentRuns, renderConnected } from './render.js';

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
      await touchSession(env, uid, threadId, message, 2);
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
  const saved = await mem.appendTurn(threadId, 'user', message);
  await mem.appendTurn(threadId, 'assistant', res.text);
  await touchSession(env, uid, threadId, message, (saved.turns || []).length + 1);
  // Say plainly which model actually answered, and why it was not the first
  // choice, so a rate-limited provider is visible instead of silent.
  return json(env, {
    threadId,
    reply: res.text,
    provider: res.provider,
    model: res.model,
    ms: res.ms,
    fell_back: res.attempts.length > 0,
    tried: res.attempts.map((a) => a.provider),
    answered_by: `${res.provider} · ${res.model}`,
  });
}

// --- projects --------------------------------------------------------------

async function handleNewProject(env, request) {
  const body = await readBody(request);
  const uid = uidFrom(request, body);
  const title = String(body.title || '').trim().slice(0, 120);
  if (!title) return json(env, { error: 'اكتب اسم المشروع.' }, 400);
  const project = await saveProject(env, uid, {
    id: newProjectId(),
    title,
    stage: 'idea',
    created: Date.now(),
  });
  return json(env, { project });
}

async function handleProjectAction(env, request, action) {
  const body = await readBody(request);
  const uid = uidFrom(request, body);
  const id = String(body.id || '');
  const project = await getProject(env, uid, id);
  if (!project) return json(env, { error: 'المشروع مش موجود.' }, 404);

  if (action === 'save') {
    const patch = {};
    if (typeof body.title === 'string' && body.title.trim()) patch.title = body.title.trim().slice(0, 120);
    if (body.script && Array.isArray(body.script.shots)) {
      patch.script = body.script;
      patch.shotlist = toShotlist(body.script);
      if (project.stage === 'idea') patch.stage = 'script';
    }
    if (body.caption && typeof body.caption === 'object') patch.caption = body.caption;
    const saved = await saveProject(env, uid, { id, ...patch });
    return json(env, { project: saved });
  }

  if (action === 'script') {
    const script = await makeScript(env, body.topic || project.title, { notes: body.notes });
    const saved = await saveProject(env, uid, {
      id,
      script,
      shotlist: toShotlist(script),
      stage: project.stage === 'idea' ? 'script' : project.stage,
    });
    return json(env, { project: saved, script, provider: script.provider, model: script.model });
  }

  if (action === 'caption') {
    const scriptText = (project.script?.shots || []).map((s) => s.vo).filter(Boolean).join('\n');
    const caption = await makeCaption(env, project.title, scriptText);
    const saved = await saveProject(env, uid, { id, caption });
    return json(env, { project: saved, caption, provider: caption.provider, model: caption.model });
  }

  if (action === 'stage') {
    const stage = String(body.stage || '');
    if (!STAGES.includes(stage)) return json(env, { error: 'مرحلة مش معروفة.' }, 400);
    const saved = await saveProject(env, uid, { id, stage });
    return json(env, { project: saved });
  }

  if (action === 'render') {
    if (!project.script) return json(env, { error: 'مفيش سكريبت لسه — اعمل السكريبت الأول.' }, 409);
    const shotlist = project.shotlist || toShotlist(project.script);
    const res = await triggerRender(env, {
      title: project.title,
      shotlist,
      caption: project.caption?.caption || '',
    });
    if (!res.ok) return json(env, { error: res.message, code: res.code }, res.code === 'not_connected' ? 409 : 502);
    const render = { id: `r_${Date.now().toString(36)}`, project: id, title: project.title, status: 'queued', at: Date.now() };
    await addRender(env, uid, render);
    await saveProject(env, uid, { id, render, stage: 'rendered' });
    return json(env, { render });
  }

  if (action === 'delete') {
    await deleteProject(env, uid, id);
    return json(env, { ok: true });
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
          out.storage = env.MEMORY ? 'kv' : 'memory';
          return json(env, out);
        }
        if (path === '/api/dashboard') {
          const uid = uidFrom(request, {});
          return json(env, await buildDashboard(env, uid, { force_probe: url.searchParams.get('probe') === '1' }));
        }
        if (path === '/api/project/new' && request.method === 'POST') return handleNewProject(env, request);
        if (path === '/api/project/get') {
          const uid = uidFrom(request, {});
          const project = await getProject(env, uid, url.searchParams.get('id') || '');
          if (!project) return json(env, { error: 'مش موجود' }, 404);
          return json(env, { project });
        }
        if (path === '/api/projects') {
          const uid = uidFrom(request, {});
          return json(env, { projects: Object.values(await getProjects(env, uid)) });
        }
        if (path.startsWith('/api/project/') && request.method === 'POST') {
          return handleProjectAction(env, request, path.split('/').filter(Boolean)[2]);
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
