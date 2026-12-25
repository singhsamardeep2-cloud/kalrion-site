import { randomUUID } from 'node:crypto';
import type { AuditLogEntry, AuthProvider, AuthUser, UserRole } from '@kalrion/contracts';
import type {
  AuthRepository,
  CreateAuditLogInput,
  OtpChallengeRecord,
  OtpChannel,
  SessionWithUser
} from './ports.js';

interface StoredUser {
  id: string;
  displayName: string | null;
  role: UserRole;
  status: 'active' | 'suspended';
  createdAt: Date;
}

interface StoredIdentity {
  id: string;
  userId: string;
  provider: AuthProvider;
  identifier: string;
  verifiedAt: Date;
}

interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  userAgent: string | null;
  ip: string | null;
}

/**
 * In-memory AuthRepository adapter strictly for local dev without DATABASE_URL and automated tests.
 * Never used in staging/production (enforced by loadConfig fail-fast check).
 */
export class InMemoryAuthRepository implements AuthRepository {
  private readonly users = new Map<string, StoredUser>();
  private readonly identities = new Map<string, StoredIdentity>();
  private readonly challenges: OtpChallengeRecord[] = [];
  private readonly sessions = new Map<string, StoredSession>();
  private readonly auditLogs: AuditLogEntry[] = [];

  async getLatestChallenge(
    destinationHash: string,
    channel: OtpChannel
  ): Promise<OtpChallengeRecord | null> {
    const matches = this.challenges
      .filter((c) => c.destinationHash === destinationHash && c.channel === channel)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return matches[0] ? { ...matches[0] } : null;
  }

  async countChallengesSince(
    channel: OtpChannel,
    since: Date,
    destinationHash?: string
  ): Promise<number> {
    return this.challenges.filter(
      (c) =>
        c.channel === channel &&
        c.createdAt.getTime() >= since.getTime() &&
        (!destinationHash || c.destinationHash === destinationHash)
    ).length;
  }

  async countChallengesByIpSince(channel: OtpChannel, ip: string, since: Date): Promise<number> {
    return this.challenges.filter(
      (c) => c.channel === channel && c.requestIp === ip && c.createdAt.getTime() >= since.getTime()
    ).length;
  }

  async createChallenge(input: {
    channel: OtpChannel;
    destinationHash: string;
    codeHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestIp: string | null;
  }): Promise<OtpChallengeRecord> {
    const record: OtpChallengeRecord = {
      id: randomUUID(),
      channel: input.channel,
      destinationHash: input.destinationHash,
      codeHash: input.codeHash,
      expiresAt: input.expiresAt,
      attempts: 0,
      maxAttempts: input.maxAttempts,
      consumedAt: null,
      requestIp: input.requestIp,
      createdAt: new Date()
    };
    this.challenges.push(record);
    return { ...record };
  }

  async incrementChallengeAttempts(challengeId: string): Promise<number> {
    const found = this.challenges.find((c) => c.id === challengeId);
    if (!found) return 0;
    found.attempts += 1;
    return found.attempts;
  }

  async consumeChallenge(challengeId: string, consumedAt: Date): Promise<void> {
    const found = this.challenges.find((c) => c.id === challengeId);
    if (found) found.consumedAt = consumedAt;
  }

  async findOrCreateUserByIdentity(input: {
    provider: AuthProvider;
    identifier: string;
    bootstrapAdminEmail?: string;
  }): Promise<{ user: AuthUser; created: boolean; promotedToAdmin: boolean }> {
    const normalizedBootstrap = input.bootstrapAdminEmail?.trim().toLowerCase();
    const shouldBootstrapAdmin =
      input.provider === 'email_otp' &&
      Boolean(normalizedBootstrap) &&
      input.identifier === normalizedBootstrap;

    const existingIdentity = this.identities.get(input.identifier);
    if (existingIdentity) {
      const user = this.users.get(existingIdentity.userId);
      if (!user) throw new Error('Inconsistent identity reference');
      let promotedToAdmin = false;
      if (shouldBootstrapAdmin && user.role !== 'admin') {
        user.role = 'admin';
        promotedToAdmin = true;
      }
      return { user: this.toAuthUser(user), created: false, promotedToAdmin };
    }

    const user: StoredUser = {
      id: randomUUID(),
      displayName: null,
      role: shouldBootstrapAdmin ? 'admin' : 'customer',
      status: 'active',
      createdAt: new Date()
    };
    this.users.set(user.id, user);

    this.identities.set(input.identifier, {
      id: randomUUID(),
      userId: user.id,
      provider: input.provider,
      identifier: input.identifier,
      verifiedAt: new Date()
    });

    return {
      user: this.toAuthUser(user),
      created: true,
      promotedToAdmin: shouldBootstrapAdmin
    };
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ip: string | null;
  }): Promise<{ id: string }> {
    const session: StoredSession = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
      revokedAt: null,
      userAgent: input.userAgent,
      ip: input.ip
    };
    this.sessions.set(input.tokenHash, session);
    return { id: session.id };
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date
  ): Promise<SessionWithUser | null> {
    const session = this.sessions.get(tokenHash);
    if (!session) return null;
    if (session.revokedAt || session.expiresAt.getTime() <= now.getTime()) return null;

    const user = this.users.get(session.userId);
    if (!user || user.status !== 'active') return null;

    return {
      sessionId: session.id,
      expiresAt: session.expiresAt,
      revokedAt: session.revokedAt,
      user: this.toAuthUser(user)
    };
  }

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const session = this.sessions.get(tokenHash);
    if (!session || session.revokedAt) return false;
    session.revokedAt = revokedAt;
    return true;
  }

  async recordAuditLog(input: CreateAuditLogInput): Promise<void> {
    this.auditLogs.unshift({
      id: randomUUID(),
      actorUserId: input.actorUserId,
      event: input.event,
      ip: input.ip,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString()
    });
  }

  async listAuditLogs(
    limit: number,
    offset: number
  ): Promise<{ items: AuditLogEntry[]; total: number }> {
    return {
      items: this.auditLogs.slice(offset, offset + limit),
      total: this.auditLogs.length
    };
  }

  private toAuthUser(user: StoredUser): AuthUser {
    const linked = Array.from(this.identities.values())
      .filter((i) => i.userId === user.id)
      .map((i) => ({
        provider: i.provider,
        identifier: i.identifier,
        verifiedAt: i.verifiedAt.toISOString()
      }));

    return {
      id: user.id,
      displayName: user.displayName,
      role: user.role,
      status: user.status,
      identities: linked,
      createdAt: user.createdAt.toISOString()
    };
  }
}
