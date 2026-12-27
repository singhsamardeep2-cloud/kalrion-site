# Live Deployment Guide — Neon Postgres + Cloud Run + Cloudflare Pages

Zero-CLI deployment runbook for taking **`@kalrion/api`** live behind **`https://kalrion.in/api/*`** using free-tier cloud infrastructure.

---

## Step 1 — Provision PostgreSQL (Neon Free Tier)

1. Go to **https://console.neon.tech** and create a free project named **`kalrion-prod`** (closest region to India: `AWS ap-southeast-1` Singapore).
2. Create a second branch named **`staging`** if desired (recommended!).
3. Copy the **Pooled** connection string (hostname contains **`-pooler`**, `sslmode=require`).
4. **Apply SQL migrations** (either method works):
   - **Zero-CLI (Neon SQL Editor):** Paste and run in order:
     1. `apps/api/drizzle/0000_auth_rbac.sql`
     2. `apps/api/drizzle/0001_leads_crm.sql`
   - **Node runner:**
     ```powershell
     $env:DATABASE_URL="postgres://...-pooler.../neondb?sslmode=require"
     pnpm.cmd --filter @kalrion/api build
     pnpm.cmd --filter @kalrion/api db:migrate:sql
     ```

---

## Step 2 — Deploy `@kalrion/api` to Google Cloud Run (`asia-south1`)

1. Open **https://console.cloud.google.com/run** → **Deploy container → Service**.
2. Select **Continuously deploy from a repository (Source or Function)** → **Set up with Cloud Build**:
   - Repository: **`singhsamardeep2-cloud/kalrion-site`**
   - Branch: **`^main$`**
   - Build Type: **Dockerfile**
   - Source location: **`/apps/api/Dockerfile`** *(Build context is repository root `.`)*
3. Service settings:
   - Service name: **`kalrion-api`**
   - Region: **`asia-south1` (Mumbai)**
   - Authentication: **Allow unauthenticated invocations** *(our API enforces session/RBAC/rate-limit middleware itself)*
   - Container port: **`8080`**
   - Min instances: **`0`**, Max instances: **`2`** *(stays inside Neon pooled limits & GCP free tier)*
   - **Health checks:**
     - Startup / Liveness probe: HTTP `GET /healthz` port `8080`
     - Readiness probe (if enabled): HTTP `GET /readyz` port `8080`
4. **Environment variables** (Variables & Secrets tab — store secrets in **Secret Manager** when possible!):
   - `NODE_ENV` = `production`
   - `APP_VERSION` = `0.4.0`
   - `WEB_ORIGIN` = `https://kalrion.in,https://kalrion-site.pages.dev`
   - `DATABASE_URL` = *(your Neon `-pooler` URL)*
   - `SESSION_SECRET` = *(generate 64 hex chars: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)*
   - `ADMIN_BOOTSTRAP_EMAIL` = `singhsamardeep2@gmail.com`
   - `EMAIL_PROVIDER` = `resend` *(or `mock` temporarily during smoke test — note mock won't deliver emails)*
   - `RESEND_API_KEY` = *(from https://resend.com once domain verified)*
   - `EMAIL_FROM` = `Kalrion <no-reply@kalrion.in>`
   - `SMS_PROVIDER` = `mock` *(switch to `msg91` after TRAI DLT registration)*
   - `SMS_DAILY_CAP` = `50`
   - `METRICS_BEARER_TOKEN` = *(random 32+ char token to protect `/metrics`)*
   - *(Optional)* `SENTRY_DSN` = *(Sentry DSN for real-time 5xx capture)*
5. Click **Create** and copy the resulting Cloud Run URL (e.g. `https://kalrion-api-xxxxxx-el.a.run.app`).

---

## Step 3 — Wire `kalrion.in/api/*` on Cloudflare Pages

This repository includes [functions/api/[[path]].ts](../functions/api/%5B%5Bpath%5D%5D.ts), which proxies `/api/*` straight to Cloud Run so **`HttpOnly; SameSite=Lax` cookies stay first-party on `kalrion.in`**.

1. Go to **Cloudflare Dashboard → Workers & Pages → `kalrion-site` → Settings → Environment variables**.
2. Add variable for **Production** (and optionally Preview for staging):
   - **`API_ORIGIN`** = `https://kalrion-api-xxxxxx-el.a.run.app` *(no trailing slash!)*
3. Trigger a **Retry deployment** (or push to `main`) so Pages activates the new env var.

---

## Step 4 — Verify End-to-End Live

```bash
curl -i https://kalrion.in/api/v1/healthz
curl -i https://kalrion.in/api/v1/readyz    # Expect 200 & checks.database.status = "ok"
curl -i https://kalrion-api-xxxxxx-el.a.run.app/metrics  # Expect 401 when METRICS_BEARER_TOKEN is set
```

Then test in browser:
1. Open **`https://kalrion.in/admin.html`** → sign in with `ADMIN_BOOTSTRAP_EMAIL` → receive 6-digit Email OTP → verify **Enquiry Feed** & **Audit Logs** load from Postgres!
2. Submit a test enquiry on `https://kalrion.in/` → confirm it appears in **Admin CRM → Enquiry Feed** across devices!
