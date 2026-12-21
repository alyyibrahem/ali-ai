// Chat UI. Talks to the Worker at /api/*, keeps the thread id locally.

const chat = document.getElementById('view-chat');
const hello = document.getElementById('hello');
const input = document.getElementById('input');
const sendBtn = document.getElementById('send');
const chip = document.getElementById('model-chip');
const composer = document.getElementById('composer');

const API = (window.API_BASE || '') + '';
const UID = window.ALI_UID || 'ali';
const THREAD_KEY = 'ali-ai.thread';
let threadId = localStorage.getItem(THREAD_KEY) || '';
let busy = false;

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

function scrollDown() {
  chat.scrollTop = chat.scrollHeight;
}

// Minimal formatting: **bold**, `code`, and lines that start with "- " or "1.".
function renderInto(node, raw) {
  const lines = String(raw).split('\n');
  let list = null;
  for (const line of lines) {
    const bullet = line.match(/^\s*(?:[-•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!list) {
        list = el('div');
        node.appendChild(list);
      }
      list.appendChild(el('div', 'li', '• ' + bullet[1]));
      continue;
    }
    list = null;
    const p = el('div');
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
    for (const part of parts) {
      if (/^\*\*[\s\S]+\*\*$/.test(part)) p.appendChild(el('strong', null, part.slice(2, -2)));
      else if (/^`[\s\S]+`$/.test(part)) p.appendChild(el('code', null, part.slice(1, -1)));
      else p.appendChild(document.createTextNode(part));
    }
    node.appendChild(p);
  }
}

function clockOf(ts) {
  const d = ts ? new Date(ts) : new Date();
  return new Intl.DateTimeFormat('ar-EG', {
    timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: true,
  }).format(d);
}

function addMessage(role, raw, at) {
  if (hello && hello.parentNode) hello.remove();
  const wrap = el('div', `msg ${role === 'user' ? 'user' : 'ai'}`);
  wrap.appendChild(el('div', 'who', role === 'user' ? 'انت' : 'AI'));
  const body = el('div', 'body');
  if (role === 'user') body.textContent = raw;
  else renderInto(body, raw);
  wrap.appendChild(body);
  const stamp = el('span', 'msg-time', clockOf(at));
  body.appendChild(stamp);
  chat.appendChild(wrap);
  scrollDown();
  return body;
}

function typing() {
  const wrap = el('div', 'msg ai');
  wrap.appendChild(el('div', 'who', 'AI'));
  const body = el('div', 'body');
  const t = el('span', 'typing');
  t.innerHTML = '<i></i><i></i><i></i>';
  body.appendChild(t);
  wrap.appendChild(body);
  chat.appendChild(wrap);
  scrollDown();
  return wrap;
}

function meta(node, res) {
  if (!res.provider) return;
  const m = el('div', 'meta', `${res.provider} · ${res.model || ''}${res.ms ? ' · ' + (res.ms / 1000).toFixed(1) + 's' : ''}`);
  node.appendChild(m);
}

function download(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = el('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

function copy(text) {
  navigator.clipboard.writeText(text).catch(() => {});
}

function scriptCard(node, res) {
  const card = el('div', 'card');
  card.appendChild(el('h3', null, res.script.title || 'سكريبت'));
  if (res.script.hook) {
    const h = el('div', 'shot');
    h.appendChild(el('div', 'n', 'هوك'));
    h.appendChild(el('div', 'vo', res.script.hook));
    card.appendChild(h);
  }
  (res.script.shots || []).forEach((s, i) => {
    const row = el('div', 'shot');
    row.appendChild(el('div', 'n', String(i + 1)));
    const cell = el('div');
    cell.appendChild(el('div', 'vo', s.vo || ''));
    if (s.text) cell.appendChild(el('div', 'on', s.text + (s.dur ? ` · ${s.dur}ث` : '')));
    row.appendChild(cell);
    card.appendChild(row);
  });
  const actions = el('div', 'row-actions');
  const copyBtn = el('button', null, 'انسخ السكريبت');
  copyBtn.type = 'button';
  copyBtn.onclick = () =>
    copy(
      [res.script.hook, ...(res.script.shots || []).map((s) => s.vo)].filter(Boolean).join('\n'),
    );
  const dlBtn = el('button', null, 'نزّل shotlist.json');
  dlBtn.type = 'button';
  dlBtn.onclick = () => download((res.script.title || 'reel') + '.json', res.shotlist);
  actions.append(copyBtn, dlBtn);
  card.appendChild(actions);
  node.appendChild(card);
}

function captionCard(node, res) {
  const card = el('div', 'card');
  card.appendChild(el('h3', null, 'الكابشن'));
  const body = el('div');
  body.textContent = res.caption.caption || '';
  card.appendChild(body);
  if (res.caption.hashtags && res.caption.hashtags.length) {
    card.appendChild(el('div', 'on', res.caption.hashtags.join(' ')));
  }
  const actions = el('div', 'row-actions');
  const b = el('button', null, 'انسخ');
  b.type = 'button';
  b.onclick = () => copy(`${res.caption.caption}\n\n${(res.caption.hashtags || []).join(' ')}`);
  actions.appendChild(b);
  card.appendChild(actions);
  node.appendChild(card);
}

function ideasCard(node, res) {
  const card = el('div', 'card');
  card.appendChild(el('h3', null, 'مواضيع مقترحة'));
  (res.ideas.ideas || []).forEach((idea, i) => {
    const row = el('div', 'shot');
    row.appendChild(el('div', 'n', String(i + 1)));
    const cell = el('div');
    cell.appendChild(el('div', 'vo', idea.title));
    if (idea.hook) cell.appendChild(el('div', 'on', idea.hook));
    row.appendChild(cell);
    card.appendChild(row);
  });
  node.appendChild(card);
}

async function send(message) {
  if (busy || !message.trim()) return;
  if (message.trim().startsWith('/')) return sendCommand(message);
  busy = true;
  sendBtn.disabled = true;
  addMessage('user', message);
  input.value = '';
  input.style.height = 'auto';

  if (hello && hello.parentNode) hello.remove();
  const wrap = el('div', 'msg ai');
  wrap.appendChild(el('div', 'who', 'AI'));
  const body = el('div', 'body');
  const textEl = el('div', 'streaming-text');
  const status = el('div', 'note', 'بيفكر…');
  body.append(textEl, status);
  wrap.appendChild(body);
  chat.appendChild(wrap);
  scrollDown();

  let acc = '';
  try {
    const r = await fetch(API + '/api/chat/stream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: threadId || undefined, message }),
    });
    if (r.status === 401) {
      status.textContent = 'الجلسة خلصت — سجّل دخول تاني.';
      window.dispatchEvent(new Event('onion:signed-out'));
      return;
    }
    if (!r.ok || !r.body) {
      const err = await r.json().catch(() => ({}));
      status.textContent = 'حصلت مشكلة: ' + (err.error || r.status);
      status.className = 'error';
      return;
    }

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop() || '';
      for (const part of parts) {
        const line = part.trim();
        if (!line.startsWith('data:')) continue;
        let evt;
        try { evt = JSON.parse(line.slice(5).trim()); } catch { continue; }
        if (evt.threadId) {
          threadId = evt.threadId;
          localStorage.setItem(THREAD_KEY, threadId);
        }
        if (evt.meta) chip.textContent = evt.meta.model;
        if (evt.t) {
          if (status.parentNode) status.remove();
          acc += evt.t;
          textEl.textContent = acc;
          scrollDown();
        }
        if (evt.done) {
          if (evt.at) body.appendChild(el('span', 'msg-time', clockOf(evt.at)));
          body.appendChild(el('div', 'meta', `${evt.provider} · ${evt.model}${evt.ms ? ' · ' + (evt.ms / 1000).toFixed(1) + 's' : ''}`));
          if (evt.fell_back) body.appendChild(el('div', 'note', `رد عن طريق ${evt.provider} — الأول كان مشغول`));
        }
        if (evt.error) {
          status.className = 'error';
          status.textContent = evt.error;
        }
      }
    }
  } catch (err) {
    status.className = 'error';
    status.textContent = 'مش قادر أوصل للسيرفر: ' + err.message;
  } finally {
    busy = false;
    sendBtn.disabled = false;
    input.focus();
  }
}

// Slash commands and tools use the plain JSON endpoint.
async function sendCommand(message) {
  busy = true;
  sendBtn.disabled = true;
  addMessage('user', message);
  input.value = '';
  input.style.height = 'auto';
  const t = typing();
  try {
    const r = await fetch(API + '/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ threadId: threadId || undefined, message }),
    });
    const res = await r.json();
    t.remove();
    if (r.status === 401) {
      window.dispatchEvent(new Event('onion:signed-out'));
      return;
    }
    if (!r.ok || res.error) {
      addMessage('ai', 'حصلت مشكلة: ' + (res.error || r.status));
      return;
    }
    if (res.threadId) {
      threadId = res.threadId;
      localStorage.setItem(THREAD_KEY, threadId);
    }
    if (res.provider && res.provider !== 'app') chip.textContent = res.model || res.provider;
    if (res.kind === 'script') {
      const node = addMessage('ai', 'السكريبت جاهز.');
      scriptCard(node, res);
      meta(node, res);
    } else if (res.kind === 'caption') {
      const node = addMessage('ai', 'الكابشن جاهز.');
      captionCard(node, res);
      meta(node, res);
    } else if (res.kind === 'ideas') {
      const node = addMessage('ai', 'أهو المواضيع.');
      ideasCard(node, res);
      meta(node, res);
    } else {
      const node = addMessage('ai', res.reply || '', res.at);
      meta(node, res);
    }
  } catch (err) {
    t.remove();
    addMessage('ai', 'مش قادر أوصل للسيرفر: ' + err.message);
  } finally {
    busy = false;
    sendBtn.disabled = false;
    input.focus();
  }
}

