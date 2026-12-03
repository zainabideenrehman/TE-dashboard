"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, KeyRound, LoaderCircle, RefreshCw, Save, ShieldCheck, Upload } from "lucide-react";
import styles from "./user-settings.module.css";

export type PublicUser = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "bd" | "hr" | "social";
  active: boolean;
  requirePasswordChange: boolean;
  avatarVersion?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

type AccountSnapshot = { user: PublicUser | null; readOnly: boolean; localDevelopment?: boolean };

export class UserSettingsRequestError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "UserSettingsRequestError";
  }
}

/** Same-origin requests only; credentials and returned passwords never enter persistent storage. */
export async function userSettingsRequest<T>(url: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  init.signal?.addEventListener("abort", abort, { once: true });
  if (init.signal?.aborted) controller.abort();
  const timeout = setTimeout(abort, 20_000);
  try {
    const response = await fetch(url, { ...init, cache: "no-store", credentials: "same-origin", signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) {
      const serverMessage = typeof body?.error === "string" && body.error.trim() ? body.error : undefined;
      const message = response.status === 401 ? "Your session has expired. Sign in to continue."
        : response.status === 403 ? "You do not have permission to make this request."
        : serverMessage ?? (response.status === 409 ? "This account changed since it was loaded. Review the latest details before trying again."
          : `The request failed (${response.status}). Please try again.`);
      throw new UserSettingsRequestError(response.status, message);
    }
    if (!body || typeof body !== "object") throw new Error("The server returned an unreadable response. Reload before trying again.");
    return body as T;
  } catch (error) {
    if (controller.signal.aborted && !init.signal?.aborted) throw new Error("The request timed out. Reload to check the result before trying again.");
    throw error;
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener("abort", abort);
  }
}

export function userSettingsErrorMessage(error: unknown): string {
  if (error instanceof TypeError) return "Unable to reach the server. Check your connection, then reload to check the result before trying again.";
  return error instanceof Error ? error.message : "Something went wrong. Reload and try again.";
}

export function userRoleLabel(role: PublicUser["role"]): string {
  return role === "admin" ? "Administrator" : role === "bd" ? "Business development" : role === "social" ? "Social media" : "Human resources";
}

export function UserAvatar({ user, large = false }: { user: PublicUser; large?: boolean }) {
  const [failedUrl, setFailedUrl] = useState("");
  const url = user.avatarVersion ? `/api/users/${encodeURIComponent(user.id)}/avatar?v=${encodeURIComponent(user.avatarVersion)}` : "";
  const initials = (user.name.trim() || user.email).split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  return <span className={`${styles.avatar} ${large ? styles.avatarLarge : ""}`} aria-hidden="true">
    {url && failedUrl !== url
      ? <Image src={url} alt="" width={large ? 80 : 44} height={large ? 80 : 44} unoptimized onError={() => setFailedUrl(url)} />
      : initials}
  </span>;
}

export function UserPhotoEditor({ user, disabled, onUpload, onRemove }: {
  user: PublicUser;
  disabled: boolean;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: () => Promise<boolean>;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [error, setError] = useState("");

  async function upload() {
    if (!photo || disabled) return;
    if (await onUpload(photo)) {
      setPhoto(null);
      if (input.current) input.current.value = "";
    }
  }

  return <div className={styles.photoEditor}>
    <label htmlFor={`${id}-photo`}>Profile photo</label>
    <p className={styles.hint} id={`${id}-hint`}>JPEG or PNG, up to 2 MB. Choose a file, then upload it.</p>
    <input ref={input} id={`${id}-photo`} type="file" accept="image/jpeg,image/png" disabled={disabled}
      aria-describedby={`${id}-hint${error ? ` ${id}-error` : ""}`} aria-invalid={!!error}
      onChange={event => {
        const file = event.currentTarget.files?.[0] ?? null;
        setPhoto(null);
        setError("");
        if (!file) return;
        if (!["image/jpeg", "image/png"].includes(file.type) || file.size === 0 || file.size > 2 * 1024 * 1024) {
          setError("Choose a non-empty JPEG or PNG file no larger than 2 MB.");
          event.currentTarget.value = "";
          return;
        }
        setPhoto(file);
      }} />
    {error && <p className={styles.errorText} id={`${id}-error`} role="alert">{error}</p>}
    <div className={styles.actions}>
      <button type="button" className={styles.secondary} disabled={disabled || !photo} onClick={() => void upload()}><Upload size={15} aria-hidden="true" />Upload photo</button>
      <button type="button" className={styles.secondary} disabled={disabled || !user.avatarVersion} onClick={() => void onRemove()}>Remove photo</button>
    </div>
  </div>;
}

export function AccountSettings() {
  const id = useId();
  const [snapshot, setSnapshot] = useState<AccountSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [fresh, setFresh] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accessStatus, setAccessStatus] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [passwordMismatch, setPasswordMismatch] = useState(false);
  const working = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setFresh(false);
    setLoadError("");
    try {
      const next = await userSettingsRequest<AccountSnapshot>("/api/account", { signal });
      if (signal?.aborted) return false;
      setSnapshot(next);
      setName(next.user?.name ?? "");
      setAccessStatus(null);
      setFresh(true);
      return true;
    } catch (cause) {
      if (signal?.aborted) return false;
      setLoadError(userSettingsErrorMessage(cause));
      if (cause instanceof UserSettingsRequestError && [401, 403].includes(cause.status)) {
        setSnapshot(null);
        setAccessStatus(cause.status);
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
      }
      return false;
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const user = snapshot?.user;
  const disabled = loading || !!busy || !fresh || !user || !!snapshot?.readOnly;
  const nameDirty = !!user && name.trim() !== user.name;

  async function mutate(action: string, operation: () => Promise<unknown>, message: string, onSuccess?: () => void) {
    if (disabled || working.current) return false;
    working.current = true;
    setBusy(action);
    setError("");
    setNotice("");
    try {
      await operation();
      onSuccess?.();
      window.dispatchEvent(new Event("workspace-account-changed"));
      setNotice(message);
      await load();
      return true;
    } catch (cause) {
      setError(userSettingsErrorMessage(cause));
      if (cause instanceof UserSettingsRequestError && cause.status === 409) {
        await load();
      } else if (cause instanceof UserSettingsRequestError && [401, 403].includes(cause.status)) {
        setSnapshot(null);
        setAccessStatus(cause.status);
        setFresh(false);
        clearPasswords();
      } else if (!(cause instanceof UserSettingsRequestError) || cause.status >= 500) {
        setFresh(false);
      }
      return false;
    } finally {
      working.current = false;
      setBusy("");
    }
  }

  function clearPasswords() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setPasswordError("");
    setPasswordMismatch(false);
  }

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || !name.trim()) return;
    await mutate("name", () => userSettingsRequest("/api/account", {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: user.version, name: name.trim() }),
    }), "Your name has been updated.");
  }

  async function savePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPasswordError("");
    setPasswordMismatch(false);
    if (newPassword.length < 12 || newPassword.length > 128) {
      setPasswordError("Your new password must contain 12 to 128 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("The new passwords do not match.");
      setPasswordMismatch(true);
      return;
    }
    await mutate("password", () => userSettingsRequest("/api/account/password", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ currentPassword, newPassword }),
    }), "Your password has been changed.", clearPasswords);
  }

  return <section className={styles.workspace} aria-labelledby={`${id}-heading`}>
    <header className={styles.header}>
      <div><h2 id={`${id}-heading`}>Your account</h2><p>Update your profile and keep your sign-in details secure.</p></div>
      <button type="button" className={styles.secondary} disabled={loading || !!busy} onClick={() => { setError(""); setNotice(""); clearPasswords(); void load(); }}>
        {loading ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}Reload account
      </button>
    </header>

    {snapshot?.readOnly && <div className={styles.warning} role="note"><ShieldCheck size={19} aria-hidden="true" /><div><strong>Account changes are unavailable here</strong><p>User management requires persistent VPS storage. This Vercel environment is read-only; use the dashboard on the persistent VPS to update your account, photo or password.</p></div></div>}
    {loadError && <div className={styles.error} role="alert">{loadError}{snapshot && <p>These details may be out of date. Reload successfully before making changes.</p>}</div>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {accessStatus === 401 && <Link className={styles.textLink} href="/login">Sign in to continue</Link>}
    {accessStatus === 403 && <p className={styles.muted}>Contact your administrator if you need access to account settings.</p>}
    {notice && <p className={styles.notice} role="status"><Check size={16} aria-hidden="true" />{notice}</p>}
    {loading && <p className={styles.loading} role="status"><LoaderCircle size={17} className={styles.spinner} aria-hidden="true" />Loading account…</p>}

    {snapshot && !user && <div className={styles.empty}><ShieldCheck size={28} aria-hidden="true" /><h3>Sign in to manage your account</h3><p>{snapshot.localDevelopment ? "There is no signed-in dashboard account in this local development session." : "Your profile will appear here once you sign in."}</p><Link href="/login" className={styles.primary}>Sign in</Link></div>}

    {user && <>
      {user.requirePasswordChange && <div className={styles.warning} role="note"><KeyRound size={20} aria-hidden="true" /><div><strong>Change your temporary password</strong><p>Your account requires a new password. Temporary passwords expire after 72 hours. <a className={styles.textLink} href={`#${id}-password`}>Set your own password below.</a></p></div></div>}
      <div className={styles.accountGrid}>
        <section className={styles.panel} aria-labelledby={`${id}-profile`}>
          <div className={styles.panelHeader}><div><h3 id={`${id}-profile`}>Profile</h3><p>Your name and photo appear in the dashboard.</p></div></div>
          <div className={styles.identity}><UserAvatar user={user} large /><div className={styles.person}><strong>{user.name || user.email}</strong><span>{user.email}</span><span className={styles.badge}>{userRoleLabel(user.role)}</span></div></div>
          <form className={styles.form} onSubmit={saveName} aria-busy={busy === "name"}>
            <fieldset className={styles.fieldset} disabled={disabled}>
              <legend className={styles.visuallyHidden}>Edit your name</legend>
              <label htmlFor={`${id}-name`}>Full name<input id={`${id}-name`} name="name" autoComplete="name" value={name} onChange={event => setName(event.target.value)} required /></label>
              <p className={styles.hint}>Your email is fixed for this account. An administrator manages your role.</p>
              <button className={styles.primary} type="submit" disabled={disabled || !name.trim() || name.trim() === user.name}>{busy === "name" ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />}{busy === "name" ? "Saving…" : "Save name"}</button>
            </fieldset>
          </form>
          <div className={styles.divider} />
          {nameDirty && <p className={styles.hint}>Save your name before updating the photo.</p>}
          {user.requirePasswordChange && <p className={styles.hint}>Change your temporary password before uploading a photo.</p>}
          <UserPhotoEditor key={user.id} user={user} disabled={disabled || nameDirty || user.requirePasswordChange}
            onUpload={file => mutate("photo", () => {
              const form = new FormData();
              form.append("photo", file);
              return userSettingsRequest(`/api/users/${encodeURIComponent(user.id)}/avatar`, { method: "POST", body: form });
            }, "Your profile photo has been updated.")}
            onRemove={() => mutate("photo", () => userSettingsRequest(`/api/users/${encodeURIComponent(user.id)}/avatar`, { method: "DELETE" }), "Your profile photo has been removed.")} />
          {busy === "photo" && <p className={styles.hint} role="status">Updating profile photo…</p>}
        </section>

        <section className={styles.panel} aria-labelledby={`${id}-security`}>
          <div className={styles.panelHeader}><div><h3 id={`${id}-security`}>Password</h3><p>Choose a strong password you do not use elsewhere.</p></div><KeyRound size={20} aria-hidden="true" /></div>
          <form id={`${id}-password`} className={styles.form} onSubmit={savePassword} aria-busy={busy === "password"}>
            <fieldset className={styles.fieldset} disabled={disabled}>
              <legend className={styles.visuallyHidden}>Change your password</legend>
              <input type="text" name="username" autoComplete="username" value={user.email} readOnly hidden />
              <label htmlFor={`${id}-current`}>Current password<input id={`${id}-current`} name="currentPassword" type="password" autoComplete="current-password" required value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
              <label htmlFor={`${id}-new`}>New password<input id={`${id}-new`} name="newPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={newPassword} aria-describedby={`${id}-password-hint${passwordError ? ` ${id}-password-error` : ""}`} onChange={event => { setNewPassword(event.target.value); setPasswordError(""); setPasswordMismatch(false); }} /></label>
              <p id={`${id}-password-hint`} className={styles.hint}>Use 12 to 128 characters. A longer, unique passphrase works well.</p>
              <label htmlFor={`${id}-confirm`}>Confirm new password<input id={`${id}-confirm`} name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={confirmPassword} aria-invalid={passwordMismatch} aria-describedby={passwordError ? `${id}-password-error` : undefined} onChange={event => { setConfirmPassword(event.target.value); setPasswordError(""); setPasswordMismatch(false); }} /></label>
              {passwordError && <p id={`${id}-password-error`} className={styles.errorText} role="alert">{passwordError}</p>}
            </fieldset>
            <div className={styles.actions}><button type="submit" className={styles.primary} disabled={disabled || !currentPassword || !newPassword || !confirmPassword}>{busy === "password" ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />}{busy === "password" ? "Changing password…" : "Change password"}</button><button type="button" className={styles.secondary} disabled={!!busy || (!currentPassword && !newPassword && !confirmPassword)} onClick={clearPasswords}>Clear fields</button></div>
          </form>
        </section>
      </div>
    </>}
  </section>;
}
