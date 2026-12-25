import { currencyLabel } from "./format";

/**
 * Unified money/balance presentation (Manager-style).
 *
 * Rules adopted project-wide:
 * - Amounts render with at most one fraction digit and no trailing zeros
 *   (1000 -> "1,000", 1000.5 -> "1,000.5").
 * - Party balances render as a SIGNED number by party nature (no
 *   side-word wording): the raw ledger balance is debit-positive
 *   (customer receivable +, supplier payable -). For display, suppliers
 *   and subcontractors are flipped so a positive display balance means
 *   "due to them" (what we owe) and negative means prepayment/credit
 *   in our favour; customers and "both" keep the raw sign (positive =
 *   due to us, negative = credit in their favour).
 *   - GL account balances: absolute amount + مدين/دائن (Debit/Credit).
 * - The currency suffix is the localized label ("ج.م" in Arabic).
 * Underlying signed values are unchanged; sorting/filtering keep using them.
 */

export function fmtMoney(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

/**
 * Quantity formatting with trimmed trailing zeros (up to 4 fraction digits):
 * 10 -> "10", 10.50 -> "10.5", 10.2500 -> "10.25". Quantities are not money;
 * monetary amounts use fmtMoney above (max one decimal, no trailing zeros).
 */
export function fmtQty(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

/**
 * Compact card amount: rounded to one decimal place, trailing zero hidden
 * (207608.00 -> "207,608", 12352.50 -> "12,352.5"). For summary/KPI cards
 * only — tables, invoices and statements keep fmtMoney's fixed two decimals.
 */
export function fmtMoneyTrimmed(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
}

/** Absolute amount with the shared money format. */
export function fmtAbsMoney(value: number | null | undefined): string {
  return fmtMoney(Math.abs(Number(value ?? 0)));
}

/** Debit/credit statement cell: dash when zero, shared money format otherwise. */
export function fmtMovement(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) return "—";
  return fmtMoney(n);
}

/**
 * Display balance by party nature. Raw balances are debit-positive:
 * customer receivable positive, supplier payable negative. Suppliers and
 * subcontractors flip sign so positive = due to them; customers/both keep
 * the raw sign so positive = due to us.
 */
export function partyDisplayBalance(balance: number | null | undefined, partyKind?: string | null): number {
  const value = Number(balance ?? 0);
  const n = Number.isFinite(value) ? value : 0;
  return partyKind === "supplier" || partyKind === "subcontractor" ? -n : n;
}

/** Signed amount: minus prefix only when negative. */
function fmtSigned(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  if (Math.abs(n) < 0.005) return fmtAbsMoney(0);
  return `${n < 0 ? "-" : ""}${fmtAbsMoney(n)}`;
}

const GL_WORDS: Record<"ar" | "en", { debitSide: string; creditSide: string; settled: string }> = {
  ar: { debitSide: "مدين", creditSide: "دائن", settled: "صفر" },
  en: { debitSide: "Debit", creditSide: "Credit", settled: "Zero" },
};

/**
 * Party balance for lists/selectors: signed amount by party nature + currency.
 * Pass partyKind ("customer" | "supplier" | "both" | "subcontractor") when known.
 */
export function formatPartyBalance(
  balance: number | null | undefined,
  currency: string | null | undefined,
  arabic: boolean,
  partyKind?: string | null,
): string {
  const display = partyDisplayBalance(balance, partyKind);
  return `${fmtSigned(display)}\u00A0${currencyLabel(currency, arabic)}`;
}

/**
 * Running-balance cell for statements.
 * Party mode (default): signed display balance by party nature, no side word.
 * GL mode (party=false): absolute amount + مدين/دائن.
 */
export function formatRunningBalance(
  balance: number | null | undefined,
  arabic: boolean,
  party = true,
  partyKind?: string | null,
): string {
  if (!party) {
    const words = arabic ? GL_WORDS.ar : GL_WORDS.en;
    const value = Number(balance ?? 0);
    const side = Math.abs(value) < 0.005 ? words.settled : value > 0 ? words.debitSide : words.creditSide;
    return `${fmtAbsMoney(value)} — ${side}`;
  }
  return fmtSigned(partyDisplayBalance(balance, partyKind));
}
