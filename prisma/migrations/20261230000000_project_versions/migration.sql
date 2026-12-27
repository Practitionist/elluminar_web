-- The version of a project becomes a table (issue #113, step 5; ADR 0027). The DDL is what `prisma migrate diff` generates,
-- in the order the conversion needs: the new columns are filled in before they become NOT NULL and before the old ones go.
-- tests/integration/project-version-migration.test.ts replays parts 1 to 3 over rows of the old shape.

-- ─── Part 1: the new table and columns ───────────────────────────────────────────────────────────

-- CreateTable
CREATE TABLE "project_versions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "brief" TEXT NOT NULL,
    "rubric_id" UUID NOT NULL,
    "included_reviews" INTEGER NOT NULL DEFAULT 2,
    "submitted_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "project_versions_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "projects" ADD COLUMN "published_version_id" UUID;
ALTER TABLE "project_steps" ADD COLUMN "project_version_id" UUID;
ALTER TABLE "project_runs" ADD COLUMN "project_version_id" UUID;
ALTER TABLE "step_submissions" ADD COLUMN "project_version_id" UUID;
ALTER TABLE "order_items" ADD COLUMN "project_version_id" UUID;

-- What the old columns needed.
DROP TRIGGER "project_runs_terms_immutable" ON "project_runs";
DROP TRIGGER "projects_rubric_owner" ON "projects";
ALTER TABLE "projects" DROP CONSTRAINT "projects_included_reviews_range";
ALTER TABLE "project_steps" DROP CONSTRAINT "project_steps_version_positive";
ALTER TABLE "project_runs" DROP CONSTRAINT "project_runs_reviews_range";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_project_terms";

-- DropForeignKey
ALTER TABLE "projects" DROP CONSTRAINT "projects_rubric_id_fkey";
ALTER TABLE "project_steps" DROP CONSTRAINT "project_steps_organization_id_project_id_fkey";
ALTER TABLE "project_runs" DROP CONSTRAINT "project_runs_rubric_id_fkey";
ALTER TABLE "step_submissions" DROP CONSTRAINT "step_submissions_project_id_project_run_id_fkey";
ALTER TABLE "step_submissions" DROP CONSTRAINT "step_submissions_project_id_project_step_id_fkey";
ALTER TABLE "order_items" DROP CONSTRAINT "order_items_rubric_id_fkey";

-- ─── Part 2: the rows that exist ─────────────────────────────────────────────────────────────────

-- There is no hosted database yet (ADR 0017), so these are demo and test rows. Every set of terms that a project holds, or
-- that an order or a run of it was given. An order item from before the terms were copied has those of its run, else of
-- the project: what it was fulfilled with until now.
CREATE TEMP TABLE "terms_in_use" AS
  SELECT 'PROJECT' AS "kind", p."id" AS "owner_id", p."id" AS "project_id",
         p."steps_version", p."rubric_id", p."included_reviews", p."brief", p."created_at" AS "since"
  FROM "projects" p
  UNION ALL
  SELECT 'RUN', r."id", r."project_id", r."steps_version", r."rubric_id", r."included_reviews", r."brief", r."created_at"
  FROM "project_runs" r
  UNION ALL
  SELECT 'ITEM', i."id", i."project_id",
         coalesce(i."steps_version", r."steps_version", p."steps_version"),
         coalesce(i."rubric_id", r."rubric_id", p."rubric_id"),
         coalesce(i."included_reviews", r."included_reviews", p."included_reviews"),
         coalesce(i."brief", r."brief", p."brief"), i."created_at"
  FROM "order_items" i
  JOIN "projects" p ON p."id" = i."project_id"
  LEFT JOIN "project_runs" r ON r."order_item_id" = i."id"
  WHERE i."item_type" = 'PROJECT';

-- Not kept: an approval that nobody bought. When a project was edited after its approval and no order or run has the
-- approved set, that set was never copied anywhere, only its number of reviews ("approved_reviews"). It gets no version, so
-- the page for staff compares the next one with nothing and names no licences for it. Only demo rows can be like this.

-- One version for each different set. What the project holds now is its newest.
CREATE TEMP TABLE "versions_found" AS
  SELECT gen_random_uuid() AS "id", d.*,
         row_number() OVER (PARTITION BY d."project_id" ORDER BY d."is_current", d."steps_version", d."used_since",
                            d."rubric_id", d."included_reviews", d."brief")::int AS "number"
  FROM (
    SELECT "project_id", "steps_version", "rubric_id", "included_reviews", "brief",
           bool_or("kind" = 'PROJECT') AS "is_current",
           min("since") FILTER (WHERE "kind" <> 'PROJECT') AS "used_since"
    FROM "terms_in_use"
    GROUP BY "project_id", "steps_version", "rubric_id", "included_reviews", "brief"
  ) d;

-- Approved, so frozen, when it is on sale or somebody has it. Otherwise it waits for staff if the project did. A project that
-- waited for staff with a version somebody already has goes back to its author, who sends it again as the next version.
INSERT INTO "project_versions" ("id", "organization_id", "project_id", "number", "brief", "rubric_id", "included_reviews",
                                "submitted_at", "approved_at", "created_at", "updated_at")
SELECT v."id", p."organization_id", v."project_id", v."number", v."brief", v."rubric_id", v."included_reviews",
       coalesce(a."approved_at", CASE WHEN p."status" = 'IN_REVIEW' THEN p."updated_at" END), a."approved_at",
       coalesce(v."used_since", p."created_at"), p."updated_at"
FROM "versions_found" v
JOIN "projects" p ON p."id" = v."project_id"
CROSS JOIN LATERAL (
  SELECT CASE WHEN v."is_current" AND p."status" = 'PUBLISHED' THEN coalesce(p."published_at", p."updated_at")
              ELSE v."used_since" END AS "approved_at"
) a;

UPDATE "projects" p SET "published_version_id" = (
  SELECT v."id" FROM "project_versions" v
  WHERE v."project_id" = p."id" AND v."approved_at" IS NOT NULL
  ORDER BY v."number" DESC LIMIT 1
);
-- Whether something waits for staff is now said by the version alone.
UPDATE "projects" SET "status" = 'DRAFT' WHERE "status" = 'IN_REVIEW';

UPDATE "project_runs" r SET "project_version_id" = v."id"
FROM "terms_in_use" t
JOIN "versions_found" v USING ("project_id", "steps_version", "rubric_id", "included_reviews", "brief")
WHERE t."kind" = 'RUN' AND t."owner_id" = r."id";
UPDATE "order_items" i SET "project_version_id" = v."id"
FROM "terms_in_use" t
JOIN "versions_found" v USING ("project_id", "steps_version", "rubric_id", "included_reviews", "brief")
WHERE t."kind" = 'ITEM' AND t."owner_id" = i."id";

-- A step belongs to one version. Where two differ only in the guide, the brief or the number of reviews, the first keeps the
-- step rows and the others get a copy.
CREATE TEMP TABLE "steps_of_versions" AS
  SELECT s."id" AS "old_id", v."id" AS "version_id",
         CASE WHEN row_number() OVER (PARTITION BY s."id" ORDER BY v."number") = 1 THEN s."id"
              ELSE gen_random_uuid() END AS "new_id"
  FROM "project_steps" s
  JOIN "versions_found" v ON v."project_id" = s."project_id" AND v."steps_version" = s."version";
INSERT INTO "project_steps" ("id", "organization_id", "project_id", "version", "project_version_id", "title", "description",
                             "deliverables", "position", "expected_week", "is_review_checkpoint", "created_at", "updated_at")
SELECT m."new_id", s."organization_id", s."project_id", s."version", m."version_id", s."title", s."description",
       s."deliverables", s."position", s."expected_week", s."is_review_checkpoint", s."created_at", s."updated_at"
FROM "steps_of_versions" m
JOIN "project_steps" s ON s."id" = m."old_id"
WHERE m."new_id" <> m."old_id";
UPDATE "project_steps" s SET "project_version_id" = m."version_id"
FROM "steps_of_versions" m WHERE m."new_id" = s."id" AND m."new_id" = m."old_id";

-- Work handed in moves to the step of the run's own version. Work for a step the run never had finds none, and the NOT NULL
-- below then stops the migration: the application has never allowed it.
UPDATE "step_submissions" w SET "project_version_id" = m."version_id", "project_step_id" = m."new_id"
FROM "project_runs" r, "steps_of_versions" m
WHERE r."id" = w."project_run_id" AND m."old_id" = w."project_step_id" AND m."version_id" = r."project_version_id";

-- Saves in between that nobody ever had.
DELETE FROM "project_steps" WHERE "project_version_id" IS NULL;

DROP TABLE "steps_of_versions", "versions_found", "terms_in_use";

-- ─── Part 3: the old columns go, the keys come ───────────────────────────────────────────────────

-- AlterTable. The indexes over a dropped column go with it.
ALTER TABLE "projects" DROP COLUMN "approved_reviews",
DROP COLUMN "brief",
DROP COLUMN "included_reviews",
DROP COLUMN "rubric_id",
DROP COLUMN "steps_version";
ALTER TABLE "project_steps" DROP COLUMN "project_id",
DROP COLUMN "version",
ALTER COLUMN "project_version_id" SET NOT NULL;
ALTER TABLE "project_runs" DROP COLUMN "brief",
DROP COLUMN "included_reviews",
DROP COLUMN "rubric_id",
DROP COLUMN "steps_version",
ALTER COLUMN "project_version_id" SET NOT NULL;
ALTER TABLE "step_submissions" DROP COLUMN "project_id",
ALTER COLUMN "project_version_id" SET NOT NULL;
ALTER TABLE "order_items" DROP COLUMN "brief",
DROP COLUMN "included_reviews",
DROP COLUMN "rubric_id",
DROP COLUMN "steps_version";

-- DropIndex. Only the key that hand-ins used.
DROP INDEX "project_runs_project_id_id_key";

-- CreateIndex
CREATE INDEX "project_versions_rubric_id_idx" ON "project_versions"("rubric_id");
CREATE UNIQUE INDEX "project_versions_organization_id_id_key" ON "project_versions"("organization_id", "id");
CREATE UNIQUE INDEX "project_versions_project_id_id_key" ON "project_versions"("project_id", "id");
CREATE UNIQUE INDEX "project_versions_project_id_number_key" ON "project_versions"("project_id", "number");
CREATE UNIQUE INDEX "project_versions_one_open_key" ON "project_versions"("project_id") WHERE (approved_at IS NULL);
CREATE INDEX "project_steps_project_version_id_position_idx" ON "project_steps"("project_version_id", "position");
CREATE UNIQUE INDEX "project_steps_project_version_id_id_key" ON "project_steps"("project_version_id", "id");
CREATE UNIQUE INDEX "project_runs_project_version_id_id_key" ON "project_runs"("project_version_id", "id");

-- AddForeignKey
ALTER TABLE "projects" ADD CONSTRAINT "projects_id_published_version_id_fkey" FOREIGN KEY ("id", "published_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_organization_id_project_id_fkey" FOREIGN KEY ("organization_id", "project_id") REFERENCES "projects"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_rubric_id_fkey" FOREIGN KEY ("rubric_id") REFERENCES "rubrics"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "project_steps" ADD CONSTRAINT "project_steps_organization_id_project_version_id_fkey" FOREIGN KEY ("organization_id", "project_version_id") REFERENCES "project_versions"("organization_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_project_id_project_version_id_fkey" FOREIGN KEY ("project_id", "project_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "step_submissions" ADD CONSTRAINT "step_submissions_project_version_id_project_run_id_fkey" FOREIGN KEY ("project_version_id", "project_run_id") REFERENCES "project_runs"("project_version_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "step_submissions" ADD CONSTRAINT "step_submissions_project_version_id_project_step_id_fkey" FOREIGN KEY ("project_version_id", "project_step_id") REFERENCES "project_steps"("project_version_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_project_id_project_version_id_fkey" FOREIGN KEY ("project_id", "project_version_id") REFERENCES "project_versions"("project_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A first review and the final marking at least. The maximum is `MAX_INCLUDED_REVIEWS`; a run from before 20261226180000 can
-- have more, and its version is frozen.
ALTER TABLE "project_versions" ADD CONSTRAINT "project_versions_values_valid" CHECK (
  "number" > 0 AND "included_reviews" >= 2 AND ("included_reviews" <= 10 OR "approved_at" IS NOT NULL)
);
ALTER TABLE "project_runs" ADD CONSTRAINT "project_runs_extra_reviews_nonnegative" CHECK ("extra_reviews" >= 0);
-- On sale means that a version is. A project itself never waits for staff: its open version does (`submitted_at`).
ALTER TABLE "projects" ADD CONSTRAINT "projects_on_sale_has_version" CHECK (
  "status" <> 'IN_REVIEW' AND ("status" <> 'PUBLISHED' OR "published_version_id" IS NOT NULL)
);
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_version_matches_item_type"
  CHECK (("item_type" = 'PROJECT') = ("project_version_id" IS NOT NULL));

-- ─── Part 4: hand-written guards ─────────────────────────────────────────────────────────────────

CREATE TRIGGER "project_versions_rubric_owner"
  BEFORE INSERT OR UPDATE OF "rubric_id", "organization_id" ON "project_versions"
  FOR EACH ROW EXECUTE FUNCTION rubric_owner_allowed();

-- An approved version is final.
CREATE TRIGGER "project_versions_frozen"
  BEFORE UPDATE OR DELETE ON "project_versions"
  FOR EACH ROW WHEN (OLD."approved_at" IS NOT NULL) EXECUTE FUNCTION reject_mutation();
CREATE TRIGGER "project_versions_no_truncate"
  BEFORE TRUNCATE ON "project_versions"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();
-- A run keeps the version it started with.
CREATE TRIGGER "project_runs_version_immutable"
  BEFORE UPDATE OF "project_version_id" ON "project_runs"
  FOR EACH ROW EXECUTE FUNCTION reject_mutation();

-- The steps and the guide of an approved version are final too. The share lock makes a change wait for an approval in
-- progress, and an approval for a change.
CREATE FUNCTION require_open_project_version(version_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE approved timestamptz;
BEGIN
  SELECT p."approved_at" INTO approved FROM "project_versions" p WHERE p."id" = version_id FOR SHARE;
  IF approved IS NOT NULL THEN
    RAISE EXCEPTION 'project version % is approved, so its steps are final', version_id USING ERRCODE = 'restrict_violation';
  END IF;
END $$;
CREATE FUNCTION project_steps_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM require_open_project_version(OLD."project_version_id"); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_project_version(NEW."project_version_id");
  RETURN NEW;
END $$;
CREATE TRIGGER "project_steps_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "project_steps"
  FOR EACH ROW EXECUTE FUNCTION project_steps_guard();

CREATE FUNCTION require_open_rubric(guide_id uuid) RETURNS void
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE v record;
BEGIN
  FOR v IN SELECT p."approved_at" FROM "project_versions" p WHERE p."rubric_id" = guide_id ORDER BY p."id" FOR SHARE LOOP
    IF v."approved_at" IS NOT NULL THEN
      RAISE EXCEPTION 'rubric % is the guide of an approved project version, so it is final', guide_id
        USING ERRCODE = 'restrict_violation';
    END IF;
  END LOOP;
END $$;
CREATE FUNCTION rubrics_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  PERFORM require_open_rubric(OLD."id");
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION rubric_criteria_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN PERFORM require_open_rubric(OLD."rubric_id"); END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_rubric(NEW."rubric_id");
  RETURN NEW;
END $$;
CREATE FUNCTION rubric_levels_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM require_open_rubric(c."rubric_id") FROM "rubric_criteria" c WHERE c."id" = OLD."criterion_id";
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  PERFORM require_open_rubric(c."rubric_id") FROM "rubric_criteria" c WHERE c."id" = NEW."criterion_id";
  RETURN NEW;
END $$;
CREATE TRIGGER "rubrics_guard" BEFORE UPDATE OR DELETE ON "rubrics"
  FOR EACH ROW EXECUTE FUNCTION rubrics_guard();
CREATE TRIGGER "rubric_criteria_guard" BEFORE INSERT OR UPDATE OR DELETE ON "rubric_criteria"
  FOR EACH ROW EXECUTE FUNCTION rubric_criteria_guard();
CREATE TRIGGER "rubric_levels_guard" BEFORE INSERT OR UPDATE OR DELETE ON "rubric_levels"
  FOR EACH ROW EXECUTE FUNCTION rubric_levels_guard();
-- Row triggers do not see TRUNCATE. The other tables here can only be truncated together with one that refuses it.
CREATE TRIGGER "rubric_levels_no_truncate" BEFORE TRUNCATE ON "rubric_levels"
  FOR EACH STATEMENT EXECUTE FUNCTION reject_mutation();

-- Nothing is sold or started from a version that staff have not approved. The argument is the column to check.
CREATE FUNCTION project_version_must_be_approved() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE version_id uuid := (to_jsonb(NEW) ->> TG_ARGV[0])::uuid;
BEGIN
  IF version_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "project_versions" v WHERE v."id" = version_id AND v."approved_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'project version % is not approved', version_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "projects_version_approved" BEFORE INSERT OR UPDATE OF "published_version_id" ON "projects"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('published_version_id');
CREATE TRIGGER "order_items_version_approved" BEFORE INSERT OR UPDATE OF "project_version_id" ON "order_items"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('project_version_id');
CREATE TRIGGER "project_runs_version_approved" BEFORE INSERT ON "project_runs"
  FOR EACH ROW EXECUTE FUNCTION project_version_must_be_approved('project_version_id');

-- Close the new table and functions to Supabase's Data API, with row-level security, no policies, and no privileges.
ALTER TABLE "project_versions" ENABLE ROW LEVEL SECURITY;
REVOKE EXECUTE ON FUNCTION require_open_project_version(uuid), project_steps_guard(), require_open_rubric(uuid),
  rubrics_guard(), rubric_criteria_guard(), rubric_levels_guard(), project_version_must_be_approved() FROM PUBLIC;
DO $$
DECLARE role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON TABLE public."project_versions" FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON FUNCTION public.require_open_project_version(uuid), public.project_steps_guard(), '
        'public.require_open_rubric(uuid), public.rubrics_guard(), public.rubric_criteria_guard(), '
        'public.rubric_levels_guard(), public.project_version_must_be_approved() FROM %I', role_name);
    END IF;
  END LOOP;
END $$;
