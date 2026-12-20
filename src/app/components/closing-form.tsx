"use client";

import { useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  calculateClosingTotals,
  movementLabels,
  differenceLabel,
  hasDifference,
  collectClosingFormFields,
  closingPaymentChannelLabels,
  closingPaymentChannels,
  closingPaymentTypeLabels,
  closingPaymentTypes,
  type ClosingFormDefaults,
  type CashOutflow,
} from "@/lib/finance/closing";
import { formatMoney } from "@/lib/finance/money";
import { closingFormSchema } from "@/lib/validation/finance";

interface ClosingFormProps {
  suppliers: { id: string; name: string; active: boolean }[];
  canApprove: boolean;
  actionUrl: string;
  initial: ClosingFormDefaults;
  isDraft: boolean;
  showCorrectionReason?: boolean;
}

const submissionErrorMessages: Record<string, string> = {
  stale:
    "El cierre cambió mientras lo editabas. Recarga y revisa los cambios antes de guardar.",
  review: "Guarda el borrador para que un administrador revise la diferencia.",
  invalid: "Revisa los datos del cierre.",
  duplicate: "Ya existe un cierre para esa fecha.",
  locked: "El estado del cierre cambió. Recarga la página para continuar.",
  "outflow-exceeds-cash":
    "Las salidas de caja no pueden superar el efectivo disponible.",
  "outflow-invalid":
    "Completa cada salida y verifica que su suma no supere el efectivo disponible.",
  "not-found": "No se encontró el cierre.",
  failed: "No fue posible guardar los cambios.",
};

function initialInputs(initial: ClosingFormDefaults) {
  return {
    openingCash: initial.opening_cash,
    posTotal: initial.pos_total,
    countedCash: initial.counted_cash,
    pedidosYaTotal: initial.pedidos_ya_total,
    cashTotal: initial.cash_total,
    channelPayments: initial.channelPayments,
    tipsTotal: initial.tips_total,
  };
}

