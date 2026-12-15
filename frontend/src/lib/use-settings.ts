"use client";

/**
 * Shared `settings` query.
 *
 * Every page used to build this query by hand with its own queryKey and
 * staleTime, which meant cache misses and six copies of the same mapping
 * code. One hook, one key, one TTL.
 */

import { useQuery } from "@tanstack/react-query";
import { getSettings } from "@/lib/api";

const SETTINGS_KEY = ["settings"] as const;
const SETTINGS_STALE_TIME = 60_000;

export function useSettings() {
  return useQuery<Record<string, string>>({
    queryKey: SETTINGS_KEY,
    queryFn: getSettings,
    staleTime: SETTINGS_STALE_TIME,
  });
}
