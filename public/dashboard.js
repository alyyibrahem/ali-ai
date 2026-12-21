// The dashboard: real state from /api/dashboard, one-click actions.
// Nothing here is a mock number; if a section has no data it says so.

const API = (window.API_BASE || '') + '';
const UID = window.ALI_UID || 'ali';

const $ = (id) => document.getElementById(id);
let dash = null;
let filter = null;

function api(path, opts = {}) {
  return fetch(API + path, {
    ...opts,
    headers: {
      'content-type': 'application/json',
      'x-ali-uid': UID,
      ...(opts.headers || {}),
    },
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  });
}

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return 'النهاردة';
  if (days === 1) return 'امبارح';
  if (days < 7) return `من ${days} يوم`;
  return d.toISOString().slice(0, 10);
}

const STAGE_LABEL = { idea: 'فكرة', script: 'سكريبت', rendered: 'اتعمل', posted: 'اتنشر' };

function renderPage(p) {
  $('page-name').textContent = p.name || '—';
  $('page-link').href = `https://www.instagram.com/${(p.handle || '').replace(/^@/, '')}/`;
  $('page-link').textContent = '@' + (p.handle || '—');
  $('stat-posted').textContent = p.posted;
  $('stat-streak').textContent = p.streak_days;
  $('stat-last').textContent = fmtDate(p.last_post_at);
}

function renderBank(b) {
  $('bank-count').textContent = `${b.started} من ${b.total}`;
  $('bank-bar').style.width = `${Math.round((b.started / b.total) * 100)}%`;
  if (b.next) {
    $('next-title').textContent = `${b.next.n}. ${b.next.title}`;
    $('next-hook').textContent = b.next.hook || '';
    $('next-btn').disabled = false;
    $('next-btn').textContent = 'خد الموضوع اللي بعده';
  } else {
    $('next-title').textContent = 'خلصت الـ٣٠ كلهم';
    $('next-hook').textContent = '';
    $('next-btn').disabled = true;
  }
}

function renderStages(p) {
  for (const s of ['idea', 'script', 'rendered', 'posted']) {
    $('st-' + s).textContent = p[s] || 0;
  }
  document.querySelectorAll('.stage').forEach((b) => {
    b.classList.toggle('on', filter === b.dataset.stage);
  });
  $('videos-filter').textContent = filter ? `مفلتر: ${STAGE_LABEL[filter]}` : '';
}

function renderModels(models) {
  const box = $('models-list');
  box.innerHTML = '';
  for (const m of models) {
    const row = document.createElement('div');
    row.className = 'model-row';
    const dot = document.createElement('i');
    dot.className = 'live ' + (!m.configured ? 'off' : m.live ? 'ok' : 'bad');
    const name = document.createElement('span');
    name.className = 'm-name';
    name.textContent = m.provider;
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    detail.textContent = !m.configured
      ? 'مفيش مفتاح'
      : m.live
        ? `${m.model} · ${m.ms}ms`
        : `مش بيرد${m.error ? ' · ' + m.error.slice(0, 40) : ''}`;
    row.append(dot, name, detail);
    box.appendChild(row);
  }
}

function renderRenders(r) {
  const box = $('renders-list');
  box.innerHTML = '';
  if (!r.connected) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'مش متوصل بـ GitHub لسه. لما الريبو يتربط، الرندرات هتظهر هنا.';
    box.appendChild(p);
    return;
  }
  const rows = [...r.running, ...r.failed];
  if (!rows.length) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'مفيش رندر شغال ولا فاشل دلوقتي.';
    box.appendChild(p);
    return;
  }
  for (const x of rows) {
    const row = document.createElement('div');
    row.className = 'model-row';
    const dot = document.createElement('i');
    dot.className = 'live ' + (x.status === 'failed' ? 'bad' : 'ok');
    const name = document.createElement('span');
    name.className = 'm-name';
    name.textContent = `#${x.n}`;
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    detail.textContent = x.status;
    row.append(dot, name, detail);
    box.appendChild(row);
  }
}

function videoRow(v) {
  const row = document.createElement('div');
  row.className = 'vrow';
  const n = document.createElement('div');
  n.className = 'vnum';
  n.textContent = v.n;
  const mid = document.createElement('div');
  mid.className = 'vmid';
  const t = document.createElement('div');
  t.className = 'vtitle';
  t.textContent = v.title;
  const meta = document.createElement('div');
  meta.className = 'vmeta';
  meta.textContent = `${STAGE_LABEL[v.stage] || v.stage} · ${fmtDate(v.updated)}`;
  mid.append(t, meta);
  const acts = document.createElement('div');
  acts.className = 'vacts';

  const mk = (label, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (cls) b.className = cls;
    b.onclick = fn;
    acts.appendChild(b);
  };

  mk('افتح', () => openVideo(v), 'small');
  mk(v.has_script ? 'سكريبت ✓' : 'سكريبت', () => doScript(v), 'small');
  mk(v.has_caption ? 'كابشن ✓' : 'كابشن', () => doCaption(v), 'small');
  mk('رندر', () => doRender(v), 'small');
  mk('اتنشر', () => doStage(v, 'posted'), 'small');

  row.append(n, mid, acts);
  return row;
}

function renderVideos(videos) {
  const box = $('videos-list');
  box.innerHTML = '';
  const list = filter ? videos.filter((v) => v.stage === filter) : videos;
  if (!list.length) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = filter ? 'مفيش فيديوهات في المرحلة دي.' : 'لسه مبدأتش. دوس «خد الموضوع اللي بعده».';
    box.appendChild(p);
    return;
  }
  for (const v of list) box.appendChild(videoRow(v));
}

