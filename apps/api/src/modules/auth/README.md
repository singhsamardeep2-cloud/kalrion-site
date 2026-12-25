# Auth Module (Phase 2 — Implemented)

Endpoints:
- `POST /api/v1/auth/email/request-otp` — 6-digit passwordless email OTP (Resend / Mock adapter)
- `POST /api/v1/auth/email/verify` — constant-time hash verify, single-use, sets HttpOnly session cookie
- `POST /api/v1/auth/phone/request-otp` — Indian `+91` mobile numbers only (`^\+91[6-9]\d{9}$`), Turnstile + daily spend cap
- `POST /api/v1/auth/phone/verify` — verifies OTP & links phone identity
- `GET  /api/v1/auth/me` — returns authenticated user + linked identities
- `POST /api/v1/auth/logout` — CSRF Origin check + revokes session server-side + clears cookie
- `GET  /api/v1/admin/audit-logs` — protected by `requireRole('admin')`

Production SMS reminder: complete **TRAI DLT** entity/header/template registration before switching `SMS_PROVIDER=msg91`.

See [ADR 0003](../../../../../docs/adr/0003-auth-strategy.md).
