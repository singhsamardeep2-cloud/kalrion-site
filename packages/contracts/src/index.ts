import { z } from 'zod';

/**
 * Standard error response envelope shared across all API endpoints.
 */
export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    requestId: z.string().optional(),
    details: z.unknown().optional()
  })
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

/**
 * Health & readiness probe contracts.
 */
export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded', 'error']),
  service: z.string(),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
  timestamp: z.string().datetime()
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const ReadinessResponseSchema = HealthResponseSchema.extend({
  checks: z.record(
    z.string(),
    z.object({
      status: z.enum(['ok', 'error']),
      latencyMs: z.number().nonnegative().optional(),
      message: z.string().optional()
    })
  )
});
export type ReadinessResponse = z.infer<typeof ReadinessResponseSchema>;

/**
 * Authentication contracts (Phase 2 ready).
 * Supports passwordless 6-digit Email OTP and Indian (+91) Mobile OTP only.
 */
export const INDIAN_MOBILE_E164_REGEX = /^\+91[6-9]\d{9}$/;

/**
 * Normalizes user-entered Indian mobile numbers (e.g. "98765 43210", "09876543210",
 * "+91-98765-43210") to E.164 format ("+919876543210"). Rejects non-Indian prefixes.
 */
export function normalizeIndianMobile(input: string): string {
  const cleaned = input.replace(/[\s\-()]/g, '');
  if (cleaned.startsWith('+91')) {
    return cleaned;
  }
  if (cleaned.startsWith('91') && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  if (cleaned.startsWith('0') && cleaned.length === 11) {
    return `+91${cleaned.slice(1)}`;
  }
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return `+91${cleaned}`;
  }
  return cleaned;
}

export const IndianMobileSchema = z
  .string()
  .trim()
  .transform(normalizeIndianMobile)
  .refine((val) => INDIAN_MOBILE_E164_REGEX.test(val), {
    message:
      'Only valid Indian mobile numbers (+91 followed by 10 digits starting with 6-9) are allowed'
  });

export const EmailSchema = z.string().trim().toLowerCase().email('Enter a valid email address');

export const OtpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'OTP must be a 6-digit code');

export const EmailOtpRequestSchema = z.object({
  email: EmailSchema,
  turnstileToken: z.string().min(1).optional()
});
export type EmailOtpRequest = z.infer<typeof EmailOtpRequestSchema>;

export const EmailOtpVerifySchema = z.object({
  email: EmailSchema,
  code: OtpCodeSchema
});
export type EmailOtpVerify = z.infer<typeof EmailOtpVerifySchema>;

export const PhoneOtpRequestSchema = z.object({
  phone: IndianMobileSchema,
  turnstileToken: z.string().min(1).optional()
});
export type PhoneOtpRequest = z.infer<typeof PhoneOtpRequestSchema>;

export const PhoneOtpVerifySchema = z.object({
  phone: IndianMobileSchema,
  code: OtpCodeSchema
});
export type PhoneOtpVerify = z.infer<typeof PhoneOtpVerifySchema>;

export const UserRoleSchema = z.enum(['customer', 'admin']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const AuthProviderSchema = z.enum(['email_otp', 'phone_otp', 'google']);
export type AuthProvider = z.infer<typeof AuthProviderSchema>;

export const OtpRequestResponseSchema = z.object({
  message: z.string(),
  expiresInSeconds: z.number().int().positive(),
  cooldownSeconds: z.number().int().positive()
});
export type OtpRequestResponse = z.infer<typeof OtpRequestResponseSchema>;

export const UserIdentitySchema = z.object({
  provider: AuthProviderSchema,
  identifier: z.string(),
  verifiedAt: z.string().datetime()
});
export type UserIdentity = z.infer<typeof UserIdentitySchema>;

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().nullable(),
  role: UserRoleSchema,
  status: z.enum(['active', 'suspended']),
  identities: z.array(UserIdentitySchema),
  createdAt: z.string().datetime()
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const AuthMeResponseSchema = z.object({
  user: AuthUserSchema
});
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const AuditLogEntrySchema = z.object({
  id: z.string().uuid(),
  actorUserId: z.string().uuid().nullable(),
  event: z.string(),
  ip: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().datetime()
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const AuditLogsResponseSchema = z.object({
  items: z.array(AuditLogEntrySchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative()
});
export type AuditLogsResponse = z.infer<typeof AuditLogsResponseSchema>;

/**
 * Lead capture contracts (Phase 3 ready).
 */
export const LeadStatusSchema = z.enum(['new', 'contacted', 'qualified', 'closed']);
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

/**
 * Explicit lead status transition rules (state machine).
 */
export const ALLOWED_LEAD_TRANSITIONS: Record<LeadStatus, ReadonlyArray<LeadStatus>> = {
  new: ['contacted', 'qualified', 'closed'],
  contacted: ['new', 'qualified', 'closed'],
  qualified: ['contacted', 'closed'],
  closed: ['new', 'contacted']
};

export function canTransitionLeadStatus(from: LeadStatus, to: LeadStatus): boolean {
  if (from === to) return true;
  return ALLOWED_LEAD_TRANSITIONS[from].includes(to);
}

/**
 * Neutralizes CSV/Excel formula injection (OWASP CWE-1236) before quoting.
 */
export function sanitizeCsvCell(value: string | null | undefined): string {
  const raw = String(value ?? '');
  const trimmed = raw.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export const CreateLeadSchema = z.object({
  page: z.string().trim().min(1).max(120),
  actionType: z.string().trim().min(1).max(80),
  details: z.string().trim().min(1).max(2000),
  contactName: z.string().trim().max(120).optional(),
  contactEmail: EmailSchema.optional(),
  contactPhone: IndianMobileSchema.optional()
});
export type CreateLeadInput = z.infer<typeof CreateLeadSchema>;

export const UpdateLeadStatusSchema = z.object({
  status: LeadStatusSchema
});
export type UpdateLeadStatusInput = z.infer<typeof UpdateLeadStatusSchema>;

export const LeadRecordSchema = z.object({
  id: z.string().uuid(),
  page: z.string(),
  actionType: z.string(),
  details: z.string(),
  contactName: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  status: LeadStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});
export type LeadRecord = z.infer<typeof LeadRecordSchema>;

export const LeadMetricsSchema = z.object({
  total: z.number().int().nonnegative(),
  whatsappCount: z.number().int().nonnegative(),
  callCount: z.number().int().nonnegative(),
  popularSource: z.string(),
  sourceCounts: z.record(z.string(), z.number().int().nonnegative()),
  dailyCounts: z.array(
    z.object({
      date: z.string(),
      count: z.number().int().nonnegative()
    })
  )
});
export type LeadMetrics = z.infer<typeof LeadMetricsSchema>;

export const LeadListResponseSchema = z.object({
  items: z.array(LeadRecordSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
  metrics: LeadMetricsSchema
});
export type LeadListResponse = z.infer<typeof LeadListResponseSchema>;
