import { describe, expect, it } from 'vitest';
import {
  IndianMobileSchema,
  OtpCodeSchema,
  EmailOtpRequestSchema,
  normalizeIndianMobile
} from '../src/index.js';

describe('@kalrion/contracts auth schemas', () => {
  it('normalizes valid Indian mobile numbers to E.164', () => {
    expect(normalizeIndianMobile('9876543210')).toBe('+919876543210');
    expect(normalizeIndianMobile('98765 43210')).toBe('+919876543210');
    expect(normalizeIndianMobile('09876543210')).toBe('+919876543210');
    expect(normalizeIndianMobile('+91-98765-43210')).toBe('+919876543210');
    expect(normalizeIndianMobile('919876543210')).toBe('+919876543210');
  });

  it('accepts valid +91 mobile numbers and rejects non-Indian or landline numbers', () => {
    expect(IndianMobileSchema.safeParse('9876543210').success).toBe(true);
    expect(IndianMobileSchema.safeParse('+916000011111').success).toBe(true);

    // Non-Indian country codes
    expect(IndianMobileSchema.safeParse('+14155552671').success).toBe(false);
    expect(IndianMobileSchema.safeParse('+447911123456').success).toBe(false);
    // Invalid Indian mobile prefixes / lengths
    expect(IndianMobileSchema.safeParse('+915876543210').success).toBe(false);
    expect(IndianMobileSchema.safeParse('+91987654321').success).toBe(false);
    expect(IndianMobileSchema.safeParse('+9198765432100').success).toBe(false);
  });

  it('validates 6-digit numeric OTP codes', () => {
    expect(OtpCodeSchema.safeParse('012345').success).toBe(true);
    expect(OtpCodeSchema.safeParse('12345').success).toBe(false);
    expect(OtpCodeSchema.safeParse('1234567').success).toBe(false);
    expect(OtpCodeSchema.safeParse('12ab56').success).toBe(false);
  });

  it('normalizes email to lowercase and trimmed', () => {
    const parsed = EmailOtpRequestSchema.parse({ email: '  User@Kalrion.in ' });
    expect(parsed.email).toBe('user@kalrion.in');
  });
});
