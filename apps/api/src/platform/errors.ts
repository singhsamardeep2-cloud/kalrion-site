import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import type { ApiError } from '@kalrion/contracts';
import type { ErrorReporter } from './error-reporter.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function registerErrorHandlers(
  setErrorHandler: (
    handler: (error: FastifyError, req: FastifyRequest, reply: FastifyReply) => void
  ) => void,
  setNotFoundHandler: (handler: (req: FastifyRequest, reply: FastifyReply) => void) => void,
  errorReporter?: ErrorReporter
): void {
  setErrorHandler((error, req, reply) => {
    const requestId = req.id;

    if (error instanceof AppError) {
      const body: ApiError = {
        error: {
          code: error.code,
          message: error.message,
          requestId,
          details: error.details
        }
      };
      void reply.status(error.statusCode).send(body);
      return;
    }

    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;

    req.log.error({ err: error, requestId, statusCode }, 'Unhandled request error');

    if (statusCode >= 500 && errorReporter) {
      void errorReporter.captureException(error, {
        requestId,
        traceId: req.traceContext?.traceId,
        method: req.method,
        route: req.routeOptions?.url ?? 'unknown',
        statusCode
      });
    }

    const body: ApiError = {
      error: {
        code: statusCode === 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR',
        message: statusCode === 500 ? 'An unexpected error occurred' : error.message,
        requestId
      }
    };
    void reply.status(statusCode).send(body);
  });

  setNotFoundHandler((req, reply) => {
    const body: ApiError = {
      error: {
        code: 'NOT_FOUND',
        message: `Route ${req.method} ${req.url} not found`,
        requestId: req.id
      }
    };
    void reply.status(404).send(body);
  });
}