export function ClosingForm({
  actionUrl,
  suppliers,
  canApprove,
  initial,
  isDraft,
  showCorrectionReason = false,
}: ClosingFormProps) {
  const [inputs, setInputs] = useState(() => initialInputs(initial));
  const [rows, setRows] = useState(() =>
    initial.cashOutflows.map((row) => ({ ...row, key: row.line_number })),
  );
  const nextKey = useRef(-1);
  const totals = calculateClosingTotals({ ...inputs, cashOutflows: rows });
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const errorDialogRef = useRef<HTMLDialogElement>(null);
  const focusAfterErrorRef = useRef<HTMLElement | null>(null);
  const paymentAmounts = new Map(
    initial.channelPayments.map((payment) => [
      `${payment.payment_type}_${payment.payment_channel}`,
      payment.amount,
    ]),
  );

  function updateTotals(event: ChangeEvent<HTMLFormElement>) {
    setSubmitError("");
    if (event.target.name?.startsWith("cash_outflow_")) return;
    const fields: Record<string, string> = {};
    new FormData(event.currentTarget).forEach((value, key) => {
      if (typeof value === "string") {
        fields[key] = value;
      }
    });
    const values = collectClosingFormFields(fields);
    setInputs({
      openingCash: values.opening_cash,
      posTotal: values.pos_total,
      countedCash: values.counted_cash,
      pedidosYaTotal: values.pedidos_ya_total,
      cashTotal: values.cash_total,
      channelPayments: values.channel_payments,
      tipsTotal: values.tips_total,
    });
  }

  function addRow() {
    const key = nextKey.current--;
    setRows((current) => [
      ...current,
      {
        key,
        line_number: 0,
        kind: "other",
        supplier_id: "",
        description: "",
        amount: "0.00",
      },
    ]);
  }

  function updateRow(key: number, changes: Partial<CashOutflow>) {
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...changes } : row)),
    );
  }

  function showSubmitError(message: string, focusTarget?: HTMLElement | null) {
    setSubmitError(message);
    focusAfterErrorRef.current = focusTarget ?? null;
    if (errorDialogRef.current && !errorDialogRef.current.open) {
      errorDialogRef.current.showModal();
    }
  }

  function handleErrorDialogClose() {
    setSubmitError("");
    const focusTarget = focusAfterErrorRef.current;
    focusAfterErrorRef.current = null;
    focusTarget?.focus();
  }

  async function validateBeforeSubmit(event: FormEvent<HTMLFormElement>) {
    const form = event.currentTarget;
    if (isSubmitting) {
      event.preventDefault();
      return;
    }

    const formData = new FormData(form);
    const nativeEvent = event.nativeEvent;
    if (
      nativeEvent instanceof SubmitEvent &&
      nativeEvent.submitter instanceof HTMLButtonElement &&
      nativeEvent.submitter.name
    ) {
      formData.set(nativeEvent.submitter.name, nativeEvent.submitter.value);
    } else if (!formData.has("action")) {
      formData.set("action", isDraft ? "save" : "correct");
    }

    const fields: Record<string, string> = {};
    formData.forEach((value, key) => {
      if (typeof value === "string") {
        fields[key] = value;
      }
    });

    const parsed = closingFormSchema.safeParse(
      collectClosingFormFields(fields),
    );
    if (parsed.success) {
      event.preventDefault();
      setSubmitError("");
      setIsSubmitting(true);
      try {
        const response = await fetch(actionUrl, {
          method: "POST",
          body: formData,
        });
        const responseUrl = new URL(response.url, window.location.href);
        const error = responseUrl.searchParams.get("error");

        if (error) {
          const dateInput =
            error === "duplicate"
              ? form.querySelector<HTMLInputElement>('[name="operation_date"]')
              : null;
          showSubmitError(
            submissionErrorMessages[error] ??
              "Ocurrió un error al guardar el cierre.",
            dateInput,
          );
          return;
        }

        if (response.redirected) {
          window.location.assign(response.url);
          return;
        }

        if (response.status === 401) {
          showSubmitError(
            "Tu sesión expiró. Inicia sesión nuevamente sin cerrar esta página; tus datos siguen aquí.",
          );
        } else if (response.status === 403) {
          showSubmitError(
            "No se autorizó el guardado. Verifica que tengas permiso para registrar cierres.",
          );
        } else if (!response.ok) {
          showSubmitError(
            `El servidor no pudo guardar el cierre (HTTP ${response.status}). Tus datos siguen aquí; inténtalo otra vez.`,
          );
        } else {
          showSubmitError(
            "El servidor no confirmó el guardado. Tus datos siguen en el formulario.",
          );
        }
      } catch {
        showSubmitError(
          "No se pudo completar el envío. Tus datos siguen en el formulario; inténtalo otra vez.",
        );
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    event.preventDefault();
    const issue = parsed.error.issues[0];

    const [field, index, property] = issue.path;
    let target: HTMLElement | null = null;
    if (field === "cash_outflows") {
      if (typeof index === "number") {
        const suffix =
          property === "supplier_id"
            ? "supplier"
            : property === "amount"
              ? "amount"
              : "description";
        target = form.querySelector<HTMLElement>(
          `[name="cash_outflow_${index + 1}_${suffix}"]`,
        );
        const reason =
          property === "amount"
            ? "Ingresa un importe mayor que $0.00 o elimina la salida."
            : issue.message;
        showSubmitError(`Salida ${index + 1} · ${reason}`, target);
        return;
      } else {
        target =
          Array.from(
            form.querySelectorAll<HTMLInputElement>(
              '[name^="cash_outflow_"][name$="_amount"]',
            ),
          ).find((input) => Number(input.value) > 0) ??
          form.querySelector<HTMLInputElement>(
            '[name^="cash_outflow_"][name$="_amount"]',
          );
      }
    } else if (field === "channel_payments" && typeof index === "number") {
      const payment = closingPaymentTypes.flatMap((paymentType) =>
        closingPaymentChannels.map((paymentChannel) => ({
          paymentType,
          paymentChannel,
        })),
      )[index];
      if (payment) {
        target = form.querySelector<HTMLInputElement>(
          `[name="payment_${payment.paymentType}_${payment.paymentChannel}"]`,
        );
      }
    } else if (typeof field === "string") {
      target = form.querySelector<HTMLElement>(`[name="${field}"]`);
    }
    showSubmitError(issue.message, target);
  }

  return (
    <>
      <form
        action={actionUrl}
        method="post"
        aria-busy={isSubmitting}
        className="finance-form closing-form"
        noValidate
        onChange={updateTotals}
        onSubmit={validateBeforeSubmit}
      >
        <input type="hidden" name="revision" value={initial.revision} />
        <section className="closing-section">
          <div className="closing-section-heading">
            <span className="closing-step">1</span>
            <div>
              <h3>Apertura y ventas</h3>
              <p>
                Al abrir, indica la fecha y el fondo inicial. Guarda el borrador
                y continúa desde el historial durante el día.
              </p>
            </div>
          </div>
          <div className="form-grid">
            <label>
              Fecha del cierre
              <input
                defaultValue={initial.operation_date}
                max="9999-12-31"
                name="operation_date"
                required
                type="date"
              />
              <small className="field-hint">
                Selecciona el día al que corresponden estos datos.
              </small>
            </label>
            <label>
              Fondo inicial
              <input
                type="number"
                name="opening_cash"
                min="0"
                step="0.01"
                defaultValue={initial.opening_cash}
                required
              />
              <small className="field-hint">
                Dinero para cambio. Se excluye de las ventas.
              </small>
            </label>
            <label>
              Reporte Z original del POS
              <input
                type="number"
                name="pos_total"
                min="0"
                step="0.01"
                placeholder="Pendiente de cierre"
                defaultValue={initial.pos_total}
              />
              <small className="field-hint">
                Incluye todos los canales una sola vez. Excluye propinas.
              </small>
            </label>
            <label>
              Total de Pedidos Ya
              <input
                defaultValue={initial.pedidos_ya_total}
                inputMode="decimal"
                min="0"
                name="pedidos_ya_total"
                placeholder="0.00"
                required
                step="0.01"
                type="number"
              />
              <small className="field-hint">
                Usa el total reportado para este día.
              </small>
            </label>
            <label>
              Ventas en efectivo según el POS
              <input
                defaultValue={initial.cash_total}
                inputMode="decimal"
                min="0"
                name="cash_total"
                placeholder="0.00"
                required
                step="0.01"
                type="number"
              />
              <small className="field-hint">
                Excluye el fondo inicial. Usa el importe antes de salidas.
              </small>
            </label>
          </div>
        </section>

        <fieldset className="closing-section closing-payments-section">
          <legend>
            <span className="closing-step">2</span>
            Reporte Z: desglose de pagos
          </legend>
          <p className="form-hint">
            Registra los importes por tipo de pago y canal. Este desglose se
            concilia con las ventas; no lo sumes otra vez al total.
          </p>
          <div className="closing-payment-grid">
            {closingPaymentTypes.map((paymentType) => (
              <fieldset className="closing-payment-card" key={paymentType}>
                <legend>{closingPaymentTypeLabels[paymentType]}</legend>
                <div className="closing-payment-channels">
                  {closingPaymentChannels.map((channel) => (
                    <label key={channel}>
                      {closingPaymentChannelLabels[channel]}
                      <input
                        defaultValue={
                          paymentAmounts.get(`${paymentType}_${channel}`) ??
                          "0.00"
                        }
                        inputMode="decimal"
                        min="0"
                        name={`payment_${paymentType}_${channel}`}
                        placeholder="0.00"
                        required
                        step="0.01"
                        type="number"
                      />
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </fieldset>

        <fieldset className="closing-section">
          <legend>
            <span className="closing-step">3</span>
            Salidas de caja
          </legend>
          <p className="form-hint">
            Los gastos de proveedor se registran automáticamente al confirmar.
            No vuelvas a ingresarlos en Gastos. Las demás salidas solo reducen
            la caja.
          </p>
          <input name="cash_outflow_count" type="hidden" value={rows.length} />
          {rows.length === 0 && (
            <p className="form-hint">
              Sin salidas registradas. Si no salió dinero de caja, continúa con
              las propinas.
            </p>
          )}
          <div className="closing-outflow-grid">
            {rows.map((row, index) => {
              const prefix = `cash_outflow_${index + 1}_`;
              return (
                <article className="closing-outflow-card" key={row.key}>
                  <div className="outflow-actions">
                    <h4>Salida {index + 1}</h4>
                    <button
                      type="button"
                      className="remove-outflow"
                      aria-label={`Eliminar salida ${index + 1}`}
                      disabled={isSubmitting}
                      onClick={() =>
                        setRows((current) =>
                          current.filter((item) => item.key !== row.key),
                        )
                      }
                    >
                      Eliminar
                    </button>
                  </div>
                  <input
                    type="hidden"
                    name={prefix + "line"}
                    value={row.line_number}
                  />
                  <label>
                    Tipo
                    <select
                      name={prefix + "kind"}
                      value={row.kind}
                      onChange={(event) =>
                        updateRow(row.key, {
                          kind: event.target.value as CashOutflow["kind"],
                          supplier_id: "",
                        })
                      }
                    >
                      {Object.entries(movementLabels).map(([code, label]) => (
                        <option key={code} value={code}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {row.kind === "expense" && (
                    <label>
                      Proveedor del gasto
                      <select
                        name={prefix + "supplier"}
                        required
                        value={row.supplier_id}
                        onChange={(event) =>
                          updateRow(row.key, {
                            supplier_id: event.target.value,
                          })
                        }
                      >
                        <option value="">Selecciona un proveedor</option>
                        {suppliers
                          .filter(
                            (item) =>
                              item.active || item.id === row.supplier_id,
                          )
                          .map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.name}
                            </option>
                          ))}
                      </select>
                      {!suppliers.some((item) => item.active) && (
                        <a
                          href="/dashboard/suppliers"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Agregar proveedor en otra pestaña
                        </a>
                      )}
                    </label>
                  )}
                  <label>
                    Descripción
                    <input
                      name={prefix + "description"}
                      required
                      value={row.description ?? ""}
                      maxLength={200}
                      placeholder="Ej.: compra de hielo"
                      onChange={(event) =>
                        updateRow(row.key, { description: event.target.value })
                      }
                    />
                  </label>
                  <label>
                    Importe
                    <input
                      name={prefix + "amount"}
                      value={row.amount}
                      onChange={(event) =>
                        updateRow(row.key, { amount: event.target.value })
                      }
                      inputMode="decimal"
                      min="0.01"
                      step="0.01"
                      required
                      type="number"
                      placeholder="0.00"
                      onFocus={(event) => event.target.select()}
                    />
                  </label>
                </article>
              );
            })}
          </div>
          <div className="outflow-actions">
            <button type="button" disabled={isSubmitting} onClick={addRow}>
              + Agregar salida
            </button>
            <strong aria-live="polite">
              Total de salidas ·{" "}
              {totals ? "$" + formatMoney(totals.cashOutflowTotal) : "—"}
            </strong>
          </div>
        </fieldset>

        <fieldset className="closing-section closing-tips-section">
          <legend>
            <span className="closing-step">4</span>
            Propinas
          </legend>
          <p className="form-hint">
            Registra el total del día. Las propinas se informan por separado y
            no afectan el Reporte Z ni el efectivo.
          </p>
          <label>
            Propina total del día
            <input
              defaultValue={initial.tips_total}
              inputMode="decimal"
              min="0"
              name="tips_total"
              placeholder="0.00"
              required
              step="0.01"
              type="number"
            />
          </label>
        </fieldset>

        <section aria-label="Totales calculados" className="closing-totals">
          <div className="closing-totals-heading">
            <h3>Resumen calculado</h3>
            <p>Se actualiza mientras completas el cierre.</p>
          </div>
          <article>
            <h4>Total por métodos de pago</h4>
            <p>{totals ? formatMoney(totals.grossReportedSalesTotal) : "—"}</p>
            <span>Ventas en efectivo + banco + Pedidos Ya</span>
          </article>
          <article>
            <h4>Pagos bancarios</h4>
            <p>{totals ? formatMoney(totals.bankTotal) : "—"}</p>
            <span>Suma del desglose por canal</span>
          </article>
          <article>
            <h4>Efectivo esperado</h4>
            <p>{totals ? formatMoney(totals.cashTotal) : "—"}</p>
            <span>Fondo inicial + ventas en efectivo − salidas</span>
          </article>
          <article>
            <h4>Salidas de caja</h4>
            <p>{totals ? formatMoney(totals.cashOutflowTotal) : "—"}</p>
            <span>Solo reducen el efectivo</span>
          </article>
          <article>
            <h4>Propinas</h4>
            <p>{totals ? formatMoney(totals.tipsTotal) : "—"}</p>
            <span>Informadas aparte; no afectan las ventas</span>
          </article>
        </section>
        <section className="closing-section">
          <h3>Arqueo y conciliación</h3>
          <label>
            Efectivo físico contado al cierre
            <input
              name="counted_cash"
              type="number"
              min="0"
              step="0.01"
              defaultValue={initial.counted_cash}
              placeholder="Pendiente de conteo"
            />
            <small className="field-hint">
              Incluye el fondo y separa las propinas antes de contar.
            </small>
          </label>
          {totals && (
            <div aria-live="polite" className="closing-totals">
              <article>
                <h4>Cobros frente al POS</h4>
                <p>{differenceLabel(totals.salesDifference)}</p>
              </article>
              <article>
                <h4>Conteo frente a caja esperada</h4>
                <p>{differenceLabel(totals.cashDifference)}</p>
              </article>
            </div>
          )}
          {totals && hasDifference(totals) && (
            <p className="form-error">
              Hay diferencias. Justifícalas y guarda para revisión. Solo un
              administrador puede confirmar el descuadre.
            </p>
          )}
          <label>
            Justificación de diferencias
            <textarea
              name="difference_reason"
              maxLength={500}
              rows={2}
              defaultValue={initial.difference_reason}
            />
          </label>
        </section>
        {!totals ? (
          <p className="closing-totals-warning">
            El resumen aparecerá cuando los importes sean válidos y las salidas
            no superen el efectivo disponible.
          </p>
        ) : null}
        <label>
          Notas (opcional)
          <textarea
            defaultValue={initial.notes}
            maxLength={2000}
            name="notes"
            placeholder="Agrega una observación útil para este cierre"
            rows={3}
          />
        </label>
        {showCorrectionReason ? (
          <label>
            Motivo de la corrección
            <textarea
              maxLength={500}
              name="correction_reason"
              placeholder="Describe qué se corrigió y por qué"
              required
              rows={2}
            />
            <small className="field-hint">
              Es obligatorio y quedará registrado en la auditoría.
            </small>
          </label>
        ) : null}
        <div className="form-actions">
          {isDraft ? (
            <>
              <button
                name="action"
                type="submit"
                value="save"
                disabled={isSubmitting}
              >
                {isSubmitting
                  ? "Guardando…"
                  : totals && hasDifference(totals)
                    ? "Guardar para revisión"
                    : "Guardar apertura o borrador"}
              </button>
              <button
                className="button-secondary"
                name="action"
                type="submit"
                value="confirm"
                disabled={
                  isSubmitting ||
                  Boolean(!canApprove && totals && hasDifference(totals))
                }
              >
                {isSubmitting
                  ? "Guardando…"
                  : totals && hasDifference(totals)
                    ? "Aprobar diferencia y confirmar"
                    : "Confirmar cierre"}
              </button>
            </>
          ) : (
            <button
              name="action"
              type="submit"
              value="correct"
              disabled={isSubmitting}
            >
              {isSubmitting ? "Guardando…" : "Guardar corrección"}
            </button>
          )}
        </div>
      </form>
      <dialog
        aria-describedby="closing-form-error-message"
        aria-labelledby="closing-form-error-title"
        className="form-error-dialog"
        onClose={handleErrorDialogClose}
        ref={errorDialogRef}
      >
        <div className="form-error-dialog__content">
          <span aria-hidden="true" className="form-error-dialog__icon">
            !
          </span>
          <div>
            <p className="eyebrow">No se pudo completar</p>
            <h2 id="closing-form-error-title">Revisa el cierre</h2>
            <p id="closing-form-error-message">{submitError}</p>
          </div>
        </div>
        <div className="form-error-dialog__actions">
          <button onClick={() => errorDialogRef.current?.close()} type="button">
            Entendido
          </button>
        </div>
      </dialog>
    </>
  );
}