composer.addEventListener('submit', (e) => {
  e.preventDefault();
  send(input.value);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send(input.value);
  }
});

input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(180, input.scrollHeight) + 'px';
});

document.querySelectorAll('[data-cmd]').forEach((b) => {
  b.addEventListener('click', () => {
    input.value = b.dataset.cmd;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  });
});


// Tabs: dashboard is the home screen, chat is one click away.
const viewDash = document.getElementById('view-dash');
const tabDash = document.getElementById('tab-dash');
const tabChat = document.getElementById('tab-chat');

function showTab(which) {
  const dash = which === 'dash';
  viewDash.classList.toggle('hidden', !dash);
  chat.classList.toggle('hidden', dash);
  composer.classList.toggle('hidden', dash);
  tabDash.classList.toggle('on', dash);
  tabChat.classList.toggle('on', !dash);
  if (dash) window.dispatchEvent(new Event('ali:show-dash'));
  else input.focus();
}

const bootQ = new URLSearchParams(location.search).get('q');
if (location.hash.startsWith('#chat')) {
  showTab('chat');
  if (bootQ) send(bootQ);
}

tabDash.addEventListener('click', () => showTab('dash'));
tabChat.addEventListener('click', () => showTab('chat'));

// Health chip on load
fetch(API + '/api/health')
  .then((r) => r.json())
  .then((h) => {
    if (h.storage === 'memory') {
      const bar = document.createElement('div');
      bar.className = 'storage-warn';
      bar.textContent = 'المشاريع مش بتتحفظ على النسخة دي — التخزين الدايم لسه مش متوصل. الشات شغال عادي.';
      document.body.appendChild(bar);
      document.body.classList.add('has-warn');
    }
  })
  .catch(() => {});

fetch(API + '/api/health')
  .then((r) => r.json())
  .then((h) => {
    const first = Object.entries(h.models || {}).find(([, m]) => m && !String(m).startsWith('error'));
    chip.textContent = first ? first[1] : 'no key';
    chip.title = Object.entries(h.providers || {})
      .map(([k, v]) => `${k}: ${v.configured ? 'ok' : 'no key'}`)
      .join(' · ');
  })
  .catch(() => {
    chip.textContent = 'offline';
  });

input.focus();
