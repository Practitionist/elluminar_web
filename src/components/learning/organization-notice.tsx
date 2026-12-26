import { ORGANIZATION_NOTICE } from "@/lib/consent/organization-notice";

/** The notice as people read it. Its words are recorded, so they come from one place only. */
export function OrganizationNotice() {
  return (
    <div className="space-y-3 text-sm">
      <div>
        <p className="font-bold">Its administrators can see</p>
        <ul className="text-muted-foreground mt-1 list-disc space-y-1 pl-5">
          {ORGANIZATION_NOTICE.sees.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div>
        <p className="font-bold">They can&apos;t see</p>
        <ul className="text-muted-foreground mt-1 list-disc space-y-1 pl-5">
          {ORGANIZATION_NOTICE.hidden.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <div>
        <p className="font-bold">If you don&apos;t accept</p>
        <p className="text-muted-foreground mt-1">{ORGANIZATION_NOTICE.ifNot}</p>
      </div>
      <div>
        <p className="font-bold">If you leave</p>
        <p className="text-muted-foreground mt-1">{ORGANIZATION_NOTICE.leaving}</p>
      </div>
    </div>
  );
}
