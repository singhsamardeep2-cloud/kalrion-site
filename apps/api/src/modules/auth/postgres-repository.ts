import { and, count, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import type { AuditLogEntry, AuthProvider, AuthUser } from '@kalrion/contracts';
import type { KalrionDb } from '../../platform/db/client.js';
import {
  auditLogs,
  otpChallenges,
  sessions,
  userIdentities,
  users
} from '../../platform/db/schema.js';
import type {
  AuthRepository,
  CreateAuditLogInput,
  OtpChallengeRecord,
  OtpChannel,
  SessionWithUser
} from './ports.js';

/**
 * Production PostgreSQL adapter using Drizzle ORM.
 * Atomic updates protect OTP attempt counts and session revocation from race conditions.
 */
export class PostgresAuthRepository implements AuthRepository {
  constructor(private readonly db: KalrionDb) {}

  async getLatestChallenge(
    destinationHash: string,
    channel: OtpChannel
  ): Promise<OtpChallengeRecord | null> {
    const rows = await this.db
      .select()
      .from(otpChallenges)
      .where(
        and(eq(otpChallenges.destinationHash, destinationHash), eq(otpChallenges.channel, channel))
      )
      .orderBy(desc(otpChallenges.createdAt))
      .limit(1);
    return rows[0] ?? null;
  }

  async countChallengesSince(
    channel: OtpChannel,
    since: Date,
    destinationHash?: string
  ): Promise<number> {
    const conditions = [eq(otpChallenges.channel, channel), gte(otpChallenges.createdAt, since)];
    if (destinationHash) {
      conditions.push(eq(otpChallenges.destinationHash, destinationHash));
    }
    const [row] = await this.db
      .select({ value: count() })
      .from(otpChallenges)
      .where(and(...conditions));
    return Number(row?.value ?? 0);
  }

  async countChallengesByIpSince(channel: OtpChannel, ip: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(otpChallenges)
      .where(
        and(
          eq(otpChallenges.channel, channel),
          eq(otpChallenges.requestIp, ip),
          gte(otpChallenges.createdAt, since)
        )
      );
    return Number(row?.value ?? 0);
  }

  async createChallenge(input: {
    channel: OtpChannel;
    destinationHash: string;
    codeHash: string;
    expiresAt: Date;
    maxAttempts: number;
    requestIp: string | null;
  }): Promise<OtpChallengeRecord> {
    const [created] = await this.db
      .insert(otpChallenges)
      .values({
        channel: input.channel,
        destinationHash: input.destinationHash,
        codeHash: input.codeHash,
        expiresAt: input.expiresAt,
        maxAttempts: input.maxAttempts,
        requestIp: input.requestIp
      })
      .returning();
    if (!created) throw new Error('Failed to insert OTP challenge');
    return created;
  }

  async incrementChallengeAttempts(challengeId: string): Promise<number> {
    const [updated] = await this.db
      .update(otpChallenges)
      .set({ attempts: sql`${otpChallenges.attempts} + 1` })
      .where(eq(otpChallenges.id, challengeId))
      .returning({ attempts: otpChallenges.attempts });
    return updated?.attempts ?? 0;
  }

  async consumeChallenge(challengeId: string, consumedAt: Date): Promise<void> {
    await this.db
      .update(otpChallenges)
      .set({ consumedAt })
      .where(eq(otpChallenges.id, challengeId));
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

    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.identifier, input.identifier))
        .limit(1);

      let userId: string;
      let created = false;
      let promotedToAdmin = false;

      if (existing[0]) {
        userId = existing[0].userId;
        const [u] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
        if (!u) throw new Error('Inconsistent user identity reference');

        if (shouldBootstrapAdmin && u.role !== 'admin') {
          await tx
            .update(users)
            .set({ role: 'admin', updatedAt: new Date() })
            .where(eq(users.id, userId));
          promotedToAdmin = true;
        }
      } else {
        const [newUser] = await tx
          .insert(users)
          .values({ role: shouldBootstrapAdmin ? 'admin' : 'customer', status: 'active' })
          .returning();
        if (!newUser) throw new Error('Failed to create user');
        userId = newUser.id;
        created = true;
        promotedToAdmin = shouldBootstrapAdmin;

        await tx.insert(userIdentities).values({
          userId,
          provider: input.provider,
          identifier: input.identifier
        });
      }

      const [userRow] = await tx.select().from(users).where(eq(users.id, userId)).limit(1);
      if (!userRow) throw new Error('Failed to load user');
      const identityRows = await tx
        .select()
        .from(userIdentities)
        .where(eq(userIdentities.userId, userId));

      return {
        created,
        promotedToAdmin,
        user: {
          id: userRow.id,
          displayName: userRow.displayName,
          role: userRow.role,
          status: userRow.status,
          identities: identityRows.map((i) => ({
            provider: i.provider,
            identifier: i.identifier,
            verifiedAt: i.verifiedAt.toISOString()
          })),
          createdAt: userRow.createdAt.toISOString()
        }
      };
    });
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ip: string | null;
  }): Promise<{ id: string }> {
    const [created] = await this.db
      .insert(sessions)
      .values({
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        userAgent: input.userAgent,
        ip: input.ip
      })
      .returning({ id: sessions.id });
    if (!created) throw new Error('Failed to create session');
    return created;
  }

  async findActiveSessionByTokenHash(
    tokenHash: string,
    now: Date
  ): Promise<SessionWithUser | null> {
    const rows = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(
        and(
          eq(sessions.tokenHash, tokenHash),
          isNull(sessions.revokedAt),
          gte(sessions.expiresAt, now),
          eq(users.status, 'active')
        )
      )
      .limit(1);

    const match = rows[0];
    if (!match) return null;

    const identityRows = await this.db
      .select()
      .from(userIdentities)
      .where(eq(userIdentities.userId, match.user.id));

    return {
      sessionId: match.session.id,
      expiresAt: match.session.expiresAt,
      revokedAt: match.session.revokedAt,
      user: {
        id: match.user.id,
        displayName: match.user.displayName,
        role: match.user.role,
        status: match.user.status,
        identities: identityRows.map((i) => ({
          provider: i.provider,
          identifier: i.identifier,
          verifiedAt: i.verifiedAt.toISOString()
        })),
        createdAt: match.user.createdAt.toISOString()
      }
    };
  }

  async revokeSessionByTokenHash(tokenHash: string, revokedAt: Date): Promise<boolean> {
    const updated = await this.db
      .update(sessions)
      .set({ revokedAt })
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    return updated.length > 0;
  }

  async recordAuditLog(input: CreateAuditLogInput): Promise<void> {
    await this.db.insert(auditLogs).values({
      actorUserId: input.actorUserId,
      event: input.event,
      ip: input.ip,
      userAgent: input.userAgent,
      metadataJson: input.metadata ?? {}
    });
  }

  async listAuditLogs(
    limit: number,
    offset: number
  ): Promise<{ items: AuditLogEntry[]; total: number }> {
    const [rows, totalRow] = await Promise.all([
      this.db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.createdAt))
        .limit(limit)
        .offset(offset),
      this.db.select({ value: count() }).from(auditLogs)
    ]);

    return {
      items: rows.map((r) => ({
        id: r.id,
        actorUserId: r.actorUserId,
        event: r.event,
        ip: r.ip,
        metadata: r.metadataJson,
        createdAt: r.createdAt.toISOString()
      })),
      total: Number(totalRow[0]?.value ?? 0)
    };
  }
}
