import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AuditLogsResponseSchema,
  AuthMeResponseSchema,
  OtpRequestResponseSchema
} from '@kalrion/contracts';
import { buildApp } from '../src/app.js';
import { InMemoryAuthRepository } from '../src/modules/auth/memory-repository.js';
import type { EmailProvider, SmsProvider, TurnstileVerifier } from '../src/modules/auth/ports.js';
import { loadConfig } from '../src/platform/config.js';

function createTestHarness(overrides: Record<string, string> = {}) {
  const sentEmails = new Map<string, string>();
  const sentSms = new Map<string, string>();

  const emailProvider: EmailProvider = {
    async sendOtp(email, code) {
      sentEmails.set(email, code);
    }
  };
  const smsProvider: SmsProvider = {
    async sendOtp(phone, code) {
      sentSms.set(phone, code);
    }
  };
  const turnstileVerifier: TurnstileVerifier = {
    async verify(token) {
      return token !== 'bad-captcha';
    }
  };

  const repo = new InMemoryAuthRepository();
  const config = loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: randomBytes(32).toString('hex'),
    ADMIN_BOOTSTRAP_EMAIL: 'admin@kalrion.in',
    WEB_ORIGIN: 'https://staging.kalrion.in',
    OTP_COOLDOWN_SECONDS: '60',
    OTP_TTL_SECONDS: '300',
    OTP_MAX_ATTEMPTS: '5',
    SMS_DAILY_CAP: '2',
    ...overrides
  });

  return { repo, config, sentEmails, sentSms, emailProvider, smsProvider, turnstileVerifier };
}

function extractCookieHeader(setCookieHeader: string | string[] | undefined): string {
  const raw = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!raw) throw new Error('Expected Set-Cookie header');
  return raw.split(';')[0] ?? '';
}

