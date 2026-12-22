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
  const mk = (label, fn, cls) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'small' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.onclick = fn;
    acts.appendChild(b);
  };
  mk('اعمل الفيديو كله', () => startWhole(p), 'primary');
  mk('افتح', () => openProject(p));
  mk(p.has_script ? 'سكريبت ✓' : 'سكريبت', () => doScript(p));
  mk(p.has_caption ? 'كابشن ✓' : 'كابشن', () => doCaption(p));
  mk('رندر', () => doRender(p));

  row.append(mid, acts);
  const wrap = document.createElement('div');
  wrap.className = 'vwrap';
  const line = document.createElement('div');
  line.className = 'vline hidden';
  line.dataset.project = p.id;
  wrap.append(row, line);
  return wrap;
}

function renderFreeModels(list) {
  const box = $('free-models-list');
  if (!box) return;
  box.innerHTML = '';
  const stateText = { ok: 'شغال', quota: 'خلصت حصته', down: 'واقع', busy: 'مشغول دلوقتي', gone: 'مش موجود', untested: 'متجربش' };
  const stateClass = { ok: 'ok', quota: 'warn', down: 'bad', busy: 'warn', gone: 'bad', untested: 'off' };
  for (const m of list || []) {
    const row = document.createElement('div');
    row.className = 'model-row';
    const dot = document.createElement('i');
    dot.className = 'live ' + (stateClass[m.state] || 'off');
    const name = document.createElement('span');
    name.className = 'm-name';
    name.textContent = m.label || m.id;
    const detail = document.createElement('span');
    detail.className = 'm-detail';
    const bits = [m.provider];
    if (m.ms) bits.push(`${m.ms}ms`);
    if (m.tier === 'strong') bits.push('قوي');
    detail.textContent = bits.join(' · ');
    const tag = document.createElement('span');
    tag.className = 'tag ' + (stateClass[m.state] || 'off');
    tag.textContent = stateText[m.state] || m.state;
    row.append(dot, name, detail, tag);
    box.appendChild(row);
  }
  const note = $('free-models-note');
  if (note) {
    const live = (list || []).filter((m) => m.state === 'ok').length;
    note.textContent = `${live} من ${(list || []).length} بيردوا دلوقتي`;
  }
}

