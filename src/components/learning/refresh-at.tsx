"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-reads the page at the next of these moments, so an open tab gets its Join button on time. */
export function RefreshAt({ times }: { times: number[] }) {
  const router = useRouter();
  useEffect(() => {
    const next = Math.min(...times.filter((t) => t > Date.now()));
    // Timers overflow beyond about 24 days.
    if (next - Date.now() > 86_400_000) return;
    const timer = setTimeout(() => router.refresh(), next - Date.now() + 1000);
    return () => clearTimeout(timer);
  }, [router, times]);
  return null;
}
