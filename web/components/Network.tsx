"use client";
import { api } from "@/lib/api";
import { useLive } from "@/lib/live";
export default function Network() {
  const { data } = useLive(api.publicConfig);
  return (
    <div className="preview-net">
      {data && (
        <>
          <i />
          {data.network === "testnet"
            ? "Testnet preview"
            : data.network === "local"
              ? "Local preview"
              : data.network}
        </>
      )}
    </div>
  );
}
