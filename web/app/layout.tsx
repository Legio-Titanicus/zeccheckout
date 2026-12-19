import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ZecCheckout — accept Zcash, keep your keys",
  description: "Non-custodial Zcash payment gateway for merchants.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
