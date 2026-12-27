import { and, count, desc, eq, gte, ilike, or, type SQL } from 'drizzle-orm';
import type { LeadMetrics, LeadRecord, LeadStatus } from '@kalrion/contracts';
import type { KalrionDb } from '../../platform/db/client.js';
import { leads } from '../../platform/db/schema.js';
import {
  buildLeadMetrics,
  type CreateLeadPersistenceInput,
  type LeadFilterQuery,
  type LeadsRepository
} from './ports.js';

function mapRow(row: typeof leads.$inferSelect): LeadRecord {
  return {
    id: row.id,
    page: row.page,
    actionType: row.actionType,
    details: row.details,
    contactName: row.contactName,
    contactEmail: row.contactEmail,
    contactPhone: row.contactPhone,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString()
  };
}

/**
 * Production PostgreSQL LeadsRepository adapter using Drizzle ORM.
 */
export class PostgresLeadsRepository implements LeadsRepository {
  constructor(private readonly db: KalrionDb) {}

  async findByIdempotencyKey(key: string): Promise<LeadRecord | null> {
    const rows = await this.db.select().from(leads).where(eq(leads.idempotencyKey, key)).limit(1);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async countByIpSince(ip: string, since: Date): Promise<number> {
    const [row] = await this.db
      .select({ value: count() })
      .from(leads)
      .where(and(eq(leads.sourceIp, ip), gte(leads.createdAt, since)));
    return Number(row?.value ?? 0);
  }

  async createLead(input: CreateLeadPersistenceInput): Promise<LeadRecord> {
    const [created] = await this.db
      .insert(leads)
      .values({
        page: input.page,
        actionType: input.actionType,
        details: input.details,
        contactName: input.contactName ?? null,
        contactEmail: input.contactEmail ?? null,
        contactPhone: input.contactPhone ?? null,
        status: 'new',
        sourceIp: input.sourceIp,
        idempotencyKey: input.idempotencyKey
      })
      .returning();
    if (!created) throw new Error('Failed to create lead');
    return mapRow(created);
  }

  async findById(id: string): Promise<LeadRecord | null> {
    const rows = await this.db.select().from(leads).where(eq(leads.id, id)).limit(1);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async updateStatus(id: string, status: LeadStatus): Promise<LeadRecord | null> {
    const [updated] = await this.db
      .update(leads)
      .set({ status, updatedAt: new Date() })
      .where(eq(leads.id, id))
      .returning();
    return updated ? mapRow(updated) : null;
  }

  async listLeads(query: LeadFilterQuery): Promise<{ items: LeadRecord[]; total: number }> {
    const conditions: SQL[] = [];
    if (query.page && query.page !== 'all') {
      conditions.push(eq(leads.page, query.page));
    }
    if (query.actionType && query.actionType !== 'all') {
      conditions.push(eq(leads.actionType, query.actionType));
    }
    if (query.status) {
      conditions.push(eq(leads.status, query.status));
    }
    if (query.search && query.search.trim().length > 0) {
      const pattern = `%${query.search.trim()}%`;
      const searchCond = or(
        ilike(leads.page, pattern),
        ilike(leads.actionType, pattern),
        ilike(leads.details, pattern),
        ilike(leads.contactName, pattern),
        ilike(leads.contactEmail, pattern)
      );
      if (searchCond) conditions.push(searchCond);
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const [rows, totalRow] = await Promise.all([
      this.db
        .select()
        .from(leads)
        .where(whereClause)
        .orderBy(desc(leads.createdAt))
        .limit(query.limit)
        .offset(query.offset),
      this.db.select({ value: count() }).from(leads).where(whereClause)
    ]);

    return {
      items: rows.map(mapRow),
      total: Number(totalRow[0]?.value ?? 0)
    };
  }

  async listAllForExport(): Promise<LeadRecord[]> {
    const rows = await this.db.select().from(leads).orderBy(desc(leads.createdAt)).limit(5000);
    return rows.map(mapRow);
  }

  async computeMetrics(): Promise<LeadMetrics> {
    const rows = await this.db.select().from(leads).orderBy(desc(leads.createdAt)).limit(5000);
    return buildLeadMetrics(rows.map(mapRow));
  }
}
