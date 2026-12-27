"use client";

import { useParams } from "next/navigation";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function OrgError(props: ErrorPageProps) {
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  return <ErrorScreen {...props} back={{ href: `/org/${tenantSlug}`, label: "Back to the overview" }} />;
}
