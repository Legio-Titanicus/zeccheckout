"use client";
import { useState, useEffect, useRef, useCallback } from "react";
import { ApiError } from "./api";
export function message(e: unknown) {
  if (!(e instanceof ApiError))
    return "Could not reach the server. Check your connection and try again.";
  if (e.status === 401)
    return "Check your email and password and sign in again.";
  if (e.status === 403)
    return "Your role does not allow this action. Ask the account owner for access.";
  if (e.status === 404)
    return "This resource is unavailable. Check the link and try again.";
  if (e.status === 429)
    return "Too many requests. Please wait before retrying.";
  if (e.status >= 500)
    return "Service temporarily unavailable. Check the latest status and try again.";
  if (/email.*(taken|registered|in use|exists)/i.test(e.message))
    return "This email is already registered. Try signing in.";
  if (e.status === 409)
    return "The current state has changed. Refresh and check before trying again.";
  if (
    /^(business name|invalid contact email|description is too long|invoice total is too large|price must|invalid email|password must|unsupported currency|name must|quantity must|note or external reference)[\w\s.,–-]*$/i.test(
      e.message,
    )
  )
    return e.message;
  return "Check the entered values and try again.";
}
type State<T> = {
  data?: T;
  error?: string;
  updated?: number;
  busy?: boolean;
  status?: number;
  key: string;
};
export function useLive<T>(
  load: (signal: AbortSignal, last?: T) => Promise<T>,
  interval: number | ((v?: T) => number) = 0,
  key = "",
) {
  const [snapshot, set] = useState<State<T>>({ key });
  const params = useRef({ load, interval });
  params.current = { load, interval };
  const run = useRef<() => void>(() => {});
  const refresh = useCallback(() => run.current(), []);
  useEffect(() => {
    let state: State<T> = { key },
      timer: number | undefined,
      active = true,
      queued = false,
      after = 0,
      failures = 0;
    const control = new AbortController();
    function schedule(ms: number) {
      window.clearTimeout(timer);
      if (ms && active && !document.hidden) timer = window.setTimeout(tick, ms);
    }
    async function tick() {
      if (!active || document.hidden) return;
      if (state.busy) {
        queued = true;
        return;
      }
      if (after > Date.now()) {
        schedule(after - Date.now());
        return;
      }
      window.clearTimeout(timer);
      set((state = { ...state, busy: true }));
      try {
        const data = await params.current.load(control.signal, state.data);
        failures = 0;
        state = { data, key, updated: Date.now() };
      } catch (e) {
        failures++;
        if (e instanceof ApiError) after = e.retryAt;
        state = {
          ...state,
          busy: false,
          error: message(e),
          status: e instanceof ApiError ? e.status : 0,
        };
      }
      if (!active) return;
      set(state);
      const i = params.current.interval,
        ms = typeof i === "function" ? i(state.data) : i;
      schedule(
        queued
          ? 1
          : ms
            ? Math.max(
                ms,
                after - Date.now(),
                failures ? Math.min(60000, 2000 * 2 ** failures) : 0,
              )
            : 0,
      );
      queued = false;
    }
    function focus() {
      if (
        !state.busy &&
        !document.hidden &&
        (!state.updated || Date.now() - state.updated > 400)
      )
        void tick();
    }
    run.current = tick;
    void tick();
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", focus);
    return () => {
      active = false;
      control.abort();
      window.clearTimeout(timer);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", focus);
    };
  }, [key]);
  return {
    ...(snapshot.key === key ? snapshot : ({ key } as State<T>)),
    refresh,
  };
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false),
    after = useRef(0);
  async function run(
    action: () => Promise<void>,
    onFail?: (e: unknown) => void,
  ) {
    if (lock.current || Date.now() < after.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      if (e instanceof ApiError) after.current = e.retryAt;
      setError(message(e));
      onFail?.(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}
