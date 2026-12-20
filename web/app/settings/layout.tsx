"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AppShell } from "@/components/Shell";
import { PageHeader } from "@/components/ui";
import { useSession } from "@/lib/session";
function Tabs() {
  const path = usePathname(),
    { admin } = useSession();
  return (
    <>
      <PageHeader title="Settings" />
      <nav aria-label="Settings" className="tabs">
        {["Wallet", "Business", ...(admin ? ["Integrations"] : [])].map(
          (name) => {
            const url = "/settings/" + name.toLowerCase();
            return (
              <Link
                key={name === "Business" ? "Profile" : name}
                href={url}
                aria-current={path === url ? "page" : undefined}
              >
                {name === "Business" ? "Profile" : name}
              </Link>
            );
          },
        )}
      </nav>
    </>
  );
}
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <AppShell>
      <Tabs />
      {children}
    </AppShell>
  );
}
