// Sign-in / sign-up screen. One form, two modes. Nothing is fetched until the
// user is authenticated, and the app is only shown once /api/auth/me says so.

const API = window.API_BASE || '';
const $ = (id) => document.getElementById(id);

const viewAuth = $('view-auth');
// The dashboard is a separate site now; this page may not contain it at all.
const viewDash = $('view-dash');
const viewChat = $('view-chat');
const composer = $('composer');
const logoutBtn = $('logout-btn');

let mode = 'login'; // or 'signup'

function setMode(next) {
  mode = next;
  $('auth-sub').textContent = mode === 'login' ? 'ادخل بحسابك' : 'اعمل حساب جديد';
  $('auth-submit').textContent = mode === 'login' ? 'ادخل' : 'اعمل الحساب';
  $('auth-toggle').textContent = mode === 'login' ? 'سجّل بالإيميل' : 'عندي حساب — ادخل';
  $('auth-pass').setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
  $('auth-error').classList.add('hidden');
}

function showError(message) {
  const box = $('auth-error');
  box.textContent = message;
  box.classList.remove('hidden');
}

export function showAuth() {
  viewAuth.classList.remove('hidden');
  if (viewDash) viewDash.classList.add('hidden');
  viewChat.classList.add('hidden');
  composer.classList.add('hidden');
  logoutBtn.classList.add('hidden');
  window.ONION_USER = null;
  $('auth-email').focus();
}

export function showApp(user) {
  window.ONION_USER = user;
  viewAuth.classList.add('hidden');
  logoutBtn.classList.remove('hidden');
  // The route decides which screen: /dashboard or the chat at /.
  if (typeof window.applyRoute === 'function') window.applyRoute();
  window.dispatchEvent(new CustomEvent('onion:signed-in', { detail: user }));
}


// ---- waiting for the activation code --------------------------------------
let resendTimer = null;

function showPending(email, problem) {
  $('auth-form').classList.add('hidden');
  $('auth-note').classList.add('hidden');
  $('verify-box').classList.remove('hidden');
  $('verify-email').textContent = email;
  const note = $('verify-note');
  if (problem) {
    note.textContent = problem;
    note.classList.add('bad');
  } else {
    note.innerHTML = `بعتنالك كود ٦ أرقام على <b id="verify-email" dir="ltr">${email}</b>. الكود صالح ٣٠ دقيقة.`;
    note.classList.remove('bad');
  }
  $('verify-code').focus();
  startResendCooldown(60);
}

function startResendCooldown(seconds) {
  const btn = $('verify-resend');
  clearInterval(resendTimer);
  let left = seconds;
  const tick = () => {
    if (left <= 0) {
      clearInterval(resendTimer);
      btn.disabled = false;
      btn.textContent = 'ابعت الكود تاني';
      return;
    }
    btn.disabled = true;
    btn.textContent = `ابعت تاني بعد ${left} ثانية`;
    left -= 1;
  };
  tick();
  resendTimer = setInterval(tick, 1000);
}

function showVerifyError(message) {
  const box = $('verify-error');
  box.textContent = message;
  box.classList.remove('hidden');
}

$('verify-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('verify-email').textContent.trim();
  const code = $('verify-code').value.replace(/\D/g, '');
  const btn = $('verify-submit');
  btn.disabled = true;
  $('verify-error').classList.add('hidden');
  try {
    const res = await fetch(`${API}/api/auth/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.user) {
      showVerifyError(data.error || 'الكود مش مظبوط، جرّب تاني.');
      return;
    }
    clearInterval(resendTimer);
    showApp(data.user);
  } catch (err) {
    showVerifyError('مش قادر أوصل للسيرفر.');
  } finally {
    btn.disabled = false;
  }
});

$('verify-resend').addEventListener('click', async () => {
  const email = $('verify-email').textContent.trim();
  $('verify-error').classList.add('hidden');
  try {
    const res = await fetch(`${API}/api/auth/resend`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showVerifyError(data.error || 'مش قادر أبعت كود جديد.');
      if (data.wait) startResendCooldown(Number(data.wait) || 60);
      return;
    }
    startResendCooldown(60);
    $('verify-note').textContent = 'بعتنا كود جديد. بص على إيميلك.';
  } catch (err) {
    showVerifyError('مش قادر أوصل للسيرفر.');
  }
});

$('auth-toggle').addEventListener('click', () => setMode(mode === 'login' ? 'signup' : 'login'));

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('auth-email').value.trim();
  const password = $('auth-pass').value;
  const btn = $('auth-submit');
  btn.disabled = true;
  $('auth-error').classList.add('hidden');
  try {
    const res = await fetch(`${API}/api/auth/${mode === 'login' ? 'login' : 'signup'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (data.pending && data.email) {
      $('auth-pass').value = '';
      showPending(data.email, data.sent ? null : data.error);
      return;
    }
    if (!res.ok || !data.user) {
      showError(data.error || 'حصلت مشكلة، جرّب تاني.');
      return;
    }
    $('auth-pass').value = '';
    showApp(data.user);
  } catch (err) {
    showError('مش قادر أوصل للسيرفر.');
  } finally {
    btn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'same-origin' });
  } catch {}
  location.reload();
});

// The activation copy depends on the server's switch, not on a guess.
(async () => {
  try {
    const res = await fetch(`${API}/api/health`);
    const data = await res.json();
    const note = $('auth-note');
    if (note && data.verify_emails) {
      note.textContent = 'بعد ما تعمل الحساب هنيجيلك كود ٦ أرقام على إيميلك، وتفعّله بيه قبل ما تدخل. الباسورد ٦ حروف على الأقل — خليه طويل ومتشاركوش.';
    }
  } catch {}
})();

// Boot: ask the server who we are.
(async () => {
  try {
    const res = await fetch(`${API}/api/auth/me`, { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (data.user) showApp(data.user);
    else showAuth();
  } catch {
    showAuth();
  }
})();
