import { apiFetch } from '/js/api.js';

const loginForm = document.getElementById('loginForm');
const registerForm = document.getElementById('registerForm');
const authAlert = document.getElementById('authAlert');
const togglePasswordBtn = document.getElementById('togglePasswordBtn');
const passwordInput = document.getElementById('password');
const fillDemoBtn = document.getElementById('fillDemoBtn');

function showAuthError(message) {
  if (!authAlert) return;
  authAlert.textContent = message;
  authAlert.classList.remove('hidden');
}

function clearAuthError() {
  if (!authAlert) return;
  authAlert.textContent = '';
  authAlert.classList.add('hidden');
}

// Redirect authenticated users straight to dashboard
(async () => {
  try {
    const data = await apiFetch('/api/auth/me', { silent: true });
    if (data?.user) {
      window.location.href = '/dashboard.html';
    }
  } catch (_) {}
})();

// Toggle password visibility
if (togglePasswordBtn && passwordInput) {
  togglePasswordBtn.addEventListener('click', () => {
    const nextType = passwordInput.type === 'password' ? 'text' : 'password';
    passwordInput.type = nextType;
    togglePasswordBtn.setAttribute('aria-pressed', String(nextType === 'text'));
  });
}

// Fill seeded demo credentials
if (fillDemoBtn) {
  fillDemoBtn.addEventListener('click', () => {
    const emailEl = document.getElementById('email');
    if (emailEl) emailEl.value = 'demo@codealpha.com';
    if (passwordInput) passwordInput.value = 'password123';
    clearAuthError();
  });
}

// Login submission
if (loginForm) {
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthError();

    const email = document.getElementById('email').value.trim();
    const password = passwordInput.value;
    const submitBtn = document.getElementById('loginSubmitBtn');

    if (!email || !password) {
      showAuthError('Please enter both your email address and password.');
      return;
    }

    try {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Signing in...';

      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      window.location.href = '/dashboard.html';
    } catch (err) {
      showAuthError(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });
}

// Registration submission
if (registerForm) {
  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearAuthError();

    const name = document.getElementById('name').value.trim();
    const email = document.getElementById('email').value.trim();
    const password = passwordInput.value;
    const submitBtn = document.getElementById('registerSubmitBtn');

    if (name.length < 2) {
      showAuthError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!email || !email.includes('@')) {
      showAuthError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      showAuthError('Password must be at least 6 characters long.');
      return;
    }

    try {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creating account...';

      await apiFetch('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password }),
      });

      window.location.href = '/dashboard.html';
    } catch (err) {
      showAuthError(err.message);
      submitBtn.disabled = false;
      submitBtn.textContent = 'Create Account';
    }
  });
}
