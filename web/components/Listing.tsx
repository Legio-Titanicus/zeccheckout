"use client";
import { useSearchParams, useRouter, usePathname } from "next/navigation";
export function useList() {
  const params = useSearchParams(),
    path = usePathname(),
    router = useRouter();
  const page = Math.max(
      1,
      Math.min(1000000, parseInt(params.get("page") || "1", 10) || 1),
    ),
    limit = 12;
  function change(update: Record<string, string>) {
    const q = new URLSearchParams(params);
    q.delete("page");
    for (const [k, v] of Object.entries(update))
      if (v) q.set(k, v);
      else q.delete(k);
    router.push(path + (q.size ? "?" + q : ""));
  }
  return { params, page, limit, offset: (page - 1) * limit, change };
}
export function Pager({
  list,
  total,
}: {
  list: ReturnType<typeof useList>;
  total: number;
}) {
  const { page, limit, change } = list;
  if (page === 1 && total <= limit) return null;
  return (
    <div className="pager row">
      <button
        className="btn secondary"
        onClick={() => change({ page: String(page - 1) })}
        disabled={page === 1}
      >
        Previous
      </button>
      <span>
        {page} / {Math.max(1, Math.ceil(total / limit))}
      </span>
      <button
        className="btn secondary"
        disabled={page * limit >= total}
        onClick={() => change({ page: String(page + 1) })}
      >
        Next
      </button>
    </div>
  );
}
