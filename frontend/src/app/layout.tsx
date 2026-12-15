import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "./shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Manapalle Products - Order Fresh Products Online",
  description:
    "Fresh from the Village, Straight to Your Home. Order fresh products delivered to your community.",
  icons: { icon: { url: "/favicon.png", type: "image/png" } },
  openGraph: {
    title: "Manapalle Products - Order Fresh Products Online",
    description:
      "Fresh from the Village, Straight to Your Home. Order fresh products delivered to your community.",
    type: "website",
  },
  twitter: {
    card: "summary",
    title: "Manapalle Products - Order Fresh Products Online",
    description:
      "Fresh from the Village, Straight to Your Home. Order fresh meat delivered to your community.",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
