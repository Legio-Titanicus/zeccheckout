import { useState } from "react";
import { ShieldCheck, ArrowRight, Eye, EyeOff } from "lucide-react";
import { desktopApi } from "@/lib/tauri";
import type { Session } from "@/lib/types";
import { Alert, Logo } from "./ui";

export function AuthView({
  onAuthenticated,
}: {
  onAuthenticated: (session: Session) => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const session =
        mode === "register"
          ? await desktopApi.register({
              email,
              password,
              name,
              business_name: businessName,
            })
          : await desktopApi.login({ email, password });
      onAuthenticated(session);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_0.95fr] bg-[#f8f6f2]">
      <section className="hidden lg:flex flex-col justify-between bg-[#131b29] text-white p-10 xl:p-14 relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 h-80 w-80 rounded-full opacity-20 blur-3xl"
          style={{ background: "#efadbb" }}
        />
        <div className="relative flex items-center justify-between">
          <Logo />
        </div>

        <div className="relative max-w-md space-y-6">
          <h1 className="font-head text-4xl font-bold leading-[1.12] tracking-tight text-white">
            Shielded Zcash checkout, straight to your wallet.
          </h1>
          <p className="text-[15px] leading-relaxed text-[#c1c9d7]">
            Price goods in your local currency and receive private ZEC payments
            using a view-only viewing key. Spending keys and seed phrases are
            never requested or stored.
          </p>

          <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 backdrop-blur-sm space-y-3">
            <div className="flex items-center justify-between text-xs text-[#c1c9d7]">
              <span className="font-semibold uppercase tracking-wider">
                Sample Receipt
              </span>
              <span className="rounded-full bg-[#def5e9]/15 px-2.5 py-0.5 text-[#7fe0b2] font-semibold">
                Paid
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-4 border-t border-white/10 pt-3">
              <div>
                <div className="text-sm font-medium text-white">
                  Single-Origin Pour Over × 2
                </div>
                <div className="text-xs text-[#9aa5b8]">
                  Unique private receiving address
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="font-head text-lg font-bold text-white">
                  3,000.00 KZT
                </div>
                <div className="text-xs text-[#efadbb]">0.13333334 ZEC</div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative flex items-center gap-2.5 text-xs text-[#9aa5b8]">
          <ShieldCheck className="h-4 w-4 text-[#efadbb] shrink-0" />
          <span>Non-custodial merchant payments</span>
        </div>
      </section>

      <main className="flex items-center justify-center p-5 sm:p-8 lg:p-10">
        <div className="w-full max-w-[420px] space-y-6">
          <div className="flex items-center justify-between lg:hidden">
            <Logo light />
          </div>

          <div className="space-y-1.5">
            <h2 className="font-head text-2xl font-bold text-[#1b2231]">
              {mode === "register"
                ? "Create merchant workspace"
                : "Sign in to Tally"}
            </h2>
            <p className="text-[13.5px] text-[#596476]">
              {mode === "register"
                ? "Set up your account to create invoices and manage your catalog."
                : "Enter your email and password to access your workspace."}
            </p>
          </div>

          <div className="panel p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-2 rounded-xl bg-[#f2efe9] p-1 gap-1">
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className={`min-h-[36px] rounded-lg text-[13px] font-semibold transition ${
                  mode === "register"
                    ? "bg-white text-[#1b2231] shadow-sm"
                    : "text-[#596476] hover:text-[#1b2231]"
                }`}
              >
                Create account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError("");
                }}
                className={`min-h-[36px] rounded-lg text-[13px] font-semibold transition ${
                  mode === "login"
                    ? "bg-white text-[#1b2231] shadow-sm"
                    : "text-[#596476] hover:text-[#1b2231]"
                }`}
              >
                Sign in
              </button>
            </div>

            <form onSubmit={submit} className="space-y-4">
              {mode === "register" && (
                <div className="grid sm:grid-cols-2 gap-3.5">
                  <label className="field-label">
                    Your name
                    <input
                      className="input"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alice"
                      autoComplete="name"
                    />
                  </label>
                  <label className="field-label">
                    Business name
                    <input
                      className="input"
                      required
                      value={businessName}
                      onChange={(e) => setBusinessName(e.target.value)}
                      placeholder="Almaty Coffee"
                    />
                  </label>
                </div>
              )}

              <label className="field-label">
                Email address
                <input
                  className="input"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="merchant@example.com"
                  autoComplete="email"
                  spellCheck={false}
                />
              </label>

              <label className="field-label">
                Password
                <div className="relative">
                  <input
                    className="input pr-11"
                    type={showPw ? "text" : "password"}
                    required
                    minLength={mode === "register" ? 10 : 1}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      mode === "register" ? "At least 10 characters" : "••••••••••"
                    }
                    autoComplete={
                      mode === "register" ? "new-password" : "current-password"
                    }
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(!showPw)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#596476] hover:bg-[#f2efe9] hover:text-[#1b2231]"
                    aria-label={showPw ? "Hide password" : "Show password"}
                  >
                    {showPw ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </label>

              <Alert>{error}</Alert>

              <button
                type="submit"
                disabled={busy}
                className="btn btn-primary w-full"
              >
                <span>
                  {busy
                    ? "Please wait…"
                    : mode === "register"
                      ? "Create workspace"
                      : "Sign in"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
