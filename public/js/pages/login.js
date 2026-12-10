import { api, homeFor, showError } from '../app.js';

const form = document.getElementById('loginForm');
const errorBox = document.getElementById('loginError');
const button = document.getElementById('loginBtn');
const password = document.getElementById('password');
const passwordToggle = document.getElementById('passwordToggle');
const next = new URLSearchParams(location.search).get('next');

function goHome(user) {
  location.href = next && next.startsWith('/') && !next.startsWith('//') ? next : homeFor(user);
}

passwordToggle.addEventListener('click', () => {
  const isVisible = password.type === 'password';
  password.type = isVisible ? 'text' : 'password';
  passwordToggle.setAttribute('aria-pressed', String(isVisible));
  passwordToggle.setAttribute('aria-label', isVisible ? 'Hide password' : 'Show password');
  passwordToggle.title = isVisible ? 'Hide password' : 'Show password';
  passwordToggle.querySelector('[data-eye-open]').classList.toggle('hidden', isVisible);
  passwordToggle.querySelector('[data-eye-closed]').classList.toggle('hidden', !isVisible);
});

// Already logged in? Skip the form.
fetch('/api/auth/me', { credentials: 'same-origin' })
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => data && goHome(data.user))
  .catch(() => {});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.classList.add('hidden');
  button.disabled = true;
  button.textContent = 'Logging in…';
  try {
    const { user } = await api('/auth/login', {
      method: 'POST',
      body: { email: form.email.value, password: form.password.value },
    });
    goHome(user);
  } catch (err) {
    showError(errorBox, err.message);
    button.disabled = false;
    button.textContent = 'Log in';
  }
});

document.querySelectorAll('[data-email]').forEach((btn) => {
  btn.addEventListener('click', () => {
    form.email.value = btn.dataset.email;
    form.password.value = btn.dataset.password;
    form.requestSubmit();
  });
});

// Show the demo-account shortcuts only when the server runs with SEED_DEMO=true.
fetch('/api/health')
  .then((r) => r.json())
  .then((h) => h.demo && document.getElementById('demoBox').classList.remove('hidden'))
  .catch(() => {});
