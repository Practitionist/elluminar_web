-- The portfolio page (issue #46): links, chosen certificates, the switch for search engines, and addresses that wait after
-- somebody gave them up. Only adds. The new key on "credentials" lets an item name a certificate together with its person.

-- AlterEnum
ALTER TYPE "ConsentPurpose" ADD VALUE 'PORTFOLIO_PUBLIC';

-- AlterTable
ALTER TABLE "portfolio_profiles" ADD COLUMN     "in_search" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "shared_at" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "portfolio_links" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL,

    CONSTRAINT "portfolio_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_items" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "credential_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "work_url" TEXT,

    CONSTRAINT "portfolio_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "portfolio_held_addresses" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "held_until" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "portfolio_held_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_links_user_id_position_key" ON "portfolio_links"("user_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_items_user_id_credential_id_key" ON "portfolio_items"("user_id", "credential_id");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_items_user_id_position_key" ON "portfolio_items"("user_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "portfolio_held_addresses_slug_key" ON "portfolio_held_addresses"("slug");

-- CreateIndex
CREATE INDEX "portfolio_held_addresses_user_id_idx" ON "portfolio_held_addresses"("user_id");

-- CreateIndex
CREATE INDEX "portfolio_held_addresses_held_until_idx" ON "portfolio_held_addresses"("held_until");

-- CreateIndex
CREATE UNIQUE INDEX "credentials_user_id_id_key" ON "credentials"("user_id", "id");

-- AddForeignKey
ALTER TABLE "portfolio_links" ADD CONSTRAINT "portfolio_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "portfolio_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_items" ADD CONSTRAINT "portfolio_items_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "portfolio_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_items" ADD CONSTRAINT "portfolio_items_user_id_credential_id_fkey" FOREIGN KEY ("user_id", "credential_id") REFERENCES "credentials"("user_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "portfolio_held_addresses" ADD CONSTRAINT "portfolio_held_addresses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ═════════════════════════════════════════════════════════════════════════════
-- Hand-written invariants
-- ═════════════════════════════════════════════════════════════════════════════

ALTER TABLE "portfolio_profiles" ADD CONSTRAINT "portfolio_profiles_in_search_only_public" CHECK (
  NOT "in_search" OR "visibility" = 'PUBLIC'
);
-- The position is also the limit: 5 links and 50 certificates.
ALTER TABLE "portfolio_links" ADD CONSTRAINT "portfolio_links_values_valid" CHECK (
  "position" BETWEEN 1 AND 5 AND
  char_length("label") BETWEEN 1 AND 40 AND
  char_length("url") <= 500 AND "url" ~ '^https?://'
);
ALTER TABLE "portfolio_items" ADD CONSTRAINT "portfolio_items_values_valid" CHECK (
  "position" BETWEEN 1 AND 50 AND
  ("work_url" IS NULL OR (char_length("work_url") <= 500 AND "work_url" ~ '^https?://'))
);

-- Closed to the Supabase Data API, like every table.
ALTER TABLE "portfolio_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "portfolio_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "portfolio_held_addresses" ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format(
        'REVOKE ALL ON TABLE "portfolio_links", "portfolio_items", "portfolio_held_addresses" FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
