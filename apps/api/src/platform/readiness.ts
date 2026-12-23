export interface DependencyCheckResult {
  status: 'ok' | 'error';
  latencyMs?: number;
  message?: string;
}

/**
 * Port interface for readiness probes.
 * Phase 2 will register a PostgreSQL SELECT 1 check here without altering route logic.
 */
export type ReadinessCheck = () => Promise<DependencyCheckResult>;
