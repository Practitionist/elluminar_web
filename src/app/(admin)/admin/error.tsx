"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function AdminError(props: ErrorPageProps) {
  return <ErrorScreen {...props} back={{ href: "/admin", label: "Back to the admin dashboard" }} />;
}
