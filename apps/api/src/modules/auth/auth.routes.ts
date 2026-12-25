import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  EmailOtpRequestSchema,
  EmailOtpVerifySchema,
  PhoneOtpRequestSchema,
  PhoneOtpVerifySchema,
  type UserRole
} from '@kalrion/contracts';
import type { AppConfig } from '../../platform/config.js';
import { AppError } from '../../platform/errors.js';
import type { AuthService, RequestMeta } from './auth.service.js';
import type { SessionWithUser } from './ports.js';
import { z } from 'zod';

declare module 'fastify' {
  interface FastifyRequest {
    authSession?: SessionWithUser;
  }
}

const AuditQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

function getRequestMeta(req: FastifyRequest): RequestMeta {
  return {
    ip: req.ip || null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null
  };
}

function parseOrThrow<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    });
  }
  return parsed.data as z.output<S>;
}

function setSessionCookie(
  reply: FastifyReply,
  config: AppConfig,
  rawToken: string,
  expiresAt: Date
): void {
  const isSecure = config.NODE_ENV === 'production' || config.NODE_ENV === 'staging';
  void reply.setCookie(config.SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {})
  });
}

function clearSessionCookie(reply: FastifyReply, config: AppConfig): void {
  const isSecure = config.NODE_ENV === 'production' || config.NODE_ENV === 'staging';
  void reply.clearCookie(config.SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax',
    path: '/',
    ...(config.COOKIE_DOMAIN ? { domain: config.COOKIE_DOMAIN } : {})
  });
}

function assertAllowedOrigin(req: FastifyRequest, config: AppConfig): void {
  const origin = req.headers.origin;
  if (!origin) return; // Same-origin/CLI requests without Origin header
  const allowed = config.WEB_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowed.length > 0 && !allowed.includes(origin)) {
    throw new AppError(403, 'CSRF_ORIGIN_REJECTED', 'Cross-origin request denied');
  }
}

export function createAuthGuards(authService: AuthService, config: AppConfig) {
  const requireAuth = async (req: FastifyRequest) => {
    const rawToken = req.cookies[config.SESSION_COOKIE_NAME];
    const session = await authService.resolveSession(rawToken);
    if (!session) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }
    req.authSession = session;
  };

  const requireRole = (role: UserRole) => async (req: FastifyRequest) => {
    await requireAuth(req);
    if (req.authSession?.user.role !== role) {
      throw new AppError(403, 'FORBIDDEN', 'Insufficient permissions');
    }
  };

  return { requireAuth, requireRole };
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  authService: AuthService,
  config: AppConfig
): Promise<void> {
  const { requireAuth, requireRole } = createAuthGuards(authService, config);

  // Email 6-digit OTP
  app.post('/api/v1/auth/email/request-otp', async (req, reply) => {
    const body = parseOrThrow(EmailOtpRequestSchema, req.body);
    try {
      const result = await authService.requestEmailOtp(
        body.email,
        body.turnstileToken,
        getRequestMeta(req)
      );
      return reply.status(200).send(result);
    } catch (err) {
      if (
        err instanceof AppError &&
        err.code === 'OTP_COOLDOWN' &&
        typeof err.details === 'object' &&
        err.details !== null &&
        'retryAfterSeconds' in err.details
      ) {
        void reply.header('retry-after', String(err.details.retryAfterSeconds));
      }
      throw err;
    }
  });

  app.post('/api/v1/auth/email/verify', async (req, reply) => {
    const body = parseOrThrow(EmailOtpVerifySchema, req.body);
    const { user, sessionToken, expiresAt } = await authService.verifyEmailOtp(
      body.email,
      body.code,
      getRequestMeta(req)
    );
    setSessionCookie(reply, config, sessionToken, expiresAt);
    return reply.status(200).send({ user });
  });

  // Indian Mobile (+91 only) 6-digit OTP
  app.post('/api/v1/auth/phone/request-otp', async (req, reply) => {
    const body = parseOrThrow(PhoneOtpRequestSchema, req.body);
    try {
      const result = await authService.requestPhoneOtp(
        body.phone,
        body.turnstileToken,
        getRequestMeta(req)
      );
      return reply.status(200).send(result);
    } catch (err) {
      if (
        err instanceof AppError &&
        err.code === 'OTP_COOLDOWN' &&
        typeof err.details === 'object' &&
        err.details !== null &&
        'retryAfterSeconds' in err.details
      ) {
        void reply.header('retry-after', String(err.details.retryAfterSeconds));
      }
      throw err;
    }
  });

  app.post('/api/v1/auth/phone/verify', async (req, reply) => {
    const body = parseOrThrow(PhoneOtpVerifySchema, req.body);
    const { user, sessionToken, expiresAt } = await authService.verifyPhoneOtp(
      body.phone,
      body.code,
      getRequestMeta(req)
    );
    setSessionCookie(reply, config, sessionToken, expiresAt);
    return reply.status(200).send({ user });
  });

  // Session inspection & logout
  app.get('/api/v1/auth/me', { preHandler: [requireAuth] }, async (req) => {
    return { user: req.authSession!.user };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    assertAllowedOrigin(req, config);
    const rawToken = req.cookies[config.SESSION_COOKIE_NAME];
    const session = await authService.resolveSession(rawToken);
    await authService.logout(rawToken, session?.user.id ?? null, getRequestMeta(req));
    clearSessionCookie(reply, config);
    return reply.status(200).send({ ok: true });
  });

  // Protected Admin RBAC endpoint (audit trail)
  app.get('/api/v1/admin/audit-logs', { preHandler: [requireRole('admin')] }, async (req) => {
    const query = parseOrThrow(AuditQuerySchema, req.query);
    const { items, total } = await authService.listAuditLogs(query.limit, query.offset);
    return { items, total, limit: query.limit, offset: query.offset };
  });
}
