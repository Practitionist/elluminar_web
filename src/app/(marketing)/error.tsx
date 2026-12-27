"use client";

import { ErrorScreen, type ErrorPageProps } from "@/components/shared/error-screen";

export default function MarketingError(props: ErrorPageProps) {
  return <ErrorScreen {...props} back={{ href: "/", label: "Go to the home page" }} />;
}
