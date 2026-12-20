export interface PayrollLineInput {
  employeeId: string;
  employeeName: string;
  hourlyRate: string;
  daysWorked: string;
  hoursPerDay: string;
  overtimePercent: string;
  overtimeHours: string;
  educationalPercent: string;
  socialSecurityPercent: string;
  otherDeductions: string;
}

export interface PayrollLineCalculated {
  employeeId: string;
  employeeName: string;
  hourlyRate: string;
  daysWorked: string;
  hoursPerDay: string;
  regularHours: string;
  overtimePercent: string;
  overtimeHourlyRate: string;
  overtimeHours: string;
  regularAmount: string;
  overtimeAmount: string;
  grossAmount: string;
  educationalPercent: string;
  educationalAmount: string;
  socialSecurityPercent: string;
  socialSecurityAmount: string;
  otherDeductions: string;
  netAmount: string;
}

function decimalToHundredths(value: string): bigint {
  const normalized = String(value).trim();
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(normalized);
  if (!match) throw new Error("Invalid decimal value.");
  return (
    BigInt(match[1]) * BigInt(100) + BigInt((match[2] ?? "").padEnd(2, "0"))
  );
}

function hundredthsToDecimal(value: bigint): string {
  return `${value / BigInt(100)}.${String(value % BigInt(100)).padStart(2, "0")}`;
}

function roundDivide(value: bigint, divisor: bigint): bigint {
  return (value + divisor / BigInt(2)) / divisor;
}

function centsFromPercentage(
  baseCents: bigint,
  percentHundredths: bigint,
): bigint {
  return roundDivide(baseCents * percentHundredths, BigInt(10000));
}

export function calculatePayrollLine(
  input: PayrollLineInput,
): PayrollLineCalculated {
  const hourlyCents = decimalToHundredths(input.hourlyRate);
  const daysHundredths = decimalToHundredths(input.daysWorked);
  const hoursPerDayHundredths = decimalToHundredths(input.hoursPerDay);
  const overtimeHoursHundredths = decimalToHundredths(input.overtimeHours);
  const overtimePercentHundredths = decimalToHundredths(input.overtimePercent);
  const educationalPercentHundredths = decimalToHundredths(
    input.educationalPercent,
  );
  const socialPercentHundredths = decimalToHundredths(
    input.socialSecurityPercent,
  );
  const otherDeductionCents = decimalToHundredths(input.otherDeductions);

  if (
    daysHundredths > BigInt(3100) ||
    hoursPerDayHundredths > BigInt(2400) ||
    overtimePercentHundredths > BigInt(99900) ||
    educationalPercentHundredths > BigInt(10000) ||
    socialPercentHundredths > BigInt(10000)
  ) {
    throw new Error(
      "Revisa los días, las horas y los porcentajes del colaborador.",
    );
  }
  const exactHours = daysHundredths * hoursPerDayHundredths;
  const regularHoursHundredths = roundDivide(exactHours, BigInt(100));
  const regularCents = roundDivide(hourlyCents * exactHours, BigInt(10000));
  const overtimeHourlyCents = roundDivide(
    hourlyCents * (BigInt(10000) + overtimePercentHundredths),
    BigInt(10000),
  );
  const overtimeCents = roundDivide(
    overtimeHourlyCents * overtimeHoursHundredths,
    BigInt(100),
  );
  const grossCents = regularCents + overtimeCents;
  const educationalCents = centsFromPercentage(
    grossCents,
    educationalPercentHundredths,
  );
  const socialCents = centsFromPercentage(grossCents, socialPercentHundredths);
  const netCents =
    grossCents - educationalCents - socialCents - otherDeductionCents;

  if (netCents < BigInt(0)) {
    throw new Error("Las deducciones no pueden superar el salario bruto.");
  }

  const centsToMoney = (value: bigint) =>
    `${value / BigInt(100)}.${String(value % BigInt(100)).padStart(2, "0")}`;

  return {
    employeeId: input.employeeId,
    employeeName: input.employeeName,
    hourlyRate: centsToMoney(hourlyCents),
    daysWorked: hundredthsToDecimal(daysHundredths),
    hoursPerDay: hundredthsToDecimal(hoursPerDayHundredths),
    regularHours: hundredthsToDecimal(regularHoursHundredths),
    overtimePercent: hundredthsToDecimal(overtimePercentHundredths),
    overtimeHourlyRate: centsToMoney(overtimeHourlyCents),
    overtimeHours: hundredthsToDecimal(overtimeHoursHundredths),
    regularAmount: centsToMoney(regularCents),
    overtimeAmount: centsToMoney(overtimeCents),
    grossAmount: centsToMoney(grossCents),
    educationalPercent: hundredthsToDecimal(educationalPercentHundredths),
    educationalAmount: centsToMoney(educationalCents),
    socialSecurityPercent: hundredthsToDecimal(socialPercentHundredths),
    socialSecurityAmount: centsToMoney(socialCents),
    otherDeductions: centsToMoney(otherDeductionCents),
    netAmount: centsToMoney(netCents),
  };
}
