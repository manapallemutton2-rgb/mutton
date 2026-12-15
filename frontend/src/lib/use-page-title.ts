"use client";

import { useEffect } from "react";

/**
 * Legacy TanStack routes declared `<title>` through their `head()` option.
 * Next only allows `metadata` exports from Server Components, so client pages
 * set the title after mount instead (matching the SPA behaviour users saw).
 */
export function usePageTitle(title: string) {
  useEffect(() => {
    if (title) document.title = title;
  }, [title]);
}
