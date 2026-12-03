"use client";
import { useState, type FormEvent } from "react";
import Image from "next/image";
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail } from "lucide-react";
import styles from "./login.module.css";

export default function LoginPage() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const form = new FormData(event.currentTarget);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : "Unable to sign in. Please try again.");
      }
      window.location.replace(result?.redirectTo === "/account?required=1" ? result.redirectTo : "/");
    } catch (err) {
      setError(controller.signal.aborted
        ? "That took a little too long. Please try again."
        : err instanceof TypeError
          ? "Unable to reach your workspace. Check your connection and try again."
          : err instanceof Error ? err.message : "Unable to sign in. Please try again.");
      setBusy(false);
    } finally {
      clearTimeout(timeout);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.orbit} aria-hidden="true" />
      <header className={styles.header}>
        <div className={styles.brand}>
          <Image src="/brand/logo.jpg" alt="TechEmulsion logo" width={48} height={48} unoptimized priority className={styles.brandMark} />
          <div>
            <p className={styles.brandName}>TechEmulsion<span className={styles.brandDot}>.</span></p>
            <p className={styles.brandCaption}>COMMAND CENTER</p>
          </div>
        </div>
        <span className={styles.workspaceLabel}><LockKeyhole size={13} aria-hidden="true" />Private workspace</span>
      </header>

      <div className={styles.content}>
        <section className={styles.card} aria-labelledby="login-heading">
          <h1 id="login-heading" className={styles.title}>Welcome back</h1>
          <p className={styles.subtitle}>Sign in to pick up where you left off.</p>

          <form className={styles.form} onSubmit={signIn} aria-busy={busy}>
            <label className={styles.label} htmlFor="email">
              Email address
              <span className={styles.field}>
                <Mail size={17} className={styles.fieldIcon} aria-hidden="true" />
                <input id="email" className={styles.input} name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required maxLength={254} placeholder="you@techemulsion.com" disabled={busy} aria-describedby={error ? "login-error" : undefined} />
              </span>
            </label>
            <label className={styles.label} htmlFor="password">Password</label>
            <div className={styles.passwordField}>
              <LockKeyhole size={17} className={styles.fieldIcon} aria-hidden="true" />
              <input id="password" className={`${styles.input} ${styles.passwordInput}`} name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required maxLength={256} placeholder="Enter your password" disabled={busy} aria-describedby={error ? "login-error" : undefined} />
              <button type="button" className={styles.revealButton} aria-label={showPassword ? "Hide password" : "Show password"} aria-controls="password" aria-pressed={showPassword} disabled={busy} onClick={() => setShowPassword(value => !value)}>
                {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            {error && <p id="login-error" role="alert" className={styles.error}>{error}</p>}
            <button disabled={busy} className={styles.submitButton} type="submit">
              {busy ? <><LoaderCircle size={17} className={styles.spinner} aria-hidden="true" />Signing in…</> : <>Sign in<ArrowRight size={17} aria-hidden="true" /></>}
            </button>
          </form>

          <p className={styles.accessNote}>Need access? Contact your administrator.</p>
        </section>
      </div>

      <footer className={styles.footer}>
        <span>© {new Date().getFullYear()} TechEmulsion</span>
        <span>Made for our team.</span>
      </footer>
    </main>
  );
}
