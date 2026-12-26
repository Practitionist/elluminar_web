import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    // The ownership rule (AGENTS.md, docs/start-here/03-tenancy-and-authorisation.md):
    // an id that arrives from the caller must be proven to belong to the
    // caller's scope IN the statement that uses it. A write keyed on nothing
    // but `parsedInput.<id>` proves nothing — whoever knows the id can change
    // the row — and "the parent was checked a few lines up" is exactly how the
    // cross-tenant course-editing hole got in. Scope the where, or, where an
    // admin action legitimately writes by id, disable the line with the reason.
    files: ["src/actions/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            'CallExpression[callee.property.name=/^(update|delete|upsert)$/] Property[key.name="where"] > ObjectExpression[properties.length=1] > Property[key.name="id"][value.object.name="parsedInput"]',
          message:
            "Write keyed only on a caller-supplied id. Put the ownership predicate in the same `where` (e.g. `updateMany({ where: { id, course: { tenantId } } })`) and check the row count.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "src/generated/**",
    // Exported design mockups (Pramaan screens), not application code.
    "screens/**",
    // Nested agent worktrees — full checkouts of this repo, already linted on
    // their own branches. Without this, a bare `pnpm lint` at the root walks
    // into them and reports thousands of phantom errors.
    ".claude/**",
    // Designer reference drop — not app code.
    "LMS and project completion design/**",
  ]),
]);

export default eslintConfig;
