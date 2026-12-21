// The dashboard site's own boot: sign in, then hand the screen to dashboard.js.
// It has no chat and no routing — this origin has exactly one screen.

const API = window.API_BASE || '';
const $ = (id) => document.getElementById(id);

const viewAuth = $('view-auth');
const viewDash = $('view-dash');
const logoutBtn = $('logout-btn');

function showAuth() {
  window.ONION_USER = null;
  viewAuth.classList.remove('hidden');
  viewDash.classList.add('hidden');
  logoutBtn.classList.add('hidden');
  $('auth-email').focus();
}

function showDash(user) {
  window.ONION_USER = user;
  viewAuth.classList.add('hidden');
  viewDash.classList.remove('hidden');
  logoutBtn.classList.remove('hidden');
  window.dispatchEvent(new CustomEvent('onion:signed-in', { detail: user }));
}

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('auth-submit');
  const errBox = $('auth-error');
  btn.disabled = true;
  errBox.classList.add('hidden');
  try {
    const res = await fetch(`${API}/api/auth/login`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: $('auth-email').value.trim(), password: $('auth-pass').value }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.user) {
      errBox.textContent = data.error || 'مش قادر أدخل.';
      errBox.classList.remove('hidden');
      return;
    }
    $('auth-pass').value = '';
    showDash(data.user);
  } catch (err) {
    errBox.textContent = 'مش قادر أوصل للسيرفر.';
    errBox.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'same-origin' });
  } catch {}
  showAuth();
});

window.addEventListener('onion:signed-out', showAuth);

(async () => {
  try {
    const r = await fetch(`${API}/api/auth/me`, { credentials: 'same-origin' });
    const data = await r.json().catch(() => ({}));
    if (data.user) showDash(data.user);
    else showAuth();
  } catch {
    showAuth();
  }
})();
