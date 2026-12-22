// Email verification: a six-digit code, thirty minutes, one send a minute,
// and a hard stop on signing in until the code is entered.
//
// The switch is env.VERIFY_EMAILS === '1' AND a mail provider being configured.
// Without both, signup stays open the way it was: the app never claims to have
// sent a code it could not send.

import { kvStore } from './store.js';
import { sendMail, mailProvider, verificationMail } from './mail.js';

const CODE_TTL_MS = 30 * 60 * 1000;
const RESEND_EVERY_MS = 60 * 1000;
const MAX_TRIES = 6;

export function verificationEnabled(env) {
  return String(env.VERIFY_EMAILS || '') === '1' && Boolean(mailProvider(env));
}

export function newCode() {
  const buf = new Uint8Array(4);
  crypto.getRandomValues(buf);
  const n = ((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) >>> 0;
  return String(n % 1000000).padStart(6, '0');
}

export async function readVerify(env, userId) {
  return (await kvStore(env).get(`verify:${userId}`)) || null;
}

// Sends a fresh code and stores it. A send inside the last minute is refused
// with the seconds left, so the button cannot be used as a mail cannon.
export async function issueCode(env, user, fetchImpl = fetch) {
  const s = kvStore(env);
  const prev = await readVerify(env, user.id);
  const now = Date.now();
  if (prev && prev.sentAt && now - prev.sentAt < RESEND_EVERY_MS) {
    return { error: 'استنى شوية قبل ما تطلب كود تاني.', code: 'too_soon', wait: Math.ceil((RESEND_EVERY_MS - (now - prev.sentAt)) / 1000) };
  }
  const code = newCode();
  const rec = { code, sentAt: now, expires: now + CODE_TTL_MS, tries: 0, to: user.email };
  const mail = verificationMail(code, Math.round(CODE_TTL_MS / 60000));
  const sent = await sendMail(env, { to: user.email, ...mail }, fetchImpl);
  if (!sent.ok) {
    // Nothing was delivered, so nothing is stored: the next attempt starts clean.
    return { error: 'مش قادر أبعت الرسالة دلوقتي. جرّب تاني بعد شوية.', code: 'mail_failed', detail: sent.error };
  }
  await s.put(`verify:${user.id}`, rec);
  return { ok: true, provider: sent.provider, expires: rec.expires };
}

// Checks a code and marks the account verified. Wrong codes count against a
// small budget so the six digits cannot be brute-forced.
export async function confirmCode(env, user, input) {
  const s = kvStore(env);
  const code = String(input || '').replace(/\D/g, '');
  const rec = await readVerify(env, user.id);
  if (!rec) return { error: 'مفيش كود مطلوب. اطلب كود جديد.', code: 'no_code' };
  if (rec.expires < Date.now()) {
    await s.delete(`verify:${user.id}`);
    return { error: 'الكود انتهت صلاحيته. اطلب كود جديد.', code: 'expired' };
  }
  if (rec.tries >= MAX_TRIES) {
    await s.delete(`verify:${user.id}`);
    return { error: 'محاولات كتير غلط. اطلب كود جديد.', code: 'too_many' };
  }
  if (code.length !== 6 || code !== rec.code) {
    await s.put(`verify:${user.id}`, { ...rec, tries: (rec.tries || 0) + 1 });
    return { error: 'الكود غلط. راجع الرسالة وجرّب تاني.', code: 'bad_code' };
  }
  await s.delete(`verify:${user.id}`);
  const fresh = await s.get(`user:${user.id}`);
  if (fresh) await s.put(`user:${user.id}`, { ...fresh, verified: true, verified_at: Date.now() });
  return { ok: true };
}

// True when this account still needs a code before it can sign in. The owner
// of the install is always let in, and so is any account created while
// verification was off.
export function needsVerification(env, user) {
  if (!verificationEnabled(env)) return false;
  if (!user || user.owner) return false;
  return user.verified === false;
}
