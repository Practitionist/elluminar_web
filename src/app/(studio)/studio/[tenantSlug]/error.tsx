"use client";

import { useParams } from "next/navigation";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function StudioError(props: ErrorPageProps) {
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  return <ErrorScreen {...props} back={{ href: `/studio/${tenantSlug}`, label: "Back to the studio" }} />;
}