describe('kalrion-api Phase 2 auth & RBAC', () => {
  it('completes full Email 6-digit OTP login, /me, and logout revocation', async () => {
    const h = createTestHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.repo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/request-otp',
      payload: { email: 'Customer@Kalrion.in' }
    });
    expect(reqRes.statusCode).toBe(200);
    expect(OtpRequestResponseSchema.safeParse(reqRes.json()).success).toBe(true);

    const code = h.sentEmails.get('customer@kalrion.in');
    expect(code).toMatch(/^\d{6}$/);

    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/verify',
      payload: { email: 'customer@kalrion.in', code }
    });
    expect(verifyRes.statusCode).toBe(200);

    const setCookie = String(verifyRes.headers['set-cookie']);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');

    const cookie = extractCookieHeader(verifyRes.headers['set-cookie']);
    const meRes = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie }
    });
    expect(meRes.statusCode).toBe(200);
    const parsedMe = AuthMeResponseSchema.parse(meRes.json());
    expect(parsedMe.user.role).toBe('customer');
    expect(parsedMe.user.identities[0]?.provider).toBe('email_otp');

    // Logout revokes session server-side
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie, origin: 'https://staging.kalrion.in' }
    });
    expect(logoutRes.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/me',
      headers: { cookie }
    });
    expect(afterLogout.statusCode).toBe(401);

    await app.close();
  });

  it('normalizes and verifies Indian (+91) mobile OTP and rejects non-Indian numbers', async () => {
    const h = createTestHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.repo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    // Reject non-Indian / invalid mobile numbers
    for (const badPhone of ['+14155552671', '+447911123456', '+915876543210', '12345']) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/phone/request-otp',
        payload: { phone: badPhone }
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }

    // Valid Indian number with spaces normalizes to +919876543210
    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '98765 43210' }
    });
    expect(reqRes.statusCode).toBe(200);

    const code = h.sentSms.get('+919876543210');
    expect(code).toMatch(/^\d{6}$/);

    const verifyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/verify',
      payload: { phone: '+91-98765-43210', code }
    });
    expect(verifyRes.statusCode).toBe(200);
    expect(verifyRes.json().user.identities[0].identifier).toBe('+919876543210');
    expect(verifyRes.json().user.identities[0].provider).toBe('phone_otp');

    await app.close();
  });

  it('enforces resend cooldown, daily SMS spend cap, and Turnstile verification', async () => {
    const h = createTestHarness({ SMS_DAILY_CAP: '2' });
    const app = await buildApp({
      config: h.config,
      authRepository: h.repo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    // Turnstile rejection
    const botRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '9876543210', turnstileToken: 'bad-captcha' }
    });
    expect(botRes.statusCode).toBe(403);

    // 1st SMS OK
    const r1 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '9876543210' }
    });
    expect(r1.statusCode).toBe(200);

    // Immediate resend hits 60s cooldown with Retry-After
    const cooldown = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '9876543210' }
    });
    expect(cooldown.statusCode).toBe(429);
    expect(cooldown.json().error.code).toBe('OTP_COOLDOWN');
    expect(Number(cooldown.headers['retry-after'])).toBeGreaterThan(0);

    // 2nd SMS (different number) consumes cap
    const r2 = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '9876543211' }
    });
    expect(r2.statusCode).toBe(200);

    // 3rd SMS hits global daily spend cap
    const capped = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/phone/request-otp',
      payload: { phone: '9876543212' }
    });
    expect(capped.statusCode).toBe(429);
    expect(capped.json().error.code).toBe('SMS_DAILY_CAP_REACHED');

    await app.close();
  });

  it('locks OTP challenge after 5 failed attempts even if the correct code is tried next', async () => {
    const h = createTestHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.repo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/request-otp',
      payload: { email: 'locktest@kalrion.in' }
    });
    const realCode = h.sentEmails.get('locktest@kalrion.in')!;
    const wrongCode = realCode === '000000' ? '111111' : '000000';

    for (let i = 1; i <= 4; i++) {
      const fail = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/email/verify',
        payload: { email: 'locktest@kalrion.in', code: wrongCode }
      });
      expect(fail.statusCode).toBe(401);
    }

    const fifth = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/verify',
      payload: { email: 'locktest@kalrion.in', code: wrongCode }
    });
    expect(fifth.statusCode).toBe(429);
    expect(fifth.json().error.code).toBe('OTP_LOCKED');

    // Even the real code must now be rejected
    const afterLock = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/verify',
      payload: { email: 'locktest@kalrion.in', code: realCode }
    });
    expect(afterLock.statusCode).toBe(429);
    expect(afterLock.json().error.code).toBe('OTP_LOCKED');

    await app.close();
  });

  it('enforces RBAC on /api/v1/admin/audit-logs, bootstraps admin, and never logs plaintext OTP', async () => {
    const h = createTestHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.repo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    // Unauthenticated -> 401
    const unauth = await app.inject({ method: 'GET', url: '/api/v1/admin/audit-logs' });
    expect(unauth.statusCode).toBe(401);

    // Regular customer -> 403
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/request-otp',
      payload: { email: 'viewer@kalrion.in' }
    });
    const custCode = h.sentEmails.get('viewer@kalrion.in')!;
    const custLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/verify',
      payload: { email: 'viewer@kalrion.in', code: custCode }
    });
    const custCookie = extractCookieHeader(custLogin.headers['set-cookie']);

    const forbidden = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs',
      headers: { cookie: custCookie }
    });
    expect(forbidden.statusCode).toBe(403);

    // Bootstrapped admin -> 200
    await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/request-otp',
      payload: { email: 'admin@kalrion.in' }
    });
    const adminCode = h.sentEmails.get('admin@kalrion.in')!;
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/email/verify',
      payload: { email: 'admin@kalrion.in', code: adminCode }
    });
    expect(adminLogin.json().user.role).toBe('admin');
    const adminCookie = extractCookieHeader(adminLogin.headers['set-cookie']);

    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs',
      headers: { cookie: adminCookie }
    });
    expect(auditRes.statusCode).toBe(200);
    const parsedLogs = AuditLogsResponseSchema.parse(auditRes.json());
    expect(parsedLogs.total).toBeGreaterThan(0);

    // Plaintext OTP codes must NEVER appear in audit logs
    const serialized = JSON.stringify(parsedLogs.items);
    expect(serialized).not.toContain(custCode);
    expect(serialized).not.toContain(adminCode);
    expect(serialized).toContain('auth.admin_bootstrapped');

    // Cross-origin logout CSRF rejected
    const csrfLogout = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: { cookie: adminCookie, origin: 'https://evil.example' }
    });
    expect(csrfLogout.statusCode).toBe(403);

    await app.close();
  });

  it('refuses to start in production without DATABASE_URL and strong SESSION_SECRET', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/DATABASE_URL/);
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://u:p@host/db',
        SESSION_SECRET: 'too-short'
      })
    ).toThrow(/SESSION_SECRET/);
  });
});
