import type { AuthProvider, AuthUser, OtpRequestResponse } from '@kalrion/contracts';
import type { AppConfig } from '../../platform/config.js';
import { AppError } from '../../platform/errors.js';
import {
  generateOtpCode,
  generateSessionToken,
  hashSessionToken,
  hmacSha256,
  maskIdentifier,
  safeEqualHex
} from './crypto.js';
import type {
  AuthRepository,
  EmailProvider,
  OtpChannel,
  SessionWithUser,
  SmsProvider,
  TurnstileVerifier
} from './ports.js';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

const ONE_HOUR_MS = 60 * 60 * 1000;
const ONE_DAY_MS = 24 * ONE_HOUR_MS;
const MAX_PER_IDENTIFIER_PER_HOUR = 5;
const MAX_PER_IP_PER_HOUR = 20;

export class AuthService {
  constructor(
    private readonly repo: AuthRepository,
    private readonly config: AppConfig,
    private readonly emailProvider: EmailProvider,
    private readonly smsProvider: SmsProvider,
    private readonly turnstile: TurnstileVerifier
  ) {}

  async requestEmailOtp(
    email: string,
    turnstileToken: string | undefined,
    meta: RequestMeta
  ): Promise<OtpRequestResponse> {
    return this.requestOtp('email', email, turnstileToken, meta, (code, ttl) =>
      this.emailProvider.sendOtp(email, code, ttl)
    );
  }

  async requestPhoneOtp(
    e164Phone: string,
    turnstileToken: string | undefined,
    meta: RequestMeta
  ): Promise<OtpRequestResponse> {
    return this.requestOtp('sms', e164Phone, turnstileToken, meta, (code, ttl) =>
      this.smsProvider.sendOtp(e164Phone, code, ttl)
    );
  }

  async verifyEmailOtp(
    email: string,
    code: string,
    meta: RequestMeta
  ): Promise<{ user: AuthUser; sessionToken: string; expiresAt: Date }> {
    return this.verifyOtp('email', 'email_otp', email, code, meta);
  }

  async verifyPhoneOtp(
    e164Phone: string,
    code: string,
    meta: RequestMeta
  ): Promise<{ user: AuthUser; sessionToken: string; expiresAt: Date }> {
    return this.verifyOtp('sms', 'phone_otp', e164Phone, code, meta);
  }

  async resolveSession(rawToken: string | undefined): Promise<SessionWithUser | null> {
    if (!rawToken || rawToken.length < 16) return null;
    const tokenHash = hashSessionToken(rawToken);
    return this.repo.findActiveSessionByTokenHash(tokenHash, new Date());
  }

  async logout(rawToken: string | undefined, actorUserId: string | null, meta: RequestMeta) {
    if (rawToken) {
      const revoked = await this.repo.revokeSessionByTokenHash(
        hashSessionToken(rawToken),
        new Date()
      );
      if (revoked) {
        await this.repo.recordAuditLog({
          actorUserId,
          event: 'auth.logout',
          ip: meta.ip,
          userAgent: meta.userAgent
        });
      }
    }
  }

  async listAuditLogs(limit: number, offset: number) {
    return this.repo.listAuditLogs(limit, offset);
  }

