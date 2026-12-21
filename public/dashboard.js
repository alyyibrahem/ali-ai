// The dashboard: the app's own control panel. Real state from /api/dashboard.
// Nothing is pre-filled — an empty install shows zeros and an empty project list.

const API = window.API_BASE || '';
const UID = window.ALI_UID || 'ali';
const $ = (id) => document.getElementById(id);

let dash = null;
let filter = null;

function api(path, opts = {}) {
  return fetch(API + path, {
    ...opts,
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) {
      window.dispatchEvent(new Event('onion:signed-out'));
      throw new Error('محتاج تسجيل دخول');
    }
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
    return j;
  });
}

function ago(ts) {
  if (!ts) return '—';
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'دلوقتي';
  if (s < 3600) return `من ${Math.floor(s / 60)} دقيقة`;
  if (s < 86400) return `من ${Math.floor(s / 3600)} ساعة`;
  return `من ${Math.floor(s / 86400)} يوم`;
}

const STAGE_LABEL = { idea: 'فكرة', script: 'سكريبت', rendered: 'اتعمل', posted: 'اتنشر' };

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

// --- sections --------------------------------------------------------------

function renderModels(models) {
  const box = $('models-list');
  box.innerHTML = '';
  for (const m of models) {
    const row = document.createElement('div');
    row.className = 'model-row';
    const busy = /429|503|quota|demand/i.test(m.error || '');
    const dot = document.createElement('i');
    dot.className = 'live ' + (!m.configured ? 'off' : m.live ? 'ok' : busy ? 'warn' : 'bad');
    const name = document.createElement('span');
    name.className = 'm-name';
    name.textContent = m.provider;
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    if (!m.configured) detail.textContent = 'مفيش مفتاح';
    else if (m.live) detail.textContent = `${m.model} · ${m.ms}ms`;
    else if (/429|quota/i.test(m.error || '')) detail.textContent = 'خلصت حصته المجانية';
    else if (/503|high demand/i.test(m.error || '')) detail.textContent = 'مشغول دلوقتي';
    else detail.textContent = 'المفتاح موجود ومش بيرد';
    const tag = document.createElement('span');
    tag.className = 'tag ' + (!m.configured ? 'off' : m.live ? 'ok' : busy ? 'warn' : 'bad');
    tag.textContent = !m.configured ? 'مش متضاف' : m.live ? 'شغال' : busy ? 'مشغول دلوقتي' : 'متعطل';
    row.append(dot, name, detail, tag);
    box.appendChild(row);
  }
}

function renderSessions(s) {
  $('sessions-count').textContent = s.count ? `${s.count} جلسة` : '0';
  const box = $('sessions-list');
  box.innerHTML = '';
  if (!s.count) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'مفيش جلسات لسه. أول سؤال في الشات هيظهر هنا.';
    box.appendChild(p);
    return;
  }
  for (const x of s.recent) {
    const row = document.createElement('div');
    row.className = 'model-row';
    const name = document.createElement('span');
    name.className = 'm-name s-name';
    name.textContent = x.preview || '(بدون نص)';
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    detail.textContent = `${x.turns} رسالة · ${ago(x.last_at)}`;
    row.append(name, detail);
    box.appendChild(row);
  }
}

function renderRenders(r) {
  $('renders-state').textContent = r.connected ? 'متوصل' : 'مش متوصل';
  const box = $('renders-list');
  box.innerHTML = '';
  if (!r.connected) {
    const p = document.createElement('div');
    p.className = 'empty';
    p.textContent = 'الرندر مش متوصل بـ GitHub. لما يتربط، كل رندر هيظهر هنا بحالته.';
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
    name.className = 'm-name s-name';
    name.textContent = x.title || x.project || 'رندر';
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    detail.textContent = `${x.status} · ${ago(x.at)}`;
    row.append(dot, name, detail);
    box.appendChild(row);
  }
}

function renderProjects(p) {
  $('projects-count').textContent = p.count ? `${p.count} مشروع` : '0';
  for (const s of ['idea', 'script', 'rendered', 'posted']) $('st-' + s).textContent = p.pipeline[s] || 0;
  document.querySelectorAll('.stage').forEach((b) => b.classList.toggle('on', filter === b.dataset.stage));

  const box = $('videos-list');
  box.innerHTML = '';
  const list = filter ? p.items.filter((x) => x.stage === filter) : p.items;
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = p.count
      ? 'مفيش مشاريع في المرحلة دي.'
      : 'مفيش مشاريع. اكتب اسم فوق ودوس أضف — وكل حاجة من هنا لتحت هتتبني من شغلك انت.';
    box.appendChild(empty);
    return;
  }
  for (const pr of list) box.appendChild(projectRow(pr));
}

