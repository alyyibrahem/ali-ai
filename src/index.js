// Cloudflare Worker entry. The JSON API behind the app; the static UI is either
// uploaded to Cloudflare Pages (calling this Worker by URL) or served straight
// from this Worker's ASSETS binding when both are deployed together.
// Runs the same way under `wrangler dev` and under dev/server.mjs.

import { run, status as routerStatus } from './router.js';
import { openStream, deltaOf } from './stream.js';
import { resolveModel, configured } from './providers.js';
import { CHAT, REASON, systemWithContext, timelineBlock } from './prompts.js';
import { makeScript, makeCaption, makeIdeas, toShotlist } from './tools.js';
import { memoryFor, newThreadId, messagesFor, turnsOf } from './memory.js';
import {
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
import { verificationEnabled, issueCode, confirmCode, needsVerification } from './verify.js';
import { saveAttachment, transcribeAudio, imagesFor } from './attach.js';
import { startVideo, videoStatus, videoFile, listVideos } from './video.js';
import { startAuto, autoStatus, stepAuto, advanceAll } from './auto.js';
import { triggerRender, recentRuns, renderConnected } from './render.js';
import {
  signup,
  findByEmail,
  markVerified,
  login,
  createSession,
  destroySession,
  userFromRequest,
  publicUser,
  accountSummary,
  sessionCookie,
  clearCookie,
  upsertGoogleUser,
  profileFromIdToken,
} from './auth.js';
import { kvStore } from './store.js';
import { createAdminCode, consumeAdminCode, createAdminSession, adminSessionUser, adminCookie } from './admin.js';

function corsHeaders(env) {
  return {
    'access-control-allow-origin': env.APP_ORIGIN || '*',
    'access-control-allow-headers': 'content-type,x-ali-uid',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  };
}

function json(env, data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    // API answers are live state (probe results, run progress): a cached copy
    // makes the dashboard show yesterday's model status.
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...corsHeaders(env),
      ...extra,
    },
  });
}

async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

// "اعمل فيديو عن ..." or /video ... - a request to render, not to chat about it.
function videoIntent(message) {
  const text = String(message || '').trim();
  const cmd = text.match(/^\/(video|reel)\s*([\s\S]*)$/i);
  if (cmd) return { topic: (cmd[2] || '').trim() || text };
  const verb = /(اعمل|اعملي|اعمله|سجّل|سجل|نفّذ|نفذ|طلع|طلّع|رندر|عايز|عاوز|ممكن)/.test(text);
  const noun = /(فيديو|فيديوهات|ريل|ريلز|reel|video)/i.test(text);
  if (!verb || !noun) return null;
  if (/(مبتعملش|مش بتعمل|ليه مش|ازاي)/.test(text)) return null;
  const topic = text
    .replace(/\/(video|reel)/gi, ' ')
    .replace(/(اعمل|اعملي|اعمله|سجّل|سجل|نفّذ|نفذ|طلع|طلّع|رندر|عايز|عاوز|ممكن)/g, ' ')
    .replace(/(فيديو|فيديوهات|ريلز|ريل|reel|video)/gi, ' ')
    .replace(/\b(عن|على|لي|ليا|من فضلك|لو سمحت|دلوقتي)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { topic: topic || text };
}

function command(message) {
  const m = String(message || '').trim();
  const match = m.match(/^\/([a-z_]+)\s*([\s\S]*)$/i);
  if (!match) return null;
  return { name: match[1].toLowerCase(), rest: match[2].trim() };
}

// --- chat ------------------------------------------------------------------

async function handleChat(env, request, uid) {
  const body = await readBody(request);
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
  const history = turnsOf(thread);
  const messages = [...messagesFor(thread), { role: 'user', content: message }];
  const clock = timelineBlock(history);
  let system = `${systemWithContext(CHAT, facts)}\n\n${clock}`;

  // Questions that need working out get a hidden reasoning pass first. Cheap
  // questions skip it, and the reasoning never reaches the visible reply.
  const needsThinking =
    /(ليه|ليه\?|ازاي|إزاي|اشرح|فسر|قارن|خطة|خطط|حلل|أفضل|اختار|قرار|مشكلة|احسب|رتب)/.test(message) ||
    message.length > 160;
  let thought = null;
  if (needsThinking) {
    try {
      const r = await run('reason', env, {
        system: REASON,
        messages: [
          { role: 'user', content: `${clock}\n\nالسؤال: ${message}` },
        ],
      });
      thought = r.text.trim().slice(0, 900);
    } catch {
      thought = null; // reasoning is a bonus, never a reason to fail the reply
    }
  }
  if (thought) {
    system += `\n\nخطة تفكير داخلية (متظهرهاش في الرد ومتتكلمش عنها، استخدمها بس):\n${thought}`;
  }

  const res = await run('chat', env, { system, messages });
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
    thought: Boolean(thought),
    at: Date.now(),
  });
}


