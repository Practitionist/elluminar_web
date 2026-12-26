# Documentation

Applies to everything under `docs/`. The root `AGENTS.md` still applies. How to write a doc:
`.claude/skills/documentation/SKILL.md`.

1. **Folders are topics.** `start-here/` holds one overview per subsystem; `decisions/` holds
   every decision record; any other folder is a subsystem with several documents. Do not add a
   top-level folder for a single document. Whether a page is an explanation, a reference, a
   how-to or a tutorial is its `type` in the front matter, not its folder.
2. **Say what is true today.** Every page opens with front matter (`title`, `type`, `status`,
   `last-reviewed`). Behaviour that is not on `dev` yet is labelled "Decided, not yet landed" or
   "(planned)" and never written in the present tense.
3. **Numbers never move.** Files are `NN-kebab-case.md`; decisions are `NNNN-slug.md`. New ones
   take the next number. Nothing is renumbered, because issues, code comments and Notion cite
   them. A superseded page stays, marked `status: superseded` with `superseded-by:`.
4. **Cite files and functions, not line numbers.** Line numbers rot on the next edit.
5. **Repo versus Notion.** Write what an engineer or agent needs to build, change or verify the
   system. Keep what a competitor would gain from, or what the owner can change without a code
   change, in Notion, and leave a pointer: `value kept in Notion (Elluminar / <page>)`, with no
   outline number. Never copy a Notion page into a doc. Tests and table: root `README.md`,
   section "Repo versus Notion".
6. **No binary documents.** No `.docx`, `.pdf` or `.pptx` in the repository. Convert to
   Markdown, or keep the file in Notion or Google Drive and point to it.
7. **The drift check must pass**: `pnpm docs:check` (cited paths exist, links resolve, no line
   numbers in `start-here/`). CI runs it on every pull request.
