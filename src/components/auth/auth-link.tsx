"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ComponentProps } from "react";

import { authHref } from "@/lib/auth/safe-redirect";

/** A sign-in or sign-up link that brings the visitor back to the course or project they are looking at. */
export function AuthLink({
  href,
  ...props
}: Omit<ComponentProps<typeof Link>, "href"> & { href: "/sign-in" | "/sign-up" }) {
  return <Link {...props} href={authHref(href, usePathname())} />;
}
