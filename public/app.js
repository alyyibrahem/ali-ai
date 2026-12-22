// Chat UI. Talks to the Worker at /api/*, keeps the thread id locally.

const chat = document.getElementById('view-chat');
const hello = document.getElementById('hello');
const input = document.getElementById('input');
const sendBtn = document.getElementById('send');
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

// Onion's own avatar: the mark from his logo, circular, in place of the "AI" badge.
function aiBadge() {
  const box = document.createElement('div');
  box.className = 'who who-ai';
  const img = document.createElement('img');
  img.src = '/avatar-ai.png';
  img.alt = '';
  img.width = 30;
  img.height = 30;
  img.decoding = 'async';
  box.appendChild(img);
  return box;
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
  wrap.appendChild(role === 'user' ? el('div', 'who', 'انت') : aiBadge());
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
  wrap.appendChild(aiBadge());
  const body = el('div', 'body');
  const t = el('span', 'typing');
  t.innerHTML = '<i></i><i></i><i></i>';
  body.appendChild(t);
  wrap.appendChild(body);
  chat.appendChild(wrap);
  scrollDown();
  return wrap;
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
  const files = atts();
  busy = true;
  sendBtn.disabled = true;
  addMessage('user', message);
  if (files.length) clearAttachments();
  input.value = '';
  input.style.height = 'auto';

  if (hello && hello.parentNode) hello.remove();
  const wrap = el('div', 'msg ai');
  wrap.appendChild(aiBadge());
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
      body: JSON.stringify({ threadId: threadId || undefined, message, attachments: files }),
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
        if (evt.t) {
          if (status.parentNode) status.remove();
          acc += evt.t;
          textEl.textContent = acc;
          scrollDown();
        }
        if (evt.video && evt.video.id) {
          shownVideos.add(evt.video.id);
          videoCard(body, evt.video);
        }
        if (evt.done) {
          if (evt.at) body.appendChild(el('span', 'msg-time', clockOf(evt.at)));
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
    if (res.kind === 'script') {
      const node = addMessage('ai', 'السكريبت جاهز.');
      scriptCard(node, res);
    } else if (res.kind === 'caption') {
      const node = addMessage('ai', 'الكابشن جاهز.');
      captionCard(node, res);
    } else if (res.kind === 'ideas') {
      const node = addMessage('ai', 'أهو المواضيع.');
      ideasCard(node, res);
    } else {
      const node = addMessage('ai', res.reply || '', res.at);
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


// Routing: chat at /, dashboard at /dashboard. Each has its own link, and a
// hard refresh lands on the right screen.
const viewChat = document.getElementById('view-chat');

function currentRoute() {
  const p = location.pathname.replace(/\/+$/, '');
  if (p === '/dashboard') return 'dash';
  return 'chat';
}

function applyRoute() {
  // The chat site has one screen. The dashboard is a separate site on its own
  // origin, so there is nothing to route between here.
  viewChat.classList.remove('hidden');
  composer.classList.remove('hidden');
  document.title = 'Onion';
  input.focus();
}

window.applyRoute = applyRoute;
window.addEventListener('popstate', applyRoute);

const bootQ = new URLSearchParams(location.search).get('q');
if (bootQ) send(bootQ);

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

input.focus();



// Small self-contained toast: app.js is its own module and has no dashboard
// toast to lean on.
let attachToastTimer = null;
function attachToast(message, bad) {
  let box = document.getElementById('attach-toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'attach-toast';
    document.body.appendChild(box);
  }
  box.textContent = message;
  box.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(attachToastTimer);
  attachToastTimer = setTimeout(() => {
    box.className = 'toast';
  }, 3200);
}

// ---- attach menu: pictures, text files and voice ---------------------------
// A picture is uploaded and handed to the model; a text file is pasted into the
// message; a voice note becomes text through Groq Whisper before it is sent, so
// the person always sees what will be said in their name.

const attachBtn = document.getElementById('attach-btn');
const attachMenu = document.getElementById('attach-menu');
const chipsBox = document.getElementById('attach-chips');
const imgPick = document.getElementById('pick-image');
const filePick = document.getElementById('pick-file');
const audioPick = document.getElementById('pick-audio');

let pending = [];    // uploaded pictures waiting to ride with the next message
let recorder = null; // live MediaRecorder, while recording
let chunks = [];
let recTimer = null;
let recStart = 0;
let recSendWhenDone = false; // the mic button sends the words as the message

function atts() {
  return pending.map((p) => p.id);
}

function closeMenu() {
  if (!attachMenu) return;
  attachMenu.classList.add('hidden');
  attachBtn.classList.remove('on');
  attachBtn.setAttribute('aria-expanded', 'false');
}

function openMenu() {
  attachMenu.classList.remove('hidden');
  attachBtn.classList.add('on');
  attachBtn.setAttribute('aria-expanded', 'true');
}

function renderChips() {
  if (!chipsBox) return;
  chipsBox.innerHTML = '';
  if (!pending.length) {
    chipsBox.classList.add('hidden');
    return;
  }
  chipsBox.classList.remove('hidden');
  for (const item of pending) {
    const c = document.createElement('span');
    c.className = 'chip-attach';
    const t = document.createElement('span');
    t.textContent = item.name;
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', 'شيل المرفق');
    x.onclick = () => {
      pending = pending.filter((p) => p.id !== item.id);
      renderChips();
    };
    c.append(t, x);
    chipsBox.appendChild(c);
  }
}

function clearAttachments() {
  pending = [];
  renderChips();
}

async function uploadImage(file) {
  const r = await fetch(API + '/api/attach', {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      'content-type': file.type || 'application/octet-stream',
      'x-filename': encodeURIComponent(file.name || 'image'),
    },
    body: file,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'مش قادر أرفع الصورة');
  pending.push({ id: j.id, name: j.name, mime: j.mime });
  renderChips();
}

async function toText(blob, name) {
  const r = await fetch(API + '/api/transcribe', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': blob.type || 'audio/webm', 'x-filename': name },
    body: blob,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'مش قادر أحوّل الصوت لنص');
  return j.text || '';
}

async function handleAudio(blob, name, sendNow) {
  if (!blob || !blob.size) {
    attachToast('التسجيل فاضي.', true);
    return;
  }
  attachToast('بحوّل الصوت لنص…');
  try {
    const text = await toText(blob, name);
    if (!text) {
      attachToast('مسمعتش كلام في التسجيل.', true);
      return;
    }
    if (sendNow && !input.value.trim()) {
      // One tap in, one message out.
      await send(text);
      attachToast('الصوت اتبعت.');
      return;
    }
    input.value = (input.value ? input.value.replace(/\s*$/, '') + '\n' : '') + text;
    input.dispatchEvent(new Event('input'));
    input.focus();
    attachToast('الصوت بقى نص — راجعه وابعته.');
  } catch (err) {
    attachToast(err.message, true);
  }
}

if (attachBtn) {
  attachBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (attachMenu.classList.contains('hidden')) openMenu();
    else closeMenu();
  });
  document.addEventListener('click', (e) => {
    if (attachMenu.contains(e.target) || attachBtn.contains(e.target)) return;
    closeMenu();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });

  document.getElementById('pick-image-btn').addEventListener('click', () => {
    closeMenu();
    imgPick.click();
  });
  document.getElementById('pick-file-btn').addEventListener('click', () => {
    closeMenu();
    filePick.click();
  });
  document.getElementById('pick-audio-btn').addEventListener('click', () => {
    closeMenu();
    audioPick.click();
  });

  imgPick.addEventListener('change', async () => {
    const file = imgPick.files && imgPick.files[0];
    imgPick.value = '';
    if (!file) return;
    attachToast('برفع الصورة…');
    try {
      await uploadImage(file);
      attachToast('الصورة جاهزة — اكتب سؤالك وابعته.');
    } catch (err) {
      attachToast(err.message, true);
    }
  });

  filePick.addEventListener('change', async () => {
    const file = filePick.files && filePick.files[0];
    filePick.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const clipped = text.slice(0, 20000);
      input.value = (input.value ? input.value.replace(/\s*$/, '') + '\n\n' : '')
        + '```' + (file.name || 'file') + '\n' + clipped + '\n```';
      input.dispatchEvent(new Event('input'));
      input.focus();
      attachToast(clipped.length < text.length ? 'الملف طويل — خدت أول ٢٠ ألف حرف.' : 'الملف دخل في الرسالة.');
    } catch (err) {
      attachToast('مش قادر أقرا الملف.', true);
    }
  });

  audioPick.addEventListener('change', async () => {
    const file = audioPick.files && audioPick.files[0];
    audioPick.value = '';
    if (!file) return;
    await handleAudio(file, file.name || 'audio');
  });

}

