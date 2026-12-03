"use client";

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, Copy, KeyRound, LoaderCircle, Pencil, Plus, RefreshCw, Search, ShieldCheck, Trash2, Users, X } from "lucide-react";
import { UserAvatar, UserPhotoEditor, UserSettingsRequestError, userRoleLabel, userSettingsErrorMessage, userSettingsRequest, type PublicUser } from "./account-settings";
import styles from "./user-settings.module.css";

type Role = { id: PublicUser["role"]; label: string; description: string; sections: string[] };
type UsersSnapshot = { users: PublicUser[]; currentUserId: string; roles: Role[]; readOnly: boolean };
type CredentialResult = { user: PublicUser; temporaryPassword: string };
type Handoff = { userId: string; email: string; password: string };
type EditUser = Pick<PublicUser, "id" | "name" | "role" | "active" | "version">;
type PendingAction = { kind: "delete" | "reset"; user: PublicUser };

function RoleDescription({ role }: { role?: Role }) {
  if (!role) return null;
  return <p className={styles.hint}>{role.description}{role.sections.length > 0 && <span className={styles.roleSections}>Sections: {role.sections.join(", ")}</span>}</p>;
}

function ActionDialog({ action, busy, error, onCancel, onConfirm }: {
  action: PendingAction;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const deleting = action.kind === "delete";
  return <dialog ref={dialog} className={styles.dialog} aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} aria-busy={busy}
    onCancel={event => { event.preventDefault(); if (!busy) onCancel(); }}>
    <h3 id={`${id}-title`}>{deleting ? "Delete this account?" : "Reset this password?"}</h3>
    <p className={styles.dialogIdentity}>{action.user.name || action.user.email}<span>{action.user.email}</span></p>
    <p id={`${id}-description`}>{deleting ? "This permanently removes their dashboard account and sign-in access. This action cannot be undone."
      : "Their current password will be replaced with a generated temporary password. Share it privately; it expires after 72 hours and must be changed at the next login."}</p>
    {error && <p className={styles.error} role="alert">{error}</p>}
    <div className={styles.dialogActions}>
      <button type="button" className={styles.secondary} autoFocus disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="button" className={deleting ? styles.danger : styles.primary} disabled={busy} onClick={onConfirm}>
        {busy && <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" />}{busy ? (deleting ? "Deleting…" : "Resetting…") : (deleting ? "Delete account" : "Reset password")}
      </button>
    </div>
  </dialog>;
}

export function UserManagement() {
  const id = useId();
  const [snapshot, setSnapshot] = useState<UsersSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [fresh, setFresh] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [accessStatus, setAccessStatus] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState<PublicUser["role"] | "">("");
  const [edit, setEdit] = useState<EditUser | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const working = useRef(false);
  const handoffPanel = useRef<HTMLElement>(null);
  const editNameInput = useRef<HTMLInputElement>(null);
  const createNameInput = useRef<HTMLInputElement>(null);
  const editId = edit?.id;

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setFresh(false);
    setLoadError("");
    try {
      const next = await userSettingsRequest<UsersSnapshot>("/api/users", { signal });
      if (signal?.aborted) return false;
      setSnapshot(next);
      setAccessStatus(null);
      setFresh(true);
      return true;
    } catch (cause) {
      if (signal?.aborted) return false;
      setLoadError(userSettingsErrorMessage(cause));
      if (cause instanceof UserSettingsRequestError && [401, 403].includes(cause.status)) {
        setSnapshot(null);
        setAccessStatus(cause.status);
        setHandoff(null);
        setEdit(null);
        setShowCreate(false);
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
  useEffect(() => { if (handoff) handoffPanel.current?.focus(); }, [handoff]);
  useEffect(() => { if (editId) editNameInput.current?.focus(); }, [editId]);
  useEffect(() => { if (showCreate) createNameInput.current?.focus(); }, [showCreate]);

  const disabled = loading || !!busy || !fresh || !snapshot || snapshot.readOnly;
  const selectedUser = snapshot?.users.find(user => user.id === edit?.id);
  const editDirty = !!edit && !!selectedUser && (edit.name.trim() !== selectedUser.name || edit.role !== selectedUser.role || edit.active !== selectedUser.active);
  const filtered = snapshot?.users.filter(user => `${user.name} ${user.email} ${user.role} ${userRoleLabel(user.role)} ${snapshot.roles.find(role => role.id === user.role)?.label ?? ""}`.toLowerCase().includes(query.trim().toLowerCase())) ?? [];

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
        setPending(null);
        setEdit(null);
        await load();
      } else if (cause instanceof UserSettingsRequestError && [401, 403].includes(cause.status)) {
        setSnapshot(null);
        setAccessStatus(cause.status);
        setFresh(false);
        setHandoff(null);
        setPending(null);
        setEdit(null);
        setShowCreate(false);
      } else if (!(cause instanceof UserSettingsRequestError) || cause.status >= 500) {
        setFresh(false);
        setPending(null);
      }
      return false;
    } finally {
      working.current = false;
      setBusy("");
    }
  }

  function showPassword(result: CredentialResult) {
    setHandoff({ userId: result.user.id, email: result.user.email, password: result.temporaryPassword });
    setCopyStatus("");
  }

  async function createUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newRole || !newName.trim() || !newEmail.trim() || handoff) return;
    await mutate("create", async () => {
      const result = await userSettingsRequest<CredentialResult>("/api/users", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: newEmail.trim(), name: newName.trim(), role: newRole }),
      });
      showPassword(result);
    }, "Account created. Share the temporary password privately.", () => {
      setShowCreate(false);
      setNewName("");
      setNewEmail("");
      setNewRole("");
    });
  }

  async function saveUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit || !snapshot || !edit.name.trim() || (edit.id === snapshot.currentUserId && !edit.active)) return;
    await mutate("edit", async () => {
      const result = await userSettingsRequest<{ user: PublicUser }>(`/api/users/${encodeURIComponent(edit.id)}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: edit.version, name: edit.name.trim(), role: edit.role, active: edit.active }),
      });
      const user = result.user;
      setEdit({ id: user.id, name: user.name, role: user.role, active: user.active, version: user.version });
    }, "Account details have been updated.");
  }

  async function confirmAction() {
    if (!pending || !snapshot) return;
    const { user, kind } = pending;
    if (kind === "delete" && user.id === snapshot.currentUserId) return;
    if (kind === "reset" && handoff) return;
    await mutate(kind, async () => {
      const endpoint = `/api/users/${encodeURIComponent(user.id)}`;
      const init = { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version: user.version }) };
      if (kind === "reset") {
        const result = await userSettingsRequest<CredentialResult>(`${endpoint}/reset-password`, { ...init, method: "POST" });
        showPassword(result);
      } else {
        await userSettingsRequest(`${endpoint}`, { ...init, method: "DELETE" });
        if (handoff?.userId === user.id) setHandoff(null);
      }
    }, kind === "delete" ? "Account deleted." : "Password reset. Share the temporary password privately.", () => {
      setPending(null);
      if (edit?.id === user.id) setEdit(null);
    });
  }

  async function copyPassword() {
    if (!handoff) return;
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(handoff.password);
      setCopyStatus("Password copied. Share it only through a private channel.");
    } catch {
      setCopyStatus("Copy is unavailable. Select the displayed password and copy it manually.");
    }
  }

  return <section className={styles.workspace} aria-labelledby={`${id}-heading`}>
    <header className={styles.header}>
      <div><h2 id={`${id}-heading`}>Team access</h2><p>Manage dashboard accounts, roles and sign-in access.</p></div>
      <div className={styles.actions}>
        <button type="button" className={styles.secondary} disabled={loading || !!busy} onClick={() => { setError(""); setNotice(""); void load().then(loaded => { if (loaded) setEdit(null); }); }}>{loading ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <RefreshCw size={15} aria-hidden="true" />}Reload users</button>
        <button type="button" className={styles.primary} disabled={disabled || !!handoff} aria-expanded={showCreate} aria-controls={`${id}-create`} onClick={() => { setShowCreate(value => !value); setEdit(null); setError(""); }}><Plus size={16} aria-hidden="true" />Add user</button>
      </div>
    </header>

    {snapshot?.readOnly && <div className={styles.warning} role="note"><ShieldCheck size={19} aria-hidden="true" /><div><strong>User management is unavailable here</strong><p>Account changes require persistent VPS storage. This Vercel environment is read-only; use the dashboard on the persistent VPS to manage users and passwords.</p></div></div>}
    {loadError && <div className={styles.error} role="alert">{loadError}{snapshot && <p>This list may be out of date. Reload successfully before making changes.</p>}</div>}
    {error && !pending && <p className={styles.error} role="alert">{error}</p>}
    {accessStatus === 401 && <Link className={styles.textLink} href="/login">Sign in to continue</Link>}
    {accessStatus === 403 && <div className={styles.empty}><ShieldCheck size={28} aria-hidden="true" /><h3>Administrator access required</h3><p>Contact your administrator if you need to manage dashboard users.</p></div>}
    {notice && <p className={styles.notice} role="status"><Check size={16} aria-hidden="true" />{notice}</p>}
    {loading && <p className={styles.loading} role="status"><LoaderCircle size={17} className={styles.spinner} aria-hidden="true" />Loading users…</p>}

    {handoff && <section ref={handoffPanel} className={styles.handoff} tabIndex={-1} aria-labelledby={`${id}-handoff`}>
      <div className={styles.panelHeader}><div><h3 id={`${id}-handoff`}><KeyRound size={18} aria-hidden="true" />Private password handoff</h3><p>Temporary password for <strong>{handoff.email}</strong></p></div></div>
      <p>Share this password privately. It expires after 72 hours and must be changed at the next login. You cannot retrieve it again after clearing this panel or leaving this page.</p>
      <code className={styles.temporaryPassword} tabIndex={0} aria-label={`Temporary password for ${handoff.email}`}>{handoff.password}</code>
      <div className={styles.actions}><button type="button" className={styles.primary} onClick={() => void copyPassword()}><Copy size={15} aria-hidden="true" />Copy password</button><button type="button" className={styles.secondary} onClick={() => { setHandoff(null); setCopyStatus(""); }}><X size={15} aria-hidden="true" />Clear password</button></div>
      {copyStatus && <p className={styles.hint} role="status">{copyStatus}</p>}
      <p className={styles.hint}>Clear this panel after handing it off to enable another account creation or password reset. Clearing the panel does not clear your clipboard.</p>
    </section>}

    {snapshot && <>
      {showCreate && <section id={`${id}-create`} className={styles.panel} aria-labelledby={`${id}-create-heading`}>
        <div className={styles.panelHeader}><div><h3 id={`${id}-create-heading`}>Create an account</h3><p>A temporary password will be generated for a private handoff.</p></div><button type="button" className={styles.secondary} disabled={!!busy} onClick={() => setShowCreate(false)}>Cancel</button></div>
        <form className={styles.form} onSubmit={createUser} aria-busy={busy === "create"}>
          <fieldset className={styles.fieldset} disabled={disabled || !!handoff}>
            <legend className={styles.visuallyHidden}>New account details</legend>
            <div className={styles.formGrid}>
              <label htmlFor={`${id}-new-name`}>Full name<input ref={createNameInput} id={`${id}-new-name`} name="name" autoComplete="off" required value={newName} onChange={event => setNewName(event.target.value)} /></label>
              <label htmlFor={`${id}-new-email`}>Email address<input id={`${id}-new-email`} name="email" type="email" autoComplete="off" autoCapitalize="none" spellCheck={false} required value={newEmail} onChange={event => setNewEmail(event.target.value)} /></label>
              <label htmlFor={`${id}-new-role`}>Role<select id={`${id}-new-role`} required value={newRole} aria-describedby={`${id}-new-role-hint`} onChange={event => setNewRole(event.target.value as PublicUser["role"] | "")}><option value="">Choose a role</option>{snapshot.roles.map(role => <option key={role.id} value={role.id}>{role.label}</option>)}</select></label>
            </div>
            <div id={`${id}-new-role-hint`}><RoleDescription role={snapshot.roles.find(role => role.id === newRole)} /></div>
            <button type="submit" className={styles.primary} disabled={disabled || !!handoff || !newName.trim() || !newEmail.trim() || !newRole}>{busy === "create" ? <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />}{busy === "create" ? "Creating…" : "Create account"}</button>
          </fieldset>
        </form>
      </section>}

      {edit && selectedUser && <section className={styles.panel} aria-labelledby={`${id}-edit-heading`}>
        <div className={styles.panelHeader}><div><h3 id={`${id}-edit-heading`}>Edit account</h3><p>{selectedUser.email}</p></div><button type="button" className={styles.secondary} disabled={!!busy} onClick={() => setEdit(null)}>Cancel editing</button></div>
        <div className={styles.editGrid}>
          <form className={styles.form} onSubmit={saveUser} aria-busy={busy === "edit"}>
            <fieldset className={styles.fieldset} disabled={disabled}>
              <legend className={styles.visuallyHidden}>Edit account details</legend>
              <label htmlFor={`${id}-edit-name`}>Full name<input ref={editNameInput} id={`${id}-edit-name`} name="name" autoComplete="off" required value={edit.name} onChange={event => setEdit({ ...edit, name: event.target.value })} /></label>
              <label htmlFor={`${id}-edit-role`}>Role<select id={`${id}-edit-role`} value={edit.role} aria-describedby={`${id}-edit-role-hint`} onChange={event => setEdit({ ...edit, role: event.target.value as PublicUser["role"] })}>{snapshot.roles.map(role => <option key={role.id} value={role.id}>{role.label}</option>)}</select></label>
              <div id={`${id}-edit-role-hint`}><RoleDescription role={snapshot.roles.find(role => role.id === edit.role)} /></div>
              <label className={styles.checkboxLabel}><input type="checkbox" checked={edit.active} disabled={disabled || edit.id === snapshot.currentUserId} onChange={event => setEdit({ ...edit, active: event.target.checked })} aria-describedby={`${id}-active-hint`} />Account is active</label>
              <p id={`${id}-active-hint`} className={styles.hint}>{edit.id === snapshot.currentUserId ? "You cannot deactivate your own account." : "Inactive accounts cannot sign in. Deactivate an account to revoke access without deleting it."}</p>
              <button type="submit" className={styles.primary} disabled={disabled || !edit.name.trim() || !editDirty}>{busy === "edit" && <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" />}{busy === "edit" ? "Saving…" : "Save changes"}</button>
            </fieldset>
          </form>
          <div className={styles.editPhoto}><UserAvatar user={selectedUser} large />{editDirty && <p className={styles.hint}>Save your account details before updating the photo.</p>}<UserPhotoEditor key={selectedUser.id} user={selectedUser} disabled={disabled || editDirty}
            onUpload={file => mutate("photo", async () => {
              const form = new FormData();
              form.append("photo", file);
              const result = await userSettingsRequest<{ user: PublicUser }>(`/api/users/${encodeURIComponent(selectedUser.id)}/avatar`, { method: "POST", body: form });
              const user = result.user;
              setEdit({ id: user.id, name: user.name, role: user.role, active: user.active, version: user.version });
            }, "Profile photo has been updated.")}
            onRemove={() => mutate("photo", async () => {
              const result = await userSettingsRequest<{ user: PublicUser }>(`/api/users/${encodeURIComponent(selectedUser.id)}/avatar`, { method: "DELETE" });
              const user = result.user;
              setEdit({ id: user.id, name: user.name, role: user.role, active: user.active, version: user.version });
            }, "Profile photo has been removed.")} />
            {busy === "photo" && <p className={styles.hint} role="status">Updating profile photo…</p>}
          </div>
        </div>
        <p className={styles.hint}>Email: {selectedUser.email} · Account revision {selectedUser.version}</p>
      </section>}

      <section className={`${styles.panel} ${styles.roster}`} aria-labelledby={`${id}-users`}>
        <div className={styles.rosterHeader}><div><h3 id={`${id}-users`}>Dashboard users <span className={styles.count}>{snapshot.users.length}</span></h3><p>Account access is separate from employee records in source Sheets.</p></div>
          <label className={styles.search}><span className={styles.visuallyHidden}>Search users by name, email or role</span><Search size={16} aria-hidden="true" /><input type="search" value={query} placeholder="Search users…" onChange={event => setQuery(event.target.value)} /></label>
        </div>
        {snapshot.users.length === 0 ? <div className={styles.empty}><Users size={28} aria-hidden="true" /><h3>No dashboard users yet</h3><p>Add an account to give a team member dashboard access.</p></div>
          : filtered.length === 0 ? <div className={styles.empty}><Search size={28} aria-hidden="true" /><h3>No matching users</h3><p>Try another name, email or role.</p><button type="button" className={styles.secondary} onClick={() => setQuery("")}>Clear search</button></div>
            : <div className={styles.tableScroll}><table className={styles.userTable} role="table">
              <caption className={styles.visuallyHidden}>Dashboard users, roles, access status and account actions</caption>
              <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Person</th><th scope="col" role="columnheader">Role</th><th scope="col" role="columnheader">Access</th><th scope="col" role="columnheader">Actions</th></tr></thead>
              <tbody role="rowgroup">{filtered.map(user => {
                const self = user.id === snapshot.currentUserId;
                return <tr key={user.id} role="row">
                  <td role="cell"><div className={styles.identity}><UserAvatar user={user} /><div className={styles.person}><strong>{user.name || user.email}{self && <span className={styles.selfTag}>You</span>}</strong><span>{user.email}</span></div></div></td>
                  <td role="cell" data-label="Role"><span className={styles.badge}>{snapshot.roles.find(role => role.id === user.role)?.label || userRoleLabel(user.role)}</span></td>
                  <td role="cell" data-label="Access"><div className={styles.statusStack}><span className={user.active ? styles.activeBadge : styles.inactiveBadge}>{user.active ? "Active" : "Inactive"}</span>{user.requirePasswordChange && <span className={styles.passwordBadge}>Password change required</span>}</div></td>
                  <td role="cell" data-label="Actions"><div className={styles.rowActions}>
                    <button type="button" className={styles.secondary} disabled={disabled} aria-label={`Edit ${user.email}`} onClick={() => { setShowCreate(false); setEdit({ id: user.id, name: user.name, role: user.role, active: user.active, version: user.version }); setError(""); }}><Pencil size={14} aria-hidden="true" />Edit</button>
                    <button type="button" className={styles.secondary} disabled={disabled || !!handoff || self} title={self ? "Change your password in Account settings" : undefined} aria-label={`Reset password for ${user.email}`} onClick={() => { setPending({ kind: "reset", user }); setError(""); }}><KeyRound size={14} aria-hidden="true" />Reset password</button>
                    <button type="button" className={styles.dangerOutline} disabled={disabled || self} aria-label={self ? "You cannot delete your own account" : `Delete ${user.email}`} title={self ? "You cannot delete your own account" : undefined} onClick={() => { setPending({ kind: "delete", user }); setError(""); }}><Trash2 size={14} aria-hidden="true" />Delete</button>
                  </div></td>
                </tr>;
              })}</tbody>
            </table></div>}
      </section>

      {snapshot.roles.length > 0 && <details className={styles.panel}><summary className={styles.rolesSummary}><ShieldCheck size={17} aria-hidden="true" />Role permissions</summary><div className={styles.rolesGrid}>{snapshot.roles.map(role => <div key={role.id}><h3>{role.label}</h3><RoleDescription role={role} /></div>)}</div></details>}
    </>}
    {pending && <ActionDialog action={pending} busy={!!busy} error={error} onCancel={() => { if (!busy) { setPending(null); setError(""); } }} onConfirm={() => void confirmAction()} />}
  </section>;
}
