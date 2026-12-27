# Kalrion.in

Kalrion Capital web platform — starting from a clean static multi-page baseline (`v0.1.0-static-baseline`) and evolving into a production-grade **Modular Monolith** with full Software & Site Reliability Engineering (SRE) foundations.

## Current Pages (Static Baseline)

| Route | Purpose | Logic |
| :--- | :--- | :--- |
| `index.html` | Health & Motor Insurance Advisor + WhatsApp enquiry forms | `script.js` |
| `loans.html` | Loan EMI Calculator with interactive sliders & Chart.js | `loans.js` |
| `sip.html` | SIP Growth Calculator | `sip.js` |
| `gold.html` | Gold Rate Tracker & 30-Year History | `gold.js` |
| `tax.html` | Old vs New Income Tax Calculator (FY 2026-27) | `tax.js` |
| `shop.html` | Investing & Stock Market Book Shop (cart + WhatsApp checkout) | `shop.js` |
| `admin.html` | Admin CRM Console (currently browser `localStorage` + outreach drafts) | `admin.js`, `crm-logger.js` |

### Shared Assets & Config
- `styles.css` — Global styling and responsive layout.
- `assets/` — Brand visuals (`kalrion-logo.svg`, `kalrion-logo.png`, `insurance-hero.svg`).
- `CNAME` — Custom domain configuration (`kalrion.in`).

## Target Engineering Architecture

- **Architecture Style:** Modular Monolith API + Static Edge Frontend (BFF pattern) — see [ADR 0001](docs/adr/0001-architecture-style.md).
- **Runtime & Hosting:** Google Cloud Run (Docker + TypeScript) + Cloudflare Pages/DNS (`kalrion.in`, `staging.kalrion.in`) — see [ADR 0002](docs/adr/0002-database-and-hosting.md).
- **Database:** PostgreSQL (Neon or Supabase) + Drizzle ORM + versioned SQL migrations.
- **Auth & RBAC:** Passwordless 6-digit **Email OTP** + **Indian Mobile OTP (`+91` only)** with HttpOnly server-side sessions and audit logs — see [ADR 0003](docs/adr/0003-auth-strategy.md).
- **SRE Foundations:** GitHub Actions CI/CD, Vitest + Playwright, OpenTelemetry → Grafana Cloud, Sentry, explicit SLIs/SLOs, Terraform IaC, canary rollbacks, and runbooks.

## Roadmap Phases

- [x] **Phase 0:** Clean baseline snapshot (`v0.1.0-static-baseline`), `.gitignore`, `.editorconfig`, ADRs `0001`–`0003`, updated `README.md`.
- [x] **Phase 1:** `pnpm` monorepo (`apps/web`, `apps/api`, `packages/contracts`), Vite MPA build, Fastify TypeScript API with `/healthz` & `/readyz`, `Dockerfile`, Vitest, Playwright smoke spec, Dependabot, and GitHub Actions CI.
- [x] **Phase 2:** Production Auth & RBAC (PostgreSQL + Drizzle migration, passwordless 6-digit Email OTP + Indian `+91` Mobile OTP, HttpOnly sessions, RBAC replacing hardcoded `admin.js`, `audit_logs`, `login.html`).
- [x] **Phase 3:** PostgreSQL CRM leads API (`0001_leads_crm.sql`, idempotency, rate limit, state machine, safe CSV export), migrated `crm-logger.js` & `admin.js` off `localStorage`, fixed `innerHTML` XSS, added Audit Logs tab.
- [x] **Phase 4:** Observability (Prometheus RED `/metrics`, W3C `traceparent` log correlation, Sentry-ready `ErrorReporter`, global IP rate limiter, HSTS & CSP-Report-Only headers, `docs/slos.md`, alert rules, and 3 SRE runbooks).
- [ ] **Phase 5:** Server-side book commerce, Razorpay test payments, webhooks, and order tracking.
- [ ] **Phase 6:** Terraform IaC, canary traffic splitting, feature flags, and failure-mode drills.
- [ ] **Phase 7:** AI Support Concierge v2, pure TS calculator engine, customer portal.

## Before Public Production Promotion

- Confirm contact details, business email, and any required **IRDAI / POSP / insurer-partner** disclosures.
- Complete **TRAI DLT** entity/header/template registration before enabling live `+91` OTP SMS traffic.
- Never deploy with client-side credentials; all secrets live in platform secret managers (`local` uses `.env`, excluded from git).