// ---- recording: the mic button in the row, and the + menu's voice item ------
const micBtn = document.getElementById('mic-btn');
const recBar = document.getElementById('rec-bar');
const recTime = document.getElementById('rec-time');
const recStop = document.getElementById('rec-stop');
const recCancel = document.getElementById('rec-cancel');

function setRecording(on) {
  micBtn.classList.toggle('recording', on);
  micBtn.setAttribute('aria-label', on ? 'وقّف التسجيل' : 'سجّل صوت');
  recBar.classList.toggle('hidden', !on);
  if (on) {
    recStart = Date.now();
    recTime.textContent = '0:00';
    clearInterval(recTimer);
    recTimer = setInterval(() => {
      const secs = Math.floor((Date.now() - recStart) / 1000);
      recTime.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    }, 1000);
  } else {
    clearInterval(recTimer);
    recTimer = null;
  }
}

async function startRecording(sendWhenDone) {
  if (recorder) return;
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    attachToast('المتصفح ده مش بيسجل صوت.', true);
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    chunks = [];
    recSendWhenDone = sendWhenDone;
    const rec = new MediaRecorder(stream);
    recorder = rec;
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.push(e.data);
    };
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = rec.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      recorder = null;
      setRecording(false);
      const sendNow = recSendWhenDone;
      recSendWhenDone = false;
      await handleAudio(blob, 'voice.webm', sendNow);
    };
    rec.start();
    setRecording(true);
  } catch (err) {
    attachToast('مفيش إذن ميكروفون.', true);
  }
}

