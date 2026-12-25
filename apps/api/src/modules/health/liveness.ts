import type { ApiSuccess, HealthStatus, Via } from '@devconnect/shared';

/**
 * Liveness, GET /api/v1/health: "is the process up and able to answer HTTP?"
 *
 * Deliberately touches no database. If Postgres goes down, restarting the API wouldn't help, so a
 * platform watching this endpoint shouldn't restart us; it should stop sending traffic (readiness).
 *
 * The gate answers it (middleware/gate.ts), before every limit: Render restarts a service whose health
 * check fails, and a flood of requests must not cause that. `via` shows how the caller came in.
 */
export function livenessBody(via: Via | undefined): ApiSuccess<HealthStatus> {
  return {
    success: true,
    data: {
      status: 'ok',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      ...(via !== undefined && { via }),
    },
  };
}
