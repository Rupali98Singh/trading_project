import { Decimal } from 'decimal.js';
import type { JournalLine, Side } from './types.js';

Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_UP });

export function d(val: string | number | Decimal): Decimal {
  return new Decimal(val);
}

/**
 * Decimal-safe required initial margin:
 * (volume * contractSize * referencePrice) / leverage
 */
export function calculateRequiredMargin(
  volume: string,
  contractSize: string,
  referencePrice: string,
  leverage: number
): string {
  const lev = Math.max(1, leverage);
  return d(volume).mul(d(contractSize)).mul(d(referencePrice)).div(lev).toFixed(2);
}

/**
 * Decimal-safe unrealized P&L:
 * BUY:  (bid - openPrice) * volume * contractSize
 * SELL: (openPrice - ask) * volume * contractSize
 */
export function calculateUnrealizedPnl(
  side: Side,
  openPrice: string,
  bid: string,
  ask: string,
  volume: string,
  contractSize: string
): string {
  const diff = side === 'BUY' ? d(bid).minus(d(openPrice)) : d(openPrice).minus(d(ask));
  return diff.mul(d(volume)).mul(d(contractSize)).toFixed(2);
}

/**
 * Validates volume against min, max, and step using exact Decimal arithmetic.
 */
export function validateVolume(
  volume: string,
  minVolume: string,
  maxVolume: string,
  volumeStep: string
): { valid: boolean; code?: string; message?: string } {
  const v = d(volume);
  const min = d(minVolume);
  const max = d(maxVolume);
  const step = d(volumeStep);

  if (v.lt(min) || v.gt(max)) {
    return {
      valid: false,
      code: 'INVALID_VOLUME_RANGE',
      message: `Volume ${v.toFixed()} must be between ${min.toFixed()} and ${max.toFixed()}.`,
    };
  }
  const remainder = v.minus(min).mod(step);
  if (!remainder.eq(0)) {
    return {
      valid: false,
      code: 'INVALID_VOLUME_STEP',
      message: `Volume ${v.toFixed()} must align with volume step ${step.toFixed()}.`,
    };
  }
  return { valid: true };
}

/**
 * Verifies double-entry ledger invariant: SUM(debits) === SUM(credits) > 0.
 */
export function validateBalancedJournal(lines: JournalLine[]): void {
  if (lines.length < 2) {
    throw new Error('DOUBLE_ENTRY_VIOLATION: Journal must have at least 2 lines.');
  }
  let debits = d(0);
  let credits = d(0);
  for (const line of lines) {
    const deb = d(line.debit);
    const cred = d(line.credit);
    if (deb.lt(0) || cred.lt(0)) {
      throw new Error('DOUBLE_ENTRY_VIOLATION: Negative debit/credit is forbidden.');
    }
    debits = debits.plus(deb);
    credits = credits.plus(cred);
  }
  if (!debits.eq(credits) || debits.lte(0)) {
    throw new Error(
      `DOUBLE_ENTRY_VIOLATION: Unbalanced journal (debits=${debits.toFixed(2)}, credits=${credits.toFixed(2)}).`
    );
  }
}
