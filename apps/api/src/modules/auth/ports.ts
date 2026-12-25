import type { AuditLogEntry, AuthProvider, AuthUser, UserRole } from '@kalrion/contracts';

export type OtpChannel = 'email' | 'sms';

export interface OtpChallengeRecord {
  id: string;
  channel: OtpChannel;
  destinationHash: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  maxAttempts: number;
  consumedAt: Date | null;
  requestIp: string | null;
  createdAt: Date;
}

export interface SessionWithUser {
  sessionId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  user: AuthUser;
}

export interface CreateAuditLogInput {
  actorUserId: string | null;
  event: string;
  ip: string | null;
  userAgent: string | null;
  metadata?: Record<string, unknown>;
}

/**
 * Hexagonal repository port for auth domain persistence.
 * Implemented by PostgresAuthRepository (Drizzle) and InMemoryAuthRepository (dev/test).
 */
export interface AuthRepository {
  getLatestChallenge(
    destinationHash: string,
    channel: OtpChannel
  ): Promise<OtpChallengeRecord | null>;
  countChallengesSince(channel: OtpChannel, since: Date, destinationHash?: string): Promise<number>;
  countChallengesByIpSince(channel: OtpChannel, ip: string, since: Date): Promise<number>;
  createChallenge(input: {
    channel: OtpChannel;
    destinationHash: string;
    codeHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestIp: string | null;
  }): Promise<OtpChallengeRecord>;
  incrementChallengeAttempts(challengeId: string): Promise<number>;
  consumeChallenge(challengeId: string, consumedAt: Date): Promise<void>;

  findOrCreateUserByIdentity(input: {
    provider: AuthProvider;
    identifier: string;
    bootstrapAdminEmail?: string;
  }): Promise<{ user: AuthUser; created: boolean; promotedToAdmin: boolean }>;

  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ip: string | null;
  }): Promise<{ id: string }>;
  findActiveSessionByTokenHash(tokenHash: string, now: Date): Promise<SessionWithUser | null>;
  revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean>;

  recordAuditLog(input: CreateAuditLogInput): Promise<void>;
  listAuditLogs(limit: number, offset: number): Promise<{ items: AuditLogEntry[]; total: number }>;
  getUserRole?(userId: string): Promise<UserRole | null>;
}

export interface EmailProvider {
  sendOtp(email: string, code: string, ttlSeconds: number): Promise<void>;
}

export interface SmsProvider {
  sendOtp(e164Phone: string, code: string, ttlSeconds: number): Promise<void>;
}

export interface TurnstileVerifier {
  verify(token: string | undefined, ip: string | null): Promise<boolean>;
}