// Streaming chat: tokens arrive as they are produced. Reasoning, when it runs,
// is announced first so the wait is visible instead of silent, and it never
// puts reasoning text into the reply.
async function handleChatStream(env, request, uid) {
  const body = await readBody(request);
  const mem = memoryFor(env, uid);
  const message = String(body.message || '').trim();
  if (!message) return json(env, { error: 'اكتب حاجة الأول.' }, 400);
  const threadId = body.threadId || newThreadId();

  const facts = await mem.getFacts();
  const thread = await mem.getThread(threadId);
  const history = turnsOf(thread);
  const images = await imagesFor(env, uid, body.attachments);
  const clock = timelineBlock(history);

  // A video request is work, not a conversation: run it instead of answering
  // "I can't". The chat gets the job id and polls it for the finished mp4.
  const videoAsk = videoIntent(message);
  if (videoAsk) {
    const encoder0 = new TextEncoder();
    const stream0 = new ReadableStream({
      async start(controller) {
        const send = (obj) => controller.enqueue(encoder0.encode(`data: ${JSON.stringify(obj)}\n\n`));
        send({ open: true, threadId, at: Date.now() });
        send({ thinking: true });
        // The script is written by a free model, which takes anywhere from a
        // few seconds to a minute and a half. Say that out loud before the wait
        // starts, and keep the stream warm while it runs: a silent SSE stream
        // reads as a dead chat on a phone and can be cut before the job starts.
        send({ t: 'تمام، بجهّز الفيديو… بكتب السكريبت دلوقتي. الحتة دي بتاخد من نص دقيقة لدقيقة ونص، سيب الشات مفتوح.' });
        const beat = setInterval(() => { try { send({ ping: true, at: Date.now() }); } catch {} }, 7000);
        let job;
        try {
          job = await startVideo(env, uid, videoAsk.topic);
        } finally {
          clearInterval(beat);
        }
        if (!job.ok) {
          send({ t: `مش قادر أبدأ الفيديو: ${job.message}` });
          send({ done: true, at: Date.now() });
          controller.close();
          return;
        }
        send({ t: `تمام، بدأت فيديو «${job.title}».\n\nالتسلسل: سكريبت (${job.shots} مشاهد) → تعليق صوتي مصري → رندر ١٠٨٠×١٩٢٠ على GitHub.\n\nهيظهر هنا في الشات أول ما يخلص، ولو حصلت مشكلة هقولك السبب بالظبط.` });
        send({ video: { id: job.id, title: job.title, status: 'rendering' } });
        send({ done: true, at: Date.now() });
        await mem.appendTurn(threadId, 'user', message);
        await mem.appendTurn(threadId, 'assistant', `فيديو: ${job.title}`);
        await touchSession(env, uid, threadId, message, history.length + 2);
        controller.close();
      },
    });
    return new Response(stream0, {
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        ...corsHeaders(env),
      },
    });
  }
  let system = `${systemWithContext(CHAT, facts)}\n\n${clock}`;
  const messages = [...messagesFor(thread).slice(-8), { role: 'user', content: message }];
  const needsThinking =
    /(ليه|ازاي|إزاي|اشرح|فسر|قارن|خطة|خطط|حلل|أفضل|اختار|قرار|مشكلة|احسب|رتب)/.test(message) ||
    message.length > 200;

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      const t0 = Date.now();
      try {
        send({ open: true, threadId, at: t0 });
        // Same reason as the video branch: a long silent wait for the first
        // token looks like a hung chat. A ping every few seconds keeps the
        // connection open and the client keeps waiting instead of giving up.
        const beat = setInterval(() => { try { send({ ping: true, at: Date.now() }); } catch {} }, 7000);
        if (needsThinking) {
          send({ thinking: true });
          try {
            const r = await run('reason', env, {
              system: REASON,
              messages: [{ role: 'user', content: `${clock}\n\nالسؤال: ${message}` }],
              budget: 9000,
              timeout: 8000,
            });
            system += `\n\nخطة تفكير داخلية (متظهرهاش في الرد، استخدمها بس):\n${r.text.trim().slice(0, 700)}`;
          } catch {}
        }

        const up = await openStream(env, { system, messages, images, maxTokens: 1200, origin: env.APP_ORIGIN });
        send({ meta: { provider: up.provider, model: up.model } });

        const reader = up.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        let full = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const lines = buf.split('\n');
          buf = lines.pop() || '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload || payload === '[DONE]') continue;
            const text = deltaOf(up.provider, payload);
            if (!text) continue;
            full += text;
            send({ t: text });
          }
        }

        await mem.appendTurn(threadId, 'user', message);
        await mem.appendTurn(threadId, 'assistant', full);
        await touchSession(env, uid, threadId, message, history.length + 2);
        send({
          done: true, at: Date.now(), provider: up.provider, model: up.model,
          ms: Date.now() - t0, chars: full.length, fell_back: up.attempts.length > 0,
        });
      } catch (err) {
        send({ error: String(err.message || err), code: err.code || 'stream_error' });
      } finally {
        clearInterval(beat);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      ...corsHeaders(env),
    },
  });
}

