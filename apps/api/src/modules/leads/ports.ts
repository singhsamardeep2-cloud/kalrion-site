import type { CreateLeadInput, LeadMetrics, LeadRecord, LeadStatus } from '@kalrion/contracts';

export interface LeadFilterQuery {
  search?: string;
  page?: string;
  actionType?: string;
  status?: LeadStatus;
  limit: number;
  offset: number;
}

export interface CreateLeadPersistenceInput extends CreateLeadInput {
  sourceIp: string | null;
  idempotencyKey: string | null;
}

/**
 * Hexagonal persistence port for CRM leads.
 */
export interface LeadsRepository {
  findByIdempotencyKey(key: string): Promise<LeadRecord | null>;
  countByIpSince(ip: string, since: Date): Promise<number>;
  createLead(input: CreateLeadPersistenceInput): Promise<LeadRecord>;
  findById(id: string): Promise<LeadRecord | null>;
  updateStatus(id: string, status: LeadStatus): Promise<LeadRecord | null>;
  listLeads(query: LeadFilterQuery): Promise<{ items: LeadRecord[]; total: number }>;
  listAllForExport(): Promise<LeadRecord[]>;
  computeMetrics(): Promise<LeadMetrics>;
}

/**
 * Shared pure metrics helper ensuring consistent calculation across repositories.
 */
export function buildLeadMetrics(records: LeadRecord[]): LeadMetrics {
  const total = records.length;
  const whatsappCount = records.filter((l) => l.actionType === 'WhatsApp Click').length;
  const callCount = records.filter((l) => l.actionType === 'Call Click').length;

  const sourceCounts: Record<string, number> = {};
  for (const lead of records) {
    const bucket = lead.page.includes('Home Page') ? 'Home Page' : lead.page;
    sourceCounts[bucket] = (sourceCounts[bucket] ?? 0) + 1;
  }

  let popularSource = 'N/A';
  let maxCount = 0;
  for (const [source, count] of Object.entries(sourceCounts)) {
    if (count > maxCount) {
      maxCount = count;
      popularSource = source;
    }
  }

  const dailyMap = new Map<string, number>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - i);
    dailyMap.set(d.toISOString().slice(0, 10), 0);
  }
  for (const lead of records) {
    const dayKey = lead.createdAt.slice(0, 10);
    if (dailyMap.has(dayKey)) {
      dailyMap.set(dayKey, (dailyMap.get(dayKey) ?? 0) + 1);
    }
  }

  const dailyCounts = Array.from(dailyMap.entries()).map(([date, count]) => ({ date, count }));

  return {
    total,
    whatsappCount,
    callCount,
    popularSource,
    sourceCounts,
    dailyCounts
  };
}