function apply(d) {
  dash = d;
  const live = (d.models || []).find((m) => m.live);
  const chip = document.getElementById('model-chip');
  if (chip && live) chip.textContent = live.model;
  renderPage(d.page);
  renderBank(d.bank);
  renderStages(d.pipeline);
  renderModels(d.models);
  renderRenders(d.renders);
  renderVideos(d.videos);
}

async function load(opts = {}) {
  try {
    const d = await api('/api/dashboard' + (opts.probe ? '?probe=1' : ''));
    apply(d);
  } catch (err) {
    $('videos-list').innerHTML = `<div class="empty err">مش قادر أجيب البيانات: ${err.message}</div>`;
  }
}

let toastTimer = null;
function toast(msg, bad) {
  let t = $('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = 'toast'), 3200);
}

async function doNext() {
  const btn = $('next-btn');
  btn.disabled = true;
  btn.textContent = 'بجهز…';
  try {
    const { video } = await api('/api/video/next', { method: 'POST', body: '{}' });
    toast(`خدت: ${video.title}`);
    await load();
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'خد الموضوع اللي بعده';
  }
}

async function doScript(v) {
  toast(`بكتب سكريبت ${v.title}…`);
  try {
    await api('/api/video/script', { method: 'POST', body: JSON.stringify({ n: v.n }) });
    toast('السكريبت جاهز');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doCaption(v) {
  toast('بكتب الكابشن…');
  try {
    await api('/api/video/caption', { method: 'POST', body: JSON.stringify({ n: v.n }) });
    toast('الكابشن جاهز');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doRender(v) {
  try {
    await api('/api/video/render', { method: 'POST', body: JSON.stringify({ n: v.n }) });
    toast('اتبعت للرندر');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doStage(v, stage) {
  try {
    await api('/api/video/stage', { method: 'POST', body: JSON.stringify({ n: v.n, stage }) });
    toast('اتظبط');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}


// ---- video editor ---------------------------------------------------------
const vd = document.getElementById('video-dialog');
let editing = null;

function field(label, value, rows = 2) {
  const wrap = document.createElement('label');
  wrap.className = 'vfield';
  const l = document.createElement('span');
  l.textContent = label;
  const t = document.createElement('textarea');
  t.rows = rows;
  t.value = value || '';
  t.dir = 'auto';
  wrap.append(l, t);
  return { wrap, input: t };
}

async function openVideo(v) {
  try {
    const { video } = await api(`/api/video/get?n=${v.n}`);
    editing = {
      n: video.n,
      title: video.title,
      script: JSON.parse(JSON.stringify(video.script || { shots: [] })),
      caption: { ...(video.caption || {}) },
    };
    $('vd-title').textContent = `${video.n}. ${video.title}`;
    const body = $('vd-body');
    body.innerHTML = '';

    const titleF = field('العنوان', video.title, 1);
    body.appendChild(titleF.wrap);
    titleF.input.addEventListener('input', () => (editing.title = titleF.input.value));

    const hookF = field('الهوك', editing.script.hook, 2);
    body.appendChild(hookF.wrap);
    hookF.input.addEventListener('input', () => (editing.script.hook = hookF.input.value));

    (editing.script.shots || []).forEach((shot, i) => {
      const box = document.createElement('div');
      box.className = 'vshot';
      const label = document.createElement('div');
      label.className = 'vshot-n';
      label.textContent = `مشهد ${i + 1}`;
      box.appendChild(label);
      const vo = field('الكلام اللي بيتقال', shot.vo, 2);
      vo.input.addEventListener('input', () => (shot.vo = vo.input.value));
      const on = field('النص على الشاشة', shot.text, 1);
      on.input.addEventListener('input', () => (shot.text = on.input.value));
      box.append(vo.wrap, on.wrap);
      body.appendChild(box);
    });

    const capF = field('الكابشن', editing.caption.caption, 3);
    body.appendChild(capF.wrap);
    capF.input.addEventListener('input', () => (editing.caption.caption = capF.input.value));

    const tagsF = field('هاشتاجات (مسافة بينهم)', (editing.caption.hashtags || []).join(' '), 1);
    body.appendChild(tagsF.wrap);
    tagsF.input.addEventListener('input', () => {
      editing.caption.hashtags = tagsF.input.value.split(/\s+/).filter(Boolean);
    });

    vd.showModal();
  } catch (err) {
    toast(err.message, true);
  }
}

document.getElementById('vd-close').addEventListener('click', () => vd.close());

document.getElementById('vd-save').addEventListener('click', async () => {
  if (!editing) return;
  try {
    await api('/api/video/save', {
      method: 'POST',
      body: JSON.stringify({ n: editing.n, title: editing.title, script: editing.script, caption: editing.caption }),
    });
    vd.close();
    toast('اتحفظ');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById('vd-render').addEventListener('click', async () => {
  if (!editing) return;
  await doRender({ n: editing.n });
  vd.close();
});

document.getElementById('vd-copy').addEventListener('click', () => {
  if (!editing) return;
  const text = [editing.script.hook, ...(editing.script.shots || []).map((s) => s.vo)]
    .filter(Boolean)
    .join('\n');
  navigator.clipboard.writeText(text).then(() => toast('اتنسخ')).catch(() => toast('مش قادر أنسخ', true));
});

$('next-btn').addEventListener('click', doNext);
$('probe-btn').addEventListener('click', async () => {
  toast('بفحص الموديلات…');
  await load({ probe: true });
  toast('خلص الفحص');
});
document.querySelectorAll('.stage').forEach((b) => {
  b.addEventListener('click', () => {
    filter = filter === b.dataset.stage ? null : b.dataset.stage;
    if (dash) apply(dash);
  });
});

window.addEventListener('ali:show-dash', () => load());
load().then(() => {
  const m = location.hash.match(/^#v(\d+)$/);
  if (m) openVideo({ n: Number(m[1]) });
});
