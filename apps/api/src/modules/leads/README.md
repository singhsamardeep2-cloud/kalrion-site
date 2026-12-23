# Leads / CRM Module (Phase 3)

Will migrate `crm-logger.js` browser `localStorage` persistence behind:
- `POST /api/v1/leads` (rate-limited, Zod-validated)
- `GET /api/v1/admin/leads` (paginated, admin RBAC)
- `PATCH /api/v1/admin/leads/:id` (state-machine validated)
- Safe CSV export (formula-injection protected)
