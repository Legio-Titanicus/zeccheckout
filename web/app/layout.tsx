import type { Metadata } from "next";
import { brand } from "@/lib/brand";
import "@fontsource-variable/manrope";
import "@fontsource-variable/inter";
import "./globals.css";
import "./public.css";
import "./workspace.css";
import "./interior.css";
import "./desk.css";
const title = brand.name + " — Accept Zcash payments";
export const metadata: Metadata = {
  title,
  description: brand.description,
  referrer: "no-referrer",
  openGraph: { title, description: brand.description },
};
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