function projectRow(p) {
  const row = document.createElement('div');
  row.className = 'vrow';

  const mid = document.createElement('div');
  mid.className = 'vmid';
  const t = document.createElement('div');
  t.className = 'vtitle';
  t.textContent = p.title;
  const meta = document.createElement('div');
  meta.className = 'vmeta';
  meta.textContent = `${STAGE_LABEL[p.stage] || p.stage} · ${ago(p.updated)}`;
  mid.append(t, meta);

  const acts = document.createElement('div');
  acts.className = 'vacts';
  const mk = (label, fn) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'small';
    b.textContent = label;
    b.onclick = fn;
    acts.appendChild(b);
  };
  mk('افتح', () => openProject(p));
  mk(p.has_script ? 'سكريبت ✓' : 'سكريبت', () => doScript(p));
  mk(p.has_caption ? 'كابشن ✓' : 'كابشن', () => doCaption(p));
  mk('رندر', () => doRender(p));

  row.append(mid, acts);
  return row;
}

function apply(d) {
  dash = d;
  // The server says whether this account owns the install; don't depend on
  // window.ONION_USER being set before this module runs.
  revealAdminCard(d.owner ? { owner: true } : window.ONION_USER);
  renderModels(d.models);
  renderSessions(d.sessions);
  renderRenders(d.renders);
  renderProjects(d.projects);
  const live = (d.models || []).find((m) => m.live);
  const chip = $('model-chip');
  if (chip && live) chip.textContent = live.model;
}

async function load(opts = {}) {
  try {
    apply(await api('/api/dashboard' + (opts.probe ? '?probe=1' : '')));
  } catch (err) {
    $('videos-list').innerHTML = `<div class="empty err">مش قادر أجيب البيانات: ${err.message}</div>`;
  }
}




// ---- accounts card: one-time code gate ------------------------------------
const adminCard = document.getElementById('admin-card');
const adminGate = document.getElementById('admin-gate');
const adminForm = document.getElementById('admin-form');
const adminList = document.getElementById('admin-list');
const adminCodeOut = document.getElementById('admin-code-out');
const adminError = document.getElementById('admin-error');

function fmtWhen(ts) {
  if (!ts) return '—';
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', day: 'numeric', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(new Date(ts));
}

function renderAccounts(users) {
  adminList.innerHTML = '';
  document.getElementById('admin-count').textContent = users.length ? `${users.length} حساب` : '0';
  if (!users.length) {
    adminList.innerHTML = '<div class="empty">مفيش حسابات لسه.</div>';
    return;
  }
  for (const u of users) {
    const row = document.createElement('div');
    row.className = 'user-row';
    const email = document.createElement('div');
    email.className = 'u-email';
    email.textContent = u.email;
    const meta = document.createElement('div');
    meta.className = 'u-meta';
    meta.textContent = `سجّل ${fmtWhen(u.created)} · آخر دخول ${fmtWhen(u.last_sign_in)} · ${u.sessions} جلسة · ${u.messages} رسالة · آخر نشاط ${fmtWhen(u.last_activity)}`;
    row.append(email, meta);
    if (u.owner) {
      const badge = document.createElement('span');
      badge.className = 'tag ok';
      badge.textContent = 'صاحب النسخة';
      row.appendChild(badge);
    }
    adminList.appendChild(row);
  }
}

async function requestCode() {
  const btn = document.getElementById('admin-request');
  btn.disabled = true;
  adminError.textContent = '';
  try {
    const data = await api('/api/admin/request', { method: 'POST', body: '{}' });
    const mins = Math.max(1, Math.round((data.expires - Date.now()) / 60000));
    adminCodeOut.innerHTML = '';
    const codeEl = document.createElement('div');
    codeEl.className = 'code';
    codeEl.textContent = data.code;
    const hint = document.createElement('div');
    hint.className = 'note';
    hint.textContent = `مرة واحدة بس، وبينتهي بعد ${mins} دقايق.`;
    adminCodeOut.append(codeEl, hint);
    adminForm.classList.remove('hidden');
    document.getElementById('admin-code').focus();
  } catch (err) {
    adminError.textContent = err.message;
  } finally {
    btn.disabled = false;
  }
}

