-- A person's choice about each kind of notice (issue #54), and an index that keeps the number of unread notices cheap.

-- CreateEnum
CREATE TYPE "NoticeChannel" AS ENUM ('APP', 'EMAIL');

-- CreateEnum
CREATE TYPE "NoticeChoiceSource" AS ENUM ('PAGE', 'EMAIL_LINK');

-- CreateTable
CREATE TABLE "notice_preferences" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "channel" "NoticeChannel" NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "changed_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changed_from" "NoticeChoiceSource" NOT NULL,

    CONSTRAINT "notice_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notice_preferences_user_id_kind_channel_key" ON "notice_preferences"("user_id", "kind", "channel");

-- CreateIndex
CREATE INDEX "notifications_unread_idx" ON "notifications"("user_id") WHERE (read_at IS NULL);

-- AddForeignKey
ALTER TABLE "notice_preferences" ADD CONSTRAINT "notice_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hand-written: closed to the Supabase Data API, like every table.
ALTER TABLE "notice_preferences" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE "notice_preferences" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
