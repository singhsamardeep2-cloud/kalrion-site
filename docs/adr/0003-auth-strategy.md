# ADR 0003: Authentication & RBAC Strategy (Email OTP + Indian `+91` Mobile OTP)

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Kalrion.in Engineering

## Context

Kalrion.in currently has no customer login, and [admin.js](../../admin.js) validates a hardcoded client-side password (`admin`/`admin` or `kalrion2026`) in `sessionStorage`. We need a secure, passwordless authentication architecture that:

1. Starts with **Email OTP** (6-digit code) login.
2. Supports **Indian Mobile OTP (`+91` only)** for customers.
3. Supports future optional identity providers (e.g., Google OAuth) without duplicate accounts.
4. Replaces hardcoded admin credentials with server-enforced Role-Based Access Control (RBAC).

## Decision

1. **Passwordless OTP over Passwords:** Use short-lived **6-digit numeric OTPs** for both email and Indian mobile verification. Eliminates password storage, credential-stuffing, and password-reset surfaces.
2. **Unified Identity Schema (PostgreSQL):**
   - `users` (`id`, `display_name`, `role` ∈ `customer` | `admin`, `status`, `created_at`)
   - `user_identities` (`id`, `user_id`, `provider` ∈ `email_otp` | `phone_otp` | `google`, `identifier` UNIQUE, `verified_at`)
   - `otp_challenges` (`id`, `channel` ∈ `email` | `sms`, `destination_hash`, `code_hash`, `expires_at`, `attempts`, `max_attempts`, `consumed_at`, `request_ip`, `created_at`)
   - `sessions` (`id`, `user_id`, `token_hash`, `expires_at`, `revoked_at`, `user_agent`, `ip`, `created_at`)
   - `audit_logs` (`id`, `actor_user_id`, `event`, `ip`, `metadata_json`, `created_at`)
3. **Opaque Server-Side Sessions:**
   - Upon OTP verification, generate a cryptographically random opaque session token, store only its SHA-256 hash in `sessions`, and return it as an `HttpOnly; Secure; SameSite=Lax` cookie.
   - Store **zero auth tokens** in `localStorage` or `sessionStorage`.
4. **Strict OTP Security Controls:**
   - Store only keyed/salted hashes of OTP codes (`code_hash`) with **5-minute TTL** and **max 5 verification attempts** (atomic increment inside DB transaction).
   - Use constant-time comparison (`crypto.timingSafeEqual`) during verification.
   - Return generic success responses on OTP request endpoints to avoid account enumeration.
5. **Indian Mobile Number Restriction (`+91` only):**
   - Normalize and strictly validate server-side against `^\+91[6-9]\d{9}$`. Reject all non-`+91` country codes and non-mobile prefixes with HTTP `400`.
   - Wrap SMS delivery behind an `SmsProvider` adapter (`MockSmsProvider` in `local`/`staging`; `MSG91`, `2Factor`, or `Twilio Verify` in `production`).
   - Note: Live Indian transactional SMS requires **TRAI DLT** entity, header, and OTP template registration before enabling production SMS traffic.
6. **SMS-Pumping & Abuse Defense:**
   - Require **Cloudflare Turnstile** verification before issuing OTP SMS.
   - Enforce per-identifier cooldown (60s), per-identifier/IP sliding-window rate limits, and a daily SMS spend cap with alerting.
7. **Admin RBAC Bootstrap:**
   - Enforce `requireAuth` and `requireRole('admin')` middleware on all `/api/v1/admin/*` endpoints.
   - Seed the initial admin account strictly via environment/CLI bootstrap (`ADMIN_BOOTSTRAP_EMAIL`), never via hardcoded credentials.
   - Record every OTP request, verification result, lockout, login, logout, and role change in `audit_logs` (masking PII in application logs).

## Consequences

- **Positive:** Phishing-resistant, zero password-leak risk, instant session revocation, full audit trail, clean multi-method account model, and strong SMS-fraud defense.
- **Negative / Tradeoffs:** Depends on external email/SMS provider deliverability (requiring adapter timeouts, retries, and synthetic checks); live `+91` SMS requires TRAI DLT onboarding prior to public launch.
