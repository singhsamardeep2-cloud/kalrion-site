-- Kalrion.in Phase 3: CRM Leads Table & Indexes
-- Safe, explicit SQL migration (matches apps/api/src/platform/db/schema.ts)

DO $$ BEGIN
  CREATE TYPE "public"."lead_status" AS ENUM ('new', 'contacted', 'qualified', 'closed');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "leads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "page" text NOT NULL,
  "action_type" text NOT NULL,
  "details" text NOT NULL,
  "contact_name" text,
  "contact_email" text,
  "contact_phone" text,
  "status" "lead_status" NOT NULL DEFAULT 'new',
  "source_ip" text,
  "idempotency_key" text,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "leads_idempotency_key_uidx"
  ON "leads" ("idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "leads_created_at_idx"
  ON "leads" ("created_at" DESC);
CREATE INDEX IF NOT EXISTS "leads_status_idx"
  ON "leads" ("status");
CREATE INDEX IF NOT EXISTS "leads_page_idx"
  ON "leads" ("page");
