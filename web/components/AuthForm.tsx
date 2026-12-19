"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api } from "@/lib/api";
import { Alert, Field, Logo, Spinner } from "./ui";

function Form({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [f, setF] = useState({ name: "", business: "", email: "", password: "" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      if (mode === "register") await api.register({ email: f.email, password: f.password, name: f.name, business_name: f.business });
      else await api.login({ email: f.email, password: f.password });
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : mode === "register" ? "/settings/wallet" : "/dashboard");
    } catch (e) { setErr(e instanceof Error ? e.message : "Something went wrong"); setBusy(false); }
  }

  return (
    <div className="page grid place-items-center px-4">
      <div className="banner" />
      <div className="w-full max-w-md py-10">
        <div className="mb-6 text-center"><Logo /></div>
        <form onSubmit={submit} className="card space-y-4">
          <h1 className="text-xl font-bold">{mode === "login" ? "Sign in to your account" : "Create your merchant account"}</h1>
          {err && <Alert>{err}</Alert>}
          {mode === "register" && <>
            <Field label="Your name"><input className="input" required autoComplete="name" value={f.name} onChange={set("name")} /></Field>
            <Field label="Business name"><input className="input" required value={f.business} onChange={set("business")} placeholder="Coffee House" /></Field>
          </>}
          <Field label="Email"><input className="input" type="email" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Password" hint={mode === "register" ? "At least 10 characters." : undefined}>
            <input className="input" type="password" required minLength={mode === "register" ? 10 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} value={f.password} onChange={set("password")} />
          </Field>
          <button className="btn w-full" disabled={busy}>{busy && <Spinner light />}{mode === "login" ? "Sign in" : "Create account"}</button>
          <p className="text-center text-sm">{mode === "login" ? <>New here? <Link href="/register">Create an account</Link></> : <>Already registered? <Link href="/login">Sign in</Link></>}</p>
        </form>
      </div>
    </div>
  );
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  return <Suspense><Form mode={mode} /></Suspense>;
}