// --- projects --------------------------------------------------------------

async function handleNewProject(env, request, uid) {
  const body = await readBody(request);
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

async function handleProjectAction(env, request, action, uid) {
  const body = await readBody(request);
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
      engine: body.engine,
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

// The browser's real origin when a Pages proxy forwarded the request; anything
// else is ignored so the sign-in redirect can never be pointed off-site.
function publicOrigin(request, seen) {
  if (seen && seen.origin) return seen.origin;
  const claimed = request.headers.get('x-onion-origin') || '';
  if (/^https:\/\/[a-z0-9.-]+\.pages\.dev$/.test(claimed)) return claimed;
  return new URL(request.url).origin;
}

// --- routes ----------------------------------------------------------------

export default {
  // Cron: keep whole-video jobs moving while nobody is watching the page.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(advanceAll(env).catch(() => {}));
  },

  async fetch(request, env = {}) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });

    try {
      if (path.startsWith('/api/')) {
        // ---- open: accounts ------------------------------------------------
        // ---- Google sign-in: no domain, no mail service, no code ----------
        if (path === '/api/auth/google/start') {
          if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
            return json(env, { error: 'الدخول بجوجل مش متظبط على السيرفر لسه.', code: 'google_not_configured' }, 503);
          }
          const origin = publicOrigin(request, null);
          const state = crypto.randomUUID().replace(/-/g, '');
          await kvStore(env).put(`oauth:${state}`, { origin, at: Date.now() }, { expirationTtl: 900 });
          const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
          auth.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
          auth.searchParams.set('redirect_uri', `${origin}/api/auth/google/callback`);
          auth.searchParams.set('response_type', 'code');
          auth.searchParams.set('scope', 'openid email profile');
          auth.searchParams.set('state', state);
          auth.searchParams.set('prompt', 'select_account');
          return Response.redirect(auth.toString(), 302);
        }

        if (path === '/api/auth/google/callback') {
          const code = url.searchParams.get('code') || '';
          const state = url.searchParams.get('state') || '';
          const seen = state ? await kvStore(env).get(`oauth:${state}`) : null;
          const origin = publicOrigin(request, seen);
          const back = (why) => new Response(null, {
            status: 302,
            headers: { location: `${origin}/?auth_error=${encodeURIComponent(why)}` },
          });
          if (!seen || !code) return back('state');
          await kvStore(env).delete(`oauth:${state}`);
          const form = new URLSearchParams({
            code,
            client_id: env.GOOGLE_CLIENT_ID,
            client_secret: env.GOOGLE_CLIENT_SECRET,
            redirect_uri: `${origin}/api/auth/google/callback`,
            grant_type: 'authorization_code',
          });
          let token;
          try {
            const tr = await fetch('https://oauth2.googleapis.com/token', {
              method: 'POST',
              headers: { 'content-type': 'application/x-www-form-urlencoded' },
              body: form.toString(),
            });
            if (!tr.ok) return back('token');
            token = await tr.json();
          } catch {
            return back('token');
          }
          const profile = profileFromIdToken(token.id_token, env.GOOGLE_CLIENT_ID);
          if (!profile) return back('profile');
          const user = await upsertGoogleUser(env, profile);
          const session = await createSession(env, user.id);
          return new Response(null, {
            status: 302,
            headers: { location: `${origin}/`, 'set-cookie': sessionCookie(session) },
          });
        }

        if (path === '/api/auth/signup' && request.method === 'POST') {
          const body = await readBody(request);
          const res = await signup(env, body.email, body.password);
          if (res.error) return json(env, { error: res.error, code: res.code }, 400);
          if (needsVerification(env, res.user)) {
            // No session yet: the account exists, the code is on its way, and
            // nothing opens until it is entered.
            const sent = await issueCode(env, res.user);
            return json(env, {
              pending: true,
              email: res.user.email,
              sent: Boolean(sent.ok),
              wait: sent.wait || null,
              error: sent.ok ? undefined : sent.error,
            });
          }
          const token = await createSession(env, res.user.id);
          return json(env, { user: publicUser(res.user) }, 200, { 'set-cookie': sessionCookie(token) });
        }
        if (path === '/api/auth/verify' && request.method === 'POST') {
          const body = await readBody(request);
          const account = await findByEmail(env, body.email);
          if (!account) return json(env, { error: 'مفيش حساب بالإيميل ده.', code: 'no_account' }, 404);
          const done = await confirmCode(env, account, body.code);
          if (done.error) return json(env, { error: done.error, code: done.code }, 400);
          const fresh = await markVerified(env, account.id);
          const token = await createSession(env, account.id);
          return json(env, { user: publicUser(fresh) }, 200, { 'set-cookie': sessionCookie(token) });
        }
        if (path === '/api/auth/resend' && request.method === 'POST') {
          const body = await readBody(request);
          const account = await findByEmail(env, body.email);
          if (!account) return json(env, { error: 'مفيش حساب بالإيميل ده.', code: 'no_account' }, 404);
          if (!needsVerification(env, account)) {
            return json(env, { error: 'الحساب ده مفعّل بالفعل. ادخل عادي.', code: 'already' }, 400);
          }
          const sent = await issueCode(env, account);
          if (!sent.ok) return json(env, { error: sent.error, code: sent.code, wait: sent.wait || null }, 400);
          return json(env, { sent: true, expires: sent.expires });
        }
        if (path === '/api/auth/login' && request.method === 'POST') {
          const body = await readBody(request);
          const res = await login(env, body.email, body.password);
          if (res.error) return json(env, { error: res.error, code: res.code }, 401);
          if (needsVerification(env, res.user)) {
            const sent = await issueCode(env, res.user);
            return json(env, {
              error: 'الحساب ده لسه مش مفعّل. بص على إيميلك وهتلاقي كود التفعيل.',
              code: 'unverified',
              pending: true,
              email: res.user.email,
              sent: Boolean(sent.ok),
            }, 403);
          }
          const token = await createSession(env, res.user.id);
          return json(env, { user: publicUser(res.user) }, 200, { 'set-cookie': sessionCookie(token) });
        }
        if (path === '/api/auth/logout' && request.method === 'POST') {
          const cookie = request.headers.get('cookie') || '';
          const m = cookie.match(/onion_session=([^;]+)/);
          if (m) await destroySession(env, m[1]);
          return json(env, { ok: true }, 200, { 'set-cookie': clearCookie() });
        }
        if (path === '/api/auth/me') {
          const user = await userFromRequest(env, request);
          return json(env, { user: publicUser(user) });
        }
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
          // The sign-in screen reads this: with activation on, it says a code
          // is coming instead of promising an instant account.
          out.verify_emails = verificationEnabled(env);
          return json(env, out);
        }

        // ---- everything below needs a signed-in user -----------------------
        const user = await userFromRequest(env, request);
        if (!user) return json(env, { error: 'محتاج تسجيل دخول الأول.', code: 'unauthorized' }, 401);
        const uid = user.id;

        if (path === '/api/dashboard') {
          return json(env, await buildDashboard(env, uid, { force_probe: url.searchParams.get('probe') === '1', owner: Boolean(user.owner) }));
        }
        if (path === '/api/attach' && request.method === 'POST') {
          const saved = await saveAttachment(env, uid, request);
          if (saved.error) return json(env, { error: saved.error, code: saved.code }, 400);
          return json(env, saved);
        }
        if (path === '/api/transcribe' && request.method === 'POST') {
          const t = await transcribeAudio(env, request);
          if (t.error) return json(env, { error: t.error, code: t.code }, 400);
          return json(env, t);
        }
        if (path === '/api/video/start' && request.method === 'POST') {
          const body = await readBody(request);
          const started = await startVideo(env, uid, body.topic || body.message || '');
          if (!started.ok) return json(env, { error: started.message, code: started.code }, 400);
          return json(env, started);
        }
        if (path === '/api/project/auto' && request.method === 'POST') {
          const body = await readBody(request);
          const started = await startAuto(env, uid, body.id);
          if (!started.ok) return json(env, { error: started.message }, 400);
          return json(env, started);
        }
        if (path === '/api/project/auto') {
          const id = url.searchParams.get('id') || '';
          // Every poll also pushes the pipeline one step, so it moves even
          // without the cron tick.
          await stepAuto(env, uid, id);
          return json(env, await autoStatus(env, uid, id));
        }
        if (path === '/api/video/list') {
          return json(env, { videos: await listVideos(env, uid) });
        }
        if (path === '/api/video/status') {
          const id = url.searchParams.get('id') || '';
          const st = await videoStatus(env, uid, id);
          return json(env, st, st.status === 'failed' ? 200 : 200);
        }
        if (path === '/api/video/file') {
          const id = url.searchParams.get('id') || '';
          const file = await videoFile(env, uid, id);
          if (!file) return json(env, { error: 'مفيش ملف بالرقم ده.' }, 404);
          return new Response(file.bytes, {
            headers: {
              'content-type': 'video/mp4',
              'content-length': String(file.bytes.length),
              'content-disposition': `inline; filename="${file.name.replace(/[^\w.-]/g, '_')}"`,
              'cache-control': 'private, max-age=3600',
              ...corsHeaders(env),
            },
          });
        }
        if (path === '/api/project/new' && request.method === 'POST') return handleNewProject(env, request, uid);
        if (path === '/api/project/get') {
          const project = await getProject(env, uid, url.searchParams.get('id') || '');
          if (!project) return json(env, { error: 'مش موجود' }, 404);
          return json(env, { project });
        }
        if (path === '/api/projects') {
          return json(env, { projects: Object.values(await getProjects(env, uid)) });
        }
        if (path.startsWith('/api/project/') && request.method === 'POST') {
          return handleProjectAction(env, request, path.split('/').filter(Boolean)[2], uid);
        }
        // ---- registrations list: code-gated, never inside the dashboard ----
        const listAccounts = async () => {
          const store = kvStore(env);
          let ids = (await store.get('users:index')) || [];
          if (!ids.length && env.MEMORY && typeof env.MEMORY.list === 'function') {
            // Backfill once for accounts created before the index existed.
            const listed = await env.MEMORY.list({ prefix: 'user:' });
            ids = listed.keys.map((k) => String(k.name).replace(/^user:/, ''));
            if (ids.length) await store.put('users:index', ids);
          }
          const rows = [];
          for (const id of ids) {
            const u = await store.get(`user:${id}`);
            if (!u) continue;
            const sessions = (await store.get(`u:${id}:sessions`)) || {};
            const list = Object.values(sessions);
            rows.push(
              accountSummary(u, {
                sessions: list.length,
                messages: list.reduce((a, s) => a + (s.turns || 0), 0),
                last_activity: list.reduce((a, s) => Math.max(a, s.last_at || 0), 0) || null,
              }),
            );
          }
          rows.sort((a, b) => (b.created || 0) - (a.created || 0));
          return rows;
        };

        if (path === '/api/admin/request' && request.method === 'POST') {
          if (!user.owner) return json(env, { error: 'مش متاح.' }, 403);
          const { code, expires } = await createAdminCode(env, user.id);
          return json(env, { code, expires });
        }

        if (path === '/api/admin/unlock' && request.method === 'POST') {
          const body = await readBody(request);
          const res = await consumeAdminCode(env, body.code);
          if (res.error) return json(env, { error: res.error, code: res.code }, 401);
          const token = await createAdminSession(env, res.userId);
          return json(env, { users: await listAccounts() }, 200, { 'set-cookie': adminCookie(token) });
        }

        if (path === '/api/admin/users') {
          // The owner of the install is the admin: their own signed-in session
          // is enough. The one-time code stays for anyone else.
          if (!user.owner) {
            const adminUser = await adminSessionUser(env, request);
            if (!adminUser) return json(env, { error: 'محتاج كود دخول.', code: 'admin_locked' }, 401);
          }
          return json(env, { users: await listAccounts() });
        }

        if (path === '/api/renders') {
          const runs = await recentRuns(env);
          return json(env, { ...runs, connected: renderConnected(env) });
        }
        if (path === '/api/chat/stream' && request.method === 'POST') return handleChatStream(env, request, uid);
        if (path === '/api/chat' && request.method === 'POST') return handleChat(env, request, uid);
        if (path === '/api/thread') {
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
