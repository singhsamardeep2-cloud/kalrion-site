import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CreateLeadSchema, LeadStatusSchema, UpdateLeadStatusSchema } from '@kalrion/contracts';
import type { AppConfig } from '../../platform/config.js';
import { AppError } from '../../platform/errors.js';
import { createAuthGuards } from '../auth/auth.routes.js';
import type { AuthService, RequestMeta } from '../auth/auth.service.js';
import type { LeadsService } from './leads.service.js';

const LeadListQuerySchema = z.object({
  search: z.string().trim().max(120).optional(),
  page: z.string().trim().max(120).optional(),
  actionType: z.string().trim().max(80).optional(),
  status: LeadStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0)
});

const LeadIdParamsSchema = z.object({
  id: z.string().uuid('Invalid lead ID')
});

function parseOrThrow<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', {
      issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    });
  }
  return parsed.data as z.output<S>;
}

function getRequestMeta(req: FastifyRequest): RequestMeta {
  return {
    ip: req.ip || null,
    userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null
  };
}

export async function registerLeadsRoutes(
  app: FastifyInstance,
  leadsService: LeadsService,
  authService: AuthService,
  config: AppConfig
): Promise<void> {
  const { requireRole } = createAuthGuards(authService, config);

  // Public lead ingestion endpoint (rate-limited, Zod-validated, idempotent)
  app.post('/api/v1/leads', async (req, reply) => {
    const body = parseOrThrow(CreateLeadSchema, req.body);
    const rawKey = req.headers['idempotency-key'];
    const idempotencyKey =
      typeof rawKey === 'string' && rawKey.trim().length > 0 && rawKey.trim().length <= 128
        ? rawKey.trim()
        : null;

    const { lead, deduplicated } = await leadsService.captureLead(
      body,
      idempotencyKey,
      getRequestMeta(req)
    );
    return reply.status(deduplicated ? 200 : 201).send({ lead, deduplicated });
  });

  // Protected Admin CRM endpoints
  app.get('/api/v1/admin/leads', { preHandler: [requireRole('admin')] }, async (req) => {
    const query = parseOrThrow(LeadListQuerySchema, req.query);
    return leadsService.listLeads(query);
  });

  app.patch('/api/v1/admin/leads/:id', { preHandler: [requireRole('admin')] }, async (req) => {
    const params = parseOrThrow(LeadIdParamsSchema, req.params);
    const body = parseOrThrow(UpdateLeadStatusSchema, req.body);
    const actorUserId = req.authSession!.user.id;
    const lead = await leadsService.updateLeadStatus(
      params.id,
      body.status,
      actorUserId,
      getRequestMeta(req)
    );
    return { lead };
  });

  app.get(
    '/api/v1/admin/leads/export',
    { preHandler: [requireRole('admin')] },
    async (req, reply) => {
      const actorUserId = req.authSession!.user.id;
      const csv = await leadsService.exportCsv(actorUserId, getRequestMeta(req));
      void reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="kalrion_leads_${Date.now()}.csv"`)
        .header('cache-control', 'no-store');
      return reply.status(200).send(csv);
    }
  );
}
