"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Product } from "@/lib/types";
import { Alert, PageHeader } from "@/components/ui";
import { ProductForm } from "@/components/ProductForm";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const [p, setP] = useState<Product>(); const [err, setErr] = useState("");
  useEffect(() => { api.product(id).then(setP).catch((e) => setErr(e instanceof Error ? e.message : "Failed")); }, [id]);
  return <><PageHeader title="Edit product" />{err ? <Alert>{err}</Alert> : p ? <ProductForm product={p} /> : null}</>;
}
