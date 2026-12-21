// The whole-video pipeline behind one button: script -> caption -> render.
// State lives in KV, so it keeps moving on the cron even when the page is
// closed, and a failed step resumes from where it stopped.

import { kvStore, getProject, saveProject } from './store.js';
import { makeScript, makeCaption } from './tools.js';
import { startVideo, videoStatus } from './video.js';

const RUNNING = 'auto:running';
const recKey = (uid, pid) => `u:${uid}:auto:${pid}`;

const STAGE_TEXT = {
  script: 'بيعمل السكريبت…',
  caption: 'بيكتب الكابشن…',
  render: 'بيرندر الفيديو…',
  done: 'خلص',
  failed: 'وقفت',
};

export async function startAuto(env, uid, pid) {
  const project = await getProject(env, uid, pid);
  if (!project) return { ok: false, message: 'مفيش مشروع بالرقم ده.' };
  const store = kvStore(env);
  const prev = await store.get(recKey(uid, pid));
  // Resume where it stopped instead of starting over.
  const stage = prev && prev.stage === 'failed' ? (prev.failedStage || 'script') : (prev && prev.stage !== 'done' ? prev.stage : 'script');
  const rec = {
    pid, uid, stage,
    startedAt: (prev && prev.startedAt) || Date.now(),
    updated: Date.now(),
    videoId: prev && prev.videoId,
    error: null,
  };
  await store.put(recKey(uid, pid), rec);
  const idx = (await store.get(RUNNING)) || [];
  if (!idx.some((x) => x.uid === uid && x.pid === pid)) idx.push({ uid, pid });
  await store.put(RUNNING, idx);
  return { ok: true, ...rec };
}

export async function autoStatus(env, uid, pid) {
  const rec = await kvStore(env).get(recKey(uid, pid));
  if (!rec) return { ok: false, stage: 'idle' };
  let videoUrl = null;
  if (rec.videoId) {
    const st = await videoStatus(env, uid, rec.videoId);
    if (st.status === 'ready') videoUrl = st.url;
    if (st.status === 'failed' && rec.stage !== 'failed') {
      rec.stage = 'failed';
      rec.failedStage = 'render';
      rec.error = st.message;
      await kvStore(env).put(recKey(uid, pid), rec);
    }
  }
  const elapsed = Math.round((Date.now() - rec.startedAt) / 1000);
  const remaining = Math.max(0, 150 - elapsed);
  return {
    ok: true,
    stage: rec.stage,
    label: STAGE_TEXT[rec.stage] || rec.stage,
    error: rec.error || null,
    videoUrl,
    remaining,
    elapsed,
  };
}

export async function stepAuto(env, uid, pid) {
  const store = kvStore(env);
  const rec = await store.get(recKey(uid, pid));
  if (!rec || rec.stage === 'done' || rec.stage === 'failed') return rec;
  const project = await getProject(env, uid, pid);
  if (!project) {
    rec.stage = 'failed';
    rec.error = 'المشروع اتشال.';
    await store.put(recKey(uid, pid), rec);
    return rec;
  }
  try {
    if (rec.stage === 'script') {
      if (!project.script || !(project.script.shots || []).length) {
        const script = await makeScript(env, project.title);
        await saveProject(env, uid, { id: pid, script, stage: 'script' });
      }
      rec.stage = 'caption';
    } else if (rec.stage === 'caption') {
      if (!project.caption || !project.caption.caption) {
        const caption = await makeCaption(env, project.title);
        await saveProject(env, uid, { id: pid, caption });
      }
      rec.stage = 'render';
    } else if (rec.stage === 'render') {
      if (!rec.videoId) {
        const job = await startVideo(env, uid, project.title);
        if (!job.ok) throw new Error(job.message || 'الرندر مبدأش.');
        rec.videoId = job.id;
        await store.put(recKey(uid, pid), { ...rec, updated: Date.now() });
        return rec;
      }
      const st = await videoStatus(env, uid, rec.videoId);
      if (st.status === 'ready') {
        rec.stage = 'done';
        await saveProject(env, uid, { id: pid, stage: 'rendered', render: { status: 'done', url: st.url, at: Date.now() } });
      } else if (st.status === 'failed') {
        throw new Error(st.message || 'الرندر فشل.');
      }
    }
    rec.updated = Date.now();
    await store.put(recKey(uid, pid), rec);
    return rec;
  } catch (err) {
    rec.stage = 'failed';
    rec.failedStage = rec.stage === 'failed' ? rec.failedStage || 'script' : rec.stage;
    rec.error = String(err.message || err).slice(0, 200);
    rec.updated = Date.now();
    await store.put(recKey(uid, pid), rec);
    return rec;
  }
}

// Called from the cron: push every running project one step forward.
export async function advanceAll(env) {
  const store = kvStore(env);
  const idx = (await store.get(RUNNING)) || [];
  if (!idx.length) return { stepped: 0 };
  const keep = [];
  let stepped = 0;
  for (const item of idx.slice(0, 20)) {
    const rec = await stepAuto(env, item.uid, item.pid);
    stepped += 1;
    if (rec && rec.stage !== 'done' && rec.stage !== 'failed') keep.push(item);
  }
  await store.put(RUNNING, keep);
  return { stepped, left: keep.length };
}
