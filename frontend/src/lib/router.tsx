"use client";

/**
 * Thin compatibility layer over `next/navigation` / `next/link` that keeps the
 * call shapes the legacy TanStack pages already use:
 *
 *   navigate({ to: "/login" })
 *   navigate({ to: "/shop/$category", params: { category: cat } })
 *   <Link to="/cart">…</Link>
 */

import NextLink from "next/link";
import { useCallback } from "react";
import { useRouter } from "next/navigation";
import type { AnchorHTMLAttributes, ReactNode } from "react";

export function resolvePath(to: string, params?: Record<string, string | number>): string {
  let path = to;
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      path = path.replace(`$${key}`, encodeURIComponent(String(value)));
    }
  }
  return path;
}

export type NavigateOptions = {
  to: string;
  params?: Record<string, string | number>;
  replace?: boolean;
};

export function useNavigate() {
  const router = useRouter();
  return useCallback(
    (options: NavigateOptions) => {
      const path = resolvePath(options.to, options.params);
      if (options.replace) router.replace(path);
      else router.push(path);
    },
    [router],
  );
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  to: string;
  params?: Record<string, string | number>;
  children?: ReactNode;
};

export function Link({ to, params, children, ...rest }: LinkProps) {
  return (
    <NextLink href={resolvePath(to, params)} {...rest}>
      {children}
    </NextLink>
  );
}
