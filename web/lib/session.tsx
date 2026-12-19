"use client";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "./api";
import type { Session } from "./types";

interface Ctx { session: Session | null; reload: () => Promise<void>; logout: () => Promise<void> }
const SessionCtx = createContext<Ctx>({ session: null, reload: async () => {}, logout: async () => {} });
export const useSession = () => useContext(SessionCtx);

// Guards every private page: no valid session -> /login. Tokens live in HttpOnly cookies, never in JS.
export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const router = useRouter();
  const path = usePathname();

  const reload = useCallback(async () => {
    try { setSession(await api.me()); } catch { setSession(null); }
    setReady(true);
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { if (ready && !session) router.replace(`/login?next=${encodeURIComponent(path)}`); }, [ready, session, router, path]);

  const logout = useCallback(async () => {
    try { await api.logout(); } catch { /* cookies are cleared server-side anyway */ }
    setSession(null); router.replace("/login");
  }, [router]);

  if (!ready || !session) return <div className="grid min-h-screen place-items-center"><span className="spinner" /></div>;
  return <SessionCtx.Provider value={{ session, reload, logout }}>{children}</SessionCtx.Provider>;
}
