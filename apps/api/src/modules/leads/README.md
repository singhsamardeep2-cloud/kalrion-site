# Leads / CRM Module (Phase 3 — Implemented)

Migrates `crm-logger.js` and `admin.js` off browser `localStorage`:
- `POST /api/v1/leads` — public, rate-limited (30/hr per IP), Zod-validated, `Idempotency-Key` deduplication
- `GET  /api/v1/admin/leads` — admin RBAC, server-side search/filter/pagination, summary metrics
- `PATCH /api/v1/admin/leads/:id` — admin RBAC, explicit status state machine, audited
- `GET  /api/v1/admin/leads/export` — admin RBAC, formula-injection-safe CSV download (`CWE-1236`), audited
