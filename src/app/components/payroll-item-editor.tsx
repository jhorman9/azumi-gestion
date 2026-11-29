"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { calculatePayrollLine, type PayrollLineInput } from "@/lib/payroll/calculate";
import { formatMoney } from "@/lib/finance/money";

type Field = Exclude<keyof PayrollLineInput, "employeeId" | "employeeName">;
const fields: { name: Field; label: string; max: string }[] = [
  { name: "hourlyRate", label: "Valor por hora", max: "9999999999.99" },
  { name: "daysWorked", label: "Días trabajados", max: "999.99" },
  { name: "hoursPerDay", label: "Horas por día", max: "999.99" },
  { name: "overtimeHours", label: "Horas extra", max: "99999.99" },
  { name: "overtimePercent", label: "Recargo horas extra (%)", max: "999.99" },
  { name: "educationalPercent", label: "Descuento educativo (%)", max: "999.99" },
  { name: "socialSecurityPercent", label: "Seguro social (%)", max: "999.99" },
  { name: "otherDeductions", label: "Otros descuentos", max: "9999999999.99" },
];

export function PayrollItemEditor({ runId, version, item }: {
  runId: string;
  version: string;
  item: PayrollLineInput;
}) {
  const [values, setValues] = useState(item);
  const [editVersion, setEditVersion] = useState(version);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const router = useRouter();
  let net: string | null = null;
  try {
    net = calculatePayrollLine(values).netAmount;
  } catch {
    // An incomplete or invalid field cannot produce a preview.
  }
  return (
    <details className="payroll-date-edit">
      <summary>{item.employeeName} · Editar importes</summary>
      <form action={`/api/finance/payroll/${runId}/items/${item.employeeId}`} method="post"
        onSubmit={async (event) => {
          event.preventDefault();
          setMessage(null);
          setSaving(true);
          try {
            const response = await fetch(event.currentTarget.action, {
              method: "POST",
              headers: { Accept: "application/json" },
              body: new FormData(event.currentTarget),
            });
            const data = await response.json();
            if (!response.ok) {
              setMessage(data.error ?? "No fue posible guardar la corrección.");
              return;
            }
            router.push("/dashboard/payroll?created=payroll-edit#payroll-history");
            router.refresh();
          } catch (error) {
            console.error("Payroll correction request failed.", error);
            setMessage("No fue posible guardar la corrección. Revisa tu conexión.");
          } finally {
            setSaving(false);
          }
        }}>
        <input type="hidden" name="version" value={editVersion} />
        <div className="payroll-settings-grid">
          {fields.map((field) => (
            <label key={field.name}>
              {field.label}
              <input type="number" name={field.name} min="0" max={field.max} step="0.01" required
                value={values[field.name]}
                onChange={(event) => setValues((current) => ({ ...current, [field.name]: event.target.value }))} />
            </label>
          ))}
          <label>
            Motivo de la corrección
            <input name="reason" maxLength={500} required />
          </label>
        </div>
        <p>{net === null ? "Revisa los importes y descuentos." : `Neto recalculado: ${formatMoney(net)}`}</p>
        {message ? <p className="form-error" role="alert">{message}</p> : null}
        {editVersion !== version ? (
          <p className="form-error">
            La nómina cambió. <button type="button" onClick={() => {
              setValues(item);
              setEditVersion(version);
              setMessage(null);
            }}>Cargar valores actuales</button>
          </p>
        ) : null}
        <button type="submit" disabled={net === null || saving || editVersion !== version}>
          {saving ? "Guardando..." : "Guardar corrección"}
        </button>
      </form>
    </details>
  );
}
