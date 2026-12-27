# Runbook: Authentication Outage or SMS-Pumping Spike

- **Severity:** P1 (blocks customer & admin sign-ins)
- **SLO Impact:** Auth Flow Reliability (`99.5%`) / SMS spend budget

## Symptoms
- Elevated `5xx` on `/api/v1/auth/*` or `429` surge (`OTP_COOLDOWN`, `SMS_DAILY_CAP_REACHED`, `RATE_LIMITED`).
- Alert firing: `KalrionSmsCapApproaching` or `KalrionApiHighErrorRate`.
- Audit logs show bursts of `auth.otp.bot_blocked`, `auth.sms.cap_exceeded`, or `auth.otp.locked.*`.

## Triage Steps
1. Check API health & dependencies:
   - `GET /healthz` (process alive)
   - `GET /readyz` (PostgreSQL `database.status`)
2. Filter structured logs by `route="/api/v1/auth/phone/request-otp"` and `trace_id` from user complaint (`x-request-id`).
3. Verify external provider status:
   - **Email:** Resend status page & `RESEND_API_KEY` validity.
   - **SMS (`+91`):** MSG91 dashboard, DLT template status, wallet balance.
   - **Bot protection:** Cloudflare Turnstile dashboard spike in failed challenges.
4. Check `GET /api/v1/admin/audit-logs` for offending IP patterns or SMS-pumping bursts.

## Mitigation
- **SMS-pumping attack:** Keep `SMS_DAILY_CAP` tight (lower immediately if needed), tighten Cloudflare WAF rate-limit rule on `/api/v1/auth/phone/request-otp`, and verify Turnstile enforcement is enabled.
- **Email/SMS provider down:** Direct users to the healthy channel; fail back temporarily in `staging` with mock provider only (never in `production`).
- **Bad deploy caused failure:** Execute [api-rollback.md](./api-rollback.md).

## Post-Incident
- Record timeline, root cause, error budget burned, and prevention action in a brief blameless postmortem.
