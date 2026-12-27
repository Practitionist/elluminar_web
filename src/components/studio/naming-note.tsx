import Link from "next/link";

/** Under both choices of who is named: what it means, and who decides that the name is public. */
export function NamingNote() {
  return (
    <p className="mt-1 text-sm text-muted-foreground">
      Being named gives no access and no money. The public page shows a name only if that person
      agreed, under{" "}
      <Link href="/account/consent" className="font-semibold text-primary hover:underline">
        Account, Consent
      </Link>
      .
    </p>
  );
}
