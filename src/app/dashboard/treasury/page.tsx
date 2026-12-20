import { connection } from "next/server";
import type { RowDataPacket } from "mysql2";
import { ManagerNav } from "@/app/components/manager-nav";
import { requirePermission } from "@/lib/auth/roles";
import { getDbPool } from "@/lib/db";
import { todayInPanama } from "@/lib/finance/dates";
import { formatMoney, subtractMoney } from "@/lib/finance/money";

export const instant = false;

export default async function TreasuryPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string; page?: string }>;
}) {
  await connection();
  const user = await requirePermission("finance:read");
  const params = await searchParams;
  const today = todayInPanama();
  const page = Math.max(
    1,
    Math.min(100000, parseInt(params.page ?? "1", 10) || 1),
  );
  const pool = getDbPool();
  const [accounts] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT account_name FROM treasury_entries WHERE voided_at IS NULL ORDER BY account_name`,
  );
  const [rows] = await pool.execute<RowDataPacket[]>(
    `SELECT id,kind,account_name,DATE_FORMAT(business_date,'%Y-%m-%d') AS day,
  reference_code,amount,fee FROM treasury_entries WHERE voided_at IS NULL ORDER BY business_date DESC,id DESC LIMIT 31 OFFSET ?`,
    [(page - 1) * 30],
  );
  return (
    <main className="dashboard-page">
      <ManagerNav user={user} />
      <div className="page-content">
        <div className="page-heading">
          <h1>Bancos y cobros</h1>
          <p>
            Registra únicamente importes verificados en el banco. Usa alias de
            cuenta, sin números bancarios.
          </p>
        </div>
        {params.result && (
          <p
            role="status"
            className={
              params.result === "ok" ? "success-message" : "form-error"
            }
          >
            {params.result === "ok"
              ? "Registro actualizado."
              : params.result === "duplicate"
                ? "Ya existe esa referencia o saldo del día. Revisa el historial."
                : "No se guardó. Revisa la fecha, el monto y la comisión."}
          </p>
        )}
        <datalist id="account-options">
          {accounts.map((a) => (
            <option key={a.account_name} value={a.account_name} />
          ))}
        </datalist>
        {["settlement", "balance"].map((kind) => (
          <section key={kind} className="dashboard-card">
            <h2>
              {kind === "balance"
                ? "Saldo al final del día"
                : "Cobro electrónico acreditado"}
            </h2>
            <p className="form-hint">
              {kind === "balance"
                ? "Anota una vez el saldo final de cada cuenta en la misma fecha. Este dato no genera ingresos."
                : "Tarjetas, Clave, Yappy, ACH o Pedidos Ya. Excluye depósitos de caja y transferencias propias. Si hubo comisión, no la registres de nuevo en Gastos."}
            </p>
            <form
              action="/api/finance/treasury"
              method="post"
              className="finance-form"
            >
              <input type="hidden" name="kind" value={kind} />
              <div className="form-grid">
                <label>
                  Cuenta
                  <input
                    list="account-options"
                    name="account_name"
                    maxLength={100}
                    required
                  />
                </label>
                <label>
                  Fecha
                  <input
                    type="date"
                    name="business_date"
                    defaultValue={today}
                    max={today}
                    required
                  />
                </label>
                <label>
                  {kind === "balance" ? "Saldo final" : "Cobro bruto"}
                  <input
                    type="number"
                    step="0.01"
                    min={kind === "balance" ? 0 : 0.01}
                    name="amount"
                    required
                  />
                </label>
                {kind === "settlement" && (
                  <>
                    <label>
                      Comisión retenida
                      <input
                        name="fee"
                        type="number"
                        step="0.01"
                        min="0"
                        defaultValue="0.00"
                        required
                      />
                    </label>
                    <label>
                      Referencia única del abono
                      <input name="reference_code" maxLength={120} required />
                    </label>
                  </>
                )}
              </div>
              <button type="submit">
                {kind === "balance" ? "Guardar saldo" : "Registrar cobro"}
              </button>
            </form>
          </section>
        ))}
        <section className="dashboard-card">
          <h2>Registros vigentes</h2>
          <p>
            Para corregir, anula el registro indicando el motivo y agrega el
            correcto.
          </p>
          {rows.slice(0, 30).map((r) => (
            <details key={r.id}>
              <summary>
                {r.day} · {r.account_name} ·{" "}
                {r.kind === "balance" ? "Saldo" : "Abono neto"} ·{" "}
                {formatMoney(subtractMoney(r.amount, r.fee))}
              </summary>
              <p>
                {r.reference_code} · Importe {formatMoney(r.amount)} · Comisión{" "}
                {formatMoney(r.fee)}
              </p>
              <form
                method="post"
                action="/api/finance/treasury"
                className="finance-form"
              >
                <input type="hidden" name="kind" value="void" />
                <input type="hidden" name="id" value={r.id} />
                <label>
                  Motivo de anulación
                  <input name="reason" maxLength={500} required />
                </label>
                <button type="submit">Anular registro</button>
              </form>
            </details>
          ))}
          {page > 1 && <a href={"?page=" + (page - 1)}>Anterior </a>}
          {rows.length > 30 && <a href={"?page=" + (page + 1)}>Siguiente</a>}
        </section>
      </div>
    </main>
  );
}
