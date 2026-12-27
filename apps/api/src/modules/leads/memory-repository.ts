import { randomUUID } from 'node:crypto';
import type { LeadMetrics, LeadRecord, LeadStatus } from '@kalrion/contracts';
import {
  buildLeadMetrics,
  type CreateLeadPersistenceInput,
  type LeadFilterQuery,
  type LeadsRepository
} from './ports.js';

interface StoredLead extends LeadRecord {
  sourceIp: string | null;
  idempotencyKey: string | null;
}

/**
 * In-memory LeadsRepository adapter for local dev without DATABASE_URL and automated tests.
 */
export class InMemoryLeadsRepository implements LeadsRepository {
  private readonly items: StoredLead[] = [];

  async findByIdempotencyKey(key: string): Promise<LeadRecord | null> {
    const found = this.items.find((l) => l.idempotencyKey === key);
    return found ? this.toPublic(found) : null;
  }

  async countByIpSince(ip: string, since: Date): Promise<number> {
    return this.items.filter(
      (l) => l.sourceIp === ip && new Date(l.createdAt).getTime() >= since.getTime()
    ).length;
  }

  async createLead(input: CreateLeadPersistenceInput): Promise<LeadRecord> {
    const now = new Date().toISOString();
    const record: StoredLead = {
      id: randomUUID(),
      page: input.page,
      actionType: input.actionType,
      details: input.details,
      contactName: input.contactName ?? null,
      contactEmail: input.contactEmail ?? null,
      contactPhone: input.contactPhone ?? null,
      status: 'new',
      sourceIp: input.sourceIp,
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
      updatedAt: now
    };
    this.items.unshift(record);
    return this.toPublic(record);
  }

  async findById(id: string): Promise<LeadRecord | null> {
    const found = this.items.find((l) => l.id === id);
    return found ? this.toPublic(found) : null;
  }

  async updateStatus(id: string, status: LeadStatus): Promise<LeadRecord | null> {
    const found = this.items.find((l) => l.id === id);
    if (!found) return null;
    found.status = status;
    found.updatedAt = new Date().toISOString();
    return this.toPublic(found);
  }

  async listLeads(query: LeadFilterQuery): Promise<{ items: LeadRecord[]; total: number }> {
    const q = query.search?.trim().toLowerCase() ?? '';
    const filtered = this.items.filter((lead) => {
      if (query.page && query.page !== 'all' && lead.page !== query.page) return false;
      if (query.actionType && query.actionType !== 'all' && lead.actionType !== query.actionType) {
        return false;
      }
      if (query.status && lead.status !== query.status) return false;
      if (q) {
        const hay =
          `${lead.page} ${lead.actionType} ${lead.details} ${lead.contactName ?? ''} ${lead.contactEmail ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      items: filtered.slice(query.offset, query.offset + query.limit).map((l) => this.toPublic(l)),
      total: filtered.length
    };
  }

  async listAllForExport(): Promise<LeadRecord[]> {
    return this.items.map((l) => this.toPublic(l));
  }

  async computeMetrics(): Promise<LeadMetrics> {
    return buildLeadMetrics(this.items.map((l) => this.toPublic(l)));
  }

  private toPublic(lead: StoredLead): LeadRecord {
    return {
      id: lead.id,
      page: lead.page,
      actionType: lead.actionType,
      details: lead.details,
      contactName: lead.contactName,
      contactEmail: lead.contactEmail,
      contactPhone: lead.contactPhone,
      status: lead.status,
      createdAt: lead.createdAt,
      updatedAt: lead.updatedAt
    };
  }
}
