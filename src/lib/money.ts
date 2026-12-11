import { currencyLabel } from "./format";

/**
 * Unified money/balance presentation (Manager-style).
 *
 * Rules adopted project-wide:
 * - Amounts always render with exactly two fraction digits.
 * - Balances never render as bare signed numbers: they render as the
 *   absolute amount plus the side word, so every reader sees the direction
 *   without mental sign arithmetic.
 *   - Party balances: positive (debit, due to us) = "لنا / Receivable",
 *     negative (credit, due by us) = "علينا / Payable", zero = "مسدد / Settled".
 *   - GL account balances: positive = مدين / Debit, negative = دائن / Credit.
 * - The currency suffix is the localized label ("ج.م" in Arabic).
 * Underlying signed values are unchanged; sorting/filtering keep using them.
 */

export function fmtMoney(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  return (Number.isFinite(n) ? n : 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Absolute amount with two decimals (for the amount part of a balance). */
export function fmtAbsMoney(value: number | null | undefined): string {
  return fmtMoney(Math.abs(Number(value ?? 0)));
}

/** Debit/credit statement cell: dash when zero, two decimals otherwise. */
export function fmtMovement(value: number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n) || Math.abs(n) < 0.005) return "—";
  return fmtMoney(n);
}

export type BalanceWords = {
  debitSide: string;
  creditSide: string;
  settled: string;
};

const PARTY_WORDS: Record<"ar" | "en", BalanceWords> = {
  ar: { debitSide: "لنا", creditSide: "علينا", settled: "مسدد" },
  en: { debitSide: "Receivable", creditSide: "Payable", settled: "Settled" },
};

const GL_WORDS: Record<"ar" | "en", BalanceWords> = {
  ar: { debitSide: "مدين", creditSide: "دائن", settled: "صفر" },
  en: { debitSide: "Debit", creditSide: "Credit", settled: "Zero" },
};

/**
 * Party balance for lists/selectors: absolute amount + currency + side word.
 * Positive = debit (due to us), negative = credit (due by us).
 */
export function formatPartyBalance(
  balance: number | null | undefined,
  currency: string | null | undefined,
  arabic: boolean,
): string {
  const words = arabic ? PARTY_WORDS.ar : PARTY_WORDS.en;
  const value = Number(balance ?? 0);
  const side = Math.abs(value) < 0.005 ? words.settled : value > 0 ? words.debitSide : words.creditSide;
  return `${fmtAbsMoney(value)} ${currencyLabel(currency, arabic)} — ${side}`;
}

/** GL account balance: absolute amount + currency + مدين/دائن (Debit/Credit). */
export function formatGlBalance(
  balance: number | null | undefined,
  currency: string | null | undefined,
  arabic: boolean,
): string {
  const words = arabic ? GL_WORDS.ar : GL_WORDS.en;
  const value = Number(balance ?? 0);
  const side = Math.abs(value) < 0.005 ? words.settled : value > 0 ? words.debitSide : words.creditSide;
  return `${fmtAbsMoney(value)} ${currencyLabel(currency, arabic)} — ${side}`;
}

/** Running-balance cell for statements: absolute amount + side word (no currency). */
export function formatRunningBalance(
  balance: number | null | undefined,
  arabic: boolean,
  party = true,
): string {
  const words = arabic ? (party ? PARTY_WORDS.ar : GL_WORDS.ar) : party ? PARTY_WORDS.en : GL_WORDS.en;
  const value = Number(balance ?? 0);
  const side = Math.abs(value) < 0.005 ? words.settled : value > 0 ? words.debitSide : words.creditSide;
  return `${fmtAbsMoney(value)} — ${side}`;
}
