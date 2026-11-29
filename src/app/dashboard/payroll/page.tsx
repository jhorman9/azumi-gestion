import Link from "next/link";
import { connection } from "next/server";
import type { RowDataPacket } from "mysql2";
import { AuditLabel } from "@/app/components/audit-label";
import { ManagerNav } from "@/app/components/manager-nav";
import type { PayrollEmployeeOption } from "@/app/components/payroll-builder";
import { PayrollEmployeesManager } from "@/app/components/payroll-employees-manager";
import { PayrollItemEditor } from "@/app/components/payroll-item-editor";
import { requirePermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { businessYearRange, formatDateTimeInPanama, isValidBusinessDate, todayInPanama } from "@/lib/finance/dates";
import { formatMoney } from "@/lib/finance/money";
import { getPayrollEmployeeTotals, getPayrollPaidTotal, payrollHistoryFilter } from "@/lib/payroll/report";

export const instant = false;

interface EmployeeRow extends RowDataPacket {
  id: string | number;
  full_name: string;
  position: string | null;
  hourly_rate: string;
  hours_per_day: string;
  overtime_percent: string;
  educational_discount_percent: string;
  social_security_percent: string;
}

interface PayrollRunRow extends RowDataPacket {
  id: string | number;
  period_start: string;
  period_end: string;
  status: "draft" | "paid" | "void";
  payment_method: string;
  payment_reference: string | null;
  payment_date: string | null;
  gross_amount: string;
  educational_discount_amount: string;
  social_security_amount: string;
  other_deductions_amount: string;
  net_amount: string;
  paid_at: string | null;
  voided_at: string | null;
  created_at: string;
  last_action: string | null;
  last_actor_name: string | null;
  last_action_at: string | null;
  employee_count: number | string;
  version: string;
}

interface PayrollItemRow extends RowDataPacket {
  payroll_run_id: string | number;
  employee_id: string | number;
  employee_name: string;
  hourly_rate: string;
  days_worked: string;
  hours_per_day: string;
  overtime_percent: string;
  overtime_hours: string;
  educational_discount_percent: string;
  social_security_percent: string;
  other_deductions: string;
  net_amount: string;
}

interface PayrollPageProps {
  searchParams: Promise<{
    created?: string | string[];
    error?: string | string[];
    payment_date?: string | string[];
    from?: string | string[];
    to?: string | string[];
    employee?: string | string[];
    history_run?: string | string[];
    page?: string | string[];
  }>;
}

interface CountRow extends RowDataPacket {
  total: number | string;
}

interface EmployeeFilterRow extends RowDataPacket {
  id: string | number;
  full_name: string;
  is_active: number;
}

interface DuplicateRow extends RowDataPacket {
  employee_id: string | number;
  full_name: string;
  payment_date: string;
  total: number | string;
}

interface PeriodDuplicateRow extends RowDataPacket {
  employee_id: string | number;
  full_name: string;
  first_id: string | number;
  second_id: string | number;
  first_start: string;
  first_end: string;
  second_start: string;
  second_end: string;
}

const pageSize = 30;

function firstValue(value?: string | string[]): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const paymentLabels: Record<string, string> = {
  cash: "Efectivo",
  card: "Tarjeta",
  transfer: "Transferencia",
  yappy: "Yappy",
  other: "Otro",
};

function defaultPeriod(today: string) {
  const [year, month, day] = today.split("-").map(Number);
  if (day <= 15) {
    return {
      start: `${year}-${String(month).padStart(2, "0")}-01`,
      end: `${year}-${String(month).padStart(2, "0")}-15`,
    };
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${year}-${String(month).padStart(2, "0")}-16`,
    end: `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`,
  };
}

export default async function PayrollPage({ searchParams }: PayrollPageProps) {
  await connection();
  const user = await requirePermission("finance:read");
  const params = await searchParams;
  const today = todayInPanama();
  const period = defaultPeriod(today);
  const pool = getDbPool();
  const paymentDate = firstValue(params.payment_date) ?? "";
  const start = firstValue(params.from) ?? "";
  const end = firstValue(params.to) ?? "";
  const employeeId = firstValue(params.employee) ?? "";
  const historyRun = firstValue(params.history_run) ?? "";
  const invalidFilter =
    Boolean(paymentDate && !isValidBusinessDate(paymentDate)) ||
    Boolean(start && !isValidBusinessDate(start)) ||
    Boolean(end && !isValidBusinessDate(end)) ||
    Boolean(start && end && start > end) ||
    Boolean(employeeId && !/^[1-9]\d{0,19}$/.test(employeeId)) ||
    Boolean(historyRun && !/^[1-9]\d{0,19}$/.test(historyRun));
  const filter = { paymentDate, start, end, employeeId, runId: historyRun, invalid: invalidFilter };
  const allEmployeesFilter = { ...filter, employeeId: "" };
  const { where: whereClause, values: filterValues } = payrollHistoryFilter(filter);
  const year = today.slice(0, 4);

  const [employeeRows, filterEmployeeRows, countRows, allPaid, selectedPaid, employeeTotals, yearPaid, missingDateRows, duplicateRows, periodDuplicateRows] = await Promise.all([
    pool.execute<EmployeeRow[]>(
      `SELECT id, full_name, position, hourly_rate, hours_per_day,
              overtime_percent, educational_discount_percent,
              social_security_percent
       FROM payroll_employees
       WHERE is_active = 1
       ORDER BY full_name`,
    ),
    pool.execute<EmployeeFilterRow[]>(
      `SELECT id, full_name, is_active FROM payroll_employees ORDER BY full_name, id`,
    ),
    pool.execute<CountRow[]>(
      `SELECT COUNT(*) AS total FROM payroll_runs pr ${whereClause}`,
      filterValues,
    ),
    getPayrollPaidTotal(pool, allEmployeesFilter),
    employeeId ? getPayrollPaidTotal(pool, filter) : Promise.resolve(null),
    getPayrollEmployeeTotals(pool, filter),
    getPayrollPaidTotal(pool, businessYearRange(year)),
    pool.execute<CountRow[]>(
      `SELECT COUNT(*) AS total FROM payroll_runs WHERE status = 'paid' AND payment_date IS NULL`,
    ),
    pool.execute<DuplicateRow[]>(
      `SELECT pi.employee_id, e.full_name,
              DATE_FORMAT(pr.payment_date, '%Y-%m-%d') AS payment_date, COUNT(*) AS total
       FROM payroll_items pi JOIN payroll_runs pr ON pr.id = pi.payroll_run_id
       JOIN payroll_employees e ON e.id = pi.employee_id
       WHERE pr.status = 'paid' AND pr.payment_date IS NOT NULL
       GROUP BY pi.employee_id, e.full_name, pr.payment_date
       HAVING COUNT(*) > 1 ORDER BY pr.payment_date DESC LIMIT 20`,
    ),
    pool.execute<PeriodDuplicateRow[]>(
      `SELECT a.employee_id, e.full_name, a.payroll_run_id AS first_id, b.payroll_run_id AS second_id,
              DATE_FORMAT(x.period_start, '%Y-%m-%d') AS first_start,
              DATE_FORMAT(x.period_end, '%Y-%m-%d') AS first_end,
              DATE_FORMAT(y.period_start, '%Y-%m-%d') AS second_start,
              DATE_FORMAT(y.period_end, '%Y-%m-%d') AS second_end
       FROM payroll_items a
       JOIN payroll_items b ON b.employee_id = a.employee_id AND b.payroll_run_id > a.payroll_run_id
       JOIN payroll_runs x ON x.id = a.payroll_run_id AND x.status = 'paid'
       JOIN payroll_runs y ON y.id = b.payroll_run_id AND y.status = 'paid'
       JOIN payroll_employees e ON e.id = a.employee_id
       WHERE x.period_start <= CASE WHEN DAY(y.period_end) <= 15
               THEN DATE_ADD(y.period_end, INTERVAL (15 - DAY(y.period_end)) DAY)
               ELSE LAST_DAY(y.period_end) END
         AND x.period_end >= DATE_SUB(y.period_start, INTERVAL
               CASE WHEN DAY(y.period_start) <= 15 THEN DAY(y.period_start) - 1
                    ELSE DAY(y.period_start) - 16 END DAY)
       LIMIT 20`,
    ),
  ]);
  const totalRows = Number(countRows[0][0]?.total ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const requestedPage = Number(firstValue(params.page) ?? "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0
    ? Math.min(requestedPage, totalPages)
    : 1;
  const offset = (page - 1) * pageSize;
  const pageHref = (nextPage: number) => {
    const query = new URLSearchParams();
    if (paymentDate) query.set("payment_date", paymentDate);
    if (start) query.set("from", start);
    if (end) query.set("to", end);
    if (employeeId) query.set("employee", employeeId);
    if (historyRun) query.set("history_run", historyRun);
    query.set("page", String(nextPage));
    return `/dashboard/payroll?${query.toString()}#payroll-history`;
  };
  const [runRows] = await pool.execute<PayrollRunRow[]>(
      `SELECT pr.id,
              DATE_FORMAT(pr.period_start, '%Y-%m-%d') AS period_start,
              DATE_FORMAT(pr.period_end, '%Y-%m-%d') AS period_end,
              pr.status, pr.payment_method, pr.payment_reference,
              DATE_FORMAT(pr.payment_date, '%Y-%m-%d') AS payment_date,
              pr.gross_amount, pr.educational_discount_amount,
              pr.social_security_amount, pr.other_deductions_amount,
              pr.net_amount, DATE_FORMAT(pr.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at,
              pr.voided_at, pr.created_at,
              DATE_FORMAT(pr.updated_at, '%Y-%m-%dT%H:%i:%s.%f') AS version,
              (SELECT COUNT(*) FROM payroll_items pi WHERE pi.payroll_run_id = pr.id) AS employee_count,
              (SELECT al.action FROM audit_logs al
               WHERE al.entity_type = 'payroll_run'
                 AND al.entity_id = CAST(pr.id AS CHAR)
               ORDER BY al.created_at DESC, al.id DESC LIMIT 1) AS last_action,
              (SELECT u.name FROM audit_logs al
               JOIN users u ON u.id = al.actor_user_id
               WHERE al.entity_type = 'payroll_run'
                 AND al.entity_id = CAST(pr.id AS CHAR)
               ORDER BY al.created_at DESC, al.id DESC LIMIT 1) AS last_actor_name,
              (SELECT DATE_FORMAT(al.created_at, '%Y-%m-%dT%H:%i:%sZ') FROM audit_logs al
               WHERE al.entity_type = 'payroll_run'
                 AND al.entity_id = CAST(pr.id AS CHAR)
               ORDER BY al.created_at DESC, al.id DESC LIMIT 1) AS last_action_at
       FROM payroll_runs pr
       ${whereClause}
       ORDER BY pr.period_start DESC, pr.id DESC
       LIMIT ? OFFSET ?`,
      [...filterValues, pageSize, offset],
    );

  const itemsByRun = new Map<string, PayrollItemRow[]>();
  if (runRows.length) {
    const [items] = await pool.execute<PayrollItemRow[]>(
      `SELECT payroll_run_id, employee_id, employee_name, hourly_rate, days_worked,
              hours_per_day, overtime_percent, overtime_hours, educational_discount_percent,
              social_security_percent, other_deductions, net_amount
       FROM payroll_items WHERE payroll_run_id IN (${runRows.map(() => "?").join(", ")})
       ORDER BY employee_name, employee_id`,
      runRows.map((run) => String(run.id)),
    );
    for (const item of items) {
      const key = String(item.payroll_run_id);
      itemsByRun.set(key, [...(itemsByRun.get(key) ?? []), item]);
    }
  }

  const employees = employeeRows[0].map((employee) => ({
    id: String(employee.id),
    full_name: employee.full_name,
    position: employee.position,
    hourly_rate: String(employee.hourly_rate),
    hours_per_day: String(employee.hours_per_day),
    overtime_percent: String(employee.overtime_percent),
    educational_discount_percent: String(employee.educational_discount_percent),
    social_security_percent: String(employee.social_security_percent),
  }));

  const created = firstValue(params.created);
  const error = firstValue(params.error);

  return (
    <main className="dashboard-page">
      <ManagerNav user={user} />
      <div className="page-content">
        <div className="page-heading">
          <div>
            <p className="eyebrow">ERP · Recursos humanos</p>
            <h1>Nómina</h1>
            <p className="page-heading-subtitle">
              Cálculo automático de salarios, horas extra y descuentos.
            </p>
          </div>
        </div>

        {created ? (
          <p className="success-message">
            {created === "employee" ? "Colaborador registrado." : created === "payroll-edit" ? "Corrección guardada y auditada." : "Nómina guardada correctamente."}
          </p>
        ) : null}
        {error ? (
          <p className="form-error">
            {error === "employee-invalid"
              ? "Revisa los datos del colaborador."
              : error === "payment-date"
                ? "Indica una fecha real de pago válida, no posterior a hoy."
              : error === "duplicate"
                ? "Ya existe un pago para al menos un colaborador en esa fecha. Corrige la nómina existente en el historial."
              : error === "duplicate-period"
                ? "Ya existe un pago para al menos un colaborador en esa quincena. Revisa la nómina existente."
              : error === "invalid-edit"
                ? "Revisa los importes, descuentos y motivo de la corrección."
              : error === "stale"
                ? "La nómina cambió mientras la editabas. Revisa los datos actuales e inténtalo de nuevo."
              : error === "locked"
                ? "La nómina o el colaborador ya no están disponibles para esta operación."
              : error === "failed"
                ? "No fue posible completar la operación."
                : "Ocurrió un error."}
          </p>
        ) : null}

        <PayrollEmployeesManager
          initialEmployees={employees}
          defaultPeriodStart={period.start}
          defaultPeriodEnd={period.end}
          today={today}
        />

        <section className="dashboard-card payroll-history" id="payroll-history">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Historial</p>
              <h2>Periodos de nómina</h2>
            </div>
            {error === "duplicate" || error === "duplicate-period" || error === "invalid-edit" || error === "stale" || error === "locked" || error === "failed" ? (
              <p className="form-error" role="alert">
                {error === "duplicate" ? "Ya existe un pago para al menos un colaborador en esa fecha. Corrige la nómina existente."
                  : error === "duplicate-period" ? "Ya existe un pago para al menos un colaborador en esa quincena. Revisa la nómina existente."
                  : error === "invalid-edit" ? "Revisa los importes, descuentos y motivo de la corrección."
                  : error === "stale" ? "La nómina cambió mientras la editabas. Revisa los datos actuales e inténtalo de nuevo."
                  : error === "locked" ? "La nómina o el colaborador ya no están disponibles para esta operación."
                  : "No fue posible completar la operación."}
              </p>
            ) : null}
            {created === "payroll-edit" ? <p className="success-message" role="status">Corrección guardada y auditada.</p> : null}
            {duplicateRows[0].length ? (
              <div className="form-error">
                <p>Hay pagos anteriores con la misma fecha. Revisa cada caso antes de corregirlo; no se modificaron automáticamente. Se muestran hasta 20 casos.</p>
                <ul>
                  {duplicateRows[0].map((duplicate) => (
                    <li key={`${duplicate.employee_id}-${duplicate.payment_date}`}>
                      <Link href={`/dashboard/payroll?${new URLSearchParams({ payment_date: duplicate.payment_date, employee: String(duplicate.employee_id) }).toString()}#payroll-history`}>
                        {duplicate.full_name} · {duplicate.payment_date} · {Number(duplicate.total)} pagos
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
          {periodDuplicateRows[0].length ? (
            <details className="form-error">
              <summary>Hay registros anteriores en una misma quincena: ver casos</summary>
              <p>Revisa si corresponden al mismo pago antes de corregir o anular; no se han modificado. Se muestran hasta 20 pares.</p>
              <ul>
                {periodDuplicateRows[0].map((duplicate) => (
                  <li key={`${duplicate.employee_id}-${duplicate.first_id}-${duplicate.second_id}`}>
                    {duplicate.full_name}:{" "}
                    <Link href={`/dashboard/payroll?history_run=${duplicate.first_id}#payroll-history`}>
                      {duplicate.first_start} — {duplicate.first_end}
                    </Link>{" / "}
                    <Link href={`/dashboard/payroll?history_run=${duplicate.second_id}#payroll-history`}>
                      {duplicate.second_start} — {duplicate.second_end}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {historyRun ? <p className="payroll-report-hint">Mostrando la nómina #{historyRun}. Usa «Limpiar filtros» para ver todas.</p> : null}
          <form action="/dashboard/payroll#payroll-history" method="get" className="payroll-history-filter">
            <label>
              Fecha de pago exacta
              <input type="date" name="payment_date" defaultValue={paymentDate} />
            </label>
            <label>
              Pagos desde
              <input type="date" name="from" defaultValue={start} />
            </label>
            <label>
              Pagos hasta
              <input type="date" name="to" defaultValue={end} />
            </label>
            <label>
              Colaborador
              <select name="employee" defaultValue={employeeId}>
                <option value="">Todos</option>
                {filterEmployeeRows[0].map((employee) => (
                  <option value={String(employee.id)} key={String(employee.id)}>
                    {employee.full_name}{employee.is_active ? "" : " (inactivo)"}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit">Aplicar filtros</button>
            {paymentDate || start || end || employeeId || historyRun ? <Link className="button-secondary text-link" href="/dashboard/payroll#payroll-history">Limpiar filtros</Link> : null}
          </form>
          <p className="payroll-report-hint">Los filtros de fecha usan la fecha real de pago. Puedes combinar fechas y colaborador.</p>
          {invalidFilter ? <p className="form-error">Revisa las fechas y el colaborador del filtro. La fecha inicial no puede ser posterior a la final.</p> : null}
          <div className="payroll-report-metrics">
            <div className="payroll-report-metric">
              <span>{historyRun ? "Pagado en la nómina seleccionada" : "Pagado a todos · fechas seleccionadas"}</span>
              <strong>{formatMoney(allPaid)}</strong>
            </div>
            {employeeId ? (
              <div className="payroll-report-metric">
                <span>Pagado al colaborador seleccionado</span>
                <strong>{formatMoney(selectedPaid)}</strong>
              </div>
            ) : null}
            <div className="payroll-report-metric">
              <span>Pagado en {year} · todos</span>
              <strong>{formatMoney(yearPaid)}</strong>
            </div>
          </div>
          <p className="payroll-report-hint">
            Los totales son pagos netos de nóminas pagadas; no incluyen borradores, anuladas ni pagos sin fecha real.
            {" "}El total anual es independiente de los filtros.
          </p>
          {Number(missingDateRows[0][0]?.total ?? 0) > 0 ? (
            <p className="payroll-report-hint">
              Hay {Number(missingDateRows[0][0].total)} nóminas pagadas sin fecha real; regístrala en su historial para incluirlas en los totales.
            </p>
          ) : null}
          <h3>Pagado por colaborador</h3>
          {employeeTotals.length ? (
            <div className="payroll-report-table-scroll">
              <table className="payroll-report-table">
                <thead><tr><th>Colaborador</th><th>Nóminas pagadas</th><th>Total neto pagado</th></tr></thead>
                <tbody>
                  {employeeTotals.map((employee) => (
                    <tr key={String(employee.employee_id)}>
                      <td>{employee.employee_name}</td>
                      <td>{Number(employee.payment_count)}</td>
                      <td>{formatMoney(employee.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="payroll-report-hint">No hay pagos que coincidan con los filtros.</p>}
          <h3>Nóminas registradas</h3>
          {runRows.length ? (
            <div className="payroll-history-list">
              {runRows.map((run) => (
                <article className="payroll-run-card" id={`payroll-run-${run.id}`} key={String(run.id)}>
                  <div>
                    <strong>{run.period_start} — {run.period_end}</strong>
                    <p>{Number(run.employee_count)} colaboradores · {paymentLabels[run.payment_method] ?? run.payment_method}</p>
                    {run.status !== "draft" ? (
                      <p>
                        Fecha real de pago: {run.payment_date ?? "No registrada"}
                        {run.paid_at ? ` · Registrado: ${formatDateTimeInPanama(run.paid_at)}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <span className={`payroll-status payroll-status-${run.status}`}>
                    {run.status === "draft" ? "Borrador" : run.status === "paid" ? "Pagada" : "Anulada"}
                  </span>
                  <div className="payroll-run-totals">
                    <span>Bruto <strong>{formatMoney(run.gross_amount)}</strong></span>
                    <span>Edu. <strong>{formatMoney(run.educational_discount_amount)}</strong></span>
                    <span>Seguro <strong>{formatMoney(run.social_security_amount)}</strong></span>
                    <span>Otras <strong>{formatMoney(run.other_deductions_amount)}</strong></span>
                    <span>Neto de toda la nómina <strong>{formatMoney(run.net_amount)}</strong></span>
                  </div>
                  <details className="payroll-date-edit">
                    <summary>Ver colaboradores y {run.status === "void" ? "sus importes" : "corregir importes"}</summary>
                    {(itemsByRun.get(String(run.id)) ?? []).map((item) => (
                      <div key={String(item.employee_id)}>
                        <p>{item.employee_name} · Neto registrado: {formatMoney(item.net_amount)}</p>
                        {run.status !== "void" ? (
                          <PayrollItemEditor runId={String(run.id)} version={run.version} item={{
                            employeeId: String(item.employee_id),
                            employeeName: item.employee_name,
                            hourlyRate: String(item.hourly_rate),
                            daysWorked: String(item.days_worked),
                            hoursPerDay: String(item.hours_per_day),
                            overtimePercent: String(item.overtime_percent),
                            overtimeHours: String(item.overtime_hours),
                            educationalPercent: String(item.educational_discount_percent),
                            socialSecurityPercent: String(item.social_security_percent),
                            otherDeductions: String(item.other_deductions),
                          }} />
                        ) : null}
                      </div>
                    ))}
                  </details>
                  {run.status === "draft" ? (
                    <form
                      action={`/api/finance/payroll/${run.id}/status`}
                      method="post"
                      className="payroll-run-actions"
                    >
                      <input type="hidden" name="action" value="pay" />
                      <label>
                        Fecha real de pago
                        <input type="date" name="payment_date" defaultValue={today} max={today} required />
                      </label>
                      <button type="submit">Marcar pagada</button>
                    </form>
                  ) : null}
                  {run.status === "paid" ? (
                    <details className="payroll-date-edit">
                      <summary>{run.payment_date ? "Corregir fecha de pago" : "Registrar fecha de pago"}</summary>
                      <form action={`/api/finance/payroll/${run.id}/status`} method="post" className="payroll-run-actions">
                        <input type="hidden" name="action" value="update-date" />
                        <label>
                          Fecha real de pago
                          <input type="date" name="payment_date" defaultValue={run.payment_date ?? today} max={today} required />
                        </label>
                        <button type="submit">Guardar fecha</button>
                      </form>
                    </details>
                  ) : null}
                  {run.status !== "void" ? (
                    <form
                      action={`/api/finance/payroll/${run.id}/status`}
                      method="post"
                      className="payroll-run-actions"
                    >
                      <input type="hidden" name="action" value="void" />
                      <button type="submit" className="button-danger-outline">
                        Anular
                      </button>
                    </form>
                  ) : null}
                  <AuditLabel
                    action={run.last_action}
                    actorName={run.last_actor_name}
                    occurredAt={run.last_action_at}
                  />
                </article>
              ))}
            </div>
          ) : (
            <p className="empty-state">
              {paymentDate || start || end || employeeId ? "No hay nóminas que coincidan con los filtros." : "Aún no existen periodos de nómina."}
            </p>
          )}
          {totalRows > 0 ? (
            <nav aria-label="Paginación de nómina" className="tips-pagination">
              <span>{offset + 1}–{Math.min(offset + pageSize, totalRows)} de {totalRows} nóminas</span>
              <div>
                {page > 1 ? <Link href={pageHref(page - 1)}>Anterior</Link> : <span aria-disabled="true" className="tips-pagination-disabled">Anterior</span>}
                <span>Página {page} de {totalPages}</span>
                {page < totalPages ? <Link href={pageHref(page + 1)}>Siguiente</Link> : <span aria-disabled="true" className="tips-pagination-disabled">Siguiente</span>}
              </div>
            </nav>
          ) : null}
        </section>
      </div>
    </main>
  );
}
