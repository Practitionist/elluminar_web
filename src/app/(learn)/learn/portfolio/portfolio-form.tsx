"use client";

import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import { toast } from "sonner";

import { savePortfolio } from "@/actions/portfolio";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ABOUT_MAX, HEADLINE_MAX, HOLD_ADDRESS_DAYS, LABEL_MAX, LINKS_MAX } from "@/lib/portfolio/rules";

type Item = { credentialId: string; workUrl: string };
type Saved = {
  slug: string;
  headline: string;
  about: string;
  links: Array<{ label: string; url: string }>;
  items: Item[];
};
type Choice = { id: string; title: string; isProject: boolean; date: string };

/** The first message in the nested errors that a refused form comes back with. */
function firstMessage(errors: unknown): string | undefined {
  if (!errors || typeof errors !== "object") return undefined;
  for (const [key, value] of Object.entries(errors)) {
    const found = key === "_errors" ? (value as string[])[0] : firstMessage(value);
    if (found) return found;
  }
  return undefined;
}

export function PortfolioForm({
  base,
  name,
  seen,
  saved,
  credentials,
}: {
  base: string;
  name: string;
  /** When it was last saved, or null for a new one. */
  seen: Date | null;
  saved: Saved;
  credentials: Choice[];
}) {
  const router = useRouter();
  const [links, setLinks] = useState(saved.links);
  const [chosen, setItems] = useState(saved.items);
  const byId = new Map(credentials.map((c) => [c.id, c]));
  // One that was revoked is not among them, so it leaves the page for good with the next save.
  const items = chosen.filter((i) => byId.has(i.credentialId));
  const { execute, isPending, result } = useAction(savePortfolio, {
    onSuccess: () => {
      toast.success("Saved");
      router.refresh();
    },
    onError: ({ error }) => toast.error(problemOf(error)),
  });
  const problemOf = (error: { serverError?: string; validationErrors?: unknown }) =>
    error.serverError ?? firstMessage(error.validationErrors) ?? "That did not work. Check the form and try again.";
  const refused = result.serverError ?? firstMessage(result.validationErrors);

  const changeLink = (at: number, change: Partial<Saved["links"][number]>) =>
    setLinks(links.map((link, i) => (i === at ? { ...link, ...change } : link)));
  const move = (at: number, by: -1 | 1) => {
    const next = [...items];
    [next[at], next[at + by]] = [next[at + by]!, next[at]!];
    setItems(next);
  };
  const open = credentials.filter((c) => !items.some((i) => i.credentialId === c.id));

  return (
    <form
      className="space-y-6 rounded-2xl border border-border bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const text = (field: string) => String(form.get(field)).trim();
        execute({
          slug: text("slug").toLowerCase(),
          headline: text("headline"),
          about: text("about"),
          links: links.map((l) => ({ label: l.label, url: l.url.trim() })),
          items: items.map((i) => ({ ...i, workUrl: i.workUrl.trim() })),
          seen,
        });
      }}
    >
      <p className="text-sm text-muted-foreground">
        The page shows your name as it is in your account: <span className="font-bold text-foreground">{name}</span>
      </p>
      <div className="space-y-1.5">
        <Label htmlFor="slug">Address of your page</Label>
        <Input
          id="slug"
          name="slug"
          defaultValue={saved.slug}
          required
          minLength={3}
          maxLength={48}
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby="slug-hint"
        />
        <p id="slug-hint" className="text-xs break-words text-muted-foreground">
          {base}… Use small letters, numbers and hyphens. If you change it after sharing, the old link stops working, and
          nobody else gets that address for {HOLD_ADDRESS_DAYS} days.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="headline">Headline (optional)</Label>
        <Input id="headline" name="headline" defaultValue={saved.headline} maxLength={HEADLINE_MAX} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="about">About you (optional)</Label>
        <Textarea id="about" name="about" rows={6} defaultValue={saved.about} maxLength={ABOUT_MAX} aria-describedby="about-hint" />
        <p id="about-hint" className="text-xs text-muted-foreground">
          Shown as you type it. Leave out phone numbers and email addresses, and don&apos;t name your mentor or other people.
        </p>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-bold">Links (up to {LINKS_MAX})</legend>
        {links.map((link, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <div className="min-w-32 flex-1 space-y-1.5">
              <Label htmlFor={`label-${i}`}>Name of link {i + 1}</Label>
              <Input
                id={`label-${i}`}
                value={link.label}
                required
                maxLength={LABEL_MAX}
                onChange={(e) => changeLink(i, { label: e.target.value })}
              />
            </div>
            <div className="min-w-48 flex-2 space-y-1.5">
              <Label htmlFor={`url-${i}`}>Its address</Label>
              <Input
                id={`url-${i}`}
                type="url"
                value={link.url}
                required
                placeholder="https://"
                onChange={(e) => changeLink(i, { url: e.target.value })}
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Remove link ${i + 1}`}
              onClick={() => setLinks(links.filter((_, n) => n !== i))}
            >
              <X className="size-4" />
            </Button>
          </div>
        ))}
        {links.length < LINKS_MAX ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setLinks([...links, { label: "", url: "" }])}>
            Add a link
          </Button>
        ) : null}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-bold">Projects and certificates on your page</legend>
        {credentials.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            You have none yet. A project appears here once you have passed it, and a course once you have its certificate.
          </p>
        ) : items.length === 0 ? (
          <p className="text-sm text-muted-foreground">None chosen. Add them from the list below.</p>
        ) : null}
        <ol className="space-y-3">
          {items.map((item, i) => {
            const credential = byId.get(item.credentialId)!;
            return (
              <li key={item.credentialId} className="space-y-3 rounded-xl border border-border p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 text-sm">
                    <p className="font-bold break-words">{credential.title}</p>
                    <p className="text-muted-foreground">
                      {credential.isProject ? "Project" : "Certificate"}, {credential.date}
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <Button type="button" variant="ghost" size="icon" disabled={i === 0} aria-label={`Move ${credential.title} up`} onClick={() => move(i, -1)}>
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" disabled={i === items.length - 1} aria-label={`Move ${credential.title} down`} onClick={() => move(i, 1)}>
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" aria-label={`Take ${credential.title} off the page`} onClick={() => setItems(items.filter((_, n) => n !== i))}>
                      <X className="size-4" />
                    </Button>
                  </div>
                </div>
                {credential.isProject ? (
                  <div className="space-y-1.5">
                    <Label htmlFor={`work-${item.credentialId}`}>Your link to the work (optional)</Label>
                    <Input
                      id={`work-${item.credentialId}`}
                      type="url"
                      value={item.workUrl}
                      placeholder="https://"
                      onChange={(e) =>
                        setItems(items.map((other, n) => (n === i ? { ...other, workUrl: e.target.value } : other)))
                      }
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        {open.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-semibold">Not on your page</p>
            {open.map((c) => (
              <div key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-dashed border-border p-3 text-sm">
                <span className="min-w-0 break-words">
                  {c.title} <span className="text-muted-foreground">({c.isProject ? "project" : "certificate"}, {c.date})</span>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Add ${c.title}`}
                  onClick={() => setItems([...items, { credentialId: c.id, workUrl: "" }])}
                >
                  Add
                </Button>
              </div>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          The page shows projects first, then certificates, each in this order. Whether a project shows your result is your
          choice on the page of the project. A certificate&apos;s own page names who issued it, which can be your college or
          company.
        </p>
      </fieldset>

      {refused ? (
        <p role="alert" className="text-sm text-destructive">
          {refused}
        </p>
      ) : null}
      <Button type="submit" disabled={isPending}>
        {isPending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
