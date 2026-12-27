-- When a person wants no messages, and one email a day for what can wait (issue #54, part 2).

-- AlterTable
ALTER TABLE "outbox_emails" ADD COLUMN     "in_doubt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notice_key" TEXT,
ADD COLUMN     "summary_at" TIMESTAMPTZ(3),
ADD COLUMN     "summary_id" UUID;

-- CreateTable
CREATE TABLE "notice_settings" (
    "user_id" UUID NOT NULL,
    "quiet_from" INTEGER,
    "quiet_until" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notice_settings_pkey" PRIMARY KEY ("user_id")
);

-- CreateIndex
CREATE INDEX "outbox_emails_summary_id_idx" ON "outbox_emails"("summary_id");

-- AddForeignKey
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_summary_id_fkey" FOREIGN KEY ("summary_id") REFERENCES "outbox_emails"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notice_settings" ADD CONSTRAINT "notice_settings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written invariants

-- Both ends or neither, each a minute of the day. An email lives 24 hours, so a longer quiet time would swallow some.
ALTER TABLE "notice_settings" ADD CONSTRAINT "notice_settings_quiet_hours_valid" CHECK (
  ("quiet_from" IS NULL AND "quiet_until" IS NULL) OR (
    "quiet_from" IS NOT NULL AND "quiet_until" IS NOT NULL AND
    "quiet_from" BETWEEN 0 AND 1439 AND "quiet_until" BETWEEN 0 AND 1439 AND
    ("quiet_until" - "quiet_from" + 1440) % 1440 BETWEEN 1 AND 960
  )
);
-- A summary goes to an account and is no line of another one.
ALTER TABLE "outbox_emails" ADD CONSTRAINT "outbox_emails_summary_is_alone" CHECK (
  "kind" <> 'daily-summary' OR ("user_id" IS NOT NULL AND "summary_id" IS NULL AND "summary_at" IS NULL)
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "notice_settings" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "notice_settings" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
