// Outgoing mail, one function, two providers.
//
// Resend needs a verified domain (it refuses to send to real users from
// anything else). Brevo's free plan lets you verify a single sender address
// instead, which works with no domain at all. Whichever key is present in the
// environment decides the provider; no key means no mail, and the app keeps
// signup open instead of pretending to have sent something.

function fromAddress(env) {
  const raw = String(env.MAIL_FROM || '').trim();
  if (raw) return raw;
  // A sane default for each provider's own test sender.
  return env.RESEND_API_KEY ? 'Onion <onboarding@resend.dev>' : 'Onion <no-reply@onion.local>';
}

export function mailProvider(env) {
  if (env.RESEND_API_KEY) return 'resend';
  if (env.BREVO_API_KEY) return 'brevo';
  return '';
}

export async function sendMail(env, { to, subject, text, html }, fetchImpl = fetch) {
  const provider = mailProvider(env);
  if (!provider) return { ok: false, error: 'mail_not_configured' };
  const from = fromAddress(env);
  let url;
  let body;
  let headers = { 'content-type': 'application/json' };
  if (provider === 'resend') {
    url = 'https://api.resend.com/emails';
    headers.authorization = `Bearer ${env.RESEND_API_KEY}`;
    body = { from, to: [to], subject, text, html };
  } else {
    url = 'https://api.brevo.com/v3/smtp/email';
    headers['api-key'] = env.BREVO_API_KEY;
    const name = from.replace(/<.*>/, '').trim() || 'Onion';
    const address = (from.match(/<([^>]+)>/) || [])[1] || from;
    body = {
      sender: { name, email: address },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    };
  }
  try {
    const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const raw = await res.text();
    if (!res.ok) return { ok: false, error: `${provider} ${res.status}: ${raw.slice(0, 200)}`, provider };
    return { ok: true, provider, id: raw.slice(0, 120) };
  } catch (err) {
    return { ok: false, error: `${provider}: ${String(err.message || err).slice(0, 160)}`, provider };
  }
}

export function verificationMail(code, minutes) {
  const text = `كود تفعيل حسابك في Onion:\n\n${code}\n\nالكود صالح ${minutes} دقيقة. لو مش انت اللي عملت الحساب، اتجاهل الرسالة دي.`;
  const html = `<div dir="rtl" style="font-family:system-ui,Segoe UI,Arial;line-height:1.7">
  <p>كود تفعيل حسابك في Onion:</p>
  <p style="font-size:30px;letter-spacing:6px;font-weight:700">${code}</p>
  <p style="color:#555">الكود صالح ${minutes} دقيقة. لو مش انت اللي عملت الحساب، اتجاهل الرسالة دي.</p>
</div>`;
  return { subject: 'كود تفعيل Onion', text, html };
}
