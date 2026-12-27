import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().default('0.2.0'),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),

  // Database (required in staging & production; optional in dev/test for in-memory adapter)
  DATABASE_URL: z.string().min(1).optional(),

  // Session & OTP cryptography
  SESSION_SECRET: z.string().min(32).optional(),
  SESSION_COOKIE_NAME: z.string().min(1).default('kalrion_session'),
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  COOKIE_DOMAIN: z.string().min(1).optional(),

  // OTP policy & abuse controls
  OTP_TTL_SECONDS: z.coerce.number().int().min(60).max(900).default(300),
  OTP_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(300).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),
  SMS_DAILY_CAP: z.coerce.number().int().min(1).max(100000).default(200),

  // Admin bootstrap (promoted strictly after verified OTP login)
  ADMIN_BOOTSTRAP_EMAIL: z.string().email().optional(),

  // Provider adapters
  EMAIL_PROVIDER: z.enum(['mock', 'resend']).default('mock'),
  RESEND_API_KEY: z.string().min(1).optional(),
  EMAIL_FROM: z.string().min(3).default('Kalrion <no-reply@kalrion.in>'),

  SMS_PROVIDER: z.enum(['mock', 'msg91']).default('mock'),
  MSG91_AUTH_KEY: z.string().min(1).optional(),
  MSG91_OTP_TEMPLATE_ID: z.string().min(1).optional(),

  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),

  // Phase 4: Observability, alerting & global API rate limiting
  GLOBAL_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(10000).default(120),
  METRICS_BEARER_TOKEN: z.string().min(16).optional(),
  SENTRY_DSN: z.string().url().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional()
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  SESSION_SECRET: string;
};

// Ephemeral CSPRNG fallback strictly for local development / automated tests.
const DEV_EPHEMERAL_SECRET = randomBytes(32).toString('hex');

/**
 * Loads and strictly validates Twelve-Factor environment configuration.
 * Fails fast on startup when invalid or unsafe production config is provided.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  const data = parsed.data;
  const isDeployed = data.NODE_ENV === 'production' || data.NODE_ENV === 'staging';

  if (isDeployed) {
    const missing: string[] = [];
    if (!data.DATABASE_URL) missing.push('DATABASE_URL');
    if (!data.SESSION_SECRET) missing.push('SESSION_SECRET (>= 32 chars)');
    if (data.EMAIL_PROVIDER === 'resend' && !data.RESEND_API_KEY) missing.push('RESEND_API_KEY');
    if (data.SMS_PROVIDER === 'msg91') {
      if (!data.MSG91_AUTH_KEY) missing.push('MSG91_AUTH_KEY');
      if (!data.MSG91_OTP_TEMPLATE_ID) missing.push('MSG91_OTP_TEMPLATE_ID');
    }
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment configuration for ${data.NODE_ENV}: missing ${missing.join(', ')}`
      );
    }
  }

  return {
    ...data,
    SESSION_SECRET: data.SESSION_SECRET ?? DEV_EPHEMERAL_SECRET
  };
}
