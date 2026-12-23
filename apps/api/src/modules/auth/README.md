# Auth Module (Phase 2)

Will implement:
- Passwordless 6-digit **Email OTP** (`POST /api/v1/auth/email/request-otp`, `/verify`)
- **Indian Mobile OTP (`+91` only)** (`POST /api/v1/auth/phone/request-otp`, `/verify`) behind `SmsProvider` adapter
- `GET /api/v1/auth/me`, `POST /api/v1/auth/logout`
- Server-side opaque sessions (`HttpOnly; Secure; SameSite=Lax`)
- RBAC middleware (`requireAuth`, `requireRole('admin')`) and `audit_logs`

See [ADR 0003](../../../../../docs/adr/0003-auth-strategy.md).
