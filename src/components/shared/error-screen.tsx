"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

import { StatusScreen, type WayBack } from "./status-screen";

/** The props Next.js gives an `error.tsx`. */
export type ErrorPageProps = { error: unknown; retry: () => void };

/** For every `error.tsx`: reports the error, and shows nothing of it. */
export function ErrorScreen({ error, retry, back }: ErrorPageProps & { back: WayBack }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <StatusScreen
      title="Something went wrong"
      text="This page did not load. Try again, or go back."
      back={back}
      onRetry={retry}
    />
  );
}
