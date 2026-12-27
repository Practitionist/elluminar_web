---
title: Blog articles
type: how-to
status: current
last-reviewed: 2026-12-27
---

# Publishing a blog article

Articles are files in the repository, reviewed in a pull request like code. There is no editor and no table.

1. Copy `content/blog/example-how-to-write-an-article.md` to `content/blog/<name>.md`. The name becomes the address
   `/blog/<name>`: small letters, digits and hyphens.
2. Fill in the header. All fields are needed: `title`, `summary` (up to 200 characters), `date` (like 2027-01-31),
   `author` (a person who agreed to be named; the page says nothing else about them), `picture`, `pictureAlt` (what the
   picture shows), `subjects` (up to three, with commas between) and `draft`.
3. Put the picture in `public/blog/` as a PNG or JPEG, about 1200 by 630. Anyone who knows its address can open it,
   also while the article is a draft.
4. Write the text in Markdown: headings, lists, links, code, bold, italics and pictures from our site. Link to courses
   and projects by their path, such as `/courses/<studio>/<course>`. Never write a price as text.
5. Run `pnpm test`. It checks the header, the picture, the links inside our site (that the route exists, not that the
   course does), prices and the claims that public pages must not make.
6. Set `draft: false`, and open the pull request.

**When it appears.** With the next deployment, if it is not a draft and its date is that day or earlier (Indian time).
An article with a later date appears with the first deployment on or after that date, not by itself.

While no article is published, `/blog` and `/blog/feed.xml` answer "not found" and the menu and footer have no link.
