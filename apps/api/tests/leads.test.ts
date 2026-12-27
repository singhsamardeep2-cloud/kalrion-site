import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AuditLogsResponseSchema,
  LeadListResponseSchema,
  sanitizeCsvCell
} from '@kalrion/contracts';
import { buildApp } from '../src/app.js';
import { InMemoryAuthRepository } from '../src/modules/auth/memory-repository.js';
import type { EmailProvider, SmsProvider, TurnstileVerifier } from '../src/modules/auth/ports.js';
import { InMemoryLeadsRepository } from '../src/modules/leads/memory-repository.js';
import { loadConfig } from '../src/platform/config.js';

function createHarness() {
  const sentEmails = new Map<string, string>();
  const emailProvider: EmailProvider = {
    async sendOtp(email, code) {
      sentEmails.set(email, code);
    }
  };
  const smsProvider: SmsProvider = { async sendOtp() {} };
  const turnstileVerifier: TurnstileVerifier = {
    async verify() {
      return true;
    }
  };

  const config = loadConfig({
    NODE_ENV: 'test',
    SESSION_SECRET: randomBytes(32).toString('hex'),
    ADMIN_BOOTSTRAP_EMAIL: 'admin@kalrion.in',
    WEB_ORIGIN: 'https://staging.kalrion.in'
  });

  const authRepo = new InMemoryAuthRepository();
  const leadsRepo = new InMemoryLeadsRepository();

  return { config, authRepo, leadsRepo, sentEmails, emailProvider, smsProvider, turnstileVerifier };
}

async function loginAs(
  app: Awaited<ReturnType<typeof buildApp>>,
  sentEmails: Map<string, string>,
  email: string
): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/api/v1/auth/email/request-otp',
    payload: { email }
  });
  const code = sentEmails.get(email)!;
  const res = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/email/verify',
    payload: { email, code }
  });
  const raw = Array.isArray(res.headers['set-cookie'])
    ? res.headers['set-cookie'][0]
    : res.headers['set-cookie'];
  return String(raw).split(';')[0] ?? '';
}

describe('kalrion-api Phase 3 leads & CRM', () => {
  it('supports public lead capture with Idempotency-Key deduplication', async () => {
    const h = createHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.authRepo,
      leadsRepository: h.leadsRepo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    const payload = {
      page: 'Loan EMI Calculator',
      actionType: 'WhatsApp Click',
      details: 'Loan Amount: ₹50,00,000 | Rate: 8.5%',
      contactPhone: '9876543210'
    };

    const first = await app.inject({
      method: 'POST',
      url: '/api/v1/leads',
      headers: { 'idempotency-key': 'idem-lead-001' },
      payload
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().deduplicated).toBe(false);
    expect(first.json().lead.contactPhone).toBe('+919876543210');

    const retry = await app.inject({
      method: 'POST',
      url: '/api/v1/leads',
      headers: { 'idempotency-key': 'idem-lead-001' },
      payload
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json().deduplicated).toBe(true);
    expect(retry.json().lead.id).toBe(first.json().lead.id);

    await app.close();
  });

  it('enforces RBAC on /api/v1/admin/leads, PATCH status, and CSV export', async () => {
    const h = createHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.authRepo,
      leadsRepository: h.leadsRepo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/leads',
      payload: {
        page: 'Tax Planner',
        actionType: 'Form Submit',
        details: 'Gross Income: ₹15L'
      }
    });
    const leadId = createRes.json().lead.id as string;

    // Unauthenticated -> 401
    expect((await app.inject({ method: 'GET', url: '/api/v1/admin/leads' })).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/admin/leads/export' })).statusCode
    ).toBe(401);

    // Customer -> 403
    const custCookie = await loginAs(app, h.sentEmails, 'customer@kalrion.in');
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/admin/leads',
          headers: { cookie: custCookie }
        })
      ).statusCode
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: `/api/v1/admin/leads/${leadId}`,
          headers: { cookie: custCookie },
          payload: { status: 'contacted' }
        })
      ).statusCode
    ).toBe(403);

    // Admin -> 200
    const adminCookie = await loginAs(app, h.sentEmails, 'admin@kalrion.in');
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/leads?search=15L&page=Tax%20Planner',
      headers: { cookie: adminCookie }
    });
    expect(listRes.statusCode).toBe(200);
    const parsed = LeadListResponseSchema.parse(listRes.json());
    expect(parsed.total).toBe(1);
    expect(parsed.metrics.popularSource).toBe('Tax Planner');

    // Status update + state-machine check
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/leads/${leadId}`,
      headers: { cookie: adminCookie },
      payload: { status: 'contacted' }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().lead.status).toBe('contacted');

    // Close then attempt invalid direct jump qualified (closed -> qualified is disallowed)
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/leads/${leadId}`,
      headers: { cookie: adminCookie },
      payload: { status: 'closed' }
    });
    const invalidJump = await app.inject({
      method: 'PATCH',
      url: `/api/v1/admin/leads/${leadId}`,
      headers: { cookie: adminCookie },
      payload: { status: 'qualified' }
    });
    expect(invalidJump.statusCode).toBe(409);
    expect(invalidJump.json().error.code).toBe('INVALID_STATUS_TRANSITION');

    await app.close();
  });

  it('neutralizes CSV formula injection (CWE-1236) and records audit events', async () => {
    expect(sanitizeCsvCell("=cmd|'/C calc'!A0")).toBe(`"'=cmd|'/C calc'!A0"`);
    expect(sanitizeCsvCell('+SUM(1,2)')).toBe(`"'+SUM(1,2)"`);
    expect(sanitizeCsvCell('-2+3')).toBe(`"'-2+3"`);
    expect(sanitizeCsvCell('@IMPORTXML()')).toBe(`"'@IMPORTXML()"`);
    expect(sanitizeCsvCell('normal "quoted"')).toBe(`"normal ""quoted"""`);

    const h = createHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.authRepo,
      leadsRepository: h.leadsRepo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/leads',
      payload: {
        page: 'Home Page',
        actionType: 'Form Submit',
        details: '=HYPERLINK("https://evil.example","Click") | <img src=x onerror=alert(1)>'
      }
    });

    const adminCookie = await loginAs(app, h.sentEmails, 'admin@kalrion.in');
    const csvRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/leads/export',
      headers: { cookie: adminCookie }
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    expect(csvRes.body).toContain(`"'=HYPERLINK`);

    const auditRes = await app.inject({
      method: 'GET',
      url: '/api/v1/admin/audit-logs',
      headers: { cookie: adminCookie }
    });
    const logs = AuditLogsResponseSchema.parse(auditRes.json());
    expect(logs.items.some((e) => e.event === 'leads.csv_exported')).toBe(true);

    await app.close();
  });

  it('rate-limits public lead ingestion per IP', async () => {
    const h = createHarness();
    const app = await buildApp({
      config: h.config,
      authRepository: h.authRepo,
      leadsRepository: h.leadsRepo,
      emailProvider: h.emailProvider,
      smsProvider: h.smsProvider,
      turnstileVerifier: h.turnstileVerifier
    });

    for (let i = 0; i < 30; i++) {
      const ok = await app.inject({
        method: 'POST',
        url: '/api/v1/leads',
        payload: { page: 'Home Page', actionType: 'Call Click', details: `Attempt ${i}` }
      });
      expect(ok.statusCode).toBe(201);
    }

    const blocked = await app.inject({
      method: 'POST',
      url: '/api/v1/leads',
      payload: { page: 'Home Page', actionType: 'Call Click', details: 'Attempt 31' }
    });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');

    await app.close();
  });
});
