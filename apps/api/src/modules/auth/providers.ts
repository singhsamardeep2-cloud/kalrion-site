import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from '../../platform/config.js';
import { maskIdentifier } from './crypto.js';
import type { EmailProvider, SmsProvider, TurnstileVerifier } from './ports.js';

/**
 * Local/test email adapter. Captures OTP codes in memory for deterministic assertions
 * and logs only masked destinations (never leaks plaintext OTPs into production logs).
 */
export class MockEmailProvider implements EmailProvider {
  public readonly lastSent = new Map<string, string>();

  constructor(
    private readonly logger: FastifyBaseLogger,
    private readonly logDevOtp: boolean
  ) {}

  async sendOtp(email: string, code: string, ttlSeconds: number): Promise<void> {
    this.lastSent.set(email, code);
    this.logger.info(
      {
        provider: 'mock-email',
        destination: maskIdentifier(email),
        ttlSeconds,
        ...(this.logDevOtp ? { devOnlyOtp: code } : {})
      },
      'OTP email dispatched (mock)'
    );
  }
}

/**
 * Production transactional email adapter using Resend HTTP API (zero extra SDK dependency).
 */
export class ResendEmailProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string
  ) {}

  async sendOtp(email: string, code: string, ttlSeconds: number): Promise<void> {
    const minutes = Math.max(1, Math.round(ttlSeconds / 60));
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [email],
        subject: `Your Kalrion.in sign-in code: ${code}`,
        text: `Your Kalrion.in verification code is ${code}. It expires in ${minutes} minutes. If you did not request this, you can safely ignore this email.`
      }),
      signal: AbortSignal.timeout(8_000)
    });

    if (!res.ok) {
      throw new Error(`Email provider rejected request (${res.status})`);
    }
  }
}

/**
 * Local/staging SMS adapter for Indian (+91) numbers prior to TRAI DLT registration.
 */
export class MockSmsProvider implements SmsProvider {
  public readonly lastSent = new Map<string, string>();

  constructor(
    private readonly logger: FastifyBaseLogger,
    private readonly logDevOtp: boolean
  ) {}

  async sendOtp(e164Phone: string, code: string, ttlSeconds: number): Promise<void> {
    this.lastSent.set(e164Phone, code);
    this.logger.info(
      {
        provider: 'mock-sms',
        destination: maskIdentifier(e164Phone),
        ttlSeconds,
        ...(this.logDevOtp ? { devOnlyOtp: code } : {})
      },
      'OTP SMS dispatched (mock, +91)'
    );
  }
}

/**
 * Production Indian SMS adapter using MSG91 Flow / OTP API (requires TRAI DLT template approval).
 */
export class Msg91SmsProvider implements SmsProvider {
  constructor(
    private readonly authKey: string,
    private readonly templateId: string
  ) {}

  async sendOtp(e164Phone: string, code: string, ttlSeconds: number): Promise<void> {
    // MSG91 expects digits without '+' (e.g. "919876543210").
    const mobile = e164Phone.replace(/^\+/, '');
    const res = await fetch('https://control.msg91.com/api/v5/otp', {
      method: 'POST',
      headers: {
        authkey: this.authKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        template_id: this.templateId,
        mobile,
        otp: code,
        otp_expiry: Math.max(1, Math.round(ttlSeconds / 60))
      }),
      signal: AbortSignal.timeout(8_000)
    });

    if (!res.ok) {
      throw new Error(`SMS provider rejected request (${res.status})`);
    }
  }
}

/**
 * Cloudflare Turnstile verification adapter protecting OTP endpoints from SMS pumping & bots.
 */
export class CloudflareTurnstileVerifier implements TurnstileVerifier {
  constructor(private readonly secretKey: string | undefined) {}

  async verify(token: string | undefined, ip: string | null): Promise<boolean> {
    if (!this.secretKey) return true; // Not configured in local/dev/test
    if (!token) return false;

    const form = new URLSearchParams({ secret: this.secretKey, response: token });
    if (ip) form.set('remoteip', ip);

    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(5_000)
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  }
}

export function createProviders(
  config: AppConfig,
  logger: FastifyBaseLogger
): {
  emailProvider: EmailProvider;
  smsProvider: SmsProvider;
  turnstileVerifier: TurnstileVerifier;
} {
  const allowDevOtpLog = config.NODE_ENV === 'development';

  const emailProvider: EmailProvider =
    config.EMAIL_PROVIDER === 'resend' && config.RESEND_API_KEY
      ? new ResendEmailProvider(config.RESEND_API_KEY, config.EMAIL_FROM)
      : new MockEmailProvider(logger, allowDevOtpLog);

  const smsProvider: SmsProvider =
    config.SMS_PROVIDER === 'msg91' && config.MSG91_AUTH_KEY && config.MSG91_OTP_TEMPLATE_ID
      ? new Msg91SmsProvider(config.MSG91_AUTH_KEY, config.MSG91_OTP_TEMPLATE_ID)
      : new MockSmsProvider(logger, allowDevOtpLog);

  return {
    emailProvider,
    smsProvider,
    turnstileVerifier: new CloudflareTurnstileVerifier(config.TURNSTILE_SECRET_KEY)
  };
}
