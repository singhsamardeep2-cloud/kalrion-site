import { APP_CONFIG } from './config.js';

type Channel = 'email' | 'phone';
type Step = 'request' | 'verify';

interface ApiErrorPayload {
  error?: { message?: string; code?: string };
}

interface AuthUserPayload {
  user?: {
    id: string;
    role: 'customer' | 'admin';
    identities: Array<{ provider: string; identifier: string }>;
  };
}

let channel: Channel = 'email';
let step: Step = 'request';
let cooldownTimer: number | undefined;

const byId = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required element #${id}`);
  return el as T;
};

const tabs = document.querySelectorAll<HTMLButtonElement>('.auth-tab');
const emailWrap = byId<HTMLDivElement>('email-field-wrap');
const phoneWrap = byId<HTMLDivElement>('phone-field-wrap');
const emailInput = byId<HTMLInputElement>('email-input');
const phoneInput = byId<HTMLInputElement>('phone-input');
const otpWrap = byId<HTMLDivElement>('otp-code-wrap');
const otpInput = byId<HTMLInputElement>('otp-input');
const feedback = byId<HTMLParagraphElement>('auth-feedback');
const submitBtn = byId<HTMLButtonElement>('otp-submit-btn');
const resendBtn = byId<HTMLButtonElement>('otp-resend-btn');
const form = byId<HTMLFormElement>('otp-form');
const authFormView = byId<HTMLDivElement>('auth-form-view');
const signedInView = byId<HTMLDivElement>('signed-in-view');
const signedInIdentity = byId<HTMLParagraphElement>('signed-in-identity');
const signedInRole = byId<HTMLParagraphElement>('signed-in-role');
const adminLink = byId<HTMLAnchorElement>('admin-link');
const logoutBtn = byId<HTMLButtonElement>('logout-btn');

function setMessage(text: string, type: 'error' | 'info' = 'info'): void {
  feedback.textContent = text;
  feedback.className = text ? `auth-msg ${type}` : 'auth-msg';
}

function stopCooldown(): void {
  if (cooldownTimer !== undefined) {
    window.clearInterval(cooldownTimer);
    cooldownTimer = undefined;
  }
}

function startCooldown(seconds: number): void {
  stopCooldown();
  let remaining = seconds;
  resendBtn.style.display = 'inline-flex';
  resendBtn.disabled = true;
  resendBtn.textContent = `Resend Code (${remaining}s)`;

  cooldownTimer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      stopCooldown();
      resendBtn.disabled = false;
      resendBtn.textContent = 'Resend Code';
    } else {
      resendBtn.textContent = `Resend Code (${remaining}s)`;
    }
  }, 1000);
}

function resetToRequestStep(): void {
  step = 'request';
  stopCooldown();
  otpWrap.style.display = 'none';
  otpInput.required = false;
  otpInput.value = '';
  resendBtn.style.display = 'none';
  submitBtn.textContent = 'Send 6-Digit Code';
  setMessage('');
}

function switchChannel(next: Channel): void {
  channel = next;
  tabs.forEach((tab) => {
    const active = tab.dataset.channel === next;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });
  emailWrap.style.display = next === 'email' ? 'block' : 'none';
  phoneWrap.style.display = next === 'phone' ? 'block' : 'none';
  emailInput.required = next === 'email';
  phoneInput.required = next === 'phone';
  resetToRequestStep();
}

function getIdentifierPayload(): { email?: string; phone?: string } | null {
  if (channel === 'email') {
    const email = emailInput.value.trim().toLowerCase();
    if (!email) {
      setMessage('Enter a valid email address.', 'error');
      return null;
    }
    return { email };
  }

  const digits = phoneInput.value.replace(/\D/g, '');
  if (!/^[6-9]\d{9}$/.test(digits)) {
    setMessage('Enter a valid 10-digit Indian mobile number starting with 6–9.', 'error');
    return null;
  }
  return { phone: `+91${digits}` };
}

async function requestCode(): Promise<void> {
  const payload = getIdentifierPayload();
  if (!payload) return;

  submitBtn.disabled = true;
  resendBtn.disabled = true;
  setMessage('Sending verification code…');

  try {
    const res = await fetch(`${APP_CONFIG.apiBaseUrl}/auth/${channel}/request-otp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload)
    });
    const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & {
      message?: string;
      cooldownSeconds?: number;
    };

    if (!res.ok) {
      setMessage(data.error?.message ?? 'Could not send verification code.', 'error');
      return;
    }

    step = 'verify';
    otpWrap.style.display = 'block';
    otpInput.required = true;
    otpInput.focus();
    submitBtn.textContent = 'Verify & Sign In';
    startCooldown(data.cooldownSeconds ?? 60);
    setMessage(data.message ?? 'If eligible, a 6-digit verification code has been sent.');
  } catch {
    setMessage('Unable to reach authentication server.', 'error');
  } finally {
    submitBtn.disabled = false;
  }
}

async function verifyCode(): Promise<void> {
  const payload = getIdentifierPayload();
  if (!payload) return;

  const code = otpInput.value.trim();
  if (!/^\d{6}$/.test(code)) {
    setMessage('Enter the 6-digit numeric verification code.', 'error');
    return;
  }

  submitBtn.disabled = true;
  setMessage('Verifying code…');

  try {
    const res = await fetch(`${APP_CONFIG.apiBaseUrl}/auth/${channel}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ ...payload, code })
    });
    const data = (await res.json().catch(() => ({}))) as ApiErrorPayload & AuthUserPayload;
    if (!res.ok) {
      setMessage(data.error?.message ?? 'Verification failed.', 'error');
      return;
    }
    stopCooldown();
    if (data.user) {
      renderSignedIn(data.user);
    } else {
      await checkSession();
    }
  } catch {
    setMessage('Unable to reach authentication server.', 'error');
  } finally {
    submitBtn.disabled = false;
  }
}

function renderSignedIn(user: NonNullable<AuthUserPayload['user']>): void {
  authFormView.style.display = 'none';
  signedInView.classList.add('visible');
  signedInIdentity.textContent = user.identities[0]?.identifier ?? user.id;
  signedInRole.textContent = `Role: ${user.role}`;
  adminLink.style.display = user.role === 'admin' ? 'inline-flex' : 'none';
}

async function checkSession(): Promise<void> {
  try {
    const res = await fetch(`${APP_CONFIG.apiBaseUrl}/auth/me`, { credentials: 'include' });
    if (!res.ok) return;
    const data = (await res.json()) as AuthUserPayload;
    if (data.user) renderSignedIn(data.user);
  } catch {
    // Stay on login form if API isn't running locally
  }
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const next = tab.dataset.channel === 'phone' ? 'phone' : 'email';
    switchChannel(next);
  });
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (step === 'request') {
    void requestCode();
  } else {
    void verifyCode();
  }
});

resendBtn.addEventListener('click', () => {
  void requestCode();
});

logoutBtn.addEventListener('click', async () => {
  try {
    await fetch(`${APP_CONFIG.apiBaseUrl}/auth/logout`, {
      method: 'POST',
      credentials: 'include'
    });
  } finally {
    signedInView.classList.remove('visible');
    authFormView.style.display = 'block';
    resetToRequestStep();
  }
});

void checkSession();
