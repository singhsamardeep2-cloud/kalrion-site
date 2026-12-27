import type { FastifyReply } from 'fastify';
import type { AppConfig } from './config.js';

/**
 * Applies strict defense-in-depth HTTP security headers to every API response.
 */
export function applyApiSecurityHeaders(reply: FastifyReply, config: AppConfig): void {
  void reply.header('x-content-type-options', 'nosniff');
  void reply.header('x-frame-options', 'DENY');
  void reply.header('referrer-policy', 'strict-origin-when-cross-origin');
  void reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  void reply.header('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  if (config.NODE_ENV === 'production' || config.NODE_ENV === 'staging') {
    void reply.header('strict-transport-security', 'max-age=31536000; includeSubDomains; preload');
  }
}
