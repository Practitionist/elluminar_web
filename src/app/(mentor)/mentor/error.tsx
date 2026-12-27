"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function MentorError(props: ErrorPageProps) {
  return <ErrorScreen {...props} back={{ href: "/mentor", label: "Back to the review queue" }} />;
}
