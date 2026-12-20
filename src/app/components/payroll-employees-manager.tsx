"use client";

import { useSyncExternalStore, useState, type FormEvent } from "react";
import {
  PayrollBuilder,
  type PayrollEmployeeOption,
} from "@/app/components/payroll-builder";

const subscribe = () => () => {};

export function PayrollEmployeesManager({
  initialEmployees,
  defaultPeriodStart,
  defaultPeriodEnd,
  today,
}: {
  initialEmployees: PayrollEmployeeOption[];
  defaultPeriodStart: string;
  defaultPeriodEnd: string;
  today: string;
}) {
  const [employees, setEmployees] = useState(initialEmployees);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);

  if (!mounted) {
    return (
      <section className="dashboard-card payroll-employee-form" aria-busy="true">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Directorio</p>
            <h2>Nuevo colaborador</h2>
          </div>
        </div>
        <p className="field-hint">Preparando el formulario...</p>
      </section>
    );
  }

  async function registerEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    setError(null);

    const form = event.currentTarget;
    const formData = new FormData(form);
    const response = await fetch("/api/finance/payroll/employees", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        full_name: formData.get("full_name"),
        position: formData.get("position"),
        hourly_rate: formData.get("hourly_rate"),
        hours_per_day: formData.get("hours_per_day"),
        overtime_percent: formData.get("overtime_percent"),
        educational_percent: formData.get("educational_percent"),
        social_percent: formData.get("social_percent"),
      }),
    });

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      setError(data?.error ?? "No fue posible registrar el colaborador.");
      setSaving(false);
      return;
    }

    setEmployees((current) => [
      ...current,
      {
        id: String(data.employee.id),
        full_name: data.employee.full_name,
        position: data.employee.position,
        hourly_rate: data.employee.hourly_rate,
        hours_per_day: data.employee.hours_per_day,
        overtime_percent: data.employee.overtime_percent,
        educational_discount_percent: data.employee.educational_discount_percent,
        social_security_percent: data.employee.social_security_percent,
      },
    ].sort((a, b) => a.full_name.localeCompare(b.full_name, "es")));

    form.reset();
    const hoursInput = form.elements.namedItem("hours_per_day") as HTMLInputElement;
    const overtimeInput = form.elements.namedItem("overtime_percent") as HTMLInputElement;
    const educationalInput = form.elements.namedItem("educational_percent") as HTMLInputElement;
    const socialInput = form.elements.namedItem("social_percent") as HTMLInputElement;
    hoursInput.value = "8";
    overtimeInput.value = "25";
    educationalInput.value = "1.25";
    socialInput.value = "9.75";

    setMessage("Colaborador registrado correctamente.");
    setSaving(false);
  }

  return (
    <>
      <section className="dashboard-card payroll-employee-form">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Directorio</p>
            <h2>Nuevo colaborador</h2>
          </div>
        </div>
        <form onSubmit={registerEmployee}>
          <div className="payroll-settings-grid">
            <label>
              Nombre completo
              <input name="full_name" required maxLength={190} />
            </label>
            <label>
              Cargo
              <input name="position" maxLength={120} />
            </label>
            <label>
              Valor hora
              <input name="hourly_rate" required type="number" min="0" step="0.01" />
            </label>
            <label>
              Horas por día
              <input name="hours_per_day" type="number" min="0.5" max="24" step="0.5" defaultValue="8" />
            </label>
          </div>
          <details className="payroll-optional-settings">
            <summary>Agregar valores opcionales</summary>
            <div className="payroll-settings-grid">
              <label>
                % hora extra
                <input name="overtime_percent" type="number" min="0" max="999" step="0.01" defaultValue="25" />
              </label>
              <label>
                Descuento educativo %
                <input name="educational_percent" type="number" min="0" max="100" step="0.01" defaultValue="1.25" />
              </label>
              <label>
                Seguro social %
                <input name="social_percent" type="number" min="0" max="100" step="0.01" defaultValue="9.75" />
              </label>
            </div>
          </details>
          {message ? <p className="success-message payroll-inline-message">{message}</p> : null}
          {error ? <p className="form-error payroll-inline-message">{error}</p> : null}
          <div className="payroll-actions">
            <button type="submit" disabled={saving}>
              {saving ? "Registrando..." : "Registrar colaborador"}
            </button>
          </div>
        </form>
      </section>

      <PayrollBuilder
        employees={employees}
        defaultPeriodStart={defaultPeriodStart}
        defaultPeriodEnd={defaultPeriodEnd}
        today={today}
      />
    </>
  );
}
