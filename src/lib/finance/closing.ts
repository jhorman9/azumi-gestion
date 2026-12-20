export const closingPaymentTypes = ["credit_card", "clave"] as const;
export type ClosingPaymentType = (typeof closingPaymentTypes)[number];

export const closingPaymentTypeLabels: Record<ClosingPaymentType, string> = {
  credit_card: "Tarjeta de crédito",
  clave: "Clave",
};

export const closingPaymentChannels = [
  "pos",
  "bac",
  "banesco",
  "st_georges",
  "yappy",
  "ach",
] as const;
export type ClosingPaymentChannel = (typeof closingPaymentChannels)[number];

export const closingPaymentChannelLabels: Record<
  ClosingPaymentChannel,
  string
> = {
  pos: "Punto de Venta",
  bac: "BAC",
  banesco: "Banesco",
  st_georges: "St. Georges Bank",
  yappy: "Yappy",
  ach: "ACH",
};

export interface ClosingPayment {
  payment_type: ClosingPaymentType;
  payment_channel: ClosingPaymentChannel;
  amount: string;
}

export const movementLabels = {
  expense: "Gasto de proveedor",
  withdrawal: "Retiro de socio",
  deposit: "Depósito bancario",
  advance: "Adelanto",
  recorded: "Pago ya registrado en gastos, facturas o nómina",
  other: "Otra salida sin gasto",
} as const;

export interface CashOutflow {
  line_number: number;
  kind: keyof typeof movementLabels;
  supplier_id: string;
  description: string | null;
  amount: string;
}

export interface ClosingFormDefaults {
  opening_cash: string;
  pos_total: string;
  counted_cash: string;
  difference_reason: string;
  revision: number;
  operation_date: string;
  reported_sales_total: string;
  pedidos_ya_total: string;
  cash_total: string;
  tips_total: string;
  channelPayments: ClosingPayment[];
  cashOutflows: CashOutflow[];
  notes: string;
}

export interface ClosingTotalsInput {
  pedidosYaTotal: string;
  cashTotal: string;
  openingCash: string;
  posTotal: string | null;
  countedCash: string | null;
  channelPayments: readonly Pick<ClosingPayment, "amount">[];
  cashOutflows: readonly Pick<CashOutflow, "amount">[];
  tipsTotal: string;
}

export interface ClosingTotals {
  salesDifference: string | null;
  cashDifference: string | null;
  reportedSalesTotal: string;
  bankTotal: string;
  cashTotal: string;
  cashOutflowTotal: string;
  tipsTotal: string;
  grossCashTotal: string;
  grossReportedSalesTotal: string;
}

export function collectClosingFormFields(fields: Record<string, string>) {
  return {
    opening_cash: fields.opening_cash ?? "",
    pos_total: fields.pos_total ?? "",
    counted_cash: fields.counted_cash ?? "",
    difference_reason: fields.difference_reason ?? "",
    revision: fields.revision ?? "",
    action: fields.action ?? "",
    operation_date: fields.operation_date ?? "",
    pedidos_ya_total: fields.pedidos_ya_total ?? "",
    cash_total: fields.cash_total ?? "",
    notes: fields.notes ?? "",
    correction_reason: fields.correction_reason ?? "",
    channel_payments: closingPaymentTypes.flatMap((paymentType) =>
      closingPaymentChannels.map((paymentChannel) => ({
        payment_type: paymentType,
        payment_channel: paymentChannel,
        amount: fields[`payment_${paymentType}_${paymentChannel}`] ?? "",
      })),
    ),
    cash_outflow_count: fields.cash_outflow_count,
    cash_outflows: Object.keys(fields)
      .filter((key) => /^cash_outflow_[1-9]\d*_line$/.test(key))
      .map((key) => {
        const prefix = key.slice(0, -4);
        return {
          line_number: fields[key],
          kind: fields[prefix + "kind"] ?? "",
          supplier_id: fields[prefix + "supplier"] ?? "",
          description: fields[prefix + "description"] ?? "",
          amount: fields[prefix + "amount"] ?? "",
        };
      }),
    tips_total: fields.tips_total ?? "",
  };
}

