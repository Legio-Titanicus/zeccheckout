"use client";
import { brand } from "@/lib/brand";
import Link from "next/link";
import { useState, useRef } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, Monitor } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { localReturn } from "@/lib/format";
import { useAction, useLive } from "@/lib/live";
import { validName, validEmail, emailHint, nameHint } from "@/lib/identity";
import { Logo, Submit, Alert } from "./ui";
import { Rosette } from "./Print";
import { Receipt } from "./Preview";

type Field = "name" | "email" | "password";
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const signup = mode === "register",
    task = useAction(),
    router = useRouter(),
    config = useLive(api.publicConfig);
  const [show, setShow] = useState(false),
    [issues, setIssues] = useState<Partial<Record<Field, string>>>({});
  const form = useRef<HTMLFormElement>(null);
  const local = config.data?.network === "local";
  function focus(field: Field) {
    (form.current?.elements.namedItem(field) as HTMLInputElement)?.focus();
  }
  function error(field: Field, message: string) {
    setIssues({ [field]: message });
    focus(field);
  }
  function clear(field: Field) {
    setIssues((prev) => ({ ...prev, [field]: undefined }));
    task.setError("");
  }
  function send(data: FormData) {
    const field = (k: string) => String(data.get(k) || "");
    const name = field("name").trim(),
      email = field("email").trim(),
      password = field("password");
    const errors: typeof issues = {};
    if (signup && !validName(name)) errors.name = nameHint;
    if (!email || (signup && !validEmail(email))) errors.email = emailHint;
    if (!password) errors.password = "Enter your password.";
    else if (
      signup &&
      ([...password].length < 10 || [...password].length > 128)
    )
      errors.password = "Use 10 to 128 characters.";
    setIssues(errors);
    task.setError("");
    const first = Object.keys(errors)[0] as Field | undefined;
    if (first) {
      focus(first);
      return;
    }
    task.run(
      async () => {
        if (signup)
          await api.register({ name, email, password, business_name: name });
        else await api.login({ email, password });
        router.replace(
          signup
            ? "/dashboard"
            : localReturn(new URLSearchParams(location.search).get("next")),
        );
      },
      (e) => {
        if (!(e instanceof ApiError)) return;
        const message =
          e.message === "no mail server"
            ? "This domain has no mail server. Check the part after @."
            : e.message === "mail lookup unavailable"
              ? "Couldn’t check this domain. Check your connection and try again."
              : e.status === 409 && signup
                ? "This email already has an account. Sign in instead."
                : null;
        if (message) {
          task.setError("");
          error("email", message);
        }
      },
    );
  }
  function hint(field: Field) {
    return issues[field] ? (
      <small role="alert" className="field-error" id={field + "-error"}>
        {issues[field]}
      </small>
    ) : null;
  }
  function props(field: Field) {
    return {
      name: field,
      required: true,
      onChange: () => clear(field),
      "aria-invalid": Boolean(issues[field]),
      "aria-describedby": issues[field] ? field + "-error" : undefined,
    };
  }
  return (
    <main className="auth access-page">
      <section className="cover">
        <Logo />
        <div className="entry-visual">
          <Rosette id="entry-orbit" />
          <Receipt />
        </div>
        <h2>
          Invoice in your currency.
          <br />
          <em>Get paid in Zcash.</em>
        </h2>
      </section>
      <div className="auth-body">
        <Logo />
        <form
          className="stack"
          ref={form}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            send(new FormData(e.currentTarget));
          }}
        >
          <header>
            {local && (
              <span className="local-label">
                <Monitor /> Local workspace
              </span>
            )}
            <h1>{signup ? "Create your account" : "Welcome back"}</h1>
            <p>
              {signup
                ? "Already have an account?"
                : "New to " + brand.name + "?"}{" "}
              <Link
                className="text-link"
                href={signup ? "/login" : "/register"}
              >
                {signup ? "Sign in" : "Create an account"}
              </Link>
            </p>
          </header>
          {signup && (
            <label>
              Your name
              <input
                {...props("name")}
                autoComplete="name"
                minLength={2}
                maxLength={80}
                placeholder="Full name"
              />
              {hint("name")}
            </label>
          )}
          <label>
            Email
            <input
              {...props("email")}
              type="email"
              spellCheck={false}
              autoComplete="email"
              autoCapitalize="none"
              placeholder="you@company.com"
              maxLength={254}
            />
            {hint("email")}
          </label>
          <div>
            <div className="password">
              <label>
                Password
                <input
                  {...props("password")}
                  type={show ? "text" : "password"}
                  autoComplete={signup ? "new-password" : "current-password"}
                  placeholder={
                    signup ? "At least 10 characters" : "Your password"
                  }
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
            {hint("password")}
          </div>
          <Alert>{task.error}</Alert>
          <Submit busy={task.busy}>
            {signup ? "Create account" : "Sign in"}
            <ArrowRight />
          </Submit>
          {local && (
            <small>
              Accounts and products are saved on this computer. Use a separate
              password for local testing.
            </small>
          )}
        </form>
      </div>
    </main>
  );
}
