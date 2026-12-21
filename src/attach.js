// Attachments: images and files a person drops on the chat, and voice notes
// turned into text by Groq Whisper. Files live in the user's own KV space, so
// one account can never read another's uploads. Nothing here is ever public.

import { kvStore } from './store.js';
import { keyFor } from './providers.js';

const MAX_BYTES = 4 * 1024 * 1024; // 4 MB per file
const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // Whisper takes bigger clips
const WHISPER_MODEL = 'whisper-large-v3-turbo';

function toB64(bytes) {
  let out = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(out);
}

function cleanName(raw) {
  const name = String(raw || 'file').replace(/[\r\n"\\]/g, '').trim().slice(0, 120);
  return name || 'file';
}

export async function saveAttachment(env, uid, request) {
  const name = cleanName(request.headers.get('x-filename'));
  const mime = String(request.headers.get('content-type') || 'application/octet-stream').split(';')[0];
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) return { error: 'الملف فاضي.', code: 'empty' };
  if (buf.length > MAX_BYTES) return { error: 'الملف كبير — أقصى حد ٤ ميجا.', code: 'too_big' };
  const id = `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  await kvStore(env).put(`u:${uid}:file:${id}`, {
    id, name, mime, size: buf.length, data: toB64(buf), at: Date.now(),
  });
  return { id, name, mime, size: buf.length };
}

export async function getAttachment(env, uid, id) {
  if (!/^f_[a-z0-9]{6,20}$/i.test(String(id || ''))) return null;
  return (await kvStore(env).get(`u:${uid}:file:${id}`)) || null;
}

// Only images are handed to the model; text files are pasted into the message
// by the browser, and audio is transcribed before it ever becomes a message.
export async function imagesFor(env, uid, ids) {
  const out = [];
  for (const id of (Array.isArray(ids) ? ids : []).slice(0, 3)) {
    const rec = await getAttachment(env, uid, id);
    if (!rec || !/^image\//.test(rec.mime || '')) continue;
    out.push({ name: rec.name, mime: rec.mime, data: rec.data });
  }
  return out;
}

export async function transcribeAudio(env, request) {
  const key = keyFor(env, 'groq');
  if (!key) return { error: 'مفيش مفتاح Groq على السيرفر، فالصوت مش هيتحول لنص.', code: 'no_key' };
  const mime = String(request.headers.get('content-type') || 'audio/webm').split(';')[0];
  const name = cleanName(request.headers.get('x-filename') || `voice.${mime.includes('mp4') ? 'm4a' : 'webm'}`);
  const buf = new Uint8Array(await request.arrayBuffer());
  if (!buf.length) return { error: 'التسجيل فاضي.', code: 'empty' };
  if (buf.length > MAX_AUDIO_BYTES) return { error: 'التسجيل طويل — أقصى حد ١٢ ميجا.', code: 'too_big' };

  const form = new FormData();
  form.append('file', new File([buf], name, { type: mime }));
  form.append('model', WHISPER_MODEL);
  form.append('response_format', 'json');
  // No forced language: Whisper detects it, so an Egyptian-Arabic note and an
  // English one both come out right.

  const started = Date.now();
  try {
    const r = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}` },
      body: form,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      return { error: String(j.error?.message || `Groq رجع ${r.status}`).slice(0, 160), code: 'provider_error' };
    }
    return { text: String(j.text || '').trim(), ms: Date.now() - started, model: WHISPER_MODEL };
  } catch (err) {
    return { error: String(err.message || err).slice(0, 160), code: 'network' };
  }
}
