import {
  canTransitionLeadStatus,
  sanitizeCsvCell,
  type CreateLeadInput,
  type LeadListResponse,
  type LeadRecord,
  type LeadStatus
} from '@kalrion/contracts';
import { AppError } from '../../platform/errors.js';
import type { AuthRepository } from '../auth/ports.js';
import type { RequestMeta } from '../auth/auth.service.js';
import type { LeadFilterQuery, LeadsRepository } from './ports.js';

const ONE_HOUR_MS = 60 * 60 * 1000;
const MAX_LEADS_PER_IP_PER_HOUR = 30;

export class LeadsService {
  constructor(
    private readonly repo: LeadsRepository,
    private readonly auditRepo: AuthRepository
  ) {}

  async captureLead(
    input: CreateLeadInput,
    idempotencyKey: string | null,
    meta: RequestMeta
  ): Promise<{ lead: LeadRecord; deduplicated: boolean }> {
    if (idempotencyKey) {
      const existing = await this.repo.findByIdempotencyKey(idempotencyKey);
      if (existing) {
        return { lead: existing, deduplicated: true };
      }
    }

    if (meta.ip) {
      const oneHourAgo = new Date(Date.now() - ONE_HOUR_MS);
      const count = await this.repo.countByIpSince(meta.ip, oneHourAgo);
      if (count >= MAX_LEADS_PER_IP_PER_HOUR) {
        throw new AppError(429, 'RATE_LIMITED', 'Too many submissions. Please try again later.');
      }
    }

    const lead = await this.repo.createLead({
      ...input,
      sourceIp: meta.ip,
      idempotencyKey
    });

    return { lead, deduplicated: false };
  }

  async listLeads(query: LeadFilterQuery): Promise<LeadListResponse> {
    const [{ items, total }, metrics] = await Promise.all([
      this.repo.listLeads(query),
      this.repo.computeMetrics()
    ]);

    return {
      items,
      total,
      limit: query.limit,
      offset: query.offset,
      metrics
    };
  }

  async updateLeadStatus(
    id: string,
    nextStatus: LeadStatus,
    actorUserId: string,
    meta: RequestMeta
  ): Promise<LeadRecord> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new AppError(404, 'LEAD_NOT_FOUND', 'Lead not found');
    }

    if (!canTransitionLeadStatus(existing.status, nextStatus)) {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Cannot transition lead status from ${existing.status} to ${nextStatus}`
      );
    }

    const updated = await this.repo.updateStatus(id, nextStatus);
    if (!updated) {
      throw new AppError(404, 'LEAD_NOT_FOUND', 'Lead not found');
    }

    await this.auditRepo.recordAuditLog({
      actorUserId,
      event: 'leads.status_updated',
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { leadId: id, from: existing.status, to: nextStatus }
    });

    return updated;
  }

  async exportCsv(actorUserId: string, meta: RequestMeta): Promise<string> {
    const records = await this.repo.listAllForExport();
    const header = [
      'Lead ID',
      'Created At (UTC)',
      'Page Source',
      'Action Type',
      'Contact Name',
      'Contact Email',
      'Contact Phone',
      'Details',
      'Status'
    ].join(',');

    const lines = records.map((lead) =>
      [
        sanitizeCsvCell(lead.id),
        sanitizeCsvCell(lead.createdAt),
        sanitizeCsvCell(lead.page),
        sanitizeCsvCell(lead.actionType),
        sanitizeCsvCell(lead.contactName),
        sanitizeCsvCell(lead.contactEmail),
        sanitizeCsvCell(lead.contactPhone),
        sanitizeCsvCell(lead.details),
        sanitizeCsvCell(lead.status)
      ].join(',')
    );

    await this.auditRepo.recordAuditLog({
      actorUserId,
      event: 'leads.csv_exported',
      ip: meta.ip,
      userAgent: meta.userAgent,
      metadata: { rowCount: records.length }
    });

    return `${[header, ...lines].join('\n')}\n`;
  }
}
