"use client";
import { useState } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole } from "lucide-react";
import { brand } from "../brand";
import { api, Field, Notice } from "./api";
export function Logo() {
  return (
    <span className="brand">
      <img src={brand.icon} width="38" height="38" alt="" />
      {brand.name}
    </span>
  );
}
export default function Login({ expired }: { expired: boolean }) {
  const [creatingAccount, setCreatingAccount] = useState(false),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <main className="login">
      <section className="login-art">
        <Logo />
        <div className="plate">
          <img src="/brand/anatomy.png" alt="" />
        </div>
        <div>
          <span className="eyebrow">NEET preparation</span>
          <h1>{brand.tagline}</h1>
        </div>
      </section>
      <section className="login-form">
        <div className="small-logo">
          <Logo />
        </div>
        <div className="auth-box">
          <div className="icon-block">
            <LockKeyhole />
          </div>
          <h2>{creatingAccount ? "Create your account" : "Welcome back"}</h2>
          <p>
            {creatingAccount
              ? "Create a student account to start studying."
              : "Sign in to your study workspace."}
          </p>
          {expired && (
            <Notice>Your session has ended. Please sign in again.</Notice>
          )}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              const data = Object.fromEntries(new FormData(e.currentTarget));
              try {
                const u = await api<{ role: string; id: string }>(
                  "auth/" + (creatingAccount ? "register" : "login"),
                  "POST",
                  data,
                );
                await import("./offline")
                  .then((m) => m.keepOwner(u.id))
                  .catch(() => {});
                location.assign(
                  u.role === "admin"
                    ? "/admin"
                    : creatingAccount
                      ? "/onboarding"
                      : "/overview",
                );
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            {creatingAccount && (
              <Field name="Name">
                <input
                  name="name"
                  autoComplete="name"
                  required
                  maxLength={80}
                />
              </Field>
            )}
            <Field name="Email address">
              <input
                type="email"
                name="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
              />
            </Field>
            <Field name="Password">
              <span className="password">
                <input
                  name="password"
                  autoComplete={
                    creatingAccount ? "new-password" : "current-password"
                  }
                  type={show ? "text" : "password"}
                  minLength={12}
                  required
                />
                <button
                  type="button"
                  aria-label={show ? "Hide password" : "Show password"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff /> : <Eye />}
                </button>
              </span>
            </Field>
            {error && <Notice>{error}</Notice>}
            <button className="primary wide" disabled={busy}>
              {busy
                ? "Please wait…"
                : creatingAccount
                  ? "Create account"
                  : "Sign in"}
              <ArrowRight size={17} />
            </button>
          </form>
          <button
            className="link"
            disabled={busy}
            onClick={() => {
              setCreatingAccount(!creatingAccount);
              setError("");
            }}
          >
            {creatingAccount ? "Return to sign in" : "Create an account"}
          </button>
          <details>
            <summary>Need account help?</summary>
            <p>
              Contact your private workspace administrator for access and
              account recovery.
            </p>
          </details>
        </div>
      </section>
    </main>
  );
}
