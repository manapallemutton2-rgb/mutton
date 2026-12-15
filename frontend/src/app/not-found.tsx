import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6">
      <h1 className="text-3xl font-bold text-primary">Page Not Found</h1>
      <p className="text-lg text-muted-foreground">The page you're looking for doesn't exist.</p>
      <Link
        href="/"
        className="rounded-xl bg-primary px-8 py-4 text-lg font-semibold text-primary-foreground transition hover:opacity-90"
      >
        Go Home
      </Link>
    </div>
  );
}
