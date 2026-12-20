"use client";
import { useParams } from "next/navigation";
import { api } from "@/lib/api";
import { Feedback, PageHeader } from "@/components/ui";
import { ProductForm } from "@/components/ProductForm";
import { useLive } from "@/lib/live";
import { useSession } from "@/lib/session";
export default function Page() {
  const { id } = useParams<{ id: string }>(),
    state = useLive((s) => api.product(id, s), 0, id);
  return (
    <>
      <PageHeader
        title={useSession().manage ? "Edit product" : "Product"}
        back="/products"
      />
      <Feedback state={state} />
      {state.data && <ProductForm product={state.data} key={id} />}
    </>
  );
}
