import type { LoggerOptions } from 'pino';
import type { AppConfig } from './config.js';

/**
 * Structured JSON logger options with explicit PII / secret redaction.
 * Ensures emails, phone numbers, OTP codes, cookies, and tokens never leak into logs.
 */
export function buildLoggerOptions(config: AppConfig): LoggerOptions {
  return {
    level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
    base: {
      service: 'kalrion-api',
      env: config.NODE_ENV,
      version: config.APP_VERSION
    },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.otp',
        '*.code',
        '*.token',
        '*.email',
        '*.phone'
      ],
      censor: '[REDACTED]'
    }
  };
}
