# ADR 0002: Database, Runtime, Hosting & Environments

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Kalrion.in Engineering

## Context

Kalrion.in needs a free-tier-friendly cloud stack that supports genuine production SRE workflows: containerized deployments, liveness/readiness probes, revision-based rollbacks, canary traffic splitting, relational integrity (auth, RBAC, orders, audit logs), TLS/WAF/security headers, and environment isolation (`local`, `staging`, `production`).

## Decision

| Concern | Choice | Rationale |
| :--- | :--- | :--- |
| **API Runtime** | **Google Cloud Run** (Docker + TypeScript) | Free tier for low traffic, real container ops, `/healthz` & `/readyz` probes, revision history, traffic splitting for canary deploys, and instant rollbacks. |
| **Database** | **PostgreSQL** (Neon or Supabase free tier) + **Drizzle ORM** | Strong relational integrity for `users`, `user_identities`, `otp_challenges`, `sessions`, `orders`, `leads`, and `audit_logs`; explicit SQL migrations; clean backup/branching workflows. |
| **Frontend Hosting & Edge** | **Cloudflare Pages + Cloudflare DNS/WAF** | Global edge CDN, PR preview deployments, free TLS, WAF/rate-limiting rules, and declarative security headers (`CSP`, `HSTS`, `X-Frame-Options`, `Referrer-Policy`). |
| **Environments** | `local`, `staging` (`staging.kalrion.in`), `production` (`kalrion.in`) | Safe migration, auth, rollback, and failure-mode drills on staging before promoting to production. |
| **Observability** | Pino JSON logs + OpenTelemetry → **Grafana Cloud Free Tier** + **Sentry** | Vendor-neutral instrumentation tied directly to SLIs/SLOs and error budgets. |
| **IaC** | **Terraform / OpenTofu** (Phase 6) | Reproducible staging/prod infrastructure, IAM least privilege, and secret bindings. |

## Consequences

- **Positive:** High SRE realism without burning cloud budget; portable SQL schema and standard OCI container avoid deep vendor lock-in.
- **Negative / Tradeoffs:** Requires managing two platforms (Cloudflare for edge/web, GCP for API) and configuring CORS / cookie domain rules carefully across `kalrion.in` and `api.kalrion.in` (or routing `/api/*` via Cloudflare proxy so sessions stay first-party).
