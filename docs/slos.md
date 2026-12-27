# Kalrion.in — SLIs, SLOs & Error Budget Policy

- **Status:** Active (Phase 4)
- **Window:** Rolling 30 days
- **Owner:** Kalrion.in SRE

---

## 1. Service Level Objectives (SLOs)

| Service / Flow | SLI Definition | SLO Target | 30d Error Budget |
| :--- | :--- | :---: | :---: |
| **Web Availability (`kalrion.in`)** | Synthetic `GET /` returning HTTP `200` within `2s` | **99.9%** | `43.2 min` |
| **API Availability (`@kalrion/api`)** | Non-`5xx` responses divided by total requests (excl. `/metrics`) | **99.9%** | `0.1%` of requests |
| **Auth Flow Reliability** | `POST /api/v1/auth/*/verify` non-`5xx` success rate | **99.5%** | `0.5%` of requests |
| **API Read Latency** | `p95` duration of `GET /api/v1/*` requests | **< 300 ms** | — |
| **API Write Latency** | `p95` duration of `POST/PATCH /api/v1/*` requests | **< 600 ms** | — |

---

## 2. PromQL Queries (from `GET /metrics`)

### API Availability (5m window)
```promql
1 - (
  sum(rate(http_requests_total{status_class="5xx",route!="/metrics"}[5m]))
  /
  clamp_min(sum(rate(http_requests_total{route!="/metrics"}[5m])), 1)
)
```

### API Request Rate (RPS)
```promql
sum(rate(http_requests_total{route!="/metrics"}[5m])) by (route, status_class)
```

### Read Latency `p95`
```promql
histogram_quantile(
  0.95,
  sum(rate(http_request_duration_seconds_bucket{method="GET",route=~"/api/.*"}[5m])) by (le)
)
```

### Write Latency `p95`
```promql
histogram_quantile(
  0.95,
  sum(rate(http_request_duration_seconds_bucket{method=~"POST|PATCH",route=~"/api/.*"}[5m])) by (le)
)
```

---

## 3. Multi-Window Error Budget Burn Policy

| Severity | Burn Rate | Windows | Action |
| :--- | :---: | :---: | :--- |
| **Page (P1)** | `14.4x` | `5m` AND `1h` | Immediate triage; freeze non-emergency deploys; execute rollback if regression suspected. |
| **Ticket (P2)** | `6x` | `30m` AND `6h` | Open reliability issue; prioritize in next sprint. |
| **Budget Exhausted (0%)** | — | `30d` | Feature freeze until reliability fixes restore >20% projected budget. |

---

## 4. Telemetry Correlation

- Every HTTP response returns `x-request-id` and W3C `traceparent`.
- Every Pino JSON log line carries `trace_id` and `span_id` (with PII fields redacted).
- Alert rules live in [prometheus-alerts.yml](../infra/observability/prometheus-alerts.yml).
