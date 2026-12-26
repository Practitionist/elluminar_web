import { toast } from "sonner";

/** The message of a refused account action: the server's, or the first one about a typed field. */
export function showActionError({
  error,
}: {
  error: { serverError?: string; validationErrors?: unknown };
}) {
  const fields = Object.values((error.validationErrors ?? {}) as Record<string, unknown>);
  const field = fields
    .flatMap((value) => (value as { _errors?: string[] } | undefined)?._errors ?? [])
    .at(0);
  toast.error(error.serverError ?? field ?? "That did not work. Try again.");
}
