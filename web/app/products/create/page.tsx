"use client";
import { ProductForm } from "@/components/ProductForm";
import { PageHeader, Forbidden } from "@/components/ui";
import { useSession } from "@/lib/session";
export default function Page() {
  return useSession().manage ? (
    <>
      <PageHeader title="Add product" back="/products" />
      <ProductForm />
    </>
  ) : (
    <Forbidden />
  );
}
