"use client";
import { createContext, useContext } from "react";
import { api } from "./api";
import { useLive } from "./live";
import { Feedback } from "@/components/ui";
async function workspace(signal: AbortSignal) {
  const session = await api.me(signal);
  const account = await api.merchant(signal);
  const rank = ["viewer", "cashier", "manager", "admin", "owner"].indexOf(
    account.role,
  );
  return {
    ...account,
    user: session.user,
    invoice: rank >= 1,
    manage: rank >= 2,
    admin: rank >= 3,
  };
}
type Context = Awaited<ReturnType<typeof workspace>> & { reload: () => void };
const Ctx = createContext<Context | null>(null);
export const useSession = () => useContext(Ctx)!;
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const state = useLive(workspace);
  if (!state.data || state.status === 403 || state.status === 401)
    return (
      <main className="center-stage">
        <div className="w-full max-w-md">
          <Feedback state={state} />
        </div>
      </main>
    );
  return (
    <Ctx.Provider value={{ ...state.data, reload: state.refresh }}>
      {state.error && <Feedback state={state} />}
      {children}
    </Ctx.Provider>
  );
}
