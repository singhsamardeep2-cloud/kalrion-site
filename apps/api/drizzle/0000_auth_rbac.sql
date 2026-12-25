-- Kalrion.in Phase 2: Authentication, Sessions, RBAC & Audit Logs
-- Safe, explicit SQL migration (matches apps/api/src/platform/db/schema.ts)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

DO $$ BEGIN
  CREATE TYPE "public"."user_role" AS ENUM ('customer', 'admin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "public"."user_status" AS ENUM ('active', 'suspended');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "public"."auth_provider" AS ENUM ('email_otp', 'phone_otp', 'google');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "public"."otp_channel" AS ENUM ('email', 'sms');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "display_name" text,
  "role" "user_role" NOT NULL DEFAULT 'customer',
  "status" "user_status" NOT NULL DEFAULT 'active',
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "user_identities" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" "auth_provider" NOT NULL,
  "identifier" text NOT NULL,
  "verified_at" timestamptz NOT NULL DEFAULT now(),
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "user_identities_identifier_uidx"
  ON "user_identities" ("identifier");
CREATE INDEX IF NOT EXISTS "user_identities_user_id_idx"
  ON "user_identities" ("user_id");

CREATE TABLE IF NOT EXISTS "otp_challenges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "channel" "otp_channel" NOT NULL,
  "destination_hash" text NOT NULL,
  "code_hash" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "max_attempts" integer NOT NULL DEFAULT 5 CHECK ("max_attempts" > 0),
  "consumed_at" timestamptz,
  "request_ip" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "otp_challenges_dest_channel_created_idx"
  ON "otp_challenges" ("destination_hash", "channel", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "otp_challenges_channel_created_idx"
  ON "otp_challenges" ("channel", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "revoked_at" timestamptz,
  "user_agent" text,
  "ip" text,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "sessions_token_hash_uidx"
  ON "sessions" ("token_hash");
CREATE INDEX IF NOT EXISTS "sessions_user_id_idx"
  ON "sessions" ("user_id");

CREATE TABLE IF NOT EXISTS "audit_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "event" text NOT NULL,
  "ip" text,
  "user_agent" text,
  "metadata_json" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "audit_logs_created_at_idx"
  ON "audit_logs" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "audit_logs_event_idx"
  ON "audit_logs" ("event");
CREATE INDEX IF NOT EXISTS "audit_logs_actor_idx"
  ON "audit_logs" ("actor_user_id");
