# Runbook: API & Web Rollback

- **Goal:** Restore service in under 5 minutes without losing data.

## 1. Backend API Rollback (Google Cloud Run)
1. Identify the last known-good revision:
   ```bash
   gcloud run revisions list --service kalrion-api --region asia-south1
   ```
2. Route 100% of traffic back to the previous revision:
   ```bash
   gcloud run services update-traffic kalrion-api \
     --region asia-south1 \
     --to-revisions <PREVIOUS_REVISION>=100
   ```
3. Verify:
   - `curl -fsS https://api.kalrion.in/healthz`
   - `curl -fsS https://api.kalrion.in/readyz`
   - Confirm `5xx` rate drops in Grafana / `GET /metrics`.

## 2. Frontend Rollback (Cloudflare Pages)
1. Open **Cloudflare Dashboard → Workers & Pages → `kalrion-site` → Deployments**.
2. Locate the last known-good production deployment.
3. Click **`...` → Rollback to this deployment**.
4. Verify `https://kalrion.in/` returns `200` and security headers remain intact.

## 3. Database Migration Safety Rule
- **Never run destructive rollbacks blindly in production.**
- Always follow **expand-and-contract** migrations:
  1. Add nullable columns / new tables first (backward compatible with previous API revision).
  2. Deploy new API code.
  3. Clean up deprecated columns only in a later PR after stability is confirmed.
