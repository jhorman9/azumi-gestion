import { todayInPanama } from "@/lib/finance/dates";
import { z } from "zod";
import {
  expensePaymentMethods,
  normalizeMoney,
  paymentMethods,
  moneyToCents,
} from "@/lib/finance/money";
import {
  calculateClosingTotals,
  hasDifference,
  closingPaymentChannels,
  closingPaymentTypes,
} from "@/lib/finance/closing";

function isValidBusinessDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    year >= 1000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

const businessDateSchema = z
  .string()
  .trim()
  .refine(isValidBusinessDate, "La fecha no es válida.");

const optionalDateSchema = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value))
  .refine(
    (value) => value === null || isValidBusinessDate(value),
    "La fecha no es válida.",
  );

const moneySchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(?:\.\d{1,2})?$/, "Ingresa un importe válido.")
  .transform(normalizeMoney);

const nonNegativeMoneySchema = moneySchema;
const positiveMoneySchema = moneySchema.refine(
  (value) => moneyToCents(value) > BigInt(0),
  "El importe debe ser mayor que cero.",
);

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value));

const closingOutflowSchema = z.object({
  line_number: z
    .string()
    .regex(/^\d{1,10}$/)
    .transform(Number)
    .pipe(z.number().max(4294967295)),
  kind: z.enum([
    "expense",
    "deposit",
    "advance",
    "withdrawal",
    "recorded",
    "other",
  ]),
  supplier_id: z.string().regex(/^(?:[1-9]\d{0,19})?$/),
  description: z
    .string()
    .trim()
    .min(1, "Escribe una descripción o elimina esta salida.")
    .max(200),
  amount: positiveMoneySchema,
});

export const closingFormSchema = z
  .object({
    action: z.enum(["save", "confirm", "correct"]),
    operation_date: businessDateSchema.refine(
      (date) => date <= todayInPanama(),
      "El cierre no puede tener fecha futura.",
    ),
    opening_cash: moneySchema,
    revision: z
      .string()
      .regex(/^\d{1,10}$/)
      .transform(Number),
    pos_total: z.union([z.literal("").transform(() => null), moneySchema]),
    counted_cash: z.union([z.literal("").transform(() => null), moneySchema]),
    difference_reason: optionalText(500),
    pedidos_ya_total: nonNegativeMoneySchema,
    cash_total: nonNegativeMoneySchema,
    tips_total: nonNegativeMoneySchema,
    notes: optionalText(2000),
    correction_reason: optionalText(500),
    channel_payments: z
      .array(
        z.object({
          payment_type: z.enum(closingPaymentTypes),
          payment_channel: z.enum(closingPaymentChannels),
          amount: nonNegativeMoneySchema,
        }),
      )
      .length(closingPaymentTypes.length * closingPaymentChannels.length),
    cash_outflow_count: z.string().regex(/^\d+$/).transform(Number),
    cash_outflows: z.array(closingOutflowSchema),
  })
  .superRefine((value, context) => {
    if (value.action === "correct" && !value.correction_reason) {
      context.addIssue({
        code: "custom",
        message: "Explica el motivo de la corrección.",
        path: ["correction_reason"],
      });
    }

    if (value.cash_outflow_count !== value.cash_outflows.length) {
      context.addIssue({
        code: "custom",
        path: ["cash_outflows"],
        message: "Faltan salidas. Revisa el formulario.",
      });
    }
    const lines = new Set<number>();
    for (const [index, row] of value.cash_outflows.entries()) {
      if (row.line_number && lines.has(row.line_number)) {
        context.addIssue({
          code: "custom",
          path: ["cash_outflows", index, "line_number"],
          message: "La salida está repetida. Recarga el cierre.",
        });
      }
      lines.add(row.line_number);
      if ((row.kind === "expense") !== Boolean(row.supplier_id)) {
        context.addIssue({
          code: "custom",
          path: ["cash_outflows", index, "supplier_id"],
          message: "Selecciona un proveedor para el gasto.",
        });
      }
    }
    const totals = calculateClosingTotals({
      openingCash: value.opening_cash,
      posTotal: value.pos_total,
      countedCash: value.counted_cash,
      cashTotal: value.cash_total,
      pedidosYaTotal: value.pedidos_ya_total,
      tipsTotal: value.tips_total,
      channelPayments: value.channel_payments,
      cashOutflows: value.cash_outflows,
    });
    if (!totals)
      context.addIssue({
        code: "custom",
        path: ["cash_outflows"],
        message: "Revisa los límites de importes y el efectivo disponible.",
      });
    if (value.action !== "save") {
      if (value.pos_total === null || value.counted_cash === null)
        context.addIssue({
          code: "custom",
          path: [value.pos_total === null ? "pos_total" : "counted_cash"],
          message:
            "Completa el Reporte Z y el efectivo físico antes de confirmar.",
        });
      if (totals && hasDifference(totals) && !value.difference_reason)
        context.addIssue({
          code: "custom",
          path: ["difference_reason"],
          message: "Justifica las diferencias de caja o ventas.",
        });
    }
  });

export const supplierSchema = z.object({
  legal_name: z.string().trim().min(1).max(190),
  contact_name: optionalText(120),
  phone: optionalText(40),
  email: z
    .string()
    .trim()
    .transform((value) => (value === "" ? null : value.toLowerCase()))
    .refine(
      (value) =>
        value === null ||
        (value.length <= 190 && z.email().safeParse(value).success),
      "Ingresa un correo válido.",
    ),
  notes: optionalText(2000),
});

export const recordStatusSchema = z.object({
  is_active: z.enum(["0", "1"]),
});

const paidOn = businessDateSchema.refine(
  (value) => value <= todayInPanama(),
  "La fecha de pago no puede ser futura.",
);
export const expenseSchema = z.object({
  paid_on: paidOn,
  supplier_id: z.string().regex(/^[1-9]\d{0,19}$/),
  incurred_on: businessDateSchema,
  amount: positiveMoneySchema,
  payment_method: z.enum(expensePaymentMethods),
});

export const expenseStatusSchema = z.object({
  action: z.enum(["void", "archive", "restore"]),
});

export const billSchema = z
  .object({
    supplier_id: z.string().regex(/^[1-9]\d{0,19}$/),
    invoice_reference: optionalText(100),
    issue_date: businessDateSchema,
    due_date: optionalDateSchema,
    amount: positiveMoneySchema,
    notes: optionalText(2000),
  })
  .superRefine((value, context) => {
    if (value.due_date && value.due_date < value.issue_date) {
      context.addIssue({
        code: "custom",
        message: "El vencimiento no puede ser anterior a la emisión.",
        path: ["due_date"],
      });
    }
  });

export const createExpenseSchema = expenseSchema.extend({
  operation_key: z.uuid(),
});
export const billPaymentSchema = z.object({
  paid_on: paidOn,
  operation_key: z.uuid(),
  amount: positiveMoneySchema,
  payment_method: z.enum(paymentMethods),
  reference: optionalText(120),
});

export const billStatusSchema = z.object({
  action: z.literal("void"),
});
