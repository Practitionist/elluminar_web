import { NotifyMeForm } from "@/components/catalog/notify-me-form";
import { getSession } from "@/lib/auth/session";
import { isWaiting } from "@/lib/interests/entries";

/** "Notify me" on something that can't be had now: a course or project, or a full cohort. Only on pages that anyone can open. */
export async function NotifyMe({ productId, cohortId = null }: { productId: string; cohortId?: string | null }) {
  const user = (await getSession())?.user;
  return (
    <NotifyMeForm
      item={{ productId, cohortId }}
      what={cohortId ? "a seat is free" : "it opens"}
      signedIn={Boolean(user)}
      waiting={user ? await isWaiting(user.id, { productId, cohortId }) : false}
    />
  );
}