if (adminForm) {
  adminForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('admin-code').value.trim();
    adminError.textContent = '';
    try {
      const data = await api('/api/admin/unlock', { method: 'POST', body: JSON.stringify({ code }) });
      renderAccounts(data.users || []);
      adminGate.classList.add('hidden');
      adminList.classList.remove('hidden');
    } catch (err) {
      adminError.textContent = err.message;
    }
  });
  document.getElementById('admin-request').addEventListener('click', requestCode);
}

function revealAdminCard(user) {
  if (adminCard && user && user.owner) adminCard.classList.remove('hidden');
}
window.addEventListener('onion:signed-in', (e) => revealAdminCard(e.detail));
if (window.ONION_USER) revealAdminCard(window.ONION_USER);

// --- actions ---------------------------------------------------------------

async function createProject(title) {
  try {
    await api('/api/project/new', { method: 'POST', body: JSON.stringify({ title }) });
    toast('اتضاف');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doScript(p) {
  toast(`بكتب سكريبت ${p.title}…`);
  try {
    await api('/api/project/script', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    toast('السكريبت جاهز');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doCaption(p) {
  toast('بكتب الكابشن…');
  try {
    await api('/api/project/caption', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    toast('الكابشن جاهز');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doRender(p) {
  try {
    await api('/api/project/render', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    toast('اتبعت للرندر');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

async function doStage(p, stage) {
  try {
    await api('/api/project/stage', { method: 'POST', body: JSON.stringify({ id: p.id, stage }) });
    await load();
  } catch (err) {
    toast(err.message, true);
  }
}

// --- project editor --------------------------------------------------------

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

async function openProject(p) {
  try {
    const { project } = await api(`/api/project/get?id=${encodeURIComponent(p.id)}`);
    editing = {
      id: project.id,
      title: project.title,
      script: JSON.parse(JSON.stringify(project.script || { shots: [] })),
      caption: { ...(project.caption || {}) },
    };
    $('vd-title').textContent = project.title;
    const body = $('vd-body');
    body.innerHTML = '';

    const titleF = field('اسم المشروع', project.title, 1);
    body.appendChild(titleF.wrap);
    titleF.input.addEventListener('input', () => (editing.title = titleF.input.value));

    if (!(editing.script.shots || []).length) {
      const note = document.createElement('div');
      note.className = 'empty';
      note.textContent = 'مفيش سكريبت لسه — اقفله ودوس «سكريبت» على الصف، أو اكتب المشاهد هنا وأنا أحفظها.';
      body.appendChild(note);
    }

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

$('vd-close').addEventListener('click', () => vd.close());

$('vd-save').addEventListener('click', async () => {
  if (!editing) return;
  try {
    await api('/api/project/save', {
      method: 'POST',
      body: JSON.stringify({
        id: editing.id,
        title: editing.title,
        script: editing.script,
        caption: editing.caption,
      }),
    });
    vd.close();
    toast('اتحفظ');
    await load();
  } catch (err) {
    toast(err.message, true);
  }
});

$('vd-render').addEventListener('click', async () => {
  if (!editing) return;
  await doRender({ id: editing.id, title: editing.title });
  vd.close();
});

$('vd-copy').addEventListener('click', () => {
  if (!editing) return;
  const text = [editing.script.hook, ...(editing.script.shots || []).map((s) => s.vo)]
    .filter(Boolean)
    .join('\n');
  navigator.clipboard.writeText(text).then(() => toast('اتنسخ')).catch(() => toast('مش قادر أنسخ', true));
});

// --- wiring ----------------------------------------------------------------

$('new-project').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = $('new-title');
  const title = input.value.trim();
  if (!title) return;
  input.value = '';
  createProject(title);
});

$('probe-btn').addEventListener('click', async () => {
  toast('بفحص الموديلات…');
  await load({ probe: true });
  toast('خلص الفحص');
});

document.querySelectorAll('.stage').forEach((b) => {
  b.addEventListener('click', () => {
    filter = filter === b.dataset.stage ? null : b.dataset.stage;
    if (dash) renderProjects(dash.projects);
  });
});

window.addEventListener('ali:show-dash', () => load());

let booted = false;
function boot() {
  if (booted) return;
  booted = true;
  load().then(() => {
    const m = location.hash.match(/^#p([\w-]+)$/);
    if (m) openProject({ id: m[1] });
  });
}

window.addEventListener('onion:signed-in', boot);
if (window.ONION_USER) boot();
