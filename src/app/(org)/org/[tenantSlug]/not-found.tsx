"use client";

import { useParams } from "next/navigation";

import { NotFoundScreen } from "@/components/shared/status-screen";

export default function OrgNotFound() {
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  return <NotFoundScreen back={{ href: `/org/${tenantSlug}`, label: "Back to the overview" }} />;
}