  private async requestOtp(
    channel: OtpChannel,
    identifier: string,
    turnstileToken: string | undefined,
    meta: RequestMeta,
    dispatch: (code: string, ttlSeconds: number) => Promise<void>
  ): Promise<OtpRequestResponse> {
    const masked = maskIdentifier(identifier);
    const botOk = await this.turnstile.verify(turnstileToken, meta.ip);
    if (!botOk) {
      await this.repo.recordAuditLog({
        actorUserId: null,
        event: 'auth.otp.bot_blocked',
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { channel, destination: masked }
      });
      throw new AppError(403, 'CAPTCHA_FAILED', 'Human verification failed. Please retry.');
    }

    const now = new Date();
    const destinationHash = hmacSha256(this.config.SESSION_SECRET, `${channel}:${identifier}`);

    // 1. Per-identifier resend cooldown
    const latest = await this.repo.getLatestChallenge(destinationHash, channel);
    if (latest) {
      const elapsedSeconds = Math.floor((now.getTime() - latest.createdAt.getTime()) / 1000);
      if (elapsedSeconds < this.config.OTP_COOLDOWN_SECONDS) {
        const retryAfter = this.config.OTP_COOLDOWN_SECONDS - elapsedSeconds;
        throw new AppError(
          429,
          'OTP_COOLDOWN',
          `Please wait ${retryAfter} seconds before requesting another code.`,
          { retryAfterSeconds: retryAfter }
        );
      }
    }

    // 2. Per-identifier hourly rate limit
    const oneHourAgo = new Date(now.getTime() - ONE_HOUR_MS);
    const destCount = await this.repo.countChallengesSince(channel, oneHourAgo, destinationHash);
    if (destCount >= MAX_PER_IDENTIFIER_PER_HOUR) {
      throw new AppError(
        429,
        'RATE_LIMITED',
        'Too many verification requests. Please try again later.'
      );
    }

    // 3. Per-IP hourly rate limit
    if (meta.ip) {
      const ipCount = await this.repo.countChallengesByIpSince(channel, meta.ip, oneHourAgo);
      if (ipCount >= MAX_PER_IP_PER_HOUR) {
        throw new AppError(
          429,
          'IP_RATE_LIMITED',
          'Too many requests from this network. Please try again later.'
        );
      }
    }

    // 4. Daily global SMS spend cap (SMS-pumping defense)
    if (channel === 'sms') {
      const oneDayAgo = new Date(now.getTime() - ONE_DAY_MS);
      const dailySmsCount = await this.repo.countChallengesSince('sms', oneDayAgo);
      if (dailySmsCount >= this.config.SMS_DAILY_CAP) {
        await this.repo.recordAuditLog({
          actorUserId: null,
          event: 'auth.sms.cap_exceeded',
          ip: meta.ip,
          userAgent: meta.userAgent,
          metadata: { cap: this.config.SMS_DAILY_CAP }
        });
        throw new AppError(
          429,
          'SMS_DAILY_CAP_REACHED',
          'SMS verification is temporarily unavailable. Please sign in with email OTP.'
        );
      }
    }

    // 5. Generate, hash, persist, and dispatch OTP
    const code = generateOtpCode();
    const codeHash = hmacSha256(this.config.SESSION_SECRET, `${destinationHash}:${code}`);
    const expiresAt = new Date(now.getTime() + this.config.OTP_TTL_SECONDS * 1000);

    await this.repo.createChallenge({
      channel,
      destinationHash,
      codeHash,
      expiresAt,
      maxAttempts: this.config.OTP_MAX_ATTEMPTS,
      requestIp: meta.ip
    });

    await dispatch(code, this.config.OTP_TTL_SECONDS);

    await this.repo.recordAuditLog({
      actorUserId: null,
      event: `auth.otp.requested.${channel}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { destination: masked }
    });

    return {
      message: 'If eligible, a 6-digit verification code has been sent.',
      expiresInSeconds: this.config.OTP_TTL_SECONDS,
      cooldownSeconds: this.config.OTP_COOLDOWN_SECONDS
    };
  }

  private async verifyOtp(
    channel: OtpChannel,
    provider: AuthProvider,
    identifier: string,
    code: string,
    meta: RequestMeta
  ): Promise<{ user: AuthUser; sessionToken: string; expiresAt: Date }> {
    const now = new Date();
    const masked = maskIdentifier(identifier);
    const destinationHash = hmacSha256(this.config.SESSION_SECRET, `${channel}:${identifier}`);

    const challenge = await this.repo.getLatestChallenge(destinationHash, channel);
    if (!challenge || challenge.consumedAt) {
      throw new AppError(401, 'OTP_INVALID', 'Invalid or expired verification code.');
    }

    if (challenge.expiresAt.getTime() <= now.getTime()) {
      await this.repo.recordAuditLog({
        actorUserId: null,
        event: `auth.otp.expired.${channel}`,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { destination: masked }
      });
      throw new AppError(401, 'OTP_EXPIRED', 'Verification code has expired. Request a new code.');
    }

    if (challenge.attempts >= challenge.maxAttempts) {
      throw new AppError(
        429,
        'OTP_LOCKED',
        'Too many invalid attempts. Please request a new verification code.'
      );
    }

    const expectedHash = hmacSha256(this.config.SESSION_SECRET, `${destinationHash}:${code}`);
    if (!safeEqualHex(challenge.codeHash, expectedHash)) {
      const attempts = await this.repo.incrementChallengeAttempts(challenge.id);
      const locked = attempts >= challenge.maxAttempts;
      await this.repo.recordAuditLog({
        actorUserId: null,
        event: locked ? `auth.otp.locked.${channel}` : `auth.otp.failed.${channel}`,
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { destination: masked, attempts }
      });
      throw new AppError(
        locked ? 429 : 401,
        locked ? 'OTP_LOCKED' : 'OTP_INVALID',
        locked
          ? 'Too many invalid attempts. Please request a new verification code.'
          : 'Invalid verification code.'
      );
    }

    // Consume challenge immediately (single-use)
    await this.repo.consumeChallenge(challenge.id, now);

    // Upsert user + linked identity (with optional env-based admin bootstrap)
    const { user, created, promotedToAdmin } = await this.repo.findOrCreateUserByIdentity({
      provider,
      identifier,
      bootstrapAdminEmail: this.config.ADMIN_BOOTSTRAP_EMAIL
    });

    if (user.status !== 'active') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended.');
    }

    // Issue opaque server-side session token (only SHA-256 hash stored in DB)
    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(now.getTime() + this.config.SESSION_TTL_DAYS * ONE_DAY_MS);
    await this.repo.createSession({
      userId: user.id,
      tokenHash,
      expiresAt,
      userAgent: meta.userAgent,
      ip: meta.ip
    });

    if (promotedToAdmin) {
      await this.repo.recordAuditLog({
        actorUserId: user.id,
        event: 'auth.admin_bootstrapped',
        ip: meta.ip,
        userAgent: meta.userAgent,
        metadata: { destination: masked }
      });
    }

    await this.repo.recordAuditLog({
      actorUserId: user.id,
      event: `auth.login.${channel}`,
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { destination: masked, created, role: user.role }
    });

    return { user, sessionToken: rawToken, expiresAt };
  }
}
