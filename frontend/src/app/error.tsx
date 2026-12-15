"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6">
      <h1 className="text-3xl font-bold text-destructive">Something went wrong</h1>
      <p className="max-w-md text-center text-lg text-muted-foreground">
        Please try refreshing the page or come back later.
      </p>
      <div className="flex gap-4">
        <button
          onClick={() => reset()}
          className="rounded-xl bg-primary px-8 py-4 text-lg font-semibold text-primary-foreground transition hover:opacity-90"
        >
          Refresh Page
        </button>
        <Link
          href="/"
          className="rounded-xl border bg-card px-8 py-4 text-lg font-semibold transition hover:shadow-md"
        >
          Go Home
        </Link>
      </div>
    </div>
  );
}
