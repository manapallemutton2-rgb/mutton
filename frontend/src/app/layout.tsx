import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppShell } from "./shell";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://manapalleproducts.com"),
  title: "Manapalle Products - Order Fresh Products Online",
  description:
    "Fresh from the Village, Straight to Your Home. Order fresh products delivered to your community.",
  icons: { icon: { url: "/favicon.png", type: "image/png" } },
  openGraph: {
    title: "Manapalle Products - Order Fresh Products Online",
    description:
      "Fresh from the Village, Straight to Your Home. Order fresh products delivered to your community.",
    url: "https://manapalleproducts.com",
    siteName: "Manapalle Products",
    type: "website",
    images: [
      {
        url: "/lamb.jpg",
        width: 1200,
        height: 630,
        alt: "Manapalle Products - fresh mutton and chicken from the village",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Manapalle Products - Order Fresh Products Online",
    description:
      "Fresh from the Village, Straight to Your Home. Order fresh meat delivered to your community.",
    images: ["/lamb.jpg"],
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
