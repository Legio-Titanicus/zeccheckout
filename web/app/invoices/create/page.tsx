"use client";
import { useSession } from "@/lib/session";
import { Forbidden } from "@/components/ui";
import { InvoiceForm } from "@/components/InvoiceForm";
export default function Page() {
  return useSession().invoice ? <InvoiceForm /> : <Forbidden />;
}