function stopRecording(discard) {
  if (!recorder) return;
  if (discard) {
    recSendWhenDone = false;
    chunks = [];
  }
  recorder.stop();
}

if (micBtn) {
  micBtn.addEventListener('click', async () => {
    if (recorder) stopRecording(false);
    else await startRecording(true);
  });
  recStop.addEventListener('click', () => stopRecording(false));
  recCancel.addEventListener('click', () => stopRecording(true));
}


// ---- video card: a real player, polled until the render lands --------------
function videoCard(parent, job) {
  const card = el('div', 'vcard');
  const head = el('div', 'vcard-head');
  const title = el('div', 'vcard-title', job.title || 'فيديو');
  const state = el('div', 'vcard-state', job.status === 'ready' ? 'جاهز' : 'بيترندر…');
  head.append(title, state);
  card.appendChild(head);

  // A video restored from the server list arrives with its real status: draw
  // the player straight away instead of showing "بيترندر" until a poll lands.
  if (job.status === 'ready' && job.url) {
    parent.appendChild(card);
    const video = document.createElement('video');
    video.className = 'vplayer';
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = API + job.url;
    card.appendChild(video);
    const dl = document.createElement('a');
    dl.className = 'vdownload';
    dl.href = API + job.url;
    dl.download = `${(job.title || 'onion').replace(/[^\w\u0600-\u06FF-]+/g, '_')}.mp4`;
    dl.textContent = 'نزّل الفيديو';
    card.appendChild(dl);
    return;
  }

  const bar = el('div', 'vcard-bar');
  bar.appendChild(el('span', 'vcard-fill'));
  card.appendChild(bar);
  parent.appendChild(card);

  const started = Date.now();
  let stopped = false;

  const poll = async () => {
    if (stopped) return;
    let st = null;
    try {
      const r = await fetch(`${API}/api/video/status?id=${encodeURIComponent(job.id)}`, { credentials: 'same-origin' });
      st = await r.json();
    } catch {
      st = null;
    }
    if (st && st.status === 'ready' && st.url) {
      stopped = true;
      state.textContent = 'جاهز';
      bar.remove();
      const video = document.createElement('video');
      video.className = 'vplayer';
      video.controls = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.src = API + st.url;
      card.appendChild(video);
      const dl = document.createElement('a');
      dl.className = 'vdownload';
      dl.href = API + st.url;
      dl.download = `${(job.title || 'onion').replace(/[^\w\u0600-\u06FF-]+/g, '_')}.mp4`;
      dl.textContent = 'نزّل الفيديو';
      card.appendChild(dl);
      scrollDown();
      return;
    }
    if (st && st.status === 'failed') {
      stopped = true;
      state.textContent = 'الرندر فشل';
      state.classList.add('bad');
      card.appendChild(el('div', 'vcard-error', st.message || 'الرندر فشل من غير سبب واضح.'));
      return;
    }
    if (Date.now() - started > 8 * 60 * 1000) {
      stopped = true;
      state.textContent = 'خد وقت طويل';
      card.appendChild(el('div', 'vcard-error', 'الرندر عدّى ٨ دقايق من غير نتيجة — جرّب تاني.'));
      return;
    }
    if (st && st.status === 'rendering') {
      const left = Number(st.remaining);
      if (Number.isFinite(left) && left > 0) {
        state.textContent = `باقي تقريبًا ${left} ثانية`;
      } else if (st.over || left === 0) {
        state.textContent = 'لسه شغال — خد وقت أطول من المتوقع';
      } else {
        state.textContent = 'بيترندر…';
      }
    }
    setTimeout(poll, 5000);
  };
  setTimeout(poll, 2000);
}


// Renders keep going in KV, so anything started before a page close is still
// here on the next load: re-open a card for each recent job.
const shownVideos = new Set();
async function restoreVideos() {
  try {
    const r = await fetch(`${API}/api/video/list`, { credentials: 'same-origin' });
    if (!r.ok) return;
    const data = await r.json();
    for (const v of (data.videos || []).reverse()) {
      if (shownVideos.has(v.id)) continue;
      if (v.status !== 'rendering' && v.status !== 'ready') continue;
      if (Date.now() - (v.at || 0) > 24 * 3600 * 1000) continue;
      shownVideos.add(v.id);
      if (hello && hello.parentNode) hello.remove();
      const node = addMessage('ai', v.status === 'ready' ? `الفيديو «${v.title}» جاهز.` : `لسه بجهّز «${v.title}».`);
      videoCard(node, { id: v.id, title: v.title, status: v.status, url: v.url });
    }
  } catch {}
}
window.addEventListener('onion:signed-in', () => setTimeout(restoreVideos, 1500));
