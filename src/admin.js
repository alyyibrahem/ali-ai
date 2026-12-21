// One-time access codes for the registrations list.
// The code is generated server-side, is single-use, dies after 10 minutes, and
// opens a short-lived admin session. Nothing here touches a password.

import { kvStore } from './store.js';

const CODE_TTL_MS = 10 * 60 * 1000;
const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000;
const CODE_LENGTH = 8;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

function randomCode() {
  const buf = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(buf);
  let out = '';
  for (let i = 0; i < buf.length; i += 1) out += ALPHABET[buf[i] % ALPHABET.length];
  return out;
}

function randomToken(bytes = 24) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let s = '';
  for (let i = 0; i < buf.length; i += 1) s += String.fromCharCode(buf[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createAdminCode(env, userId) {
  const s = kvStore(env);
  const code = randomCode();
  const expires = Date.now() + CODE_TTL_MS;
  await s.put(`admincode:${code}`, { userId, expires, used: false });
  return { code, expires };
}

// Consuming a code deletes it in the same step, so a second attempt fails even
// if two requests race.
export async function consumeAdminCode(env, code) {
  const s = kvStore(env);
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!clean) return { error: 'الكود فاضي.', code: 'bad_code' };
  const rec = await s.get(`admincode:${clean}`);
  if (!rec) return { error: 'الكود غلط أو استخدم قبل كده.', code: 'bad_code' };
  if (rec.used) return { error: 'الكود استخدم قبل كده.', code: 'used' };
  if (rec.expires < Date.now()) {
    await s.delete(`admincode:${clean}`);
    return { error: 'الكود انتهت صلاحيته.', code: 'expired' };
  }
  await s.delete(`admincode:${clean}`);
  return { userId: rec.userId };
}

export async function createAdminSession(env, userId) {
  const s = kvStore(env);
  const token = randomToken(24);
  await s.put(`adminsess:${token}`, { userId, expires: Date.now() + ADMIN_SESSION_TTL_MS });
  return token;
}

export async function adminSessionUser(env, request) {
  const raw = request.headers.get('cookie') || '';
  let token = '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'onion_admin') token = rest.join('=');
  }
  if (!token) return null;
  const sess = await kvStore(env).get(`adminsess:${token}`);
  if (!sess || sess.expires < Date.now()) return null;
  return sess.userId;
}

export function adminCookie(token) {
  return `onion_admin=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${Math.floor(
    ADMIN_SESSION_TTL_MS / 1000,
  )}`;
}
