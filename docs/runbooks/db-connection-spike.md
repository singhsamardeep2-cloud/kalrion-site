# Runbook: Database Connection Spike / `/readyz` Failing

- **Severity:** P1 (`503` on `/readyz`, cascading `500` on auth & CRM writes)

## Symptoms
- `GET /readyz` returns `503` with `checks.database.status = "error"`.
- Alert `KalrionApiReadinessDown` or `KalrionApiHighLatencyP95` fires.
- Logs show timeout / `too many clients` / `connection refused` errors.

## Triage Steps
1. Check `GET /readyz` latency & error message.
2. Check **Neon / Supabase** dashboard: active connections, CPU/RAM saturation, autoscaling state, maintenance notices.
3. Check Cloud Run instance count (`max-instances × pool size 10` must stay below DB connection limit!).
4. Check for slow queries or missing indexes in `pg_stat_activity`.

## Mitigation
- Reduce Cloud Run `max-instances` temporarily or enable PgBouncer / Neon **pooled** connection string (`-pooler` hostname) in `DATABASE_URL`.
- Terminate stuck idle-in-transaction sessions safely if confirmed orphaned.
- If a recent query/endpoint deploy triggered the spike, execute [api-rollback.md](./api-rollback.md).

## Prevention
- Always use the pooled connection URL for serverless Cloud Run.
- Verify every new list/filter endpoint uses an index before merging.
