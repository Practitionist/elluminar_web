"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function OrgListError(props: ErrorPageProps) {
  return <ErrorScreen {...props} back={{ href: "/learn", label: "Back to your dashboard" }} />;
}
