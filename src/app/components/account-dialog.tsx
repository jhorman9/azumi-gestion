"use client";

import { KeyRound } from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";
import styles from "./account-dialog.module.css";

type AccountProps = {
  id: string;
  name: string;
  self: boolean;
} & (
  | { mode: "profile"; email: string; role: string }
  | { mode: "password"; sidebar?: boolean }
);

export function AccountDialog(props: AccountProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const sidebar = props.mode === "password" && props.sidebar;
  const label =
    props.mode === "profile"
      ? "Editar"
      : sidebar
        ? "Cambiar mi clave"
        : "Cambiar clave";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    setError("");
    setSaving(true);
    try {
      const response = await fetch("/api/users/" + props.id, {
        method: "POST",
        body,
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        setError(result.error || "No se pudo guardar.");
        return;
      }
      window.location.replace(
        result.personal ? "/login?changed=1" : "/admin/users?updated=1",
      );
    } catch {
      setError("No se pudo confirmar el cambio. Revisa tu conexión.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className={
          sidebar ? "sidebar-link " + styles.trigger : "button-secondary"
        }
        aria-label={sidebar ? label : label + " · " + props.name}
      >
        {sidebar && <KeyRound size={18} aria-hidden="true" />}
        {label}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={heading}
        className={"void-confirmation-dialog " + styles.panel}
        onCancel={(event) => {
          if (saving) event.preventDefault();
        }}
        onClose={(event) => {
          event.currentTarget.querySelector("form")?.reset();
          setError("");
        }}
      >
        <form method="post" className="finance-form" onSubmit={save}>
          <input type="hidden" name="action" value={props.mode} />
          <div>
            <p className="eyebrow">
              {props.mode === "profile" ? "Editar usuario" : label}
            </p>
            <h2 id={heading}>{props.name}</h2>
          </div>
          {props.mode === "profile" ? (
            <>
              <label>
                Nombre
                <input
                  name="name"
                  defaultValue={props.name}
                  required
                  maxLength={120}
                />
              </label>
              <label>
                Correo electrónico
                <input
                  name="email"
                  type="email"
                  defaultValue={props.email}
                  required
                  maxLength={190}
                />
              </label>
              <label>
                Rol
                <select
                  name="role"
                  defaultValue={props.role}
                  disabled={props.self}
                >
                  <option value="admin">Administrador</option>
                  <option value="manager">Gerente</option>
                </select>
              </label>
              {props.self && (
                <input type="hidden" name="role" value={props.role} />
              )}
              <p>
                {props.self
                  ? "Otro administrador puede cambiar tu rol."
                  : "Cambiar el correo o el rol cerrará las sesiones de esta cuenta."}
              </p>
            </>
          ) : (
            <>
              {props.self && (
                <label>
                  Contraseña actual
                  <input
                    type="password"
                    name="current"
                    required
                    autoComplete="current-password"
                  />
                </label>
              )}
              <label>
                Nueva contraseña
                <input
                  type="password"
                  name="password"
                  required
                  minLength={12}
                  maxLength={72}
                  autoComplete="new-password"
                />
              </label>
              <label>
                Confirmar nueva contraseña
                <input
                  type="password"
                  name="confirmation"
                  required
                  minLength={12}
                  maxLength={72}
                  autoComplete="new-password"
                />
              </label>
              <p>
                Mínimo 12 caracteres y máximo 72 bytes. Al guardar se cerrarán
                todas las sesiones de esta cuenta.
              </p>
            </>
          )}
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="void-confirmation-dialog__actions">
            <button
              type="button"
              className="button-secondary"
              disabled={saving}
              onClick={() => dialog.current?.close()}
            >
              Cancelar
            </button>
            <button type="submit" disabled={saving}>
              {saving ? "Guardando…" : "Guardar cambios"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
