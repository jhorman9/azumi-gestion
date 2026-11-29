"use client";

import { useMemo, useState } from "react";
import { calculatePayrollLine, type PayrollLineInput } from "@/lib/payroll/calculate";
import { formatMoney, sumMoney } from "@/lib/finance/money";
import { isValidPayrollPaymentDate } from "@/lib/finance/dates";

export interface PayrollEmployeeOption {
  id: string;
  full_name: string;
  position: string | null;
  hourly_rate: string;
  hours_per_day: string;
  overtime_percent: string;
  educational_discount_percent: string;
  social_security_percent: string;
}

type PayrollLine = Omit<PayrollLineInput, "employeeId" | "employeeName">;

function defaultLine(employee: PayrollEmployeeOption): PayrollLine {
  return {
    hourlyRate: employee.hourly_rate,
    daysWorked: "13.00",
    hoursPerDay: employee.hours_per_day,
    overtimePercent: employee.overtime_percent,
    overtimeHours: "0.00",
    educationalPercent: employee.educational_discount_percent,
    socialSecurityPercent: employee.social_security_percent,
    otherDeductions: "0.00",
  };
}

export function PayrollBuilder({
  employees,
  defaultPeriodStart,
  defaultPeriodEnd,
  today,
}: {
  employees: PayrollEmployeeOption[];
  defaultPeriodStart: string;
  defaultPeriodEnd: string;
  today: string;
}) {
  const [periodStart, setPeriodStart] = useState(defaultPeriodStart);
  const [periodEnd, setPeriodEnd] = useState(defaultPeriodEnd);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [lines, setLines] = useState<Record<string, PayrollLine>>({});
  const [paymentMethod, setPaymentMethod] = useState("transfer");
  const [paymentDate, setPaymentDate] = useState(today);
  const [paymentReference, setPaymentReference] = useState("");
  const [savingStatus, setSavingStatus] = useState<"draft" | "paid" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [duplicateLink, setDuplicateLink] = useState<string | null>(null);
  const [includeOvertime, setIncludeOvertime] = useState(false);
  const [includeEducational, setIncludeEducational] = useState(false);
  const [includeSocialSecurity, setIncludeSocialSecurity] = useState(false);

  const calculated = useMemo(() => {
    return employees.flatMap((employee) => {
      if (excludedIds.includes(employee.id)) return [];
      const line = lines[employee.id] ?? defaultLine(employee);
      try {
        return [calculatePayrollLine({
          employeeId: employee.id,
          employeeName: employee.full_name,
          ...line,
          overtimeHours: includeOvertime ? line.overtimeHours : "0.00",
          overtimePercent: includeOvertime ? line.overtimePercent : "0.00",
          educationalPercent: includeEducational ? line.educationalPercent : "0.00",
          socialSecurityPercent: includeSocialSecurity ? line.socialSecurityPercent : "0.00",
        })];
      } catch {
        return [];
      }
    });
  }, [employees, excludedIds, includeEducational, includeOvertime, includeSocialSecurity, lines]);

  const totalRegular = sumMoney(calculated.map((line) => line.regularAmount));
  const totalOvertime = sumMoney(calculated.map((line) => line.overtimeAmount));
  const totalGross = sumMoney(calculated.map((line) => line.grossAmount));
  const totalEducational = sumMoney(calculated.map((line) => line.educationalAmount));
  const totalSocial = sumMoney(calculated.map((line) => line.socialSecurityAmount));
  const totalDeductions = sumMoney(calculated.map((line) => line.otherDeductions));
  const totalNet = sumMoney(calculated.map((line) => line.netAmount));

  function updateLine(employee: PayrollEmployeeOption, field: keyof PayrollLine, value: string) {
    setLines((current) => ({
      ...current,
      [employee.id]: { ...(current[employee.id] ?? defaultLine(employee)), [field]: value },
    }));
  }

  async function save(status: "draft" | "paid") {
    setSavingStatus(status);
    setMessage(null);
    setDuplicateLink(null);

    if (status === "paid" && !isValidPayrollPaymentDate(paymentDate, today)) {
      setMessage("Indica una fecha real de pago válida, no posterior a hoy.");
      setSavingStatus(null);
      return;
    }

    const payloadLines = calculated.map((line) => ({
      ...line,
      employeeId: line.employeeId,
    }));

    if (!payloadLines.length) {
      setMessage("Selecciona al menos un empleado y completa los datos válidos.");
      setSavingStatus(null);
      return;
    }
    if (payloadLines.length !== employees.filter((employee) => !excludedIds.includes(employee.id)).length) {
      setMessage("Revisa los importes de todos los colaboradores seleccionados antes de guardar.");
      setSavingStatus(null);
      return;
    }

    const response = await fetch("/api/finance/payroll", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        period_start: periodStart,
        period_end: periodEnd,
        status,
        payment_method: paymentMethod,
        payment_date: status === "paid" ? paymentDate : null,
        payment_reference: paymentReference,
        lines: payloadLines,
      }),
    });

    if (response.redirected) {
      window.location.href = response.url;
      return;
    }

    const data = await response.json().catch(() => null);
    setMessage(data?.error ?? "No fue posible guardar la nómina.");
    if (response.status === 409) {
      if (data?.conflict_type === "period" && typeof data.run_id === "string" && /^[1-9]\d*$/.test(data.run_id)) {
        setDuplicateLink(`/dashboard/payroll?${new URLSearchParams({ history_run: data.run_id }).toString()}#payroll-history`);
      } else if (data?.conflict_type === "date") {
        setDuplicateLink(`/dashboard/payroll?${new URLSearchParams({ payment_date: paymentDate }).toString()}#payroll-history`);
      }
    }
    setSavingStatus(null);
  }

  if (!employees.length) {
    return (
      <div className="empty-state">
        <p>Primero registra al menos un colaborador activo.</p>
      </div>
    );
  }

  return (
    <div className="payroll-builder">
      <section className="dashboard-card payroll-run-settings">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Nuevo periodo</p>
            <h2>Datos de pago</h2>
          </div>
        </div>
        <div className="payroll-settings-grid">
          <label>
            Período trabajado desde
            <input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} />
          </label>
          <label>
            Período trabajado hasta
            <input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} />
          </label>
          <label>
            Fecha real de pago
            <input
              type="date"
              max={today}
              value={paymentDate}
              onChange={(event) => setPaymentDate(event.target.value)}
            />
            <small className="field-hint">Se registra al pagar, no al guardar un borrador.</small>
          </label>
          <label>
            Forma de pago
            <select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
              <option value="cash">Efectivo</option>
              <option value="card">Tarjeta</option>
              <option value="transfer">Transferencia</option>
              <option value="yappy">Yappy</option>
              <option value="other">Otro</option>
            </select>
          </label>
          <label>
            Referencia
            <input
              value={paymentReference}
              onChange={(event) => setPaymentReference(event.target.value)}
              maxLength={120}
              placeholder="Opcional"
            />
          </label>
        </div>
        <p className="payroll-report-hint">
          Un colaborador solo puede tener una nómina pagada por cada quincena (1–15 o 16–fin de mes), aunque pagues otro día.
          Si el período abarca varias quincenas, se verifican todas.
          Revisa el período sugerido: corresponde a la fecha actual, no necesariamente a la quincena que vas a pagar.
        </p>
      </section>

      <section className="payroll-table-card dashboard-card">
        <div className="section-heading">
          <div>
            <p className="eyebrow">Cálculo automático</p>
            <h2>Colaboradores</h2>
          </div>
        </div>
        <div className="payroll-option-list" aria-label="Conceptos opcionales">
          <label className="payroll-option-toggle">
            <input
              type="checkbox"
              checked={includeOvertime}
              onChange={(event) => setIncludeOvertime(event.target.checked)}
            />
            <span>
              <strong>Agregar horas extras</strong>
              <small>Incluir recargo y horas adicionales</small>
            </span>
          </label>
          <label className="payroll-option-toggle">
            <input
              type="checkbox"
              checked={includeEducational}
              onChange={(event) => setIncludeEducational(event.target.checked)}
            />
            <span>
              <strong>Agregar descuento educativo</strong>
              <small>Aplicar el porcentaje configurado</small>
            </span>
          </label>
          <label className="payroll-option-toggle">
            <input
              type="checkbox"
              checked={includeSocialSecurity}
              onChange={(event) => setIncludeSocialSecurity(event.target.checked)}
            />
            <span>
              <strong>Agregar seguro social</strong>
              <small>Aplicar el porcentaje configurado</small>
            </span>
          </label>
        </div>
        <div className="payroll-table-scroll">
          <table className="payroll-table">
            <thead>
              <tr>
                <th>Incl.</th>
                <th>Colaborador</th>
                <th>Valor hora</th>
                <th>Días</th>
                <th>Horas/día</th>
                <th>Horas trabajadas</th>
                {includeOvertime ? (
                  <>
                    <th>% extra</th>
                    <th>Valor hora extra</th>
                    <th>Horas extra</th>
                  </>
                ) : null}
                <th>Salario base</th>
                {includeOvertime ? <th>Extras</th> : null}
                {includeEducational ? <th>Desc. educativo %</th> : null}
                {includeSocialSecurity ? <th>Seguro social %</th> : null}
                <th>Otras deducciones</th>
                <th>Pago neto</th>
              </tr>
            </thead>
            <tbody>
              {employees.map((employee) => {
                const line = lines[employee.id] ?? defaultLine(employee);
                const included = !excludedIds.includes(employee.id);
                const calculatedLine = calculated.find((item) => item.employeeId === employee.id);
                return (
                  <tr key={employee.id}>
                    <td>
                      <input
                        aria-label={`Incluir a ${employee.full_name}`}
                        type="checkbox"
                        checked={included}
                        onChange={(event) =>
                          setExcludedIds((current) =>
                            event.target.checked
                              ? current.filter((id) => id !== employee.id)
                              : [...current, employee.id],
                          )
                        }
                      />
                    </td>
                    <td>
                      <strong>{employee.full_name}</strong>
                      {employee.position ? <small>{employee.position}</small> : null}
                    </td>
                    <td><input className="payroll-number" type="number" min="0" step="0.01" value={line.hourlyRate} onChange={(event) => updateLine(employee, "hourlyRate", event.target.value)} /></td>
                    <td><input className="payroll-number" type="number" min="0" max="31" step="0.5" value={line.daysWorked} onChange={(event) => updateLine(employee, "daysWorked", event.target.value)} /></td>
                    <td><input className="payroll-number" type="number" min="0" max="24" step="0.5" value={line.hoursPerDay} onChange={(event) => updateLine(employee, "hoursPerDay", event.target.value)} /></td>
                    <td>{calculatedLine?.regularHours ?? "-"}</td>
                    {includeOvertime ? (
                      <>
                        <td><input className="payroll-number" type="number" min="0" max="999" step="0.01" value={line.overtimePercent} onChange={(event) => updateLine(employee, "overtimePercent", event.target.value)} /></td>
                        <td>{calculatedLine ? formatMoney(calculatedLine.overtimeHourlyRate) : "-"}</td>
                        <td><input className="payroll-number" type="number" min="0" step="0.5" value={line.overtimeHours} onChange={(event) => updateLine(employee, "overtimeHours", event.target.value)} /></td>
                      </>
                    ) : null}
                    <td>{calculatedLine ? formatMoney(calculatedLine.regularAmount) : "-"}</td>
                    {includeOvertime ? <td>{calculatedLine ? formatMoney(calculatedLine.overtimeAmount) : "-"}</td> : null}
                    {includeEducational ? <td><input className="payroll-number" type="number" min="0" max="100" step="0.01" value={line.educationalPercent} onChange={(event) => updateLine(employee, "educationalPercent", event.target.value)} /></td> : null}
                    {includeSocialSecurity ? <td><input className="payroll-number" type="number" min="0" max="100" step="0.01" value={line.socialSecurityPercent} onChange={(event) => updateLine(employee, "socialSecurityPercent", event.target.value)} /></td> : null}
                    <td><input className="payroll-number" type="number" min="0" step="0.01" value={line.otherDeductions} onChange={(event) => updateLine(employee, "otherDeductions", event.target.value)} /></td>
                    <td><strong>{calculatedLine ? formatMoney(calculatedLine.netAmount) : "-"}</strong></td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={includeOvertime ? 9 : 6}>TOTAL NOMINA</td>
                <td>{formatMoney(totalRegular)}</td>
                {includeOvertime ? <td>{formatMoney(totalOvertime)}</td> : null}
                {includeEducational ? <td>{formatMoney(totalEducational)}</td> : null}
                {includeSocialSecurity ? <td>{formatMoney(totalSocial)}</td> : null}
                <td>{formatMoney(totalDeductions)}</td>
                <td><strong>{formatMoney(totalNet)}</strong></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {message ? <p className="form-error">{message}</p> : null}
      {duplicateLink ? (
        <a href={duplicateLink}>
          Ver pago existente en el historial
        </a>
      ) : null}
      <div className="payroll-actions">
        <button type="button" className="button-secondary" disabled={savingStatus !== null} onClick={() => save("draft")}>
          Guardar borrador
        </button>
        <button type="button" disabled={savingStatus !== null} onClick={() => save("paid")}>
          Guardar y pagar
        </button>
      </div>
    </div>
  );
}