function apply(d) {
  dash = d;
  // The server says whether this account owns the install; don't depend on
  // window.ONION_USER being set before this module runs.
  revealAdminCard(d.owner ? { owner: true } : window.ONION_USER);
  renderModels(d.models);
  renderFreeModels(d.free_models);
  renderSessions(d.sessions);
  renderRenders(d.renders);
  renderProjects(d.projects);
  // Whatever was running keeps its progress line after a reload.
  setTimeout(resumeRunning, 300);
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

// The owner's own session is the admin key: the accounts list opens straight
// away for them, and the one-time code is only a fallback.
let accountsLoaded = false;
async function loadAccounts() {
  if (accountsLoaded) return;
  try {
    const data = await api('/api/admin/users');
    renderAccounts(data.users || []);
    if (adminGate) adminGate.classList.add('hidden');
    if (adminList) adminList.classList.remove('hidden');
    accountsLoaded = true;
  } catch (err) {
    if (adminError) adminError.textContent = err.message;
    if (adminGate) adminGate.classList.remove('hidden');
  }
}

const HOME_NODES = ['projects-panel', 'projects-card'];
function setView(view) {
  const accounts = view === 'users';
  for (const id of HOME_NODES) {
    const node = document.getElementById(id);
    if (node) node.classList.toggle('hidden', accounts);
  }
  if (adminCard) adminCard.classList.toggle('hidden', !accounts);
  for (const b of document.querySelectorAll('#dash-seg .seg-btn')) {
    b.classList.toggle('on', b.dataset.view === view);
  }
  if (accounts) loadAccounts();
}

function revealAdminCard(user) {
  const owner = Boolean(user && user.owner);
  const tab = document.getElementById('seg-users');
  if (tab) tab.classList.toggle('hidden', !owner);
  if (!owner && adminCard) adminCard.classList.add('hidden');
}

for (const b of document.querySelectorAll('#dash-seg .seg-btn')) {
  b.addEventListener('click', () => setView(b.dataset.view || 'projects'));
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

const freeBtn = $('free-probe-btn');
if (freeBtn) freeBtn.addEventListener('click', async () => {
  toast('بفحص كل الموديلات المجانية…');
  await load({ probe: true });
  toast('خلص الفحص');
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


// ---- "اعمل الفيديو كله": script -> caption -> render, one button -----------
const autoTimers = new Map();

function lineFor(pid) {
  return document.querySelector(`.vline[data-project="${pid}"]`);
}

function paintLine(pid, st) {
  const line = lineFor(pid);
  if (!line) return;
  line.classList.remove('hidden');
  line.classList.toggle('bad', st.stage === 'failed');
  if (st.stage === 'done') {
    line.innerHTML = '';
    const a = document.createElement('a');
    a.href = st.videoUrl || '#';
    a.download = 'onion.mp4';
    a.className = 'vline-dl';
    a.textContent = 'الفيديو جاهز — نزّله';
    line.appendChild(a);
    return;
  }
  if (st.stage === 'failed') {
    line.textContent = `وقفت: ${st.error || 'خطوة فشلت'} — دوس تاني وهيكمّل من هنا.`;
    return;
  }
  const left = Number(st.remaining);
  const tail = Number.isFinite(left) && left > 0 ? `باقي تقريبًا ${left} ثانية` : 'لسه شغال';
  line.textContent = `${st.label || 'شغال'} بعدها باقي الخطوات — ${tail}`;
}

async function pollAuto(pid) {
  clearTimeout(autoTimers.get(pid));
  try {
    const st = await api(`/api/project/auto?id=${encodeURIComponent(pid)}`);
    paintLine(pid, st);
    if (st.stage === 'done' || st.stage === 'failed') {
      autoTimers.delete(pid);
      await load();
      return;
    }
  } catch (err) {
    const line = lineFor(pid);
    if (line) {
      line.classList.remove('hidden');
      line.classList.add('bad');
      line.textContent = `مش قادر أتابع: ${err.message}`;
    }
  }
  autoTimers.set(pid, setTimeout(() => pollAuto(pid), 4000));
}

async function startWhole(p) {
  try {
    await api('/api/project/auto', { method: 'POST', body: JSON.stringify({ id: p.id }) });
    const line = lineFor(p.id);
    if (line) {
      line.classList.remove('hidden', 'bad');
      line.textContent = 'بيعمل السكريبت… بعدها الكابشن… بعدها الرندر';
    }
    pollAuto(p.id);
  } catch (err) {
    toast(err.message, true);
  }
}

const autoTop = document.getElementById('auto-top');
if (autoTop) {
  autoTop.addEventListener('click', async () => {
    // A title in the box becomes the project; otherwise the newest empty one.
    const title = document.getElementById('new-title').value.trim();
    let target = null;
    if (title) {
      try {
        const made = await api('/api/project/new', { method: 'POST', body: JSON.stringify({ title }) });
        document.getElementById('new-title').value = '';
        target = made.project || made;
        await load();
      } catch (err) {
        toast(err.message, true);
        return;
      }
    } else {
      const items = (dash && dash.projects && dash.projects.items) || [];
      target = items.find((x) => !x.has_script) || items[0];
    }
    if (!target) {
      toast('اكتب اسم مشروع الأول', true);
      return;
    }
    await startWhole({ id: target.id, title: target.title });
  });
}

// Anything still running when the page opens keeps its progress line.
async function resumeRunning() {
  const items = (dash && dash.projects && dash.projects.items) || [];
  for (const p of items) {
    try {
      const st = await api(`/api/project/auto?id=${encodeURIComponent(p.id)}`);
      if (st && (st.stage === 'script' || st.stage === 'caption' || st.stage === 'render')) {
        paintLine(p.id, st);
        autoTimers.set(p.id, setTimeout(() => pollAuto(p.id), 4000));
      } else if (st && st.stage === 'done' && st.videoUrl) {
        paintLine(p.id, st);
      }
    } catch {}
  }
}
window.addEventListener('ali:show-dash', () => setTimeout(resumeRunning, 1200));