function parseCents(value: string): bigint | null {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(value.trim());

  if (!match) {
    return null;
  }

  return (
    BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))
  );
}

function centsToMoney(value: bigint): string {
  const sign = value < BigInt(0) ? "-" : "";
  const absolute = value < BigInt(0) ? -value : value;
  return `${sign}${absolute / BigInt(100)}.${String(absolute % BigInt(100)).padStart(2, "0")}`;
}

export function calculateClosingTotals(
  input: ClosingTotalsInput,
): ClosingTotals | null {
  const pedidosYa = parseCents(input.pedidosYaTotal);
  const cash = parseCents(input.cashTotal);
  const channelAmounts = input.channelPayments.map((payment) =>
    parseCents(payment.amount),
  );
  const outflowAmounts = input.cashOutflows.map((outflow) =>
    parseCents(outflow.amount),
  );
  const tipsTotal = parseCents(input.tipsTotal);

  if (
    pedidosYa === null ||
    cash === null ||
    channelAmounts.some((amount) => amount === null) ||
    outflowAmounts.some((amount) => amount === null) ||
    tipsTotal === null
  ) {
    return null;
  }

  const validChannelAmounts = channelAmounts.filter(
    (amount): amount is bigint => amount !== null,
  );
  const validOutflowAmounts = outflowAmounts.filter(
    (amount): amount is bigint => amount !== null,
  );
  const bankTotal = validChannelAmounts.reduce(
    (total, amount) => total + amount,
    BigInt(0),
  );
  const cashOutflowTotal = validOutflowAmounts.reduce(
    (total, amount) => total + amount,
    BigInt(0),
  );
  const opening = parseCents(input.openingCash);
  const pos = input.posTotal ? parseCents(input.posTotal) : null;
  const counted = input.countedCash ? parseCents(input.countedCash) : null;
  if (
    opening === null ||
    (input.posTotal && pos === null) ||
    (input.countedCash && counted === null)
  )
    return null;
  const netCash = opening + cash - cashOutflowTotal;

  if (netCash < BigInt(0)) {
    return null;
  }

  const grossReportedSales = cash + bankTotal + pedidosYa;
  const max = BigInt("999999999999");
  if (grossReportedSales > max || netCash > max) return null;

  return {
    reportedSalesTotal: centsToMoney(pos ?? grossReportedSales),
    salesDifference:
      pos === null ? null : centsToMoney(grossReportedSales - pos),
    cashDifference: counted === null ? null : centsToMoney(counted - netCash),
    bankTotal: centsToMoney(bankTotal),
    cashTotal: centsToMoney(netCash),
    cashOutflowTotal: centsToMoney(cashOutflowTotal),
    tipsTotal: centsToMoney(tipsTotal),
    grossCashTotal: centsToMoney(cash),
    grossReportedSalesTotal: centsToMoney(grossReportedSales),
  };
}

export function emptyClosingFormDefaults(
  operationDate: string,
): ClosingFormDefaults {
  return {
    operation_date: operationDate,
    opening_cash: "0.00",
    counted_cash: "",
    pos_total: "",
    difference_reason: "",
    revision: 0,
    reported_sales_total: "0.00",
    pedidos_ya_total: "0.00",
    cash_total: "0.00",
    tips_total: "0.00",
    channelPayments: closingPaymentTypes.flatMap((paymentType) =>
      closingPaymentChannels.map((paymentChannel) => ({
        payment_type: paymentType,
        payment_channel: paymentChannel,
        amount: "0.00",
      })),
    ),
    cashOutflows: [],
    notes: "",
  };
}

export function hasDifference(
  totals: Pick<ClosingTotals, "cashDifference" | "salesDifference">,
) {
  return [totals.salesDifference, totals.cashDifference].some(
    (value) => value !== null && value !== "0.00",
  );
}

export function differenceLabel(value: string | null) {
  if (value === null) return "Sin verificar";
  if (value === "0.00") return "Cuadrado · $0.00";
  return value.startsWith("-")
    ? "Faltante · $" + value.slice(1)
    : "Sobrante · $" + value;
}
