"use client";

import { useParams } from "next/navigation";

import { NotFoundScreen } from "@/components/shared/status-screen";

export default function StudioNotFound() {
  const { tenantSlug } = useParams<{ tenantSlug: string }>();
  return <NotFoundScreen back={{ href: `/studio/${tenantSlug}`, label: "Back to the studio" }} />;
}
