// Accounts: email + password, a signed-in cookie, and per-user separation.
// No verification email (that needs a mail service we do not have), so the
// password is the only thing protecting an account and the UI says so.

import { kvStore } from './store.js';
import { verificationEnabled } from './verify.js';

const SESSION_TTL_S = 60 * 60 * 24 * 30; // 30 days
const PBKDF2_ITERATIONS = 100000;
const MIN_PASSWORD = 6;

const enc = new TextEncoder();

function toB64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

// Standard base64: used where the value is decoded again (the password salt).
function randomB64(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return toB64(buf);
}

// URL-safe, padding-free: used for opaque ids and the session token.
function randomToken(bytes = 24) {
  return randomB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function pbkdf2(password, saltBytes) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return toB64(bits);
}

export function normaliseEmail(email) {
  return String(email || '').trim().toLowerCase();
}

// Explicit shape: no hash, no salt, ever.
export function accountSummary(user, stats) {
  return {
    email: user.email,
    created: user.created,
    last_sign_in: user.last_sign_in || null,
    owner: Boolean(user.owner),
    sessions: stats.sessions,
    messages: stats.messages,
    last_activity: stats.last_activity,
  };
}

export function publicUser(user) {
  return user ? { id: user.id, email: user.email, owner: Boolean(user.owner) } : null;
}

export async function userCount(env) {
  const s = kvStore(env);
  return (await s.get('users:count')) || 0;
}

export async function signup(env, email, password) {
  const s = kvStore(env);
  const clean = normaliseEmail(email);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(clean)) {
    return { error: 'الإيميل مش صحيح.', code: 'bad_email' };
  }
  if (String(password || '').length < MIN_PASSWORD) {
    return { error: `الباسورد لازم ${MIN_PASSWORD} حروف على الأقل.`, code: 'weak_password' };
  }
  if (await s.get(`email:${clean}`)) {
    return { error: 'الإيميل ده متسجل قبل كده. جرّب تدخل.', code: 'email_taken' };
  }

  const count = (await s.get('users:count')) || 0;
  // The first account owns the install and inherits whatever is already stored
  // under the original single-user id, so nothing is lost when accounts arrive.
  const owner = count === 0;
  const id = owner ? 'ali' : `u_${randomToken(9)}`;
  const salt = randomB64(16);
  const hash = await pbkdf2(String(password), fromB64(salt));
  const user = {
    id,
    email: clean,
    salt,
    hash,
    owner,
    created: Date.now(),
    // With verification switched on, a new account starts unverified and the
    // owner of the install never waits for a code.
    verified: !verificationEnabled(env) || owner,
  };
  user.last_sign_in = Date.now();
  await s.put(`user:${id}`, user);
  await s.put(`email:${clean}`, { id });
  const index = (await s.get('users:index')) || [];
  if (!index.includes(id)) await s.put('users:index', [...index, id]);
  await s.put('users:count', count + 1);
  return { user };
}

export async function login(env, email, password) {
  const s = kvStore(env);
  const clean = normaliseEmail(email);
  const ref = await s.get(`email:${clean}`);
  if (!ref) return { error: 'الإيميل أو الباسورد غلط.', code: 'bad_credentials' };
  const user = await s.get(`user:${ref.id}`);
  if (!user) return { error: 'الإيميل أو الباسورد غلط.', code: 'bad_credentials' };
  const hash = await pbkdf2(String(password), fromB64(user.salt));
  if (hash !== user.hash) return { error: 'الإيميل أو الباسورد غلط.', code: 'bad_credentials' };
  const updated = { ...user, last_sign_in: Date.now() };
  await s.put(`user:${user.id}`, updated);
  return { user: updated };
}

export async function findByEmail(env, email) {
  const s = kvStore(env);
  const ref = await s.get(`email:${normaliseEmail(email)}`);
  if (!ref) return null;
  return (await s.get(`user:${ref.id}`)) || null;
}

export async function markVerified(env, userId) {
  const s = kvStore(env);
  const user = await s.get(`user:${userId}`);
  if (!user) return null;
  const updated = { ...user, verified: true, verified_at: Date.now() };
  await s.put(`user:${userId}`, updated);
  return updated;
}

export async function createSession(env, userId) {
  const s = kvStore(env);
  const token = randomToken(32);
  await s.put(`sess:${token}`, { userId, created: Date.now(), expires: Date.now() + SESSION_TTL_S * 1000 });
  return token;
}

export async function destroySession(env, token) {
  if (!token) return;
  await kvStore(env).delete(`sess:${token}`);
}

function readCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return '';
}

export async function userFromRequest(env, request) {
  const token = readCookie(request, 'onion_session');
  if (!token) return null;
  const sess = await kvStore(env).get(`sess:${token}`);
  if (!sess || (sess.expires && sess.expires < Date.now())) return null;
  const user = await kvStore(env).get(`user:${sess.userId}`);
  return user || null;
}

export function sessionCookie(token) {
  return `onion_session=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_S}`;
}

export function clearCookie() {
  return 'onion_session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
}

// A Google sign-in lands here with a verified profile from Google's token
// endpoint. The email is the identity: an existing account (including the
// owner, who was created with a password) is the same person, so it is reused
// and just marked as Google-linked. A new email gets a fresh account with no
// password at all: the only way in is Google.
export async function upsertGoogleUser(env, profile) {
  const s = kvStore(env);
  const clean = normaliseEmail(profile.email);
  const ref = await s.get(`email:${clean}`);
  if (ref) {
    const existing = await s.get(`user:${ref.id}`);
    if (existing) {
      const updated = {
        ...existing,
        last_sign_in: Date.now(),
        google: true,
        verified: true,
        name: profile.name || existing.name || '',
        picture: profile.picture || existing.picture || '',
      };
      await s.put(`user:${existing.id}`, updated);
      return updated;
    }
  }
  const count = (await s.get('users:count')) || 0;
  const owner = count === 0;
  const id = owner ? 'ali' : `u_${randomToken(9)}`;
  const user = {
    id,
    email: clean,
    owner,
    created: Date.now(),
    last_sign_in: Date.now(),
    verified: true,
    google: true,
    name: profile.name || '',
    picture: profile.picture || '',
    // No password: a Google-only account signs in through Google and nowhere else.
    salt: randomB64(16),
    hash: '',
  };
  await s.put(`user:${id}`, user);
  await s.put(`email:${clean}`, { id });
  const index = (await s.get('users:index')) || [];
  if (!index.includes(id)) await s.put('users:index', [...index, id]);
  await s.put('users:count', count + 1);
  return user;
}

// The ID token comes straight from Google's token endpoint over TLS, so the
// payload can be read without re-verifying the signature; the audience and
// issuer are still checked against what this app expects.
export function profileFromIdToken(idToken, clientId) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) return null;
  let payload;
  try {
    const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'));
    payload = JSON.parse(decodeURIComponent(escape(json)));
  } catch {
    return null;
  }
  if (payload.aud !== clientId) return null;
  if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') return null;
  if (!payload.email) return null;
  if (payload.email_verified === false) return null;
  if (payload.exp && payload.exp * 1000 < Date.now()) return null;
  return { email: payload.email, name: payload.name || '', picture: payload.picture || '' };
}
