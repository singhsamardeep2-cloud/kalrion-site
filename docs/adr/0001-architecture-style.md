# ADR 0001: Architecture Style — Modular Monolith with BFF

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Kalrion.in Engineering

## Context

Kalrion.in currently operates as a static multi-page site (`index.html`, `loans.html`, `sip.html`, `gold.html`, `tax.html`, `shop.html`, `admin.html`) using vanilla JavaScript, browser `localStorage` for CRM leads and cart state, and a hardcoded client-side admin password (`admin.js`).

We are evolving Kalrion.in into a production-grade engineering project with strong Site Reliability Engineering (SRE) foundations—real authentication, relational persistence, CI/CD, observability, SLOs, and safe deployments—starting from the existing clean static baseline while keeping infrastructure costs near zero.

## Options Considered

1. **Pure Static + Direct-to-BaaS (Firestore REST / Supabase JS from browser)**
   - Pros: Minimal initial setup, no backend service to operate.
   - Cons: Weak trust boundaries (pricing, auth, and admin logic leak to client); limited SRE depth (no container lifecycle, health probes, server tracing, webhook verification, or canary traffic splitting).
2. **Microservices**
   - Pros: Independent scaling and deployment per domain.
   - Cons: Excessive operational overhead, network failure modes, distributed transaction complexity, and cost for a solo engineer. Premature decomposition.
3. **Modular Monolith API + Static Edge Frontend (Recommended)**
   - Pros: One deployable API service with strict internal domain modules (`auth`, `users`, `catalog`, `orders`, `tracking`, `leads`, `admin`, `ai`), hexagonal Ports & Adapters boundaries, strong BFF security boundary, simple local dev, low/zero cost, and real container SRE operations.
   - Cons: Requires discipline to enforce module boundaries (no cross-module DB table imports) and a backend deployment pipeline.

## Decision

Adopt a **Modular Monolith + Edge CDN Frontend** architecture using a **Backend-for-Frontend (BFF)** session model:

- `apps/web`: Static MPA built with Vite + TypeScript (migrated incrementally from existing HTML/CSS/JS pages) served behind Cloudflare.
- `apps/api`: Single TypeScript API service (Fastify or Hono) organized into isolated domain modules with Ports & Adapters for external dependencies (Postgres, Email, SMS, Payments, Couriers, AI).
- `packages/contracts`: Shared Zod validation schemas and DTO types across web and API.

## Consequences

- **Positive:** Clear trust boundary (no auth tokens or privileged rules in the browser), fast refactoring, single-process debugging, straightforward OpenTelemetry tracing, and ability to extract a service later *only* when real load or team boundaries require it.
- **Negative / Tradeoffs:** Adds monorepo tooling (`pnpm`), a container build (`Dockerfile`), and managed database migrations earlier than a pure BaaS prototype.
