/**
 * Phase 14 money math. Integer minor units only — floats never touch an amount.
 * Everything here is server-side; clients only display what the server computed.
 */

export const CURRENCY_EXPONENT: Readonly<Record<string, number>> = {
  KRW: 0,
  JPY: 0,
  USD: 2,
  EUR: 2,
};

export const BPS_TOTAL = 10_000;

export function isSupportedCurrency(currency: string): boolean {
  return Object.prototype.hasOwnProperty.call(CURRENCY_EXPONENT, currency);
}

export function assertMinor(value: unknown, label = "amount"): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new Error(`${label} must be an integer in minor units`);
  }
  return value;
}

export function assertNonNegativeMinor(value: unknown, label = "amount"): number {
  const n = assertMinor(value, label);
  if (n < 0) throw new Error(`${label} must not be negative`);
  return n;
}

export function assertCurrency(currency: unknown): string {
  if (typeof currency !== "string" || !isSupportedCurrency(currency)) {
    throw new Error(`unsupported currency: ${String(currency)}`);
  }
  return currency;
}

export type SplitShare = { id: string; bps: number };

/**
 * Largest-remainder split. Shares must sum to exactly BPS_TOTAL. The parts always sum to `totalMinor`
 * (no cent is created or lost). Negative totals are rejected: corrections are separate reversing entries.
 */
export function splitMinor(totalMinor: number, shares: readonly SplitShare[]): Record<string, number> {
  assertNonNegativeMinor(totalMinor, "total");
  if (shares.length === 0) throw new Error("split needs at least one share");
  let sum = 0;
  for (const share of shares) {
    if (!Number.isInteger(share.bps) || share.bps < 0) throw new Error(`invalid bps for ${share.id}`);
    sum += share.bps;
  }
  if (sum !== BPS_TOTAL) throw new Error(`split shares must sum to ${BPS_TOTAL} bps (got ${sum})`);

  const total = BigInt(totalMinor);
  const parts = shares.map((share, index) => {
    const raw = total * BigInt(share.bps);
    return { id: share.id, index, floor: raw / BigInt(BPS_TOTAL), rem: raw % BigInt(BPS_TOTAL) };
  });
  let assigned = parts.reduce((acc, part) => acc + part.floor, BigInt(0));
  const order = [...parts].sort((a, b) => (a.rem === b.rem ? a.index - b.index : a.rem > b.rem ? -1 : 1));
  let i = 0;
  while (assigned < total) {
    order[i % order.length]!.floor += BigInt(1);
    assigned += BigInt(1);
    i += 1;
  }
  const out: Record<string, number> = {};
  for (const part of parts) out[part.id] = Number(part.floor);
  return out;
}

export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const value of values) total += assertMinor(value);
  if (!Number.isSafeInteger(total)) throw new Error("sum overflow");
  return total;
}

/** Display only. Never parse this back into an amount. */
export function formatMinor(amountMinor: number, currency: string): string {
  const exponent = CURRENCY_EXPONENT[currency] ?? 0;
  const sign = amountMinor < 0 ? "-" : "";
  const abs = Math.abs(amountMinor);
  const base = 10 ** exponent;
  const whole = Math.trunc(abs / base).toLocaleString("en-US");
  const frac = exponent === 0 ? "" : `.${String(abs % base).padStart(exponent, "0")}`;
  return `${sign}${whole}${frac} ${currency}`;
}
