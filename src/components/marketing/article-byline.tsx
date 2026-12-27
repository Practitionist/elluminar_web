import type { Article } from "@/lib/blog/articles";
import { formatIstDate, parseIstDayStart } from "@/lib/ist";

/** Who wrote an article, when, and about what. */
export function ArticleByline({ article }: { article: Article }) {
  return (
    <p className="text-muted-foreground text-sm">
      By {article.author} ·{" "}
      <time dateTime={article.date}>
        {formatIstDate(parseIstDayStart(article.date), { dateStyle: "long" })}
      </time>
      {article.subjects.length > 0 ? ` · ${article.subjects.join(", ")}` : null}
    </p>
  );
}
