"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { api } from "@/lib/api";
import { localReturn } from "@/lib/format";
import { useAction } from "@/lib/live";
import { Logo, Submit, Alert } from "./ui";
import { Engraving, Preview } from "./Preview";
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const signup = mode === "register",
    task = useAction(),
    router = useRouter(),
    [show, setShow] = useState(false);
  function send(data: FormData) {
    const field = (k: string) => String(data.get(k) || "");
    const credentials = {
      email: field("email").trim(),
      password: field("password"),
    };
    task.run(async () => {
      if (signup)
        await api.register({
          ...credentials,
          name: field("name").trim(),
          business_name: field("business_name").trim(),
        });
      else await api.login(credentials);
      router.replace(
        signup
          ? "/dashboard"
          : localReturn(new URLSearchParams(location.search).get("next")),
      );
    });
  }
  return (
    <main className="auth">
      <section className="cover">
        <Logo />
        <Engraving />
        <div className="auth-art">
          <Preview />
          <h2>
            Get paid in Zcash.
            <br />
            <em>Keep your keys.</em>
          </h2>
        </div>
      </section>
      <div className="auth-body">
        <Logo />
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            send(new FormData(e.currentTarget));
          }}
        >
          <div>
            <h1>{signup ? "Create merchant account" : "Welcome back"}</h1>
            <p>
              {signup
                ? "Set up your business to accept Zcash."
                : "Sign in to your merchant workspace."}
            </p>
          </div>
          {signup && (
            <>
              <label>
                Your name
                <input
                  autoComplete="name"
                  maxLength={255}
                  required
                  name="name"
                  pattern=".*[^ ].*"
                />
              </label>
              <label>
                Business name
                <input
                  autoComplete="organization"
                  maxLength={255}
                  required
                  name="business_name"
                  pattern=".*[^ ].*"
                />
              </label>
            </>
          )}
          <label>
            Email
            <input
              type="email"
              spellCheck={false}
              required
              name="email"
              autoComplete="email"
              placeholder="you@company.com"
            />
          </label>
          <div className="password">
            <label>
              Password
              <input
                type={show ? "text" : "password"}
                required
                name="password"
                minLength={signup ? 10 : undefined}
                maxLength={signup ? 128 : undefined}
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
            <button
              className="icon"
              type="button"
              aria-label={show ? "Hide password" : "Show password"}
              onClick={() => setShow(!show)}
            >
              {show ? <EyeOff /> : <Eye />}
            </button>
          </div>
          {signup && <small>Use 10 to 128 characters.</small>}
          <Alert>{task.error}</Alert>
          <Submit busy={task.busy}>
            {signup ? "Create account" : "Sign in"}
            <ArrowRight />
          </Submit>
          <p>
            {signup ? "Already have an account?" : "New here?"}{" "}
            <Link className="text-link" href={signup ? "/login" : "/register"}>
              {signup ? "Sign in" : "Create merchant account"}
            </Link>
          </p>
        </form>
      </div>
    </main>
  );
}
