import { useState, useRef } from "react";
import { Eye, EyeOff } from "lucide-react";
import { brand } from "@/lib/format";
import { desktopApi } from "@/lib/tauri";
import type { Session } from "@/lib/types";
import { Logo, Submit, Alert } from "./ui";
import { Rosette } from "./Print";
import { Receipt } from "./Preview";

type Field = "name" | "email" | "password";

export function AuthView({
  onAuthenticated,
}: {
  onAuthenticated: (session: Session) => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const signup = mode === "register";
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<Partial<Record<Field, string>>>({});
  const form = useRef<HTMLFormElement>(null);

  function focus(field: Field) {
    (form.current?.elements.namedItem(field) as HTMLInputElement)?.focus();
  }

  function clear(field: Field) {
    setIssues((prev) => ({ ...prev, [field]: undefined }));
    setError("");
  }

  async function send(data: FormData) {
    const field = (k: string) => String(data.get(k) || "");
    const name = field("name").trim();
    const email = field("email").trim();
    const password = field("password");
    const errors: typeof issues = {};

    if (signup && name.length < 2) errors.name = "Enter at least 2 characters.";
    if (!email || !email.includes("@")) errors.email = "Enter a valid email address.";
    if (!password) errors.password = "Enter your password.";
    else if (signup && (password.length < 10 || password.length > 128))
      errors.password = "Use 10 to 128 characters.";

    setIssues(errors);
    setError("");
    const first = Object.keys(errors)[0] as Field | undefined;
    if (first) {
      focus(first);
      return;
    }

    setBusy(true);
    try {
      const session = signup
        ? await desktopApi.register({
            name,
            email,
            password,
            business_name: name,
          })
        : await desktopApi.login({ email, password });
      onAuthenticated(session);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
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
        <Logo lightBackground />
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
            <h1>{signup ? "Create your account" : "Welcome back"}</h1>
            <p>
              {signup
                ? "Already have an account?"
                : "New to " + brand.name + "?"}{" "}
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setMode(signup ? "login" : "register");
                  setIssues({});
                  setError("");
                }}
              >
                {signup ? "Sign in" : "Create an account"}
              </button>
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
          <Alert>{error}</Alert>
          <Submit busy={busy} className="primary-submit">
            {signup ? "Create account" : "Sign in"}
          </Submit>
        </form>
      </div>
    </main>
  );
}
