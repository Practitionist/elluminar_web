-- Messages in the browser, on each device where a person allowed them (issue #54, part 2).

-- CreateEnum
CREATE TYPE "BrowserMessageStatus" AS ENUM ('PENDING', 'SENT', 'DROPPED', 'FAILED');

-- AlterEnum
ALTER TYPE "NoticeChannel" ADD VALUE 'BROWSER';

-- CreateTable
CREATE TABLE "browser_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_ok_at" TIMESTAMPTZ(3),

    CONSTRAINT "browser_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "browser_messages" (
    "id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "notice_id" UUID,
    "reminder" TEXT,
    "about_id" UUID,
    "about_at" TIMESTAMPTZ(3),
    "useful_until" TIMESTAMPTZ(3) NOT NULL,
    "status" "BrowserMessageStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL,
    "last_attempt_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "browser_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "browser_subscriptions_session_id_key" ON "browser_subscriptions"("session_id");

-- CreateIndex
CREATE UNIQUE INDEX "browser_subscriptions_endpoint_key" ON "browser_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "browser_subscriptions_user_id_idx" ON "browser_subscriptions"("user_id");

-- CreateIndex
CREATE INDEX "browser_messages_status_next_attempt_at_idx" ON "browser_messages"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "browser_messages_notice_id_idx" ON "browser_messages"("notice_id");

-- CreateIndex
CREATE INDEX "browser_messages_useful_until_idx" ON "browser_messages"("useful_until");

-- CreateIndex
CREATE UNIQUE INDEX "browser_messages_subscription_id_key_key" ON "browser_messages"("subscription_id", "key");

-- AddForeignKey
ALTER TABLE "browser_subscriptions" ADD CONSTRAINT "browser_subscriptions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "browser_subscriptions" ADD CONSTRAINT "browser_subscriptions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "browser_messages" ADD CONSTRAINT "browser_messages_subscription_id_fkey" FOREIGN KEY ("subscription_id") REFERENCES "browser_subscriptions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "browser_messages" ADD CONSTRAINT "browser_messages_notice_id_fkey" FOREIGN KEY ("notice_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hand-written invariants

ALTER TABLE "browser_subscriptions" ADD CONSTRAINT "browser_subscriptions_https_only" CHECK (
  "endpoint" ~ '^https://' AND char_length("endpoint") <= 1000
);
ALTER TABLE "browser_messages" ADD CONSTRAINT "browser_messages_own_page" CHECK ("path" ~ '^/([^/\\]|$)');
ALTER TABLE "browser_messages" ADD CONSTRAINT "browser_messages_reminder_complete" CHECK (
  num_nonnulls("reminder", "about_id", "about_at") IN (0, 3)
);
ALTER TABLE "browser_messages" ADD CONSTRAINT "browser_messages_attempts_recorded" CHECK (
  "attempts" >= 0 AND ("attempts" > 0) = ("last_attempt_at" IS NOT NULL)
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "browser_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "browser_messages" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "browser_subscriptions", "browser_messages" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
